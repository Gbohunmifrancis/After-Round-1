using System.Net;
using System.Net.Sockets;
using System.Text.RegularExpressions;

namespace AfterRound1.Api.Auth;

/// <summary>
/// Who is calling an auth endpoint: the web app's persistent device id (<c>X-Device-Id</c>), a light browser fingerprint hash
/// (<c>X-Device-Fp</c>: user-agent family, platform, screen, time zone and language, hashed in the browser), the address (behind
/// Caddy, the forwarded client address), its network and the user agent. Headers that don't look right are ignored.
/// </summary>
public sealed partial record ClientInfo(string? DeviceId, string? Fingerprint, string? Ip, string? IpKey, string? IpPrefix, string? UserAgent)
{
    public const string DeviceHeader = "X-Device-Id";
    public const string FingerprintHeader = "X-Device-Fp";

    public static readonly ClientInfo None = new(null, null, null, null, null, null);

    [GeneratedRegex("^[A-Za-z0-9_-]{16,64}$")]
    private static partial Regex DeviceIdPattern();

    [GeneratedRegex("^[a-f0-9]{16,64}$")]
    private static partial Regex FingerprintPattern();

    public static ClientInfo From(HttpContext http)
    {
        var device = http.Request.Headers[DeviceHeader].ToString().Trim();
        var fp = http.Request.Headers[FingerprintHeader].ToString().Trim().ToLowerInvariant();
        var ua = http.Request.Headers.UserAgent.ToString();
        var (ip, key, prefix) = Address(http.Connection.RemoteIpAddress);
        return new ClientInfo(
            DeviceIdPattern().IsMatch(device) ? device : null,
            FingerprintPattern().IsMatch(fp) ? fp : null,
            ip, key, prefix,
            ua.Length == 0 ? null : ua.Length > 256 ? ua[..256] : ua);
    }

    /// <summary>The address as text, its limit key (IPv4 address or IPv6 /64) and its network (IPv4 /24 or IPv6 /64).</summary>
    public static (string? Ip, string? Key, string? Prefix) Address(IPAddress? address)
    {
        if (address is null)
        {
            return (null, null, null);
        }

        if (address.IsIPv4MappedToIPv6)
        {
            address = address.MapToIPv4();
        }

        var bytes = address.GetAddressBytes();
        if (address.AddressFamily == AddressFamily.InterNetwork)
        {
            bytes[3] = 0;
            return (address.ToString(), address.ToString(), new IPAddress(bytes) + "/24");
        }

        Array.Clear(bytes, 8, 8);
        var net = new IPAddress(bytes) + "/64";
        return (address.ToString(), net, net);
    }

    /// <summary>"Chrome on Android", from the user agent (for the new-device email and the admin view).</summary>
    public string Describe() => DescribeAgent(UserAgent);

    public static string DescribeAgent(string? ua)
    {
        if (string.IsNullOrWhiteSpace(ua))
        {
            return "Unknown device";
        }

        string browser = ua switch
        {
            _ when ua.Contains("Edg/", StringComparison.Ordinal) => "Edge",
            _ when ua.Contains("OPR/", StringComparison.Ordinal) || ua.Contains("Opera", StringComparison.Ordinal) => "Opera",
            _ when ua.Contains("SamsungBrowser", StringComparison.Ordinal) => "Samsung Internet",
            _ when ua.Contains("Firefox/", StringComparison.Ordinal) || ua.Contains("FxiOS", StringComparison.Ordinal) => "Firefox",
            _ when ua.Contains("CriOS", StringComparison.Ordinal) || ua.Contains("Chrome/", StringComparison.Ordinal) => "Chrome",
            _ when ua.Contains("Safari/", StringComparison.Ordinal) => "Safari",
            _ => "A browser",
        };
        string os = ua switch
        {
            _ when ua.Contains("Android", StringComparison.Ordinal) => "Android",
            _ when ua.Contains("iPhone", StringComparison.Ordinal) => "iPhone",
            _ when ua.Contains("iPad", StringComparison.Ordinal) => "iPad",
            _ when ua.Contains("Windows", StringComparison.Ordinal) => "Windows",
            _ when ua.Contains("CrOS", StringComparison.Ordinal) => "ChromeOS",
            _ when ua.Contains("Mac OS X", StringComparison.Ordinal) || ua.Contains("Macintosh", StringComparison.Ordinal) => "Mac",
            _ when ua.Contains("Linux", StringComparison.Ordinal) => "Linux",
            _ => "an unknown system",
        };
        return $"{browser} on {os}";
    }
}
