using System.Security.Cryptography;
using System.Text;
using AfterRound1.Api.Email;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Auth;

/// <summary>
/// Durable counters (<c>auth_throttles</c>) behind sign-in backoff and code-resend cooldowns. Keys never hold a raw email: emails are
/// hashed (<see cref="Hash"/>). A counter starts again after its window passes without a hit.
/// </summary>
public sealed class AuthThrottles
{
    private readonly Db _db;
    private readonly ISystemClock _clock;

    public AuthThrottles(Db db, ISystemClock clock)
    {
        _db = db;
        _clock = clock;
    }

    public static string Hash(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant()[..32];

    /// <summary>The counter, or null when it doesn't exist or its window ran out.</summary>
    public AuthThrottle? Get(string key, TimeSpan window)
    {
        var row = _db.Read(ctx => ctx.AuthThrottles.AsNoTracking().FirstOrDefault(t => t.Key == key));
        return row is not null && row.LastAt > _clock.UtcNow - window ? row : null;
    }

    /// <summary>Counts one more hit (a fresh window if the last one ran out) and returns the new count.</summary>
    public int Hit(string key, TimeSpan window)
    {
        var now = _clock.UtcNow.UtcDateTime;
        var stale = (_clock.UtcNow - window).UtcDateTime;
        return _db.Tx(ctx => ctx.Database.SqlQuery<int>($"""
            INSERT INTO auth_throttles (key, count, first_at, last_at) VALUES ({key}, 1, {now}, {now})
            ON CONFLICT (key) DO UPDATE SET
                count = CASE WHEN auth_throttles.last_at < {stale} THEN 1 ELSE auth_throttles.count + 1 END,
                first_at = CASE WHEN auth_throttles.last_at < {stale} THEN EXCLUDED.first_at ELSE auth_throttles.first_at END,
                last_at = EXCLUDED.last_at
            RETURNING count AS "Value"
            """).AsEnumerable().First());
    }

    public void Clear(params string[] keys) => _db.Tx(ctx => ctx.AuthThrottles.Where(t => keys.Contains(t.Key)).ExecuteDelete());

    /// <summary>Removes counters idle for more than <paramref name="olderThan"/> (maintenance).</summary>
    public int Prune(TimeSpan olderThan)
    {
        var before = _clock.UtcNow - olderThan;
        return _db.Tx(ctx => ctx.AuthThrottles.Where(t => t.LastAt < before).ExecuteDelete());
    }

    /// <summary>
    /// Exponential delay after <paramref name="count"/> events when the first <paramref name="free"/> are free:
    /// 0 until then, then base, 2×base, 4×base … capped at <paramref name="maxSeconds"/>.
    /// </summary>
    public static double Delay(int count, int free, double baseSeconds, int maxSeconds)
    {
        if (count < Math.Max(1, free))
        {
            return 0;
        }

        var exp = Math.Min(40, count - Math.Max(1, free));
        return Math.Min(maxSeconds, baseSeconds * Math.Pow(2, exp));
    }
}

/// <summary>
/// Progressive sign-in delays per account and per address + account (Accounts:LoginBackoff). Unknown emails are counted exactly like
/// known ones, so the responses never tell which emails have accounts.
/// </summary>
public sealed class LoginBackoff
{
    public const string Code = "LOGIN_BACKOFF";
    private readonly AuthThrottles _throttles;
    private readonly ISystemClock _clock;
    private readonly LoginBackoffOptions _o;

    public LoginBackoff(AuthThrottles throttles, ISystemClock clock, IOptions<AccountOptions> options)
    {
        _throttles = throttles;
        _clock = clock;
        _o = options.Value.LoginBackoff;
    }

    private TimeSpan Window => TimeSpan.FromMinutes(Math.Max(1, _o.ResetAfterMinutes));

    private static string AccountKey(string email) => $"login:a:{AuthThrottles.Hash(email)}";

    private static string PairKey(string email, string? ipKey) => $"login:ia:{AuthThrottles.Hash((ipKey ?? "unknown") + "|" + email)}";

    /// <summary>An address this account has signed in from before.</summary>
    private static string TrustedKey(string email, string? ipKey) => $"login:ok:{AuthThrottles.Hash((ipKey ?? "unknown") + "|" + email)}";

    private static readonly TimeSpan TrustedWindow = TimeSpan.FromDays(90);

    /// <summary>
    /// The account-wide delay: short (a stranger's failures can't lock the owner out for long), and none at all from an address the owner
    /// has signed in from before. Guessing from many addresses is still slowed by each address's own delay.
    /// </summary>
    private double AccountDelay(int failures, string email, string? ipKey) =>
        _throttles.Get(TrustedKey(email, ipKey), TrustedWindow) is not null
            ? 0
            : Math.Min(AuthThrottles.Delay(failures, _o.AccountFreeFailures, _o.BaseSeconds, _o.MaxSeconds), Math.Max(0, _o.AccountMaxSeconds));

    private double AccountSecondsLeft(AuthThrottle? row, string email, string? ipKey)
    {
        if (row is null)
        {
            return 0;
        }

        var wait = AccountDelay(row.Count, email, ipKey);
        return wait <= 0 ? 0 : (row.LastAt.AddSeconds(wait) - _clock.UtcNow).TotalSeconds;
    }

    private double SecondsLeft(AuthThrottle? row, int free)
    {
        if (row is null)
        {
            return 0;
        }

        var wait = AuthThrottles.Delay(row.Count, free, _o.BaseSeconds, _o.MaxSeconds);
        return wait <= 0 ? 0 : (row.LastAt.AddSeconds(wait) - _clock.UtcNow).TotalSeconds;
    }

    /// <summary>Seconds this sign-in must still wait (0 = go ahead).</summary>
    public int RetryAfter(string email, string? ipKey)
    {
        if (!_o.Enabled)
        {
            return 0;
        }

        var left = Math.Max(SecondsLeft(_throttles.Get(PairKey(email, ipKey), Window), _o.FreeFailures),
            AccountSecondsLeft(_throttles.Get(AccountKey(email), Window), email, ipKey));
        return left <= 0 ? 0 : (int)Math.Ceiling(left);
    }

    /// <summary>Throws 429 <c>LOGIN_BACKOFF</c> (with <c>retryAfterSeconds</c>) while a delay is in force.</summary>
    public void Check(string email, string? ipKey)
    {
        var wait = RetryAfter(email, ipKey);
        if (wait > 0)
        {
            throw TooSoon(wait);
        }
    }

    /// <summary>Counts a failure and returns how long the next try must wait (0 if no delay yet), and the account-wide count.</summary>
    public (int RetryAfter, int AccountFailures) Failed(string email, string? ipKey)
    {
        if (!_o.Enabled)
        {
            return (0, 0);
        }

        var pair = _throttles.Hit(PairKey(email, ipKey), Window);
        var account = _throttles.Hit(AccountKey(email), Window);
        var wait = Math.Max(AuthThrottles.Delay(pair, _o.FreeFailures, _o.BaseSeconds, _o.MaxSeconds), AccountDelay(account, email, ipKey));
        return ((int)Math.Ceiling(wait), account);
    }

    public void Succeeded(string email, string? ipKey)
    {
        _throttles.Clear(PairKey(email, ipKey), AccountKey(email));
        _throttles.Hit(TrustedKey(email, ipKey), TrustedWindow);
    }

    /// <summary>A password reset starts the account's counters again.</summary>
    public void Reset(string email) => _throttles.Clear(AccountKey(email));

    public static ApiException TooSoon(int seconds) =>
        new ApiException(Code, $"Too many wrong passwords. Wait {Countdown(seconds)} and try again, or reset your password.", 429).With("retryAfterSeconds", seconds);

    public static string Countdown(int seconds) => seconds < 90 ? $"{seconds} second{(seconds == 1 ? "" : "s")}" : $"{(int)Math.Ceiling(seconds / 60.0)} minutes";
}
