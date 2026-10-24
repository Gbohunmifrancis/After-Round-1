using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Game;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

/// <summary>
/// Two people in a room can always play (RoomService.StartAsync): someone with the room screen open is here even without a lobby
/// connection, and a computer match left running doesn't keep them off the table. Dealt bots are any bot, at the difficulty asked for.
/// </summary>
public class RoomStartTests : IClassFixture<MatchClockFactory>
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } };
    private readonly MatchClockFactory _factory;

    public RoomStartTests(MatchClockFactory factory) => _factory = factory;

    private static async Task<MatchEnvelope> Env(HttpClient c, string matchId) => (await c.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;

    private async Task<(HttpClient Host, HttpClient Guest, string GuestId, string Code)> TwoInARoom()
    {
        var (host, _) = await _factory.PlayerAsync("Room Host");
        var (guest, guestId) = await _factory.PlayerAsync("Room Guest");
        var room = await (await host.PostAsJsonAsync("/api/v1/rooms", new { mode = "1v1", auction = false })).Content.ReadFromJsonAsync<JsonElement>();
        var code = room.GetProperty("code").GetString()!;
        (await guest.PostAsync($"/api/v1/rooms/{code}/join", null)).EnsureSuccessStatusCode();
        return (host, guest, guestId, code);
    }

    private static async Task<string> StartAndOpen(HttpClient host, HttpClient guest, string code)
    {
        var res = await host.PostAsync($"/api/v1/rooms/{code}/start", null);
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        var matchId = (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("match").GetProperty("matchId").GetString()!;
        (await guest.GetAsync($"/api/v1/matches/{matchId}")).EnsureSuccessStatusCode();
        return matchId;
    }

    private static async Task WaitPlaying(HttpClient c, string matchId)
    {
        for (var i = 0; i < 200 && (await Env(c, matchId)).Match.Phase != "TargetSelection"; i++) await Task.Delay(50);
        var view = (await Env(c, matchId)).Match;
        Assert.Equal("TargetSelection", view.Phase);
        Assert.Equal(2, view.Players.Count(p => p.Active));
    }

    [Fact]
    public async Task Someone_with_the_room_screen_open_is_seated_without_a_lobby_connection()
    {
        // The guest never opens a lobby connection (the phone app's room screen, a dropped socket): their room screen polls the room.
        var (host, guest, guestId, code) = await TwoInARoom();
        var seen = await guest.GetFromJsonAsync<JsonElement>($"/api/v1/rooms/{code}");
        Assert.True(seen.GetProperty("players").EnumerateArray().Single(p => p.GetProperty("playerId").GetString() == guestId).GetProperty("online").GetBoolean());

        var matchId = await StartAndOpen(host, guest, code);
        await WaitPlaying(host, matchId);
    }

    [Fact]
    public async Task A_computer_match_left_running_is_forfeited_for_the_room()
    {
        var (host, guest, guestId, code) = await TwoInARoom();
        var solo = await (await guest.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 3, auction = false })).Content.ReadFromJsonAsync<MatchEnvelope>(Json);
        await guest.GetAsync($"/api/v1/rooms/{code}");

        var matchId = await StartAndOpen(host, guest, code);
        await WaitPlaying(host, matchId);
        var orchestrator = _factory.Services.GetRequiredService<MatchOrchestrator>();
        Assert.Equal(matchId, orchestrator.ActiveMatchFor(guestId)!.MatchId);
        Assert.False(orchestrator.Require(solo!.Match.MatchId).IsActive);
    }

    [Fact]
    public async Task A_dealt_bot_plays_at_the_difficulty_asked_for()
    {
        var (c, _) = await _factory.PlayerAsync("Chill Player");
        var match = (await (await c.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 3, auction = false })).Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match;
        Assert.Equal("Chill", match.BotDifficulty);
        (await c.PostAsync($"/api/v1/matches/{match.MatchId}/leave", null)).EnsureSuccessStatusCode();

        // Picked on the Play page: that character, at the difficulty asked for; a character that isn't a bot is refused.
        var store = _factory.Services.GetRequiredService<AfterRound1.Api.Infrastructure.InMemoryStore>();
        var pick = store.Catalog.Values.First(x => x.Category == AfterRound1.Api.Domain.CatalogCategory.Character && x.BotDifficulty is not null && !x.StoryOnly && x.BotDifficulty != AfterRound1.Rules.Bots.BotDifficulty.Chill);
        var chosen = (await (await c.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 3, auction = false, characterId = pick.Id })).Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match;
        Assert.Equal("Chill", chosen.BotDifficulty);
        Assert.Equal(pick.Id, chosen.Players.Single(p => p.IsBot).CharacterId);
        (await c.PostAsync($"/api/v1/matches/{chosen.MatchId}/leave", null)).EnsureSuccessStatusCode();
        var notBot = store.Catalog.Values.First(x => x.Category == AfterRound1.Api.Domain.CatalogCategory.Character && x.BotDifficulty is null);
        Assert.Equal("NOT_A_BOT", await TestAuth.CodeOf(await c.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 3, characterId = notBot.Id })));

        var room = await (await c.PostAsJsonAsync("/api/v1/rooms", new { mode = "group", maxPlayers = 4 })).Content.ReadFromJsonAsync<JsonElement>();
        var code = room.GetProperty("code").GetString()!;
        var seated = await (await c.PostAsJsonAsync($"/api/v1/rooms/{code}/bots", new { difficulty = "Oga" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Oga", seated.GetProperty("players").EnumerateArray().Single(p => p.GetProperty("isBot").GetBoolean()).GetProperty("difficulty").GetString());
    }
}
