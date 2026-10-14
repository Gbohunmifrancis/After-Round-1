using System.Text.Json;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using MailKit.Net.Smtp;
using MailKit.Security;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using MimeKit;

namespace AfterRound1.Api.Email;

public sealed record OutgoingEmail(string Id, string To, string? ToName, string Subject, string Html, string Text, IReadOnlyDictionary<string, string> Headers);

/// <summary>A delivery that will never succeed (the server refused the recipient or the message): no more retries.</summary>
public sealed class PermanentEmailException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>Delivers one email. <see cref="ReleaseAsync"/> is called after each batch (an SMTP transport closes its connection there).</summary>
public interface IEmailTransport
{
    string Name { get; }

    /// <summary>Sends and returns the provider's message id. Throws <see cref="PermanentEmailException"/> when retrying can't help.</summary>
    Task<string?> SendAsync(OutgoingEmail email, CancellationToken ct);

    Task ReleaseAsync() => Task.CompletedTask;
}

/// <summary>Development and test sink: logs the email instead of sending it (Development also logs the text body, codes included).</summary>
public sealed class LogEmailTransport(ILogger<LogEmailTransport> log, IHostEnvironment env) : IEmailTransport
{
    public string Name => "log";

    public Task<string?> SendAsync(OutgoingEmail email, CancellationToken ct)
    {
        if (env.IsDevelopment())
        {
            log.LogInformation("Email (dev sink, no SMTP configured) to {To}: {Subject}\n{Text}", email.To, email.Subject, email.Text);
        }
        else
        {
            log.LogWarning("Email to {To} not sent: no SMTP server is configured (set SMTP_HOST). Subject: {Subject}", EmailOutbox.MaskEmail(email.To), email.Subject);
        }

        return Task.FromResult<string?>($"log-{email.Id}");
    }
}

/// <summary>SMTP through MailKit: any provider (Amazon SES, Resend, Postmark, Brevo, Gmail, Mailpit). One connection per worker batch.</summary>
public sealed class SmtpEmailTransport : IEmailTransport, IDisposable
{
    private readonly EmailOptions _options;
    private readonly ILogger<SmtpEmailTransport> _log;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private SmtpClient? _client;

    public SmtpEmailTransport(IOptions<EmailOptions> options, ILogger<SmtpEmailTransport> log)
    {
        _options = options.Value;
        _log = log;
    }

    public string Name => "smtp";

    public async Task<string?> SendAsync(OutgoingEmail email, CancellationToken ct)
    {
        var message = new MimeMessage();
        message.From.Add(MailboxAddress.Parse(_options.From));
        if (_options.ReplyTo is { Length: > 0 } replyTo)
        {
            message.ReplyTo.Add(MailboxAddress.Parse(replyTo));
        }

        message.To.Add(new MailboxAddress(email.ToName ?? "", email.To));
        message.Subject = email.Subject;
        var domain = message.From.Mailboxes.FirstOrDefault()?.Domain ?? "afterround1.local";
        message.MessageId = MimeKit.Utils.MimeUtils.GenerateMessageId(domain);
        foreach (var (name, value) in email.Headers)
        {
            message.Headers.Add(name, value);
        }

        message.Body = new BodyBuilder { HtmlBody = email.Html, TextBody = email.Text }.ToMessageBody();

        await _gate.WaitAsync(ct);
        try
        {
            var client = await ConnectAsync(ct);
            try
            {
                await client.SendAsync(message, ct);
            }
            catch (SmtpCommandException ex) when ((int)ex.StatusCode >= 500)
            {
                throw new PermanentEmailException($"{(int)ex.StatusCode} {ex.Message}", ex);
            }
            catch (Exception) when (!ct.IsCancellationRequested)
            {
                await DropAsync();
                throw;
            }

            return message.MessageId;
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task<SmtpClient> ConnectAsync(CancellationToken ct)
    {
        if (_client is { IsConnected: true })
        {
            return _client;
        }

        _client?.Dispose();
        var smtp = _options.Smtp;
        var client = new SmtpClient { Timeout = Math.Max(5, smtp.TimeoutSeconds) * 1000 };
        var security = smtp.Port == 465 ? SecureSocketOptions.SslOnConnect : smtp.UseStartTls ? SecureSocketOptions.StartTls : SecureSocketOptions.None;
        await client.ConnectAsync(smtp.Host ?? throw new InvalidOperationException("Email:Smtp:Host is not set."), smtp.Port, security, ct);
        if (!string.IsNullOrEmpty(smtp.User))
        {
            await client.AuthenticateAsync(smtp.User, smtp.Password ?? "", ct);
        }

        _client = client;
        return client;
    }

    private async Task DropAsync()
    {
        var client = _client;
        _client = null;
        if (client is null)
        {
            return;
        }

        try
        {
            if (client.IsConnected)
            {
                await client.DisconnectAsync(true);
            }
        }
        catch (Exception ex)
        {
            _log.LogDebug(ex, "SMTP disconnect failed");
        }
        finally
        {
            client.Dispose();
        }
    }

    public async Task ReleaseAsync()
    {
        await _gate.WaitAsync();
        try
        {
            await DropAsync();
        }
        finally
        {
            _gate.Release();
        }
    }

    public void Dispose()
    {
        _client?.Dispose();
        _gate.Dispose();
    }
}

/// <summary>
/// The transactional outbox. <see cref="Enqueue"/> writes the email in the caller's transaction (or its own), keyed by an idempotency key;
/// <see cref="ProcessDueAsync"/> claims due rows (FOR UPDATE SKIP LOCKED, safe with several instances), sends them through the
/// configured transport and records the outcome: sent, retried later with exponential backoff and jitter, or failed after
/// <c>Email:MaxAttempts</c>. Rows whose body holds a one-time code are wiped once they are sent or given up.
/// </summary>
public sealed class EmailOutbox
{
    public const string Redacted = "[removed after sending: this email carried a one-time code]";

    private readonly Db _db;
    private readonly ISystemClock _clock;
    private readonly EmailOptions _options;
    private readonly IEmailTransport _transport;
    private readonly ILogger<EmailOutbox> _log;
    private readonly SemaphoreSlim _wake = new(0, 1);
    private readonly SemaphoreSlim _processing = new(1, 1);

    public EmailOutbox(Db db, ISystemClock clock, IOptions<EmailOptions> options, IEmailTransport transport, ILogger<EmailOutbox> log)
    {
        _db = db;
        _clock = clock;
        _options = options.Value;
        _transport = transport;
        _log = log;
    }

    public string TransportName => _transport.Name;

    /// <summary>Queues an email (joins the open transaction). Returns false when an email with the same idempotency key already exists.</summary>
    public bool Enqueue(EmailOutboxRow row)
    {
        var headers = JsonSerializer.Serialize(row.Headers, GameDbContext.Json);
        var now = _clock.UtcNow.UtcDateTime;
        var due = (row.NextAttemptAt == default ? _clock.UtcNow : row.NextAttemptAt).UtcDateTime;
        return _db.Tx(ctx =>
        {
            var inserted = ctx.Database.ExecuteSql($"""
                INSERT INTO email_outbox (id, idempotency_key, to_email, to_name, player_id, template, category, campaign_id, subject, html, text, headers,
                    sensitive, status, attempts, created_at, next_attempt_at)
                VALUES ({row.Id}, {row.IdempotencyKey}, {row.ToEmail}, {row.ToName}, {row.PlayerId}, {row.Template}, {row.Category}, {row.CampaignId},
                    {row.Subject}, {row.Html}, {row.Text}, CAST({headers} AS jsonb), {row.Sensitive}, 'Pending', 0, {now}, {due})
                ON CONFLICT (idempotency_key) DO NOTHING
                """) > 0;
            if (inserted)
            {
                _db.AfterCommit(Wake);
            }

            return inserted;
        });
    }

    /// <summary>Wakes the worker (after a commit that queued email).</summary>
    public void Wake()
    {
        if (_wake.CurrentCount == 0)
        {
            try
            {
                _wake.Release();
            }
            catch (SemaphoreFullException)
            {
            }
        }
    }

    public Task<bool> WaitForWorkAsync(TimeSpan timeout, CancellationToken ct) => _wake.WaitAsync(timeout, ct);

    /// <summary>
    /// Exponential backoff with ±25% jitter for the attempt that just failed (1-based): base, 2×base, 4×base … capped.
    /// </summary>
    public static TimeSpan RetryDelay(int attempt, int baseSeconds, int maxSeconds, Random? random = null)
    {
        var exp = Math.Min(30, Math.Max(0, attempt - 1));
        var seconds = Math.Min(maxSeconds, baseSeconds * Math.Pow(2, exp));
        var jitter = 0.75 + (random ?? Random.Shared).NextDouble() * 0.5;
        return TimeSpan.FromSeconds(Math.Max(1, Math.Min(maxSeconds, seconds * jitter)));
    }

    /// <summary>One worker pass: sends every due email (in batches) and returns how many were attempted.</summary>
    public async Task<int> ProcessDueAsync(CancellationToken ct = default, DateTimeOffset? asOf = null)
    {
        await _processing.WaitAsync(ct);
        try
        {
            var total = 0;
            while (!ct.IsCancellationRequested)
            {
                var batch = Claim(asOf ?? _clock.UtcNow);
                if (batch.Count == 0)
                {
                    break;
                }

                total += batch.Count;
                var spacing = TimeSpan.FromMilliseconds(1000.0 / Math.Max(1, _options.MaxPerSecond));
                foreach (var row in batch)
                {
                    var started = System.Diagnostics.Stopwatch.GetTimestamp();
                    await DeliverAsync(row, ct);
                    var left = spacing - System.Diagnostics.Stopwatch.GetElapsedTime(started);
                    if (left > TimeSpan.Zero && batch.Count > 1)
                    {
                        await Task.Delay(left, ct);
                    }
                }

                await _transport.ReleaseAsync();
                if (batch.Count < Math.Max(1, _options.BatchSize))
                {
                    break;
                }
            }

            return total;
        }
        finally
        {
            _processing.Release();
        }
    }

    private List<EmailOutboxRow> Claim(DateTimeOffset now)
    {
        var at = now.UtcDateTime;
        var lockUntil = now.AddMinutes(2).UtcDateTime;
        var take = Math.Clamp(_options.BatchSize, 1, 500);
        // Pending and due, or claimed by a worker that died mid-send (its lock ran out). Attempts count when claimed, so a crash
        // during a send still uses up an attempt and a poison email can't loop forever.
        return _db.Tx(ctx => ctx.EmailOutbox.FromSql($"""
            UPDATE email_outbox SET status = 'Sending', locked_until = {lockUntil}, attempts = attempts + 1
            WHERE id IN (
                SELECT id FROM email_outbox
                WHERE (status = 'Pending' AND next_attempt_at <= {at}) OR (status = 'Sending' AND locked_until < {at})
                ORDER BY next_attempt_at
                LIMIT {take}
                FOR UPDATE SKIP LOCKED)
            RETURNING *
            """).AsNoTracking().AsEnumerable().OrderBy(r => r.NextAttemptAt).ToList());
    }

    private async Task DeliverAsync(EmailOutboxRow row, CancellationToken ct)
    {
        string? providerId = null;
        Exception? error = null;
        try
        {
            providerId = await _transport.SendAsync(new OutgoingEmail(row.Id, row.ToEmail, row.ToName, row.Subject, row.Html, row.Text, row.Headers), ct);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            error = ex;
        }

        var now = _clock.UtcNow;
        var redact = row.Sensitive;
        // An admin may have put {code} in a subject: never keep it readable once the email is gone.
        var subject = redact ? MaskCodes(row.Subject) : row.Subject;
        if (error is null)
        {
            _db.Tx(ctx => ctx.EmailOutbox.Where(r => r.Id == row.Id).ExecuteUpdate(s => s
                .SetProperty(r => r.Subject, subject)
                .SetProperty(r => r.Status, EmailStatus.Sent)
                .SetProperty(r => r.SentAt, now)
                .SetProperty(r => r.LockedUntil, (DateTimeOffset?)null)
                .SetProperty(r => r.ProviderMessageId, providerId)
                .SetProperty(r => r.LastError, (string?)null)
                .SetProperty(r => r.Html, r => redact ? Redacted : r.Html)
                .SetProperty(r => r.Text, r => redact ? Redacted : r.Text)));
            return;
        }

        var permanent = error is PermanentEmailException;
        var giveUp = permanent || row.Attempts >= Math.Max(1, _options.MaxAttempts);
        var message = Truncate($"{error.GetType().Name}: {error.Message}", 1000);
        var next = now + RetryDelay(row.Attempts, Math.Max(1, _options.RetryBaseSeconds), Math.Max(1, _options.RetryMaxSeconds));
        _db.Tx(ctx => ctx.EmailOutbox.Where(r => r.Id == row.Id).ExecuteUpdate(s => s
            .SetProperty(r => r.Subject, giveUp ? subject : row.Subject)
            .SetProperty(r => r.Status, giveUp ? EmailStatus.Failed : EmailStatus.Pending)
            .SetProperty(r => r.NextAttemptAt, giveUp ? row.NextAttemptAt : next)
            .SetProperty(r => r.LockedUntil, (DateTimeOffset?)null)
            .SetProperty(r => r.LastError, message)
            .SetProperty(r => r.Html, r => redact && giveUp ? Redacted : r.Html)
            .SetProperty(r => r.Text, r => redact && giveUp ? Redacted : r.Text)));
        if (giveUp)
        {
            _log.LogWarning("Email {Id} ({Template}) to {To} failed for good after {Attempts} attempt(s): {Error}", row.Id, row.Template, MaskEmail(row.ToEmail), row.Attempts, message);
        }
        else
        {
            _log.LogInformation("Email {Id} ({Template}) attempt {Attempts} failed, retrying at {Next:u}: {Error}", row.Id, row.Template, row.Attempts, next, message);
        }
    }

    /// <summary>Puts a failed (or cancelled) email back in the queue now, with a fresh attempt budget.</summary>
    public bool Retry(string id)
    {
        var now = _clock.UtcNow;
        var n = _db.Tx(ctx => ctx.EmailOutbox.Where(r => r.Id == id && (r.Status == EmailStatus.Failed || r.Status == EmailStatus.Cancelled) && r.Html != Redacted)
            .ExecuteUpdate(s => s.SetProperty(r => r.Status, EmailStatus.Pending).SetProperty(r => r.Attempts, 0).SetProperty(r => r.NextAttemptAt, now)));
        if (n > 0)
        {
            Wake();
        }

        return n > 0;
    }

    /// <summary>Deletes sent and failed emails older than <c>Email:RetentionDays</c>.</summary>
    public int Prune()
    {
        var before = _clock.UtcNow.AddDays(-Math.Max(1, _options.RetentionDays));
        return _db.Tx(ctx => ctx.EmailOutbox.Where(r => r.CreatedAt < before && r.Status != EmailStatus.Pending && r.Status != EmailStatus.Sending).ExecuteDelete());
    }

    public static string MaskCodes(string text) => System.Text.RegularExpressions.Regex.Replace(text, @"\b\d{6}\b", "••••••");

    public static string MaskEmail(string email)
    {
        var at = email.IndexOf('@');
        return at <= 1 ? "***" + email[Math.Max(0, at)..] : $"{email[0]}***{email[at..]}";
    }

    private static string Truncate(string s, int max) => s.Length <= max ? s : s[..max];
}

/// <summary>Background sender: one outbox pass whenever email is queued, and every <c>Email:PollSeconds</c> for retries.</summary>
public sealed class EmailOutboxWorker(EmailOutbox outbox, IOptions<EmailOptions> options, ILogger<EmailOutboxWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.Value.WorkerEnabled)
        {
            return;
        }

        await Task.Yield();
        log.LogInformation("Email outbox worker started ({Transport})", outbox.TransportName);
        var lastPrune = DateTimeOffset.MinValue;
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await outbox.ProcessDueAsync(stoppingToken);
                if (DateTimeOffset.UtcNow - lastPrune > TimeSpan.FromHours(6))
                {
                    lastPrune = DateTimeOffset.UtcNow;
                    outbox.Prune();
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                log.LogWarning(ex, "Email outbox pass failed");
            }

            try
            {
                await outbox.WaitForWorkAsync(TimeSpan.FromSeconds(Math.Max(1, options.Value.PollSeconds)), stoppingToken);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }
}
