using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using AfterRound1.Api.Email;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Moderation;
using AfterRound1.Api.Persistence;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

/// <summary>Records every email instead of sending it; can be told to fail.</summary>
public sealed class CapturingEmailTransport : IEmailTransport
{
    public ConcurrentQueue<OutgoingEmail> Sent { get; } = new();

    /// <summary>When set, every send throws this (transient unless it is a PermanentEmailException).</summary>
    public Func<Exception>? Fail { get; set; }

    public string Name => "capture";

    public Task<string?> SendAsync(OutgoingEmail email, CancellationToken ct)
    {
        if (Fail is { } fail)
        {
            throw fail();
        }

        Sent.Enqueue(email);
        return Task.FromResult<string?>($"cap-{email.Id}");
    }
}

/// <summary>Tests set the client address with X-Test-Ip (the test server has none).</summary>
internal sealed class TestAddressFilter : IStartupFilter
{
    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
    {
        app.Use((ctx, nxt) =>
        {
            if (ctx.Request.Headers.TryGetValue("X-Test-Ip", out var ip) && IPAddress.TryParse(ip.ToString(), out var address))
            {
                ctx.Connection.RemoteIpAddress = address;
            }

            return nxt(ctx);
        });
        next(app);
    };
}

public sealed class AccountSecurityFactory : AppFactory
{
    public CapturingEmailTransport Transport { get; } = new();

    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Accounts:RequireVerifiedForPurchases"] = "true",
        ["Email:WorkerEnabled"] = "false",
        ["Email:MaxAttempts"] = "3",
        ["Email:MaxPerSecond"] = "1000",
        ["Email:WebOrigin"] = "https://play.test",
        ["Email:ApiOrigin"] = "https://api.test",
        ["AccountGuard:MaxAccountsPerDevice"] = "1",
        ["AccountGuard:MaxAccountsPerIpPerDay"] = "3",
        ["AccountGuard:MaxAccountsPerFingerprintPerNetworkPerDay"] = "2",
    };

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(s =>
        {
            s.AddSingleton<IEmailTransport>(Transport);
            s.AddSingleton<IStartupFilter, TestAddressFilter>();
        });
    }
}

public class AccountSecurityTests : IClassFixture<AccountSecurityFactory>
{
    private readonly AccountSecurityFactory _f;

    public AccountSecurityTests(AccountSecurityFactory factory)
    {
        _f = factory;
    }

    private static string Unique(string prefix) => $"{prefix}_{Guid.NewGuid():N}"[..14];

    private static string Device() => "dev_" + Guid.NewGuid().ToString("N");

    private EmailOutbox Outbox => _f.Services.GetRequiredService<EmailOutbox>();

    private async Task<List<OutgoingEmail>> Deliver()
    {
        var before = _f.Transport.Sent.Count;
        await Outbox.ProcessDueAsync();
        return _f.Transport.Sent.Skip(before).ToList();
    }

    private async Task<OutgoingEmail> LastTo(string email)
    {
        await Outbox.ProcessDueAsync();
        return _f.Transport.Sent.Last(e => string.Equals(e.To, email, StringComparison.OrdinalIgnoreCase));
    }

    private static string CodeIn(OutgoingEmail e) => Regex.Match(e.Text, @"Your code: (\d{6})").Groups[1].Value;

    private HttpClient Client(string? ip = null, string? device = null, string? fingerprint = null, string? token = null)
    {
        var c = _f.CreateClient();
        if (ip is not null) c.DefaultRequestHeaders.Add("X-Test-Ip", ip);
        if (device is not null) c.DefaultRequestHeaders.Add("X-Device-Id", device);
        if (fingerprint is not null) c.DefaultRequestHeaders.Add("X-Device-Fp", fingerprint);
        if (token is not null) c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return c;
    }

    private static async Task<JsonElement> Body(HttpResponseMessage r) => await r.Content.ReadFromJsonAsync<JsonElement>();

    private async Task<(HttpClient Client, JsonElement Session, string Email)> SignUp(HttpClient? via = null, string? name = null)
    {
        var username = Unique(name ?? "acct");
        var email = $"{username}@test.local";
        var client = via ?? _f.CreateClient();
        var res = await client.PostAsJsonAsync("/api/v1/auth/register", new { email, password = AppFactory.Password, username, displayName = name ?? "Tester", acceptTerms = true });
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        var session = await Body(res);
        var authed = Client(token: session.GetProperty("accessToken").GetString());
        return (authed, session, email);
    }

    [Fact]
    public async Task Sign_up_sends_the_branded_welcome_with_a_code_and_verifying_unlocks_purchases()
    {
        var (client, session, email) = await SignUp(name: "Welcome");
        Assert.False(session.GetProperty("account").GetProperty("emailVerified").GetBoolean());

        var welcome = await LastTo(email);
        Assert.StartsWith("Welcome to After Round 1", welcome.Subject);
        var code = CodeIn(welcome);
        Assert.Matches(@"^\d{6}$", code);
        Assert.Contains(code, welcome.Html);
        Assert.Contains("https://play.test/email/logo.png", welcome.Html);
        Assert.Contains("#f6c744", welcome.Html);
        Assert.Contains("<table role=\"presentation\"", welcome.Html);
        Assert.DoesNotContain("List-Unsubscribe", welcome.Headers.Keys);

        // The code is never kept: only its hash, and the sent body is wiped.
        var rows = _f.Services.GetRequiredService<Db>().Read(ctx => ctx.EmailOutbox.AsNoTracking().Where(r => r.ToEmail == email).ToList());
        Assert.All(rows, r => Assert.DoesNotContain(code, r.Subject + r.Html + r.Text));
        Assert.Equal("Code •••••• inside", EmailOutbox.MaskCodes("Code 123456 inside"));
        Assert.Contains(rows, r => r.Status == EmailStatus.Sent && r.Html == EmailOutbox.Redacted);
        Assert.DoesNotContain(code, string.Join(",", _f.Services.GetRequiredService<Db>().Read(ctx => ctx.OneTimeCodes.AsNoTracking().Select(c => c.CodeHash).ToList())));

        // Unverified: plays, but can't buy coins or premium names.
        var order = await client.PostAsJsonAsync("/api/v1/orders", new { productId = "coins-small" });
        Assert.Equal(HttpStatusCode.Forbidden, order.StatusCode);
        Assert.Equal("EMAIL_NOT_VERIFIED", await TestAuth.CodeOf(order));
        Assert.Equal("EMAIL_NOT_VERIFIED", await TestAuth.CodeOf(await client.PostAsJsonAsync("/api/v1/usernames/premium", new { username = "jollof" })));

        var wrong = await client.PostAsJsonAsync("/api/v1/auth/verify-email", new { code = code == "000000" ? "111111" : "000000" });
        var wrongBody = await Body(wrong);
        Assert.Equal("INVALID_CODE", wrongBody.GetProperty("code").GetString());
        Assert.Equal(4, wrongBody.GetProperty("attemptsLeft").GetInt32());

        var ok = await client.PostAsJsonAsync("/api/v1/auth/verify-email", new { code });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.True((await Body(ok)).GetProperty("account").GetProperty("emailVerified").GetBoolean());
        Assert.NotEqual("EMAIL_NOT_VERIFIED", await TestAuth.CodeOf(await client.PostAsJsonAsync("/api/v1/orders", new { productId = "coins-small" })));
        // A used code can't be used twice.
        Assert.Equal("ALREADY_VERIFIED", await TestAuth.CodeOf(await client.PostAsync("/api/v1/auth/verify-email/send", null)));
    }

    [Fact]
    public async Task Codes_expire_are_single_use_lock_after_five_tries_and_resends_back_off()
    {
        var (client, _, email) = await SignUp(name: "Codes");
        var first = CodeIn(await LastTo(email));

        // Resending straight after the welcome is refused for ~30 s.
        var soon = await client.PostAsync("/api/v1/auth/verify-email/send", null);
        Assert.Equal(HttpStatusCode.TooManyRequests, soon.StatusCode);
        var soonBody = await Body(soon);
        Assert.Equal("CODE_COOLDOWN", soonBody.GetProperty("code").GetString());
        Assert.InRange(soonBody.GetProperty("retryAfterSeconds").GetInt32(), 25, 30);

        var db = _f.Services.GetRequiredService<Db>();
        void Rewind(int seconds) => db.Tx(ctx => ctx.Database.ExecuteSql($"UPDATE auth_throttles SET last_at = last_at - make_interval(secs => {seconds})"));

        Rewind(31);
        var resend = await client.PostAsync("/api/v1/auth/verify-email/send", null);
        Assert.Equal(HttpStatusCode.OK, resend.StatusCode);
        Assert.Equal(60, (await Body(resend)).GetProperty("resendAfterSeconds").GetInt32());
        var second = CodeIn(await LastTo(email));
        Assert.InRange((await Body(await client.PostAsync("/api/v1/auth/verify-email/send", null))).GetProperty("retryAfterSeconds").GetInt32(), 55, 60);

        // The older code stopped working when the new one was sent (that try counts against the new code).
        var tries = 0;
        if (first != second)
        {
            Assert.Equal("INVALID_CODE", await TestAuth.CodeOf(await client.PostAsJsonAsync("/api/v1/auth/verify-email", new { code = first })));
            tries++;
        }

        // Five wrong tries invalidate the code, even the right one afterwards.
        var bad = second == "123456" ? "654321" : "123456";
        for (var i = tries; i < 4; i++)
        {
            Assert.Equal("INVALID_CODE", await TestAuth.CodeOf(await client.PostAsJsonAsync("/api/v1/auth/verify-email", new { code = bad })));
        }

        Assert.Equal("CODE_ATTEMPTS", await TestAuth.CodeOf(await client.PostAsJsonAsync("/api/v1/auth/verify-email", new { code = bad })));
        Assert.Equal("INVALID_CODE", await TestAuth.CodeOf(await client.PostAsJsonAsync("/api/v1/auth/verify-email", new { code = second })));

        // An expired code is refused.
        Rewind(120);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/api/v1/auth/verify-email/send", null)).StatusCode);
        var third = CodeIn(await LastTo(email));
        db.Tx(ctx => ctx.Database.ExecuteSqlRaw("UPDATE one_time_codes SET expires_at = now() - interval '1 minute' WHERE consumed_at IS NULL AND invalidated_at IS NULL"));
        Assert.Equal("CODE_EXPIRED", await TestAuth.CodeOf(await client.PostAsJsonAsync("/api/v1/auth/verify-email", new { code = third })));
    }

    [Fact]
    public async Task Forgot_password_never_reveals_accounts_and_reset_signs_every_session_out()
    {
        var (_, session, email) = await SignUp(name: "Forgetful");
        await Deliver();
        var anon = Client(ip: "10.20.30.40");

        var known = await anon.PostAsJsonAsync("/api/v1/auth/password/forgot", new { email });
        var unknown = await anon.PostAsJsonAsync("/api/v1/auth/password/forgot", new { email = $"nobody_{Guid.NewGuid():N}@test.local" });
        Assert.Equal(HttpStatusCode.OK, known.StatusCode);
        Assert.Equal(HttpStatusCode.OK, unknown.StatusCode);
        Assert.Equal(await known.Content.ReadAsStringAsync(), await unknown.Content.ReadAsStringAsync());

        var sent = await Deliver();
        var reset = Assert.Single(sent);
        Assert.Equal(email, reset.To);
        Assert.Equal("Reset your After Round 1 password", reset.Subject);
        var code = CodeIn(reset);

        // Unknown email, wrong code, weak password: no hint about which emails exist.
        Assert.Equal("INVALID_CODE", await TestAuth.CodeOf(await anon.PostAsJsonAsync("/api/v1/auth/password/reset", new { email = "ghost@test.local", code, newPassword = "brand-new-pass" })));
        Assert.Equal("INVALID_CODE", await TestAuth.CodeOf(await anon.PostAsJsonAsync("/api/v1/auth/password/reset", new { email, code = code == "000000" ? "999999" : "000000", newPassword = "brand-new-pass" })));
        // A wrong code says the same thing for a registered email and an unknown one (no attempts count to tell them apart).
        async Task<JsonElement> Wrong(string who) => await Body(await anon.PostAsJsonAsync("/api/v1/auth/password/reset", new { email = who, code = "1", newPassword = "brand-new-pass" }));
        var knownWrong = await Wrong(email);
        var unknownWrong = await Wrong("ghost@test.local");
        Assert.Equal(unknownWrong.GetRawText(), knownWrong.GetRawText());
        Assert.False(knownWrong.TryGetProperty("attemptsLeft", out _));
        Assert.Equal("WEAK_PASSWORD", await TestAuth.CodeOf(await anon.PostAsJsonAsync("/api/v1/auth/password/reset", new { email, code, newPassword = "short" })));

        var ok = await anon.PostAsJsonAsync("/api/v1/auth/password/reset", new { email, code, newPassword = "brand-new-pass" });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var fresh = await Body(ok);
        Assert.True(fresh.GetProperty("account").GetProperty("emailVerified").GetBoolean());

        // Every old session is gone; the old password no longer works; the new one does.
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = session.GetProperty("refreshToken").GetString() })).StatusCode);
        Assert.Equal("INVALID_CREDENTIALS", await TestAuth.CodeOf(await anon.PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password })));
        Assert.Equal(HttpStatusCode.OK, (await Client(ip: "10.20.30.41").PostAsJsonAsync("/api/v1/auth/login", new { email, password = "brand-new-pass" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await anon.PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = fresh.GetProperty("refreshToken").GetString() })).StatusCode);

        var changed = await LastTo(email);
        Assert.Equal("Your After Round 1 password was changed", changed.Subject);
        // The code was used up.
        Assert.Equal("INVALID_CODE", await TestAuth.CodeOf(await anon.PostAsJsonAsync("/api/v1/auth/password/reset", new { email, code, newPassword = "another-new-pass" })));

        // Asking again straight away is throttled the same way for both emails.
        Assert.Equal("CODE_COOLDOWN", await TestAuth.CodeOf(await anon.PostAsJsonAsync("/api/v1/auth/password/forgot", new { email })));
    }

    [Fact]
    public async Task Sign_in_backoff_doubles_after_three_failures_and_resets_on_success()
    {
        var (_, _, email) = await SignUp(name: "Backoff");
        var c = Client(ip: "10.50.0.1");
        async Task<HttpResponseMessage> Try(string password) => await c.PostAsJsonAsync("/api/v1/auth/login", new { email, password });

        Assert.Equal(HttpStatusCode.Unauthorized, (await Try("wrong-one-1")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Try("wrong-one-2")).StatusCode);
        var third = await Try("wrong-one-3");
        Assert.Equal(1, (await Body(third)).GetProperty("retryAfterSeconds").GetInt32());
        var blocked = await Try(AppFactory.Password);
        Assert.Equal(HttpStatusCode.TooManyRequests, blocked.StatusCode);
        Assert.Equal("LOGIN_BACKOFF", await TestAuth.CodeOf(blocked));

        await Task.Delay(1100);
        var fourth = await Try("wrong-one-4");
        Assert.Equal(HttpStatusCode.Unauthorized, fourth.StatusCode);
        Assert.Equal(2, (await Body(fourth)).GetProperty("retryAfterSeconds").GetInt32());
        var stillBlocked = await Try(AppFactory.Password);
        Assert.Equal(HttpStatusCode.TooManyRequests, stillBlocked.StatusCode);
        Assert.InRange((await Body(stillBlocked)).GetProperty("retryAfterSeconds").GetInt32(), 1, 2);

        // Another address is held back only by the account-wide counter (5 free failures), which hasn't kicked in yet... at 4.
        Assert.Equal(HttpStatusCode.OK, (await Client(ip: "10.50.0.2").PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password })).StatusCode);

        // That success cleared the account-wide counter, not the first address's own delay (it may be someone guessing).
        await Task.Delay(2100);
        Assert.Equal(HttpStatusCode.OK, (await Try(AppFactory.Password)).StatusCode);
        var again = await Try("wrong-again");
        Assert.False((await Body(again)).TryGetProperty("retryAfterSeconds", out _));

        Assert.Equal(0d, AfterRound1.Api.Auth.AuthThrottles.Delay(2, 3, 1, 900));
        Assert.Equal(new[] { 1d, 2, 4, 8, 16 }, Enumerable.Range(3, 5).Select(n => AfterRound1.Api.Auth.AuthThrottles.Delay(n, 3, 1, 900)));
        Assert.Equal(900d, AfterRound1.Api.Auth.AuthThrottles.Delay(40, 3, 1, 900));
    }

    [Fact]
    public async Task Suspension_blocks_sign_in_refresh_and_hubs_and_lifts_when_it_ends()
    {
        var admin = await _f.AdminAsync();
        var adminId = (await admin.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("player").GetProperty("id").GetString()!;
        var (client, session, email) = await SignUp(name: "Rulebreaker");
        var id = session.GetProperty("player").GetProperty("id").GetString()!;
        var token = session.GetProperty("accessToken").GetString()!;

        var hub = new HubConnectionBuilder()
            .WithUrl(new Uri(_f.Server.BaseAddress, "/hubs/lobby"), o =>
            {
                o.HttpMessageHandlerFactory = _ => _f.Server.CreateHandler();
                o.AccessTokenProvider = () => Task.FromResult<string?>(token);
            })
            .Build();
        var closed = new TaskCompletionSource();
        hub.Closed += _ =>
        {
            closed.TrySetResult();
            return Task.CompletedTask;
        };
        await hub.StartAsync();
        // The server runs OnConnected just after the handshake answer: wait for the connection to be registered.
        for (var i = 0; i < 100 && _f.Services.GetRequiredService<HubConnections>().Count(id) == 0; i++)
        {
            await Task.Delay(50);
        }

        Assert.Equal(1, _f.Services.GetRequiredService<HubConnections>().Count(id));

        // Guard rails: a reason, an end, no bots, no admins, not yourself.
        Assert.Equal("REASON_REQUIRED", await TestAuth.CodeOf(await admin.PostAsJsonAsync($"/api/v1/admin/moderation/players/{id}/suspend", new { days = 3 })));
        Assert.Equal("UNTIL_REQUIRED", await TestAuth.CodeOf(await admin.PostAsJsonAsync($"/api/v1/admin/moderation/players/{id}/suspend", new { reason = "x" })));
        Assert.Equal("CANNOT_SUSPEND_SELF", await TestAuth.CodeOf(await admin.PostAsJsonAsync($"/api/v1/admin/moderation/players/{adminId}/suspend", new { reason = "x", days = 1 })));
        var bot = _f.Services.GetRequiredService<InMemoryStore>().Players.Values.First(p => p.IsBot);
        Assert.Equal("BOT_SUSPEND", await TestAuth.CodeOf(await admin.PostAsJsonAsync($"/api/v1/admin/moderation/players/{bot.Id}/suspend", new { reason = "x", days = 1 })));
        var (nosy, _) = await _f.PlayerAsync("Nosy Neighbour");
        Assert.Equal(HttpStatusCode.Forbidden, (await nosy.PostAsJsonAsync($"/api/v1/admin/moderation/players/{id}/suspend", new { reason = "x", days = 1 })).StatusCode);

        var suspend = await admin.PostAsJsonAsync($"/api/v1/admin/moderation/players/{id}/suspend", new { reason = "Farming duel coins with alt accounts", days = 3 });
        Assert.Equal(HttpStatusCode.OK, suspend.StatusCode);
        Assert.True((await Body(suspend)).GetProperty("suspended").GetBoolean());

        await closed.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/me")).StatusCode);
        var refresh = await _f.CreateClient().PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = session.GetProperty("refreshToken").GetString() });
        Assert.Equal(HttpStatusCode.Forbidden, refresh.StatusCode);
        var refreshBody = await Body(refresh);
        Assert.Equal("ACCOUNT_SUSPENDED", refreshBody.GetProperty("code").GetString());
        Assert.Contains("Farming duel coins", refreshBody.GetProperty("detail").GetString());
        Assert.True(refreshBody.TryGetProperty("suspendedUntil", out _));
        var login = await Client(ip: "10.60.0.1").PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password });
        Assert.Equal(HttpStatusCode.Forbidden, login.StatusCode);
        Assert.Equal("ACCOUNT_SUSPENDED", await TestAuth.CodeOf(login));
        await Assert.ThrowsAnyAsync<Exception>(() => hub.StartAsync());

        // Hidden from the directory; listed for admins; audited; emailed.
        var directory = await (await _f.PlayerAsync("Looker")).Client.GetFromJsonAsync<JsonElement>($"/api/v1/players/directory?q={session.GetProperty("player").GetProperty("username").GetString()}&status=all");
        Assert.DoesNotContain(directory.GetProperty("players").EnumerateArray(), p => p.GetProperty("playerId").GetString() == id);
        Assert.Contains((await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/moderation/suspended")).EnumerateArray(), p => p.GetProperty("playerId").GetString() == id);
        Assert.Contains((await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/audit")).EnumerateArray(), a => a.GetProperty("action").GetString() == "player.suspend" && a.GetProperty("target").GetString() == id);
        Assert.Equal("Your After Round 1 account is suspended", (await LastTo(email)).Subject);

        // The end date passes: sign-in works again, and the maintenance job clears it and says welcome back.
        var player = _f.Services.GetRequiredService<InMemoryStore>().Players[id];
        player.SuspendedUntil = DateTimeOffset.UtcNow.AddSeconds(-1);
        Assert.Equal(HttpStatusCode.OK, (await Client(ip: "10.60.0.1").PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password })).StatusCode);
        Assert.Contains(id, _f.Services.GetRequiredService<ModerationService>().LiftExpired(_f.Services.GetRequiredService<AfterRound1.Api.Content.ContentService>()));
        Assert.Null(player.SuspendedAt);
        Assert.Equal("Welcome back to After Round 1, Rulebreaker", (await LastTo(email)).Subject);

        // Indefinite suspension, then an admin reinstates.
        (await admin.PostAsJsonAsync($"/api/v1/admin/moderation/players/{id}/suspend", new { reason = "Abusive chat", indefinite = true })).EnsureSuccessStatusCode();
        Assert.Contains("until further notice", (await Body(await Client(ip: "10.60.0.1").PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password }))).GetProperty("detail").GetString());
        (await admin.PostAsJsonAsync($"/api/v1/admin/moderation/players/{id}/reinstate", new { reason = "Appeal accepted" })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.OK, (await Client(ip: "10.60.0.1").PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password })).StatusCode);
        await hub.DisposeAsync();
    }

    [Fact]
    public async Task One_account_per_device_and_a_soft_limit_per_address_with_an_allowlist()
    {
        var admin = await _f.AdminAsync();
        var device = Device();
        await SignUp(Client(ip: "10.70.0.1", device: device), "DeviceOne");
        var second = await Client(ip: "10.70.0.2", device: device).PostAsJsonAsync("/api/v1/auth/register",
            new { email = $"{Unique("dev2")}@test.local", password = AppFactory.Password, username = Unique("dev2"), acceptTerms = true });
        Assert.Equal(HttpStatusCode.Conflict, second.StatusCode);
        var secondBody = await Body(second);
        Assert.Equal("DEVICE_ACCOUNT_LIMIT", secondBody.GetProperty("code").GetString());
        Assert.Contains("This device already has an account", secondBody.GetProperty("detail").GetString());
        Assert.Equal("DEVICE_ACCOUNT_LIMIT", await TestAuth.CodeOf(await Client(ip: "10.70.0.3", device: device).PostAsJsonAsync("/api/v1/auth/guest", new { })));

        // Allowlisting the device lifts it.
        (await admin.PostAsJsonAsync("/api/v1/admin/moderation/allowlist", new { kind = "device", value = device, note = "Family tablet" })).EnsureSuccessStatusCode();
        await SignUp(Client(ip: "10.70.0.4", device: device), "DeviceTwo");
        var clusters = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/moderation/clusters?by=device");
        var cluster = clusters.EnumerateArray().Single(c => c.GetProperty("value").GetString() == device);
        Assert.Equal(2, cluster.GetProperty("accounts").GetInt32());
        Assert.True(cluster.GetProperty("allowlisted").GetBoolean());

        // A guest abandoned on a device (signed out, never upgraded) doesn't stop that device making a real account,
        // but a second guest the same day does.
        var shared = Device();
        (await Client(ip: "10.74.0.1", device: shared).PostAsJsonAsync("/api/v1/auth/guest", new { })).EnsureSuccessStatusCode();
        Assert.Equal("DEVICE_ACCOUNT_LIMIT", await TestAuth.CodeOf(await Client(ip: "10.74.0.1", device: shared).PostAsJsonAsync("/api/v1/auth/guest", new { })));
        await SignUp(Client(ip: "10.74.0.1", device: shared), "AfterGuest");

        // A guest upgrading itself on its own device is not a new account.
        var guestDevice = Device();
        var guest = await Body(await Client(ip: "10.71.0.1", device: guestDevice).PostAsJsonAsync("/api/v1/auth/guest", new { }));
        var upgrade = await Client(ip: "10.71.0.1", device: guestDevice, token: guest.GetProperty("accessToken").GetString())
            .PostAsJsonAsync("/api/v1/auth/register", new { email = $"{Unique("up")}@test.local", password = AppFactory.Password, username = Unique("up"), acceptTerms = true });
        Assert.Equal(HttpStatusCode.OK, upgrade.StatusCode);

        // Three new accounts per address a day, then a friendly refusal; allowlisting the address lifts it.
        for (var i = 0; i < 3; i++)
        {
            await SignUp(Client(ip: "10.72.0.9", device: Device()), $"Net{i}");
        }

        var fourth = await Client(ip: "10.72.0.9", device: Device()).PostAsJsonAsync("/api/v1/auth/register",
            new { email = $"{Unique("net")}@test.local", password = AppFactory.Password, username = Unique("net"), acceptTerms = true });
        Assert.Equal("NETWORK_ACCOUNT_LIMIT", await TestAuth.CodeOf(fourth));
        (await admin.PostAsJsonAsync("/api/v1/admin/moderation/allowlist", new { kind = "ip", value = "10.72.0.0/24", note = "Campus wifi" })).EnsureSuccessStatusCode();
        await SignUp(Client(ip: "10.72.0.9", device: Device()), "Net4");

        // Same browser fingerprint on one network with cleared storage: two accounts a day, then refused.
        var fp = Guid.NewGuid().ToString("N");
        await SignUp(Client(ip: "10.73.0.1", device: Device(), fingerprint: fp), "Fp1");
        await SignUp(Client(ip: "10.73.0.2", device: Device(), fingerprint: fp), "Fp2");
        var third = await Client(ip: "10.73.0.3", device: Device(), fingerprint: fp).PostAsJsonAsync("/api/v1/auth/register",
            new { email = $"{Unique("fp")}@test.local", password = AppFactory.Password, username = Unique("fp"), acceptTerms = true });
        Assert.Equal("DEVICE_ACCOUNT_LIMIT", await TestAuth.CodeOf(third));

        // Admin policy edits apply at once (and are audited).
        (await admin.PutAsJsonAsync("/api/v1/admin/moderation/policy", new { maxAccountsPerFingerprintPerNetworkPerDay = 0, reason = "test" })).EnsureSuccessStatusCode();
        await SignUp(Client(ip: "10.73.0.3", device: Device(), fingerprint: fp), "Fp3");
        (await admin.PutAsJsonAsync("/api/v1/admin/moderation/policy", new { maxAccountsPerFingerprintPerNetworkPerDay = 2, reason = "test" })).EnsureSuccessStatusCode();
        Assert.Contains((await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/audit")).EnumerateArray(), a => a.GetProperty("action").GetString() == "moderation.policy");
    }

    [Fact]
    public async Task New_device_sign_in_sends_an_alert_once()
    {
        var device = Device();
        var (_, _, email) = await SignUp(Client(ip: "10.80.0.1", device: device), "Traveller");
        await Deliver();
        (await Client(ip: "10.80.0.1", device: device).PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password })).EnsureSuccessStatusCode();
        Assert.DoesNotContain(await Deliver(), e => e.To == email);

        var phone = Client(ip: "10.81.0.1", device: Device());
        phone.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36");
        (await phone.PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password })).EnsureSuccessStatusCode();
        var alert = Assert.Single(await Deliver(), e => e.To == email);
        Assert.Equal("New sign-in to your After Round 1 account", alert.Subject);
        Assert.Contains("Chrome on Android", alert.Text);
        (await phone.PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password })).EnsureSuccessStatusCode();
        Assert.DoesNotContain(await Deliver(), e => e.To == email);
    }

    [Fact]
    public async Task Outbox_retries_with_exponential_backoff_then_gives_up_and_is_idempotent()
    {
        var outbox = Outbox;
        var db = _f.Services.GetRequiredService<Db>();
        await outbox.ProcessDueAsync();
        var key = $"test:{Guid.NewGuid():N}";
        EmailOutboxRow Row() => new()
        {
            Id = Ids.New("eml"),
            IdempotencyKey = key,
            ToEmail = "retry@test.local",
            Template = "test",
            Category = EmailTemplates.Transactional,
            Subject = "Retry me",
            Html = "<p>hi</p>",
            Text = "hi",
        };
        Assert.True(outbox.Enqueue(Row()));
        Assert.False(outbox.Enqueue(Row()));
        Assert.Equal(1, db.Read(ctx => ctx.EmailOutbox.Count(r => r.IdempotencyKey == key)));

        _f.Transport.Fail = () => new IOException("SMTP connection reset");
        try
        {
            var start = DateTimeOffset.UtcNow;
            await outbox.ProcessDueAsync();
            var row = db.Read(ctx => ctx.EmailOutbox.AsNoTracking().Single(r => r.IdempotencyKey == key));
            Assert.Equal(EmailStatus.Pending, row.Status);
            Assert.Equal(1, row.Attempts);
            Assert.Contains("connection reset", row.LastError);
            Assert.InRange((row.NextAttemptAt - start).TotalSeconds, 30 * 0.75 - 1, 30 * 1.25 + 1);

            // Not due yet: nothing happens. Due: the second attempt waits about twice as long.
            await outbox.ProcessDueAsync();
            Assert.Equal(1, db.Read(ctx => ctx.EmailOutbox.AsNoTracking().Single(r => r.IdempotencyKey == key)).Attempts);
            await outbox.ProcessDueAsync(asOf: DateTimeOffset.UtcNow.AddHours(1));
            row = db.Read(ctx => ctx.EmailOutbox.AsNoTracking().Single(r => r.IdempotencyKey == key));
            Assert.Equal(2, row.Attempts);
            Assert.InRange((row.NextAttemptAt - DateTimeOffset.UtcNow).TotalSeconds, 60 * 0.75 - 2, 60 * 1.25 + 1);

            // Email:MaxAttempts = 3: the third failure is final.
            await outbox.ProcessDueAsync(asOf: DateTimeOffset.UtcNow.AddHours(2));
            row = db.Read(ctx => ctx.EmailOutbox.AsNoTracking().Single(r => r.IdempotencyKey == key));
            Assert.Equal(EmailStatus.Failed, row.Status);
            Assert.Equal(3, row.Attempts);

            // A permanent refusal fails at once.
            var permanentKey = $"test:{Guid.NewGuid():N}";
            _f.Transport.Fail = () => new PermanentEmailException("550 mailbox unavailable");
            Assert.True(outbox.Enqueue(new EmailOutboxRow { Id = Ids.New("eml"), IdempotencyKey = permanentKey, ToEmail = "bounce@test.local", Template = "test", Category = "transactional", Subject = "x", Html = "x", Text = "x" }));
            await outbox.ProcessDueAsync();
            var bounced = db.Read(ctx => ctx.EmailOutbox.AsNoTracking().Single(r => r.IdempotencyKey == permanentKey));
            Assert.Equal(EmailStatus.Failed, bounced.Status);
            Assert.Equal(1, bounced.Attempts);
        }
        finally
        {
            _f.Transport.Fail = null;
        }

        // An admin retry puts it back with a fresh budget, and it goes out.
        var admin = await _f.AdminAsync();
        var failedId = db.Read(ctx => ctx.EmailOutbox.AsNoTracking().Single(r => r.IdempotencyKey == key)).Id;
        (await admin.PostAsync($"/api/v1/admin/emails/log/{failedId}/retry", null)).EnsureSuccessStatusCode();
        await outbox.ProcessDueAsync();
        Assert.Equal(EmailStatus.Sent, db.Read(ctx => ctx.EmailOutbox.AsNoTracking().Single(r => r.IdempotencyKey == key)).Status);

        var delays = Enumerable.Range(1, 12).Select(a => EmailOutbox.RetryDelay(a, 30, 3600, new Random(1)).TotalSeconds).ToList();
        Assert.All(delays, d => Assert.InRange(d, 1, 3600));
        Assert.True(delays[3] > delays[0] * 4);
        Assert.Equal(3600, EmailOutbox.RetryDelay(30, 30, 3600, new Random(2)).TotalSeconds, 0);
    }

    [Fact]
    public async Task Feature_updates_reach_verified_opted_in_players_with_one_click_unsubscribe()
    {
        var admin = await _f.AdminAsync();
        var (client, session, email) = await SignUp(name: "Newsy");
        var code = CodeIn(await LastTo(email));
        (await client.PostAsJsonAsync("/api/v1/auth/verify-email", new { code })).EnsureSuccessStatusCode();
        var (_, _, unverified) = await SignUp(name: "Quiet");
        await Deliver();

        var campaign = new { title = "Chapter 2 is here", body = "Hi {name}!\n\n- **5 new levels**\n- A new herald", buttonLabel = "Play now", buttonUrl = "https://play.test/story", audience = "single", singleEmail = email };
        Assert.Equal(1, (await Body(await admin.PostAsJsonAsync("/api/v1/admin/emails/campaigns/audience", campaign))).GetProperty("recipients").GetInt32());
        Assert.Equal(0, (await Body(await admin.PostAsJsonAsync("/api/v1/admin/emails/campaigns/audience", campaign with { singleEmail = unverified }))).GetProperty("recipients").GetInt32());
        var preview = await Body(await admin.PostAsJsonAsync("/api/v1/admin/emails/campaigns/preview", campaign));
        Assert.Contains("5 new levels", preview.GetProperty("html").GetString());

        Assert.Equal("CONFIRM_REQUIRED", await TestAuth.CodeOf(await admin.PostAsJsonAsync("/api/v1/admin/emails/campaigns", new { campaign, confirm = false })));
        var sent = await Body(await admin.PostAsJsonAsync("/api/v1/admin/emails/campaigns", new { campaign, confirm = true }));
        Assert.Equal(1, sent.GetProperty("recipients").GetInt32());
        var update = await LastTo(email);
        Assert.Equal("Chapter 2 is here", update.Subject);
        Assert.Contains("Hi Newsy!", update.Text);
        Assert.StartsWith("<https://api.test/api/v1/email/unsubscribe?token=", update.Headers["List-Unsubscribe"]);
        Assert.Equal("List-Unsubscribe=One-Click", update.Headers["List-Unsubscribe-Post"]);
        Assert.Contains("https://play.test/unsubscribe?token=", update.Html);
        var history = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/emails/campaigns");
        Assert.Equal(1, history.EnumerateArray().First(c => c.GetProperty("id").GetString() == sent.GetProperty("id").GetString()).GetProperty("sent").GetInt32());

        // One-click unsubscribe (RFC 8058) from the header URL; a tampered token is refused.
        var oneClick = new Uri(update.Headers["List-Unsubscribe"].Trim('<', '>')).PathAndQuery;
        var token = Uri.UnescapeDataString(oneClick[(oneClick.IndexOf("token=", StringComparison.Ordinal) + 6)..]);
        Assert.Equal(HttpStatusCode.NotFound, (await _f.CreateClient().PostAsync("/api/v1/email/unsubscribe?token=" + Uri.EscapeDataString(token + "x"), null)).StatusCode);
        var unsub = await _f.CreateClient().PostAsync(oneClick, new FormUrlEncodedContent(new Dictionary<string, string> { ["List-Unsubscribe"] = "One-Click" }));
        Assert.Equal(HttpStatusCode.OK, unsub.StatusCode);
        Assert.False((await client.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("account").GetProperty("featureUpdates").GetBoolean());
        Assert.Equal("NO_RECIPIENTS", await TestAuth.CodeOf(await admin.PostAsJsonAsync("/api/v1/admin/emails/campaigns", new { campaign, confirm = true })));

        // Transactional email ignores the opt-out.
        await Client(ip: "10.90.0.1").PostAsJsonAsync("/api/v1/auth/password/forgot", new { email });
        Assert.Equal("Reset your After Round 1 password", (await LastTo(email)).Subject);

        // Opt back in from the profile.
        var prefs = await client.PutAsJsonAsync("/api/v1/me/email-preferences", new { featureUpdates = true });
        Assert.True((await Body(prefs)).GetProperty("account").GetProperty("featureUpdates").GetBoolean());
        _ = session;
    }

    [Fact]
    public async Task Admins_edit_template_copy_preview_it_and_reset_it()
    {
        var admin = await _f.AdminAsync();
        var templates = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/emails/templates");
        Assert.Equal(8, templates.GetArrayLength());

        var saved = await admin.PutAsJsonAsync("/api/v1/admin/emails/templates/password_changed", new { subject = "Heads up {name}: password changed", body = "Your password changed on {when}." });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        Assert.True((await Body(saved)).GetProperty("customized").GetBoolean());
        var preview = await Body(await admin.PostAsJsonAsync("/api/v1/admin/emails/templates/password_changed/preview", new { }));
        Assert.Equal("Heads up Tolu: password changed", preview.GetProperty("subject").GetString());

        var test = await admin.PostAsJsonAsync("/api/v1/admin/emails/templates/welcome/test", new { });
        Assert.Equal(AppFactory.AdminEmail, (await Body(test)).GetProperty("sentTo").GetString());
        Assert.StartsWith("[Test] Welcome", (await LastTo(AppFactory.AdminEmail)).Subject);

        var reset = await admin.DeleteAsync("/api/v1/admin/emails/templates/password_changed");
        Assert.False((await Body(reset)).GetProperty("customized").GetBoolean());
        var log = await admin.GetFromJsonAsync<JsonElement>($"/api/v1/admin/emails/log?q={Uri.EscapeDataString(AppFactory.AdminEmail)}");
        Assert.Contains(log.EnumerateArray(), r => r.GetProperty("status").GetString() == "Sent");
    }
}
