using System.Text.RegularExpressions;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Content;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Api.Realtime;

namespace AfterRound1.Api.Moderation;

public sealed record FraudView(double Score, string Level, bool IdentityCheckRequired, bool HasSecretQuestion, DateTimeOffset? UpdatedAt);

/// <summary>
/// A fraud score instead of instant bans. Suspicious things a signed-in account does add points (probing the admin area, hammering the
/// rate limits); the score halves every <see cref="HalfLifeDays"/> days, so a one-off slip fades. Nothing happens below
/// <see cref="CheckAt"/>. From there the account must pass an identity check at its next sign-in (its open sessions end now): the
/// secret question only its owner knows, or a password reset by email when it never set one. Only from <see cref="SuspendAt"/> is it
/// suspended (and its address and device banned), as every admin probe used to be at once. Admins are never scored.
/// </summary>
public sealed partial class FraudService
{
    public const double CheckAt = 50;
    public const double SuspendAt = 120;
    public const double HalfLifeDays = 7;
    public const int MaxCheckFailures = 5;
    public const string IdentityCheckCode = "IDENTITY_CHECK";

    public const double AdminProbe = 45;
    public const double RateLimited = 3;

    private readonly InMemoryStore _store;
    private readonly PlayerRepository _players;
    private readonly ISystemClock _clock;
    private readonly IServiceProvider _services;
    private readonly ILogger<FraudService> _log;

    public FraudService(InMemoryStore store, PlayerRepository players, ISystemClock clock, IServiceProvider services, ILogger<FraudService> log)
    {
        _store = store;
        _players = players;
        _clock = clock;
        _services = services;
        _log = log;
    }

    /// <summary>The score now (decayed since it was last written).</summary>
    public double ScoreOf(Player p) => Decayed(p.FraudScore, p.FraudUpdatedAt, _clock.UtcNow);

    public static double Decayed(double score, DateTimeOffset? since, DateTimeOffset now) =>
        since is { } at && score > 0 ? score * Math.Pow(0.5, Math.Max(0, (now - at).TotalDays) / HalfLifeDays) : score;

    public FraudView View(Player p)
    {
        var score = Math.Round(ScoreOf(p), 1);
        var level = score >= SuspendAt ? "critical" : score >= CheckAt ? "high" : score >= CheckAt / 2 ? "watch" : "low";
        return new FraudView(score, level, p.IdentityCheckRequired, p.SecretAnswerHash is not null, p.FraudUpdatedAt);
    }

    /// <summary>
    /// Adds <paramref name="points"/> for a suspicious act and applies the thresholds. Returns the new score (0 for admins, bots and
    /// unknown players, who are never scored).
    /// </summary>
    public double Flag(string? playerId, double points, string signal, string? detail = null, HttpContext? http = null)
    {
        if (playerId is null || !_store.Players.TryGetValue(playerId, out var p) || p.IsAdmin || p.IsBot || points <= 0)
        {
            return 0;
        }

        var now = _clock.UtcNow;
        var before = ScoreOf(p);
        var after = before + points;
        var newlyChecked = false;
        _players.Update(p, x =>
        {
            x.FraudScore = after;
            x.FraudUpdatedAt = now;
            if (after >= CheckAt && !x.IdentityCheckRequired)
            {
                x.IdentityCheckRequired = true;
                x.IdentityCheckFailures = 0;
                newlyChecked = true;
            }
        });
        _log.LogWarning("Fraud signal {Signal} on {PlayerId}: {Before:0.#} -> {After:0.#} ({Detail})", signal, p.Id, before, after, detail ?? "-");
        Audit(p.Id, $"fraud.{signal}", $"{before:0.#} -> {after:0.#}" + (detail is null ? "" : $" — {detail}"));

        if (after >= SuspendAt)
        {
            Suspend(p, $"Fraud score {after:0} ({signal}).", http);
        }
        else if (newlyChecked)
        {
            _ = RequireCheckNowAsync(p.Id);
        }

        return after;
    }

    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, DateTimeOffset> _lastThrottled = new();

    /// <summary>Like <see cref="Flag"/>, but at most once a minute per account and signal (for floods, which repeat many times a second).</summary>
    public double FlagThrottled(string? playerId, double points, string signal, string? detail = null)
    {
        if (playerId is null)
        {
            return 0;
        }

        var now = _clock.UtcNow;
        var key = $"{playerId}:{signal}";
        if (_lastThrottled.TryGetValue(key, out var last) && now - last < TimeSpan.FromMinutes(1))
        {
            return 0;
        }

        _lastThrottled[key] = now;
        return Flag(playerId, points, signal, detail);
    }

    /// <summary>Signs the account out everywhere and tells its open app why: the next sign-in asks the identity question.</summary>
    private async Task RequireCheckNowAsync(string playerId)
    {
        try
        {
            _services.GetRequiredService<TokenService>().RevokeAllFor(playerId, "identity_check");
            await _services.GetRequiredService<IGameEventPublisher>().PublishToPlayerAsync(playerId, "IdentityCheck",
                new { message = "We noticed unusual activity on your account. Sign in again and answer your secret question to keep playing." });
            await Task.Delay(1500);
            _services.GetRequiredService<HubConnections>().Abort(playerId);
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "Could not end the sessions of {PlayerId} for the identity check", playerId);
        }
    }

    private void Suspend(Player p, string reason, HttpContext? http)
    {
        try
        {
            _services.GetRequiredService<ModerationService>().SuspendBySystem(p, reason);
            if (http is not null)
            {
                _services.GetRequiredService<BanService>().BanClient(http, p.Id, reason, includeIp: false);
            }
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "Could not suspend {PlayerId} at fraud score", p.Id);
        }
    }

    /// <summary>At sign-in, after the password checked out: an account under an identity check must answer before it gets a session.</summary>
    public void RequireCheckPassed(Player p)
    {
        if (!p.IdentityCheckRequired)
        {
            return;
        }

        throw new ApiException(IdentityCheckCode, p.SecretQuestion is null
                ? "We noticed unusual activity on your account. Reset your password by email to confirm it's you."
                : "We noticed unusual activity on your account. Answer your secret question to confirm it's you.", 409)
            .With("question", p.SecretQuestion)
            .With("method", p.SecretQuestion is null ? "email" : "question");
    }

    /// <summary>
    /// The answer to the identity check (after the password was checked again). Right: the check clears and the score drops to below
    /// half the threshold. Wrong: counted; <see cref="MaxCheckFailures"/> wrong answers suspend the account.
    /// </summary>
    public void Answer(Player p, string? answer)
    {
        if (!p.IdentityCheckRequired)
        {
            return;
        }

        if (p.SecretAnswerHash is null)
        {
            throw new ApiException("NO_SECRET_QUESTION", "This account has no secret question. Reset your password by email instead.", 409);
        }

        if (!PasswordHasher.Verify(NormalizeAnswer(answer), p.SecretAnswerHash))
        {
            var failures = _players.Update(p, x => ++x.IdentityCheckFailures);
            Audit(p.Id, "fraud.check_failed", $"wrong answer {failures}/{MaxCheckFailures}");
            if (failures >= MaxCheckFailures)
            {
                Suspend(p, "Too many wrong answers to the secret question.", null);
                throw ModerationService.Suspended(p);
            }

            throw new ApiException("WRONG_ANSWER", $"That's not the answer we have. {MaxCheckFailures - failures} tr{(MaxCheckFailures - failures == 1 ? "y" : "ies")} left.", 403);
        }

        Clear(p, "answered the secret question");
    }

    /// <summary>The owner proved it's them (right answer, password reset by email, or an admin cleared it).</summary>
    public void Clear(Player p, string how)
    {
        if (!p.IdentityCheckRequired && p.FraudScore <= 0)
        {
            return;
        }

        _players.Update(p, x =>
        {
            x.IdentityCheckRequired = false;
            x.IdentityCheckFailures = 0;
            x.FraudScore = Math.Min(ScoreOf(x), CheckAt / 2.5);
            x.FraudUpdatedAt = _clock.UtcNow;
        });
        Audit(p.Id, "fraud.cleared", how);
    }

    /// <summary>Sets (or changes) the secret question. With a password on the account, the current password is required.</summary>
    public void SetSecretQuestion(Player p, string? question, string? answer, string? password)
    {
        if (p.IsGuest || p.IsBot)
        {
            throw new ApiException("ACCOUNT_REQUIRED", "Create an account first.", 403);
        }

        if (p.PasswordHash is not null && !PasswordHasher.Verify(password ?? "", p.PasswordHash))
        {
            throw new ApiException("WRONG_PASSWORD", "Your current password is not right.", 403);
        }

        var q = Regex.Replace(question?.Trim() ?? "", @"\s+", " ");
        var a = NormalizeAnswer(answer);
        if (q.Length is < 8 or > 160)
        {
            throw new ApiException("BAD_QUESTION", "Write a question of 8 to 160 characters.");
        }

        if (a.Length < 3)
        {
            throw new ApiException("BAD_ANSWER", "The answer needs at least 3 letters.");
        }

        if (a.Length > 80 || q.Contains(a, StringComparison.OrdinalIgnoreCase))
        {
            throw new ApiException("BAD_ANSWER", "Keep the answer short, and don't put it inside the question.");
        }

        _players.Update(p, x =>
        {
            x.SecretQuestion = q;
            x.SecretAnswerHash = PasswordHasher.Hash(a);
        });
    }

    /// <summary>Answers match whatever the case, spacing and punctuation ("Mama  Rukky!" = "mama rukky").</summary>
    public static string NormalizeAnswer(string? answer) => Spaces().Replace(NotWord().Replace((answer ?? "").ToLowerInvariant(), " "), " ").Trim();

    private void Audit(string playerId, string action, string detail)
    {
        try
        {
            _services.GetRequiredService<ContentService>().Audit("system:fraud", action, playerId, detail);
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "Could not audit {Action} for {PlayerId}", action, playerId);
        }
    }

    [GeneratedRegex(@"[^\p{L}\p{N}]+")]
    private static partial Regex NotWord();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();
}
