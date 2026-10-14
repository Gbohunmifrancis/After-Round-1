using System.Security.Cryptography;
using System.Text;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Email;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Auth;

/// <summary>
/// Six-digit one-time codes for email verification and password reset. Only an HMAC of each code is stored (keyed by the server
/// secret and the code's id). A code is single use, expires after <c>Accounts:CodeMinutes</c> (15), and is invalidated after
/// <c>Accounts:CodeMaxAttempts</c> (5) wrong tries or as soon as a newer code is sent. Sending is throttled per email and per address
/// with an exponential cooldown (30 s, 60 s, 120 s, … capped), counted the same way for emails that have no account.
/// </summary>
public sealed class OtpService
{
    public const string VerifyEmail = "verify_email";
    public const string ResetPassword = "reset_password";
    public const string CooldownCode = "CODE_COOLDOWN";

    private readonly Db _db;
    private readonly ISystemClock _clock;
    private readonly AuthThrottles _throttles;
    private readonly AccountOptions _o;
    private readonly byte[] _key;

    public OtpService(Db db, ISystemClock clock, AuthThrottles throttles, IOptions<AccountOptions> options, IOptions<AuthOptions> auth)
    {
        _db = db;
        _clock = clock;
        _throttles = throttles;
        _o = options.Value;
        _key = SHA256.HashData(Encoding.UTF8.GetBytes("ar1-otp:" + auth.Value.Secret));
    }

    public int CodeMinutes => Math.Clamp(_o.CodeMinutes, 1, 24 * 60);

    private string HashCode(string id, string code) =>
        Convert.ToHexString(HMACSHA256.HashData(_key, Encoding.UTF8.GetBytes($"{id}:{code}"))).ToLowerInvariant();

    public static string NewCode() => RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6", System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>Creates a code for the player (joining the open transaction) and invalidates their earlier codes for the same purpose.</summary>
    public string Create(Player p, string purpose)
    {
        var code = NewCode();
        var now = _clock.UtcNow;
        var id = Ids.New("otp");
        _db.Tx(ctx =>
        {
            ctx.OneTimeCodes.Where(c => c.PlayerId == p.Id && c.Purpose == purpose && c.ConsumedAt == null && c.InvalidatedAt == null)
                .ExecuteUpdate(s => s.SetProperty(c => c.InvalidatedAt, now));
            ctx.OneTimeCodes.Add(new OneTimeCode
            {
                Id = id,
                Purpose = purpose,
                PlayerId = p.Id,
                EmailNormalized = p.EmailNormalized ?? "",
                CodeHash = HashCode(id, code),
                CreatedAt = now,
                ExpiresAt = now.AddMinutes(CodeMinutes),
            });
        });
        return code;
    }

    private TimeSpan Window => TimeSpan.FromMinutes(Math.Max(1, _o.ResendWindowMinutes));

    private static string EmailKey(string purpose, string email) => $"otp:{purpose}:e:{AuthThrottles.Hash(email)}";

    private static string IpKey(string purpose, string? ip) => $"otp:{purpose}:ip:{ip ?? "unknown"}";

    private double Wait(AuthThrottle? row, int free)
    {
        if (row is null)
        {
            return 0;
        }

        var wait = AuthThrottles.Delay(row.Count, free, _o.ResendBaseSeconds, _o.ResendMaxSeconds);
        return wait <= 0 ? 0 : (row.LastAt.AddSeconds(wait) - _clock.UtcNow).TotalSeconds;
    }

    /// <summary>
    /// Takes one send from the email's and the address's budgets, or throws 429 <c>CODE_COOLDOWN</c> with <c>retryAfterSeconds</c>.
    /// Returns how long the caller must wait before the next resend. Same work and answer whether or not the email has an account.
    /// </summary>
    public int TakeSend(string purpose, string normalizedEmail, string? ipKey)
    {
        var emailKey = EmailKey(purpose, normalizedEmail);
        var addressKey = IpKey(purpose, ipKey);
        var freePerIp = Math.Max(1, _o.ResendFreePerIp);
        var left = Math.Max(Wait(_throttles.Get(emailKey, Window), 1), Wait(_throttles.Get(addressKey, Window), freePerIp));
        if (left > 0)
        {
            var seconds = (int)Math.Ceiling(left);
            throw new ApiException(CooldownCode, $"We just sent a code. You can ask for another in {LoginBackoff.Countdown(seconds)}.", 429).With("retryAfterSeconds", seconds);
        }

        var sends = _throttles.Hit(emailKey, Window);
        _throttles.Hit(addressKey, Window);
        return (int)Math.Ceiling(AuthThrottles.Delay(sends, 1, _o.ResendBaseSeconds, _o.ResendMaxSeconds));
    }

    /// <summary>Starts the email's cooldown without checking it (the welcome email at sign-up counts as the first send).</summary>
    public int CountSend(string purpose, string normalizedEmail) =>
        (int)Math.Ceiling(AuthThrottles.Delay(_throttles.Hit(EmailKey(purpose, normalizedEmail), Window), 1, _o.ResendBaseSeconds, _o.ResendMaxSeconds));

    private enum Outcome
    {
        Ok,
        Wrong,
        Expired,
        TooManyAttempts,
        None,
    }

    /// <summary>
    /// Checks a code typed by the player and uses it up. Wrong tries are counted (committed even though the call then fails); the fifth
    /// wrong try invalidates the code. Throws 400 <c>INVALID_CODE</c>, <c>CODE_EXPIRED</c> or <c>CODE_ATTEMPTS</c>.
    /// </summary>
    /// <param name="uniform">For callers who aren't signed in (password reset): every failure gets the same answer, so it can't tell
    /// a registered email from an unknown one.</param>
    public void Consume(string? playerId, string purpose, string? code, bool uniform = false)
    {
        var typed = new string((code ?? "").Where(char.IsDigit).ToArray());
        var now = _clock.UtcNow;
        var maxAttempts = Math.Max(1, _o.CodeMaxAttempts);
        var (outcome, left) = playerId is null || typed.Length != 6
            ? (playerId is null ? Outcome.None : Outcome.Wrong, maxAttempts)
            : _db.Tx(ctx =>
            {
                var row = ctx.OneTimeCodes.FromSql($"""
                    SELECT * FROM one_time_codes WHERE player_id = {playerId} AND purpose = {purpose} AND consumed_at IS NULL AND invalidated_at IS NULL
                    ORDER BY created_at DESC LIMIT 1 FOR UPDATE
                    """).AsNoTracking().AsEnumerable().FirstOrDefault();
                if (row is null)
                {
                    return (Outcome.None, 0);
                }

                if (row.ExpiresAt <= now)
                {
                    row.InvalidatedAt = now;
                    ctx.OneTimeCodes.Update(row);
                    return (Outcome.Expired, 0);
                }

                var expected = Encoding.ASCII.GetBytes(row.CodeHash);
                if (CryptographicOperations.FixedTimeEquals(expected, Encoding.ASCII.GetBytes(HashCode(row.Id, typed))))
                {
                    row.ConsumedAt = now;
                    ctx.OneTimeCodes.Update(row);
                    return (Outcome.Ok, 0);
                }

                row.Attempts++;
                if (row.Attempts >= maxAttempts)
                {
                    row.InvalidatedAt = now;
                }

                ctx.OneTimeCodes.Update(row);
                return (row.Attempts >= maxAttempts ? Outcome.TooManyAttempts : Outcome.Wrong, maxAttempts - row.Attempts);
            });

        if (uniform && outcome != Outcome.Ok)
        {
            throw new ApiException("INVALID_CODE", "That code isn't right or has expired. Check the latest email, or ask for a new one.");
        }

        switch (outcome)
        {
            case Outcome.Ok:
                return;
            case Outcome.Expired:
                throw new ApiException("CODE_EXPIRED", "That code has expired. Ask for a new one.");
            case Outcome.TooManyAttempts:
                throw new ApiException("CODE_ATTEMPTS", "Too many wrong tries for that code. Ask for a new one.");
            case Outcome.Wrong:
                throw new ApiException("INVALID_CODE", "That code isn't right. Check the latest email and try again.").With("attemptsLeft", left);
            default:
                throw new ApiException("INVALID_CODE", "That code isn't right or has expired. Ask for a new one.");
        }
    }

    /// <summary>Deletes codes that expired more than a day ago (maintenance).</summary>
    public int Prune()
    {
        var before = _clock.UtcNow.AddDays(-1);
        return _db.Tx(ctx => ctx.OneTimeCodes.Where(c => c.ExpiresAt < before).ExecuteDelete());
    }
}
