using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Payments;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

public sealed class InviteFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Game:LobbyCountdownSeconds"] = "0",
        ["Game:ReconnectGraceSeconds"] = "600",
        ["Accounts:RequireVerifiedForPurchases"] = "true",
    };

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(s => s.AddSingleton<IVatarClient>(new FakeVatar()));
    }
}

/// <summary>
/// Invites (GameContentEndpoints /invites, RoomService): nobody in a game can be invited or challenged; a room shows each invitee's
/// answer; the players list says who a player is in a game with. Lagos Life players are never asked to verify an email to buy.
/// </summary>
public class InviteTests : IClassFixture<InviteFactory>
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } };
    private readonly InviteFactory _factory;

    public InviteTests(InviteFactory factory) => _factory = factory;

    private static async Task<string> NewRoom(HttpClient host)
    {
        var room = await (await host.PostAsJsonAsync("/api/v1/rooms", new { mode = "group", maxPlayers = 4, auction = false })).Content.ReadFromJsonAsync<JsonElement>();
        return room.GetProperty("code").GetString()!;
    }

    private static async Task<JsonElement> InviteOf(HttpClient c, string code, string playerId) =>
        (await c.GetFromJsonAsync<JsonElement>($"/api/v1/rooms/{code}")).GetProperty("invites").EnumerateArray().Single(i => i.GetProperty("playerId").GetString() == playerId);

    [Fact]
    public async Task The_room_sees_whether_an_invitee_joined_or_said_not_now()
    {
        var (host, _) = await _factory.PlayerAsync("Inviter");
        var (yes, yesId) = await _factory.PlayerAsync("Says Yes");
        var (no, noId) = await _factory.PlayerAsync("Says No");
        var code = await NewRoom(host);

        foreach (var id in new[] { yesId, noId })
        {
            (await host.PostAsJsonAsync("/api/v1/invites", new { toPlayerId = id, kind = "room", roomCode = code })).EnsureSuccessStatusCode();
        }

        Assert.Equal("Pending", (await InviteOf(host, code, yesId)).GetProperty("status").GetString());

        (await yes.PostAsync($"/api/v1/rooms/{code}/join", null)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.NoContent, (await no.PostAsync($"/api/v1/rooms/{code}/invites/decline", null)).StatusCode);

        Assert.Equal("Accepted", (await InviteOf(host, code, yesId)).GetProperty("status").GetString());
        Assert.Equal("Declined", (await InviteOf(host, code, noId)).GetProperty("status").GetString());
        // Asking again starts over.
        (await host.PostAsJsonAsync("/api/v1/invites", new { toPlayerId = noId, kind = "room", roomCode = code })).EnsureSuccessStatusCode();
        Assert.Equal("Pending", (await InviteOf(host, code, noId)).GetProperty("status").GetString());
    }

    [Fact]
    public async Task Nobody_in_a_game_is_invited_or_challenged_and_the_list_says_who_they_play()
    {
        var (busy, busyId) = await _factory.PlayerAsync("Busy Bee");
        var match = (await (await busy.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 3, auction = false })).Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match;
        var botName = match.Players.Single(p => p.IsBot).DisplayName;

        var (host, _) = await _factory.PlayerAsync("Would Invite");
        var code = await NewRoom(host);
        var room = await host.PostAsJsonAsync("/api/v1/invites", new { toPlayerId = busyId, kind = "room", roomCode = code });
        Assert.Equal("PLAYER_IN_GAME", await TestAuth.CodeOf(room));
        var duel = await host.PostAsJsonAsync("/api/v1/invites", new { toPlayerId = busyId, kind = "duel", scoreTarget = 3 });
        Assert.Equal("PLAYER_IN_GAME", await TestAuth.CodeOf(duel));
        var challenge = await host.PostAsJsonAsync("/api/v1/challenges", new { challengedPlayerId = busyId, scoreTarget = 3 });
        Assert.Equal("PLAYER_IN_GAME", await TestAuth.CodeOf(challenge));
        // Nothing reached them, and the room has no invite for them.
        Assert.Empty((await host.GetFromJsonAsync<JsonElement>($"/api/v1/rooms/{code}")).GetProperty("invites").EnumerateArray());

        var view = _factory.Services.GetRequiredService<PresenceService>().View(_factory.Services.GetRequiredService<InMemoryStore>().Players[busyId]);
        Assert.Equal("InMatch", view.Status);
        Assert.Equal(match.MatchId, view.MatchId);
        Assert.Equal(botName, Assert.Single(view.PlayingWith!).DisplayName);
    }

    [Fact]
    public async Task Lagos_Life_players_are_never_asked_to_verify_an_email_to_buy()
    {
        var res = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/vatar", new { session = $"sess|test|t_{Guid.NewGuid():N}|Shopper" });
        var lagosId = (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("player").GetProperty("id").GetString()!;
        var (_, webId) = await _factory.PlayerAsync("Unverified Web");
        var store = _factory.Services.GetRequiredService<InMemoryStore>();
        var security = _factory.Services.GetRequiredService<AccountSecurity>();

        security.RequireVerified(store.Players[lagosId], "buy coins");
        var refused = Assert.Throws<ApiException>(() => security.RequireVerified(store.Players[webId], "buy coins"));
        Assert.Equal("EMAIL_NOT_VERIFIED", refused.Code);
    }
}
