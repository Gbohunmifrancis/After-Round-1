using System.Security.Cryptography;
using System.Text;
using AfterRound1.Api.Infrastructure;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Payments;

/// <summary>
/// Verifies <c>X-Bachs-Signature-V2: t={timestamp},v1={hex}</c> (and the legacy <c>X-Bachs-Signature</c> + <c>X-Bachs-Timestamp</c> pair)
/// as HMAC-SHA256(secret, "{timestamp}.{raw_body}") with a replay tolerance window.
/// </summary>
public sealed class BachsWebhookVerifier
{
    private readonly BachsOptions _options;
    private readonly ISystemClock _clock;

    public BachsWebhookVerifier(IOptions<BachsOptions> options, ISystemClock clock)
    {
        _options = options.Value;
        _clock = clock;
    }

    public bool Verify(IHeaderDictionary headers, string rawBody, out string reason)
    {
        string? timestamp = null;
        var signatures = new List<string>();
        if (headers.TryGetValue("X-Bachs-Signature-V2", out var v2))
        {
            foreach (var part in v2.ToString().Split(','))
            {
                var kv = part.Split('=', 2);
                if (kv.Length != 2)
                {
                    continue;
                }

                if (kv[0].Trim() == "t")
                {
                    timestamp = kv[1].Trim();
                }
                else if (kv[0].Trim().StartsWith('v'))
                {
                    signatures.Add(kv[1].Trim());
                }
            }
        }
        else if (headers.TryGetValue("X-Bachs-Signature", out var v1) && headers.TryGetValue("X-Bachs-Timestamp", out var ts))
        {
            timestamp = ts.ToString();
            signatures.Add(v1.ToString());
        }

        if (timestamp is null || signatures.Count == 0)
        {
            reason = "missing signature headers";
            return false;
        }

        if (!long.TryParse(timestamp, out var unix))
        {
            reason = "bad timestamp";
            return false;
        }

        var age = Math.Abs(_clock.UtcNow.ToUnixTimeSeconds() - unix);
        if (age > _options.WebhookToleranceSeconds)
        {
            reason = "timestamp outside tolerance";
            return false;
        }

        var expected = Sign(_options.WebhookSecret, timestamp, rawBody);
        foreach (var sig in signatures)
        {
            if (CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(sig.ToLowerInvariant()), Encoding.ASCII.GetBytes(expected)))
            {
                reason = "ok";
                return true;
            }
        }

        reason = "signature mismatch";
        return false;
    }

    public static string Sign(string secret, string timestamp, string rawBody)
    {
        var bytes = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes($"{timestamp}.{rawBody}"));
        return Convert.ToHexStringLower(bytes);
    }
}
