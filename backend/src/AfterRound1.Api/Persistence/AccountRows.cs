using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Persistence;

// Account security, email and moderation tables (docs/accounts-email.md). Mapped by AccountModel.Configure, called from GameDbContext.

public enum EmailStatus
{
    /// <summary>Waiting for the worker (first try, or a retry after <see cref="EmailOutboxRow.NextAttemptAt"/>).</summary>
    Pending,

    /// <summary>Claimed by a worker right now (until <see cref="EmailOutboxRow.LockedUntil"/>, after which another worker may retry it).</summary>
    Sending,
    Sent,

    /// <summary>Gave up after <c>Email:MaxAttempts</c>.</summary>
    Failed,
    Cancelled,
}

/// <summary>
/// The email outbox. Every email is a row written in the same transaction as the action that sends it (sign-up, reset, suspension…),
/// then delivered by <c>EmailOutboxWorker</c> with retries and exponential backoff. <see cref="IdempotencyKey"/> is unique, so an
/// action that runs twice queues its email once.
/// </summary>
public sealed class EmailOutboxRow
{
    public required string Id { get; init; }
    public required string IdempotencyKey { get; init; }
    public required string ToEmail { get; init; }
    public string? ToName { get; init; }
    public string? PlayerId { get; init; }

    /// <summary>Template key (welcome, verify_email, password_reset, …, feature_update, test).</summary>
    public required string Template { get; init; }

    /// <summary>"transactional" (always sent) or "marketing" (feature updates: only to players who opted in, with unsubscribe headers).</summary>
    public required string Category { get; init; }
    public string? CampaignId { get; init; }
    public required string Subject { get; set; }
    public required string Html { get; set; }
    public required string Text { get; set; }

    /// <summary>Extra headers (List-Unsubscribe, List-Unsubscribe-Post).</summary>
    public Dictionary<string, string> Headers { get; init; } = new();

    /// <summary>The body holds a one-time code: it is wiped once the email is sent or abandoned (codes are only ever stored hashed).</summary>
    public bool Sensitive { get; init; }
    public EmailStatus Status { get; set; }
    public int Attempts { get; set; }
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset NextAttemptAt { get; set; }
    public DateTimeOffset? LockedUntil { get; set; }
    public DateTimeOffset? SentAt { get; set; }
    public string? LastError { get; set; }
    public string? ProviderMessageId { get; set; }
}

/// <summary>An admin's edit of a branded email template (defaults live in code: Email/EmailTemplates.cs). Null fields use the default.</summary>
public sealed class EmailTemplateRow
{
    public required string Key { get; init; }
    public string? Subject { get; set; }
    public string? Preheader { get; set; }
    public string? Heading { get; set; }
    public string? Body { get; set; }
    public string? ButtonLabel { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public string? UpdatedBy { get; set; }
}

/// <summary>A feature-update email composed in the admin dashboard and sent to an audience. Its deliveries are outbox rows with this id.</summary>
public sealed class EmailCampaign
{
    public required string Id { get; init; }
    public required string Subject { get; init; }
    public required string Title { get; init; }
    public string? Preheader { get; init; }
    public required string Body { get; init; }
    public string? ImageUrl { get; init; }
    public string? ButtonLabel { get; init; }
    public string? ButtonUrl { get; init; }

    /// <summary>"all" (every verified account that wants updates), "active" (seen in the last <see cref="ActiveDays"/> days) or "single".</summary>
    public required string Audience { get; init; }
    public int? ActiveDays { get; init; }
    public string? SingleEmail { get; init; }

    /// <summary>"queuing" while recipients are written to the outbox, then "queued"; "failed" if queuing stopped.</summary>
    public required string Status { get; set; }
    public int Recipients { get; set; }
    public required string CreatedBy { get; init; }
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset? QueuedAt { get; set; }
}

/// <summary>
/// A one-time code (email verification or password reset). Only an HMAC of the code is stored. Single use, expires after
/// <c>Accounts:CodeMinutes</c> (15), invalidated after <c>Accounts:CodeMaxAttempts</c> (5) wrong tries or when a newer code is sent.
/// </summary>
public sealed class OneTimeCode
{
    public required string Id { get; init; }
    public required string Purpose { get; init; }
    public required string PlayerId { get; init; }
    public required string EmailNormalized { get; init; }
    public required string CodeHash { get; init; }
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset ExpiresAt { get; init; }
    public int Attempts { get; set; }
    public DateTimeOffset? ConsumedAt { get; set; }
    public DateTimeOffset? InvalidatedAt { get; set; }
}

/// <summary>
/// Durable counters behind sign-in backoff and code-resend cooldowns, one row per key (e.g. <c>login:a:{email hash}</c>,
/// <c>login:ia:{ip}|{email hash}</c>, <c>otp:reset:e:{email hash}</c>). Shared by every API instance and kept across restarts.
/// </summary>
public sealed class AuthThrottle
{
    public required string Key { get; init; }
    public int Count { get; set; }
    public DateTimeOffset FirstAt { get; set; }
    public DateTimeOffset LastAt { get; set; }
}

/// <summary>
/// Where an account was created or used from: the web app's persistent device id, a light browser fingerprint hash, the address (and
/// its /24 or /64 network) and the user agent. Used to limit duplicate accounts and to show admins accounts that share a device.
/// </summary>
public sealed class DeviceSighting
{
    public long Id { get; init; }
    public required string PlayerId { get; init; }

    /// <summary>"signup", "guest", "upgrade" (a guest signed up) or "login".</summary>
    public required string Kind { get; init; }
    public string? DeviceId { get; init; }
    public string? Fingerprint { get; init; }
    public string? Ip { get; init; }

    /// <summary>The per-address limit key: the IPv4 address, or the IPv6 /64.</summary>
    public string? IpKey { get; init; }

    /// <summary>The network: IPv4 /24 or IPv6 /64 (clusters).</summary>
    public string? IpPrefix { get; init; }
    public string? UserAgent { get; init; }
    public DateTimeOffset At { get; init; }
}

public static class AccountModel
{
    public static void Configure(ModelBuilder m)
    {
        m.Entity<EmailOutboxRow>(b =>
        {
            b.ToTable("email_outbox");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasMaxLength(64);
            b.Property(x => x.IdempotencyKey).HasMaxLength(200);
            b.Property(x => x.ToEmail).HasMaxLength(254);
            b.Property(x => x.ToName).HasMaxLength(64);
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.Template).HasMaxLength(48);
            b.Property(x => x.Category).HasMaxLength(16);
            b.Property(x => x.CampaignId).HasMaxLength(64);
            b.Property(x => x.Subject).HasMaxLength(300);
            b.Property(x => x.Status).HasConversion<string>().HasMaxLength(16);
            b.Property(x => x.LastError).HasMaxLength(1000);
            b.Property(x => x.ProviderMessageId).HasMaxLength(200);
            var headers = GameDbContext.JsonValueParts<Dictionary<string, string>>();
            b.Property(x => x.Headers).HasColumnType("jsonb").HasConversion(headers.Converter, headers.Comparer);
            b.HasIndex(x => x.IdempotencyKey).IsUnique();
            // The worker's queue: due rows by time.
            b.HasIndex(x => new { x.Status, x.NextAttemptAt });
            b.HasIndex(x => x.CreatedAt);
            b.HasIndex(x => new { x.CampaignId, x.Status });
            b.HasIndex(x => x.PlayerId);
        });

        m.Entity<EmailTemplateRow>(b =>
        {
            b.ToTable("email_templates");
            b.HasKey(x => x.Key);
            b.Property(x => x.Key).HasMaxLength(48);
            b.Property(x => x.Subject).HasMaxLength(300);
            b.Property(x => x.Preheader).HasMaxLength(300);
            b.Property(x => x.Heading).HasMaxLength(200);
            b.Property(x => x.Body).HasMaxLength(8000);
            b.Property(x => x.ButtonLabel).HasMaxLength(64);
            b.Property(x => x.UpdatedBy).HasMaxLength(120);
        });

        m.Entity<EmailCampaign>(b =>
        {
            b.ToTable("email_campaigns");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasMaxLength(64);
            b.Property(x => x.Subject).HasMaxLength(300);
            b.Property(x => x.Title).HasMaxLength(200);
            b.Property(x => x.Preheader).HasMaxLength(300);
            b.Property(x => x.Body).HasMaxLength(20000);
            b.Property(x => x.ImageUrl).HasMaxLength(512);
            b.Property(x => x.ButtonLabel).HasMaxLength(64);
            b.Property(x => x.ButtonUrl).HasMaxLength(512);
            b.Property(x => x.Audience).HasMaxLength(16);
            b.Property(x => x.SingleEmail).HasMaxLength(254);
            b.Property(x => x.Status).HasMaxLength(16);
            b.Property(x => x.CreatedBy).HasMaxLength(120);
            b.HasIndex(x => x.CreatedAt);
        });

        m.Entity<OneTimeCode>(b =>
        {
            b.ToTable("one_time_codes");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasMaxLength(64);
            b.Property(x => x.Purpose).HasMaxLength(24);
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.EmailNormalized).HasMaxLength(254);
            b.Property(x => x.CodeHash).HasMaxLength(64);
            b.HasIndex(x => new { x.PlayerId, x.Purpose, x.CreatedAt });
            b.HasIndex(x => x.ExpiresAt);
        });

        m.Entity<AuthThrottle>(b =>
        {
            b.ToTable("auth_throttles");
            b.HasKey(x => x.Key);
            b.Property(x => x.Key).HasMaxLength(160);
            b.HasIndex(x => x.LastAt);
        });

        m.Entity<DeviceSighting>(b =>
        {
            b.ToTable("device_sightings");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).UseIdentityAlwaysColumn();
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.Kind).HasMaxLength(16);
            b.Property(x => x.DeviceId).HasMaxLength(64);
            b.Property(x => x.Fingerprint).HasMaxLength(64);
            b.Property(x => x.Ip).HasMaxLength(64);
            b.Property(x => x.IpKey).HasMaxLength(64);
            b.Property(x => x.IpPrefix).HasMaxLength(64);
            b.Property(x => x.UserAgent).HasMaxLength(256);
            b.HasIndex(x => new { x.PlayerId, x.At });
            b.HasIndex(x => x.DeviceId);
            b.HasIndex(x => new { x.IpKey, x.At });
            b.HasIndex(x => new { x.IpPrefix, x.At });
            b.HasIndex(x => new { x.Fingerprint, x.At });
        });
    }
}
