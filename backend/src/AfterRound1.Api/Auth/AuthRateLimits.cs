using System.Net;
using System.Net.Sockets;
using System.Threading.RateLimiting;
using AfterRound1.Api.Infrastructure;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Auth;

/// <summary>
/// Rate limits for the auth endpoints. Two layers:
/// <list type="bullet">
/// <item><b>Per client address</b> (<c>Auth:PermitPerMinute</c>, default 120): sign-in, sign-up, refresh and guest creation, applied by the
/// "auth" rate-limiter policy. Generous because mobile carriers share one address among many players (CGNAT); IPv6 clients are grouped by
/// /64, the block one subscriber gets, so rotating addresses inside it does not reset the limit.</item>
/// <item><b>Per account</b> (<c>Auth:LoginPermitPerMinutePerAccount</c>, default 10): sign-in attempts for one email from anywhere, so
/// guessing a password from many addresses is still slow, on top of the lockout after <c>Auth:MaxFailedLogins</c>.</item>
/// </list>
/// </summary>
public sealed class AuthRateLimits : IDisposable
{
    public const string TooManyCode = "TOO_MANY_ATTEMPTS";
    private readonly PartitionedRateLimiter<string> _logins;

    public AuthRateLimits(IOptions<AuthOptions> options)
    {
        var permit = Math.Max(1, options.Value.LoginPermitPerMinutePerAccount);
        _logins = PartitionedRateLimiter.Create<string, string>(account => RateLimitPartition.GetFixedWindowLimiter(account,
            _ => new FixedWindowRateLimiterOptions { PermitLimit = permit, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    }

    /// <summary>Takes one sign-in attempt for the (normalized) email; throws 429 when the account's budget for this minute is spent.</summary>
    public void LoginAttempt(string normalizedEmail)
    {
        using var lease = _logins.AttemptAcquire(normalizedEmail);
        if (!lease.IsAcquired)
        {
            throw new ApiException(TooManyCode, "Too many sign-in attempts for this account. Wait a minute and try again.", 429);
        }
    }

    /// <summary>The rate-limit partition for a client address: IPv4 as is, IPv6 by its /64.</summary>
    public static string ClientKey(IPAddress? address)
    {
        if (address is null)
        {
            return "unknown";
        }

        if (address.IsIPv4MappedToIPv6)
        {
            address = address.MapToIPv4();
        }

        if (address.AddressFamily != AddressFamily.InterNetworkV6)
        {
            return address.ToString();
        }

        var bytes = address.GetAddressBytes();
        Array.Clear(bytes, 8, 8);
        return new IPAddress(bytes) + "/64";
    }

    public void Dispose() => _logins.Dispose();
}
