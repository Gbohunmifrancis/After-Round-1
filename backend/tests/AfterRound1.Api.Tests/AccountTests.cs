using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Game;

namespace AfterRound1.Api.Tests;

public sealed class AccountFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Admin:Emails:0"] = "promoted@test.local",
    };
}

public class AccountTests : IClassFixture<AccountFactory>
{
    private readonly AccountFactory _factory;

    public AccountTests(AccountFactory factory)
    {
        _factory = factory;
    }

    private static string Unique(string prefix) => $"{prefix}_{Guid.NewGuid():N}"[..14];

    private static async Task<string?> Code(HttpResponseMessage r) => r.IsSuccessStatusCode ? null : await TestAuth.CodeOf(r);

    private HttpClient Bearer(string token)
    {
        var c = _factory.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return c;
    }

    [Fact]
    public async Task Register_then_login_with_email_returns_the_same_account()
    {
        var client = _factory.CreateClient();
        var username = Unique("kechi");
        var reg = await client.PostAsJsonAsync("/api/v1/auth/register", new { email = $"{username}@Example.com", password = "sharp-fingers", username, displayName = "Kechi", avatarId = "avatar-3", acceptTerms = true });
        Assert.Equal(HttpStatusCode.OK, reg.StatusCode);
        var regBody = await reg.Content.ReadFromJsonAsync<JsonElement>();
        var id = regBody.GetProperty("player").GetProperty("id").GetString();
        Assert.Equal(username, regBody.GetProperty("player").GetProperty("username").GetString());
        Assert.Equal("avatar-3", regBody.GetProperty("player").GetProperty("avatarId").GetString());
        Assert.Equal("player", regBody.GetProperty("account").GetProperty("role").GetString());
        Assert.False(string.IsNullOrEmpty(regBody.GetProperty("accessToken").GetString()));
        Assert.False(string.IsNullOrEmpty(regBody.GetProperty("refreshToken").GetString()));
        Assert.Equal(300, regBody.GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64());

        // Email is case-insensitive; the access token carries sub, email, username and role.
        var login = await client.PostAsJsonAsync("/api/v1/auth/login", new { email = $"  {username.ToUpperInvariant()}@EXAMPLE.COM ", password = "sharp-fingers" });
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
        var loginBody = await login.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(id, loginBody.GetProperty("player").GetProperty("id").GetString());
        var jwt = new Microsoft.IdentityModel.JsonWebTokens.JsonWebToken(loginBody.GetProperty("accessToken").GetString());
        Assert.Equal(id, jwt.Subject);
        Assert.Equal(username, jwt.GetClaim("username").Value);
        Assert.Equal("player", jwt.GetClaim("role").Value);
        Assert.Equal($"{username}@Example.com", jwt.GetClaim("email").Value);
        Assert.Equal("HS256", jwt.Alg);
        Assert.InRange((jwt.ValidTo - DateTime.UtcNow).TotalMinutes, 25, 31);

        var me = await Bearer(loginBody.GetProperty("accessToken").GetString()!).GetFromJsonAsync<JsonElement>("/api/v1/me");
        Assert.Equal($"{username}@Example.com", me.GetProperty("account").GetProperty("email").GetString());

        var bad = await client.PostAsJsonAsync("/api/v1/auth/login", new { email = $"{username}@example.com", password = "wrong-password" });
        Assert.Equal(HttpStatusCode.Unauthorized, bad.StatusCode);
        Assert.Equal("INVALID_CREDENTIALS", await TestAuth.CodeOf(bad));
        var unknown = await client.PostAsJsonAsync("/api/v1/auth/login", new { email = "nobody@example.com", password = "wrong-password" });
        Assert.Equal("INVALID_CREDENTIALS", await TestAuth.CodeOf(unknown));
    }

    [Fact]
    public async Task Register_validates_input_and_rejects_duplicates()
    {
        var client = _factory.CreateClient();
        var username = Unique("tunde");
        var email = $"{username}@test.local";
        Task<string?> Reg(object body) => client.PostAsJsonAsync("/api/v1/auth/register", body).ContinueWith(t => Code(t.Result)).Unwrap();

        Assert.Equal("INVALID_USERNAME", await Reg(new { email, username = "a!", password = "longenough", acceptTerms = true }));
        Assert.Equal("WEAK_PASSWORD", await Reg(new { email, username, password = "short", acceptTerms = true }));
        Assert.Equal("PASSWORD_TOO_COMMON", await Reg(new { email, username, password = "password123", acceptTerms = true }));
        Assert.Equal("PASSWORD_TOO_COMMON", await Reg(new { email, username, password = "Qwertyuiop", acceptTerms = true }));
        Assert.Equal("INVALID_EMAIL", await Reg(new { email = "nope", username, password = "longenough", acceptTerms = true }));
        Assert.Equal("INVALID_EMAIL", await Reg(new { email = "a@b", username, password = "longenough", acceptTerms = true }));
        Assert.Equal("INVALID_EMAIL", await Reg(new { username, password = "longenough", acceptTerms = true }));
        Assert.Equal("TERMS_REQUIRED", await Reg(new { email, username, password = "longenough", acceptTerms = false }));
        Assert.Null(await Reg(new { email, username, password = "longenough", acceptTerms = true }));
        Assert.Equal("USERNAME_TAKEN", await Reg(new { email = $"other{email}", username, password = "longenough", acceptTerms = true }));
        Assert.Equal("EMAIL_TAKEN", await Reg(new { email = email.ToUpperInvariant(), username = Unique("tundex"), password = "longenough", acceptTerms = true }));
        Assert.Equal("USERNAME_RESERVED", await Reg(new { email = $"x{email}", username = "admin", password = "longenough", acceptTerms = true }));
        Assert.Equal("DISPLAY_NAME_RESERVED", await Reg(new { email = $"y{email}", username = Unique("tundey"), displayName = "After Round 1 Supp0rt", password = "longenough", acceptTerms = true }));
        Assert.True(AfterRound1.Api.Content.UsernamePolicy.IsStaffLike("ADM1N"));
        Assert.False(AfterRound1.Api.Content.UsernamePolicy.IsStaffLike("Tunde Bakare"));

        var avail = await client.GetFromJsonAsync<JsonElement>($"/api/v1/auth/username-available?username={username}");
        Assert.False(avail.GetProperty("available").GetBoolean());
    }

    [Fact]
    public async Task Every_api_needs_a_token_and_only_auth_endpoints_hand_one_out()
    {
        var anonymous = _factory.CreateClient();
        // Guest play is the one anonymous way in, and it hands out a (guest) token like sign-in does (GuestTests covers the rest).
        var guest = await anonymous.PostAsJsonAsync("/api/v1/auth/guest", new { displayName = "Guesty" });
        Assert.Equal(HttpStatusCode.OK, guest.StatusCode);
        Assert.False(string.IsNullOrEmpty((await guest.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("accessToken").GetString()));
        foreach (var path in new[] { "/api/v1/me", "/api/v1/leaderboards", "/api/v1/shop/catalog", "/api/v1/rooms", "/api/v1/players/directory", "/api/v1/me/matches" })
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync(path)).StatusCode);
        }

        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.PostAsJsonAsync("/api/v1/matches/computer", new { })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Bearer("not-a-jwt").GetAsync("/api/v1/me")).StatusCode);

        // Public reads stay public.
        Assert.Equal(HttpStatusCode.OK, (await anonymous.GetAsync("/health")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await anonymous.GetAsync("/api/v1/content/characters")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await anonymous.GetAsync("/api/v1/usernames/check?username=someone_new")).StatusCode);
    }

    [Fact]
    public async Task Refresh_rotates_and_reusing_an_old_token_revokes_the_family()
    {
        var (_, session) = await _factory.RegisterAsync("Rotator");
        var first = session.GetProperty("refreshToken").GetString()!;
        var anonymous = _factory.CreateClient();

        var r1 = await anonymous.PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = first });
        Assert.Equal(HttpStatusCode.OK, r1.StatusCode);
        var s1 = await r1.Content.ReadFromJsonAsync<JsonElement>();
        var second = s1.GetProperty("refreshToken").GetString()!;
        Assert.NotEqual(first, second);
        Assert.Equal(HttpStatusCode.OK, (await Bearer(s1.GetProperty("accessToken").GetString()!).GetAsync("/api/v1/me")).StatusCode);

        var r2 = await anonymous.PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = second });
        Assert.Equal(HttpStatusCode.OK, r2.StatusCode);
        var third = (await r2.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("refreshToken").GetString()!;

        // Someone replays the first (already used) token: theft. The whole family dies, including the newest token.
        var reuse = await anonymous.PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = first });
        Assert.Equal(HttpStatusCode.Unauthorized, reuse.StatusCode);
        Assert.Equal("REFRESH_TOKEN_REUSED", await TestAuth.CodeOf(reuse));
        var afterTheft = await anonymous.PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = third });
        Assert.Equal(HttpStatusCode.Unauthorized, afterTheft.StatusCode);

        var junk = await anonymous.PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = "not-a-real-token" });
        Assert.Equal("REFRESH_TOKEN_INVALID", await TestAuth.CodeOf(junk));
    }

    [Fact]
    public async Task The_web_app_can_keep_its_refresh_token_in_an_http_only_cookie()
    {
        var username = Unique("cookie");
        await _factory.RegisterAsync("Cookie Keeper", username);
        // Cookies by hand: the test server is plain http, where a client wouldn't send a Secure cookie back.
        var web = _factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = false });
        HttpRequestMessage Post(string path, object? body, string? cookie, bool optIn = true)
        {
            var m = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(body ?? new { }) };
            if (optIn) m.Headers.Add("X-Session-Cookie", "1");
            if (cookie is not null) m.Headers.Add("Cookie", cookie);
            return m;
        }

        static string CookieFrom(HttpResponseMessage res)
        {
            var set = res.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith("ar1_rt=", StringComparison.Ordinal));
            Assert.Contains("httponly", set, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("secure", set, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("samesite=none", set, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("partitioned", set, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("path=/api/v1/auth", set, StringComparison.OrdinalIgnoreCase);
            return set.Split(';')[0];
        }

        // Signing in with the opt-in sets the cookie and still hands over the token once, for the check.
        var login = await web.SendAsync(Post("/api/v1/auth/login", new { email = $"{username}@test.local", password = AppFactory.Password }, null));
        login.EnsureSuccessStatusCode();
        var cookie = CookieFrom(login);
        var token = (await login.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("refreshToken").GetString();
        Assert.Equal($"ar1_rt={token}", cookie);
        Assert.True((await (await web.SendAsync(Post("/api/v1/auth/cookie-check", new { refreshToken = token }, cookie))).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("ok").GetBoolean());
        Assert.False((await (await web.SendAsync(Post("/api/v1/auth/cookie-check", new { refreshToken = token }, null))).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("ok").GetBoolean());

        // Without the opt-in header the cookie is ignored (another site can't use it); with it, a refresh needs no token at all and the
        // rotated token only goes into the cookie.
        Assert.False((await web.SendAsync(Post("/api/v1/auth/refresh", new { }, cookie, optIn: false))).IsSuccessStatusCode);
        var refreshed = await web.SendAsync(Post("/api/v1/auth/refresh", new { refreshToken = "cookie" }, cookie));
        refreshed.EnsureSuccessStatusCode();
        Assert.Equal("cookie", (await refreshed.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("refreshToken").GetString());
        var next = CookieFrom(refreshed);
        Assert.NotEqual(cookie, next);

        // Signing out ends that session and clears the cookie.
        var bye = await web.SendAsync(Post("/api/v1/auth/logout", new { }, next));
        Assert.Equal(HttpStatusCode.NoContent, bye.StatusCode);
        Assert.Contains(bye.Headers.GetValues("Set-Cookie"), c => c.StartsWith("ar1_rt=;", StringComparison.Ordinal));
        Assert.False((await web.SendAsync(Post("/api/v1/auth/refresh", new { }, next))).IsSuccessStatusCode);
    }

    [Fact]
    public async Task A_refresh_whose_reply_was_lost_can_be_retried_once()
    {
        var (_, session) = await _factory.RegisterAsync("Flaky Network");
        var anonymous = _factory.CreateClient();
        var token = session.GetProperty("refreshToken").GetString()!;

        // The server rotated the token, but the reply never reached the phone, so it retries with the same token: still signed in.
        Assert.Equal(HttpStatusCode.OK, (await anonymous.PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = token })).StatusCode);
        var retry = await anonymous.PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = token });
        Assert.Equal(HttpStatusCode.OK, retry.StatusCode);
        var kept = (await retry.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("refreshToken").GetString()!;
        var next = await anonymous.PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = kept });
        Assert.Equal(HttpStatusCode.OK, next.StatusCode);

        // Once the newer token has been used, the old one is a replay again: the family is signed out.
        var replay = await anonymous.PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = token });
        Assert.Equal("REFRESH_TOKEN_REUSED", await TestAuth.CodeOf(replay));
    }

    [Fact]
    public async Task Logout_revokes_the_session_family_only()
    {
        var username = Unique("leaver");
        var (client, session) = await _factory.RegisterAsync("Leaver", username);
        var other = await _factory.LoginAsync($"{username}@test.local", AppFactory.Password);

        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsJsonAsync("/api/v1/auth/logout", new { refreshToken = session.GetProperty("refreshToken").GetString() })).StatusCode);
        var anonymous = _factory.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = session.GetProperty("refreshToken").GetString() })).StatusCode);
        // The other device's session keeps working.
        Assert.Equal(HttpStatusCode.OK, (await anonymous.PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = other.GetProperty("refreshToken").GetString() })).StatusCode);
        // Signing out works with just the refresh token (an expired access token can't strand a session), and says nothing about tokens it doesn't know.
        Assert.Equal(HttpStatusCode.NoContent, (await anonymous.PostAsJsonAsync("/api/v1/auth/logout", new { refreshToken = "x" })).StatusCode);
    }

    [Fact]
    public async Task Wrong_passwords_slow_sign_in_down_instead_of_locking_the_account()
    {
        var username = Unique("locked");
        var email = $"{username}@test.local";
        await _factory.RegisterAsync("Locked Out", username);
        var client = _factory.CreateClient();
        for (var i = 1; i <= 2; i++)
        {
            var wrong = await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = $"wrong-{i}-password" });
            Assert.Equal("INVALID_CREDENTIALS", await TestAuth.CodeOf(wrong));
        }

        // The third failure starts the backoff: the answer says how long to wait, and trying sooner is refused (even the right password).
        var third = await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = "wrong-3-password" });
        Assert.Equal(HttpStatusCode.Unauthorized, third.StatusCode);
        Assert.Equal(1, (await third.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("retryAfterSeconds").GetInt32());
        var tooSoon = await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password });
        Assert.Equal(HttpStatusCode.TooManyRequests, tooSoon.StatusCode);
        Assert.Equal("LOGIN_BACKOFF", await TestAuth.CodeOf(tooSoon));
        Assert.NotNull(tooSoon.Headers.RetryAfter);

        // A successful sign-in resets the counter (another account is unaffected).
        await Task.Delay(1100);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password })).StatusCode);
        for (var i = 0; i < 2; i++)
        {
            Assert.Equal("INVALID_CREDENTIALS", await TestAuth.CodeOf(await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = "nope-nope-nope" })));
        }
    }

    [Fact]
    public async Task Bootstrap_admin_signs_in_like_everyone_and_admin_emails_are_promoted()
    {
        var admin = await _factory.LoginAsync(AppFactory.AdminEmail, AppFactory.AdminPassword);
        Assert.Equal("admin", admin.GetProperty("account").GetProperty("role").GetString());
        Assert.Equal("admin", admin.GetProperty("player").GetProperty("username").GetString());
        var who = await Bearer(admin.GetProperty("accessToken").GetString()!).GetFromJsonAsync<JsonElement>("/api/v1/admin/whoami");
        Assert.Equal("@admin", who.GetProperty("actor").GetString());

        // A listed admin address is not admin on sign-up (anyone can type an address); it is once its owner proves it.
        var (_, signedUp) = await _factory.RegisterAsync("Promoted", "promoted", "promoted@test.local");
        Assert.Equal("player", signedUp.GetProperty("account").GetProperty("role").GetString());
        Assert.Equal(HttpStatusCode.Forbidden, (await Bearer(signedUp.GetProperty("accessToken").GetString()!).GetAsync("/api/v1/admin/flags")).StatusCode);
        _factory.ProveEmail(signedUp.GetProperty("player").GetProperty("id").GetString()!);
        var promoted = await _factory.LoginAsync("promoted@test.local", AppFactory.Password);
        Assert.Equal("admin", promoted.GetProperty("account").GetProperty("role").GetString());
        Assert.Equal(HttpStatusCode.OK, (await Bearer(promoted.GetProperty("accessToken").GetString()!).GetAsync("/api/v1/admin/flags")).StatusCode);
    }

    [Fact]
    public async Task Admins_promote_and_demote_players_but_not_themselves()
    {
        var admin = await _factory.AdminAsync();
        var adminId = (await admin.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("player").GetProperty("id").GetString()!;
        var (player, playerId) = await _factory.PlayerAsync("Rising Star");

        // Only an account with a proven email can be an admin.
        Assert.Equal("EMAIL_NOT_VERIFIED", await TestAuth.CodeOf(await admin.PostAsJsonAsync($"/api/v1/admin/players/{playerId}/role", new { role = "admin", reason = "Too soon" })));
        _factory.ProveEmail(playerId);
        var promote = await admin.PostAsJsonAsync($"/api/v1/admin/players/{playerId}/role", new { role = "admin", reason = "Helps run tournaments" });
        promote.EnsureSuccessStatusCode();
        var list = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/players?role=admin");
        Assert.Contains(list.GetProperty("players").EnumerateArray(), p => p.GetProperty("player").GetProperty("playerId").GetString() == playerId && p.GetProperty("role").GetString() == "admin");

        // The role is read from the account, so the old token (role=player) is upgraded only after signing in again...
        var email = (await player.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("account").GetProperty("email").GetString()!;
        var playerSession = await _factory.LoginAsync(email, AppFactory.Password);
        var asAdmin = Bearer(playerSession.GetProperty("accessToken").GetString()!);
        Assert.Equal(HttpStatusCode.OK, (await asAdmin.GetAsync("/api/v1/admin/players")).StatusCode);

        // ...while a demotion takes effect at once, even on a token that still says admin.
        Assert.Equal("CANNOT_DEMOTE_SELF", await TestAuth.CodeOf(await admin.PostAsJsonAsync($"/api/v1/admin/players/{adminId}/role", new { role = "player" })));
        (await admin.PostAsJsonAsync($"/api/v1/admin/players/{playerId}/role", new { role = "player" })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Forbidden, (await asAdmin.GetAsync("/api/v1/admin/players")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = playerSession.GetProperty("refreshToken").GetString() })).StatusCode);
        Assert.Equal("INVALID_ROLE", await TestAuth.CodeOf(await admin.PostAsJsonAsync($"/api/v1/admin/players/{playerId}/role", new { role = "superuser" })));

        var audit = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/audit");
        Assert.Contains(audit.EnumerateArray(), a => a.GetProperty("action").GetString() == "player.promote" && a.GetProperty("target").GetString() == playerId && a.GetProperty("actor").GetString() == "@admin");
        Assert.Contains(audit.EnumerateArray(), a => a.GetProperty("action").GetString() == "player.demote" && a.GetProperty("target").GetString() == playerId);
    }

    [Fact]
    public async Task Progress_is_the_same_after_signing_in_again()
    {
        var username = Unique("keeper");
        var (client, _) = await _factory.RegisterAsync("Keeper", username);
        (await client.PostAsync("/api/v1/rewards/daily/claim", null)).EnsureSuccessStatusCode();
        var again = await _factory.LoginAsync($"{username}@test.local", AppFactory.Password);
        Assert.Equal(320, again.GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64());
    }

    [Fact]
    public async Task Daily_reward_can_be_claimed_once_per_day()
    {
        var (client, _) = await _factory.PlayerAsync("Daily");

        var status = await client.GetFromJsonAsync<JsonElement>("/api/v1/rewards/daily");
        Assert.True(status.GetProperty("canClaim").GetBoolean());
        Assert.Equal(7, status.GetProperty("track").GetArrayLength());

        var claim = await (await client.PostAsync("/api/v1/rewards/daily/claim", null)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(20, claim.GetProperty("coins").GetInt64());
        Assert.Equal(1, claim.GetProperty("streak").GetInt32());
        Assert.False(claim.GetProperty("status").GetProperty("canClaim").GetBoolean());
        Assert.True(claim.GetProperty("status").GetProperty("track")[0].GetProperty("claimed").GetBoolean());

        var again = await client.PostAsync("/api/v1/rewards/daily/claim", null);
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
    }

    [Theory]
    [InlineData(0, 1, 0, 100)]
    [InlineData(99, 1, 99, 100)]
    [InlineData(100, 2, 0, 200)]
    [InlineData(310, 3, 10, 300)]
    public void Level_curve(long xp, int level, long into, long forNext)
    {
        var p = Progression.For(xp);
        Assert.Equal(level, p.Level);
        Assert.Equal(into, p.XpIntoLevel);
        Assert.Equal(forNext, p.XpForNextLevel);
    }
}
