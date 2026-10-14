namespace AfterRound1.Api.Auth;

/// <summary>
/// The web app's refresh token as an HttpOnly cookie, so no script on the page (an injected one, an ad, a partner SDK) can read it.
/// <list type="bullet">
/// <item>Only when the web app asks with <c>X-Session-Cookie: 1</c>. That custom header also makes every cookie-based call a CORS
/// preflight, which only the game's own origins pass, so another site can't refresh or sign out with the player's cookie.</item>
/// <item>Scoped to the auth endpoints, <c>Secure</c>, <c>SameSite=None</c> (the API is on another site than the web app) and
/// <c>Partitioned</c> (kept per top-level site where browsers support it).</item>
/// <item>The sign-in response still carries the token once: the web app checks the cookie came back (<c>/auth/cookie-check</c>) and
/// otherwise keeps using the token itself, so a browser that blocks the cookie still works. Refreshes made with the cookie answer
/// with <see cref="Placeholder"/> instead of the token.</item>
/// </list>
/// </summary>
public static class RefreshCookie
{
    public const string Name = "ar1_rt";
    public const string OptInHeader = "X-Session-Cookie";

    /// <summary>What the web app stores (and sends) in place of a refresh token it keeps in the cookie.</summary>
    public const string Placeholder = "cookie";

    private const string UsedKey = "ar1-refresh-cookie-used";

    public static bool Wanted(HttpContext http) => http.Request.Headers[OptInHeader] == "1";

    /// <summary>The refresh token to use: the one in the body, or (opted in, with the placeholder or none) the cookie.</summary>
    public static string? Resolve(HttpContext http, string? fromBody)
    {
        if (!string.IsNullOrEmpty(fromBody) && fromBody != Placeholder)
        {
            return fromBody;
        }

        if (Wanted(http) && http.Request.Cookies.TryGetValue(Name, out var v) && !string.IsNullOrEmpty(v))
        {
            http.Items[UsedKey] = true;
            return v;
        }

        return null;
    }

    /// <summary>Puts a newly issued refresh token in the cookie (when asked) and says what the response body should carry.</summary>
    public static string Issue(HttpContext http, string refreshToken, DateTimeOffset expiresAt)
    {
        if (!Wanted(http))
        {
            return refreshToken;
        }

        http.Response.Cookies.Append(Name, refreshToken, Options(expiresAt));
        return http.Items.ContainsKey(UsedKey) ? Placeholder : refreshToken;
    }

    public static void Clear(HttpContext http)
    {
        if (Wanted(http))
        {
            http.Response.Cookies.Delete(Name, Options(null));
        }
    }

    /// <summary>Whether the cookie arrived holding exactly this token (the web app's check before it stops storing the token).</summary>
    public static bool Holds(HttpContext http, string? token) =>
        Wanted(http) && !string.IsNullOrEmpty(token) && http.Request.Cookies.TryGetValue(Name, out var v) && v == token;

    private static CookieOptions Options(DateTimeOffset? expires)
    {
        var o = new CookieOptions
        {
            HttpOnly = true,
            Secure = true,
            SameSite = SameSiteMode.None,
            Path = "/api/v1/auth",
            Expires = expires,
            IsEssential = true,
        };
        o.Extensions.Add("Partitioned");
        return o;
    }
}
