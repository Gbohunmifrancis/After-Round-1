using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

public sealed class SocialFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Game:LobbyCountdownSeconds"] = "0",
        ["Game:RevealSeconds"] = "0",
    };
}

/// <summary>Friends, the people-only directory, admin-area probes (suspension + device ban) and rooms that leave out absent players.</summary>
public class SocialTests : IClassFixture<SocialFactory>
{
    private readonly SocialFactory _factory;

    public SocialTests(SocialFactory factory)
    {
        _factory = factory;
    }

    private static async Task<JsonElement> Body(HttpResponseMessage res)
    {
        res.EnsureSuccessStatusCode();
        return await res.Content.ReadFromJsonAsync<JsonElement>();
    }

    [Fact]
    public async Task Players_find_each_other_and_become_friends_by_request()
    {
        var aName = TestAuth.UniqueUsername("ada");
        var bName = TestAuth.UniqueUsername("bayo");
        var (a, aId) = await _factory.PlayerAsync("Ada", aName);
        var (b, bId) = await _factory.PlayerAsync("Bayo", bName);

        // Search by @username: found, not yet related.
        var hits = await a.GetFromJsonAsync<JsonElement>($"/api/v1/friends/search?q=@{bName}");
        var hit = hits.EnumerateArray().Single(h => h.GetProperty("player").GetProperty("playerId").GetString() == bId);
        Assert.Equal("none", hit.GetProperty("relation").GetString());
        Assert.DoesNotContain(hits.EnumerateArray(), h => h.GetProperty("player").GetProperty("isBot").GetBoolean());

        // A asks; B sees the request and accepts.
        var afterAsk = await Body(await a.PostAsJsonAsync("/api/v1/friends/requests", new { playerId = bId }));
        Assert.Contains(afterAsk.GetProperty("outgoing").EnumerateArray(), r => r.GetProperty("player").GetProperty("playerId").GetString() == bId);
        var bView = await b.GetFromJsonAsync<JsonElement>("/api/v1/friends");
        var request = bView.GetProperty("incoming").EnumerateArray().Single(r => r.GetProperty("player").GetProperty("playerId").GetString() == aId);
        var accepted = await Body(await b.PostAsync($"/api/v1/friends/requests/{request.GetProperty("id").GetString()}/accept", null));
        Assert.Contains(accepted.GetProperty("friends").EnumerateArray(), f => f.GetProperty("playerId").GetString() == aId);

        var aView = await a.GetFromJsonAsync<JsonElement>("/api/v1/friends");
        Assert.Contains(aView.GetProperty("friends").EnumerateArray(), f => f.GetProperty("playerId").GetString() == bId);
        Assert.Empty(aView.GetProperty("outgoing").EnumerateArray());
        var again = await a.GetFromJsonAsync<JsonElement>($"/api/v1/friends/search?q={bName}");
        Assert.Equal("friend", again.EnumerateArray().Single(h => h.GetProperty("player").GetProperty("playerId").GetString() == bId).GetProperty("relation").GetString());

        // Asking twice is harmless; removing ends it for both.
        await Body(await a.PostAsJsonAsync("/api/v1/friends/requests", new { playerId = bId }));
        var removed = await Body(await b.DeleteAsync($"/api/v1/friends/{aId}"));
        Assert.Empty(removed.GetProperty("friends").EnumerateArray());
        Assert.Empty((await a.GetFromJsonAsync<JsonElement>("/api/v1/friends")).GetProperty("friends").EnumerateArray());
    }

    [Fact]
    public async Task Asking_someone_who_already_asked_you_makes_you_friends()
    {
        var (a, aId) = await _factory.PlayerAsync("Chi");
        var (b, bId) = await _factory.PlayerAsync("Dayo");
        await Body(await a.PostAsJsonAsync("/api/v1/friends/requests", new { playerId = bId }));
        var both = await Body(await b.PostAsJsonAsync("/api/v1/friends/requests", new { playerId = aId }));
        Assert.Contains(both.GetProperty("friends").EnumerateArray(), f => f.GetProperty("playerId").GetString() == aId);
    }

    [Fact]
    public async Task Challenging_the_same_rival_again_replaces_the_first_challenge()
    {
        var (a, _) = await _factory.PlayerAsync("Keen Challenger");
        var (b, bId) = await _factory.PlayerAsync("Busy Rival");
        for (var i = 0; i < 3; i++)
        {
            (await a.PostAsJsonAsync("/api/v1/challenges", new { challengedPlayerId = bId })).EnsureSuccessStatusCode();
        }

        var incoming = await b.GetFromJsonAsync<JsonElement>("/api/v1/challenges/incoming");
        Assert.Equal(1, incoming.GetArrayLength());

        var id = incoming[0].GetProperty("id").GetString();
        (await b.PostAsync($"/api/v1/challenges/{id}/decline", null)).EnsureSuccessStatusCode();
        Assert.Equal(0, (await b.GetFromJsonAsync<JsonElement>("/api/v1/challenges/incoming")).GetArrayLength());
    }

    [Fact]
    public async Task Guests_are_asked_to_sign_up_to_add_friends()
    {
        var (_, someone) = await _factory.PlayerAsync("Someone");
        var guest = _factory.CreateClient();
        var session = await Body(await guest.PostAsJsonAsync("/api/v1/auth/guest", new { }));
        guest.DefaultRequestHeaders.Authorization = new("Bearer", session.GetProperty("accessToken").GetString());
        Assert.Equal("ACCOUNT_REQUIRED", await TestAuth.CodeOf(await guest.PostAsJsonAsync("/api/v1/friends/requests", new { playerId = someone })));
    }

    [Fact]
    public async Task The_directory_lists_a_few_online_people_and_no_bots()
    {
        var (c, _) = await _factory.PlayerAsync("Looker");
        var dir = await c.GetFromJsonAsync<JsonElement>("/api/v1/players/directory?take=100&status=all");
        Assert.True(dir.GetProperty("players").GetArrayLength() <= 24);
        Assert.DoesNotContain(dir.GetProperty("players").EnumerateArray(), p => p.GetProperty("isBot").GetBoolean());
        Assert.DoesNotContain(dir.GetProperty("players").EnumerateArray(), p => p.GetProperty("status").GetString() == "Offline");
    }

    [Fact]
    public async Task Probing_the_admin_area_raises_the_fraud_score_and_brings_an_identity_check()
    {
        var device = "d_probe" + Guid.NewGuid().ToString("N")[..16];
        var username = TestAuth.UniqueUsername("probe");
        var email = $"{username}@test.local";
        var (prober, proberId) = await _factory.PlayerAsync("Prober", username, email);
        prober.DefaultRequestHeaders.Add("X-Device-Id", device);
        (await prober.PutAsJsonAsync("/api/v1/me/secret-question", new { question = "What was my first school called?", answer = "Ikeja Primary", password = AppFactory.Password })).EnsureSuccessStatusCode();

        // Opening admin pages (a link someone sent) is only refused, however often: nothing is scored.
        for (var i = 0; i < 4; i++)
        {
            Assert.Equal("ADMIN_REQUIRED", await TestAuth.CodeOf(await prober.GetAsync("/api/v1/admin/whoami")));
        }

        Assert.Equal(HttpStatusCode.OK, (await prober.GetAsync("/api/v1/me")).StatusCode);

        // A first attempt to change something there is refused, nothing more: no suspension, no ban.
        Task<HttpResponseMessage> Change() => prober.PutAsJsonAsync("/api/v1/admin/feature-flags", new { auctionEnabled = false, reason = "probe" });
        var probe = await Change();
        Assert.Equal(HttpStatusCode.Forbidden, probe.StatusCode);
        Assert.Equal("ADMIN_REQUIRED", await TestAuth.CodeOf(probe));
        Assert.Equal(HttpStatusCode.OK, (await prober.GetAsync("/api/v1/me")).StatusCode);

        // A second one crosses the line: the session stops working and the next sign-in asks the secret question.
        Assert.Equal("ADMIN_REQUIRED", await TestAuth.CodeOf(await Change()));
        var stopped = await prober.GetAsync("/api/v1/me");
        Assert.Equal(HttpStatusCode.Unauthorized, stopped.StatusCode);
        Assert.Equal("IDENTITY_CHECK", await TestAuth.CodeOf(stopped));

        var anon = _factory.CreateClient();
        var login = await anon.PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password });
        Assert.Equal(HttpStatusCode.Conflict, login.StatusCode);
        var check = await login.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("IDENTITY_CHECK", check.GetProperty("code").GetString());
        Assert.Equal("What was my first school called?", check.GetProperty("question").GetString());

        var wrong = await anon.PostAsJsonAsync("/api/v1/auth/identity-check", new { email, password = AppFactory.Password, answer = "Lagos" });
        Assert.Equal("WRONG_ANSWER", await TestAuth.CodeOf(wrong));
        var right = await anon.PostAsJsonAsync("/api/v1/auth/identity-check", new { email, password = AppFactory.Password, answer = "  ikeja   PRIMARY! " });
        right.EnsureSuccessStatusCode();

        // Cleared: signs in normally again, never suspended, and the device was never banned.
        (await anon.PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password })).EnsureSuccessStatusCode();
        var admin = await _factory.AdminAsync();
        var detail = await admin.GetFromJsonAsync<JsonElement>($"/api/v1/admin/moderation/players/{proberId}");
        Assert.False(detail.GetProperty("player").GetProperty("suspended").GetBoolean());
        Assert.False(detail.GetProperty("player").GetProperty("identityCheckRequired").GetBoolean());
        Assert.True(detail.GetProperty("player").GetProperty("fraudScore").GetDouble() < 50);
        var bans = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/moderation/bans");
        Assert.DoesNotContain(bans.EnumerateArray(), b => b.GetProperty("value").GetString() == device);
    }

    [Fact]
    public async Task Without_a_secret_question_a_password_reset_by_email_passes_the_identity_check()
    {
        var username = TestAuth.UniqueUsername("noq");
        var email = $"{username}@test.local";
        var (client, id) = await _factory.PlayerAsync("No Question", username, email);
        await client.PutAsJsonAsync("/api/v1/admin/feature-flags", new { auctionEnabled = false, reason = "probe" });
        await client.PutAsJsonAsync("/api/v1/admin/feature-flags", new { auctionEnabled = false, reason = "probe" });
        var login = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password });
        var check = await login.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("IDENTITY_CHECK", check.GetProperty("code").GetString());
        Assert.Equal("email", check.GetProperty("method").GetString());

        // An admin can vouch for the account too.
        var admin = await _factory.AdminAsync();
        (await admin.PostAsync($"/api/v1/admin/moderation/players/{id}/fraud/clear", null)).EnsureSuccessStatusCode();
        (await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password })).EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task A_device_an_admin_works_from_is_trusted_and_never_banned()
    {
        var device = "d_admindesk" + Guid.NewGuid().ToString("N")[..16];
        var admin = await _factory.AdminAsync();
        admin.DefaultRequestHeaders.Add("X-Device-Id", device);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync("/api/v1/admin/whoami")).StatusCode);

        // Someone signed in to a player account on the admin's own machine opens the dashboard: refused, and the machine itself is never
        // banned (the admin keeps working from it).
        var (player, _) = await _factory.PlayerAsync("Second Account");
        player.DefaultRequestHeaders.Add("X-Device-Id", device);
        Assert.Equal(HttpStatusCode.Forbidden, (await player.GetAsync("/api/v1/admin/whoami")).StatusCode);
        var bans = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/moderation/bans");
        Assert.DoesNotContain(bans.EnumerateArray(), b => b.GetProperty("value").GetString() == device);
        var (fresh, _) = await _factory.PlayerAsync("Same Desk");
        fresh.DefaultRequestHeaders.Add("X-Device-Id", device);
        Assert.Equal(HttpStatusCode.OK, (await fresh.GetAsync("/api/v1/me")).StatusCode);
    }

    [Fact]
    public async Task Admins_review_and_delete_test_accounts_but_never_admins()
    {
        var (gone, goneId) = await _factory.PlayerAsync("Throwaway");
        var admin = await _factory.AdminAsync();

        // Test sign-ups use @test.local addresses, so they are listed for review.
        var tests = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/moderation/test-accounts");
        Assert.Contains(tests.EnumerateArray(), t => t.GetProperty("playerId").GetString() == goneId);

        var adminId = (await admin.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("player").GetProperty("id").GetString()!;
        var results = await Body(await admin.PostAsJsonAsync("/api/v1/admin/moderation/players/delete", new { playerIds = new[] { goneId, adminId }, reason = "test cleanup" }));
        Assert.True(results.EnumerateArray().Single(r => r.GetProperty("playerId").GetString() == goneId).GetProperty("deleted").GetBoolean());
        Assert.False(results.EnumerateArray().Single(r => r.GetProperty("playerId").GetString() == adminId).GetProperty("deleted").GetBoolean());

        Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync($"/api/v1/players/{goneId}")).StatusCode);
        Assert.NotEqual(HttpStatusCode.OK, (await gone.GetAsync("/api/v1/me")).StatusCode);
        var after = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/moderation/test-accounts");
        Assert.DoesNotContain(after.EnumerateArray(), t => t.GetProperty("playerId").GetString() == goneId);
    }

    [Fact]
    public async Task Starting_a_room_leaves_out_players_who_are_not_online()
    {
        var (host, hostId) = await _factory.PlayerAsync("Host");
        var (away, awayId) = await _factory.PlayerAsync("Gone Fishing");
        var room = await Body(await host.PostAsJsonAsync("/api/v1/rooms", new { mode = "group", maxPlayers = 4, auction = false }));
        var code = room.GetProperty("code").GetString()!;
        await Body(await away.PostAsync($"/api/v1/rooms/{code}/join", null));
        await Body(await host.PostAsJsonAsync($"/api/v1/rooms/{code}/bots", new { difficulty = "Chill" }));
        // They closed the room screen a while ago (it stopped asking for the room).
        var stored = _factory.Services.GetRequiredService<AfterRound1.Api.Infrastructure.InMemoryStore>().Rooms.Values.Single(r => r.Code == code);
        stored.SeenAt[awayId] = DateTimeOffset.UtcNow.AddMinutes(-1);

        // The room shows who is away (no lobby connection, room screen closed), then the start seats only the people who are here.
        var view = await host.GetFromJsonAsync<JsonElement>($"/api/v1/rooms/{code}");
        Assert.False(view.GetProperty("players").EnumerateArray().Single(p => p.GetProperty("playerId").GetString() == awayId).GetProperty("online").GetBoolean());
        var start = await Body(await host.PostAsync($"/api/v1/rooms/{code}/start", null));
        var seated = start.GetProperty("match").GetProperty("players").EnumerateArray().Select(p => p.GetProperty("playerId").GetString()).ToList();
        Assert.Contains(hostId, seated);
        Assert.DoesNotContain(awayId, seated);
        Assert.Equal(2, seated.Count);
    }

    [Fact]
    public async Task Feedback_reaches_the_admin_inbox_and_can_be_marked_read()
    {
        var (c, id) = await _factory.PlayerAsync("Feedback Fola");
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync("/api/v1/feedback", new { kind = "idea", message = " " })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync("/api/v1/feedback", new { kind = "idea", message = new string('x', 1001) })).StatusCode);
        var sent = await c.PostAsJsonAsync("/api/v1/feedback", new { kind = "bug", message = "The table froze after round 3.", page = "/match/abc", platform = "app" });
        sent.EnsureSuccessStatusCode();
        var view = await sent.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("bug", view.GetProperty("kind").GetString());
        Assert.Equal("app", view.GetProperty("platform").GetString());

        // Players can't read the inbox; the admin can, and marks it read.
        Assert.NotEqual(HttpStatusCode.OK, (await c.GetAsync("/api/v1/admin/feedback")).StatusCode);
        var admin = await _factory.AdminAsync();
        var inbox = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/feedback?unread=true");
        var item = inbox.GetProperty("items").EnumerateArray().Single(i => i.GetProperty("playerId").GetString() == id);
        Assert.Equal("The table froze after round 3.", item.GetProperty("message").GetString());
        Assert.Equal("Feedback Fola", item.GetProperty("displayName").GetString());
        (await admin.PostAsync($"/api/v1/admin/feedback/{item.GetProperty("id").GetString()}/read", null)).EnsureSuccessStatusCode();
        inbox = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/feedback?unread=true");
        Assert.DoesNotContain(inbox.GetProperty("items").EnumerateArray(), i => i.GetProperty("playerId").GetString() == id);

        // At most ten a day per player.
        for (var i = 0; i < 9; i++)
        {
            (await c.PostAsJsonAsync("/api/v1/feedback", new { kind = "idea", message = $"Idea number {i}" })).EnsureSuccessStatusCode();
        }

        Assert.Equal((HttpStatusCode)429, (await c.PostAsJsonAsync("/api/v1/feedback", new { kind = "idea", message = "One too many" })).StatusCode);
    }
}
