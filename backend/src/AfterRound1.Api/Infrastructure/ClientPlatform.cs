namespace AfterRound1.Api.Infrastructure;

/// <summary>
/// Which app a request came from, for the web vs mobile analytics: <c>web</c>, <c>android</c>, <c>ios</c>, <c>lagoslife</c> or <c>unknown</c>.
/// Lagos Life is decided by the account (players who came in from Lagos Life only ever play inside its frame), see <see cref="For"/>. The clients
/// say so in the <c>X-Client-Platform</c> header (hub connections: the <c>client</c> query parameter, since browsers can't set headers on a
/// WebSocket). Builds from before the header are told apart by their user agent: the Android app's HTTP stack is OkHttp, browsers are Mozilla.
/// </summary>
public static class ClientPlatform
{
    public const string Header = "X-Client-Platform";
    public const string Web = "web";
    public const string Android = "android";
    public const string Ios = "ios";
    public const string LagosLife = "lagoslife";
    public const string Unknown = "unknown";

    public static string From(HttpContext? http)
    {
        if (http is null)
        {
            return Unknown;
        }

        var said = Normalize(http.Request.Headers[Header].ToString()) ?? Normalize(http.Request.Query["client"].ToString());
        if (said is not null)
        {
            return said;
        }

        var ua = http.Request.Headers.UserAgent.ToString();
        if (ua.Contains("okhttp", StringComparison.OrdinalIgnoreCase) || ua.Contains("Dalvik", StringComparison.OrdinalIgnoreCase))
        {
            return Android;
        }

        if (ua.Contains("CFNetwork", StringComparison.OrdinalIgnoreCase) || ua.Contains("Darwin", StringComparison.OrdinalIgnoreCase))
        {
            return Ios;
        }

        return ua.Contains("Mozilla", StringComparison.OrdinalIgnoreCase) ? Web : Unknown;
    }

    private static string? Normalize(string? value) => value?.Trim().ToLowerInvariant() switch
    {
        "web" => Web,
        "android" => Android,
        "ios" => Ios,
        "lagoslife" => LagosLife,
        _ => null,
    };

    public static bool IsMobile(string platform) => platform is Android or Ios;

    /// <summary>The platform for a signed-in player: <see cref="LagosLife"/> for Lagos Life accounts, otherwise what the request says.</summary>
    public static string For(HttpContext? http, string playerId) =>
        http?.RequestServices.GetService(typeof(InMemoryStore)) is InMemoryStore store && store.Players.TryGetValue(playerId, out var p) && p.IsVatar
            ? LagosLife
            : From(http);
}
