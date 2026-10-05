using System.Security.Cryptography;
using System.Text;
using AfterRound1.Api.Infrastructure;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Payments;

/// <summary>
/// Verifies a Bachs delivery against the raw request bytes, per https://docs.bachs.io/guides/webhooks/overview:
/// <list type="bullet">
/// <item><c>X-Bachs-Signature-V2: t={timestamp},v1={hex}[,v1={hex}...]</c> (preferred). Accepted when ANY <c>v1</c> matches ANY configured
/// secret, which is what keeps deliveries verifying while a secret is rotated. Unknown schemes are ignored.</item>
/// <item>Legacy fallback when no usable V2 header is present: <c>X-Bachs-Signature</c> + <c>X-Bachs-Timestamp</c>.</item>
/// </list>
/// The digest is hex HMAC-SHA256(secret, "{timestamp}.{raw_body}"), compared in constant time, with a replay tolerance on the timestamp.
/// </summary>
public sealed class BachsWebhookVerifier
{
    public const string HeaderV2 = "X-Bachs-Signature-V2";
    public const string HeaderLegacy = "X-Bachs-Signature";
    public const string HeaderTimestamp = "X-Bachs-Timestamp";

    private readonly BachsOptions _options;
    private readonly ISystemClock _clock;

    public BachsWebhookVerifier(IOptions<BachsOptions> options, ISystemClock clock)
    {
        _options = options.Value;
        _clock = clock;
    }

    public bool Verify(IHeaderDictionary headers, string rawBody, out string reason) => Verify(headers, Encoding.UTF8.GetBytes(rawBody), out reason);

    public bool Verify(IHeaderDictionary headers, byte[] rawBody, out string reason)
    {
        string? timestamp = null;
        var signatures = new List<string>();
        var scheme = "v2";

        if (headers.TryGetValue(HeaderV2, out var v2) && !string.IsNullOrWhiteSpace(v2.ToString()))
        {
            foreach (var part in v2.ToString().Split(','))
            {
                var kv = part.Split('=', 2);
                if (kv.Length != 2)
                {
                    continue;
                }

                var key = kv[0].Trim();
                if (key == "t")
                {
                    timestamp = kv[1].Trim();
                }
                else if (key == "v1")
                {
                    signatures.Add(kv[1].Trim());
                }
            }
        }

        if (timestamp is null || signatures.Count == 0)
        {
            // No usable V2 header: fall back to the legacy pair (always sent alongside V2 by Bachs).
            timestamp = null;
            signatures.Clear();
            scheme = "legacy";
            if (headers.TryGetValue(HeaderLegacy, out var legacy) && headers.TryGetValue(HeaderTimestamp, out var ts))
            {
                timestamp = ts.ToString().Trim();
                signatures.Add(legacy.ToString().Trim());
            }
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

        var secrets = _options.WebhookSecrets();
        if (secrets.Count == 0)
        {
            reason = "no webhook secret configured";
            return false;
        }

        var match = false;
        foreach (var secret in secrets)
        {
            var expected = Encoding.ASCII.GetBytes(Sign(secret, timestamp, rawBody));
            foreach (var sig in signatures)
            {
                // Evaluate every pair (no short-circuit) so timing does not reveal which secret or signature matched.
                match |= CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(sig.ToLowerInvariant()), expected);
            }
        }

        reason = match ? "ok:" + scheme : "signature mismatch";
        return match;
    }

    public static string Sign(string secret, string timestamp, string rawBody) => Sign(secret, timestamp, Encoding.UTF8.GetBytes(rawBody));

    public static string Sign(string secret, string timestamp, byte[] rawBody)
    {
        var prefix = Encoding.UTF8.GetBytes(timestamp + ".");
        var message = new byte[prefix.Length + rawBody.Length];
        prefix.CopyTo(message, 0);
        rawBody.CopyTo(message, prefix.Length);
        return Convert.ToHexStringLower(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), message));
    }

    /// <summary>Builds the V2 header value the way Bachs does: one <c>v1=</c> per currently valid secret.</summary>
    public static string SignatureV2(string timestamp, string rawBody, params string[] secrets) =>
        $"t={timestamp}," + string.Join(",", secrets.Select(s => "v1=" + Sign(s, timestamp, rawBody)));
}
