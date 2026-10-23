using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Contracts;

namespace AfterRound1.Api.Tests;

/// <summary>
/// Lagos Life welcome games and rewards (LagosLifeOptions.WelcomeGames, MatchOrchestrator.LagosWelcomeRewards): a new player's first
/// computer matches are against an easy bot that calls after them; the first win pays a one-time bonus; a one-point loss in a welcome
/// game pays a small "good game".
/// </summary>
public class LagosWelcomeTests : IClassFixture<LagosStakeFactory>
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } };
    private readonly LagosStakeFactory _factory;

    public LagosWelcomeTests(LagosStakeFactory factory) => _factory = factory;

    private async Task<(HttpClient Client, string PlayerId)> LagosAsync(string name)
    {
        var res = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/vatar", new { session = $"sess|test|t_{Guid.NewGuid():N}|{name}" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var session = await res.Content.ReadFromJsonAsync<JsonElement>();
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", session.GetProperty("accessToken").GetString());
        return (client, session.GetProperty("player").GetProperty("id").GetString()!);
    }

    private static async Task<MatchEnvelope> Env(HttpClient c, string matchId) => (await c.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;

    private static async Task WaitPhase(HttpClient c, string matchId, string phase)
    {
        for (var i = 0; i < 300 && (await Env(c, matchId)).Match.Phase != phase; i++) await Task.Delay(50);
        Assert.Equal(phase, (await Env(c, matchId)).Match.Phase);
    }

    /// <summary>A first-to-1 challenge between two people that <paramref name="a"/> wins 1–0.</summary>
    private static async Task<MatchResultView> AWinsAChallenge(HttpClient a, HttpClient b, string bId)
    {
        var ch = await (await a.PostAsJsonAsync("/api/v1/challenges", new { challengedPlayerId = bId, scoreTarget = 1, useAuction = false })).Content.ReadFromJsonAsync<JsonElement>();
        var accept = await b.PostAsync($"/api/v1/challenges/{ch.GetProperty("id").GetString()}/accept", null);
        accept.EnsureSuccessStatusCode();
        var matchId = (await accept.Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match.MatchId;
        (await a.GetAsync($"/api/v1/matches/{matchId}")).EnsureSuccessStatusCode();
        await WaitPhase(a, matchId, "TargetSelection");
        var round = (await Env(a, matchId)).Match.RoundId;
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = 5 });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = 9 });
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await WaitPhase(a, matchId, "FingerSelection");
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/finger", new { value = 2 });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/finger", new { value = 3 });
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        for (var i = 0; i < 300 && (await Env(a, matchId)).Match.Result is null; i++) await Task.Delay(50);
        return (await Env(a, matchId)).Match.Result!;
    }

    [Fact]
    public async Task A_new_players_computer_match_is_an_easy_bot_that_calls_after_them()
    {
        var (c, _) = await LagosAsync("Newcomer");
        var match = (await (await c.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Oga", scoreTarget = 3 })).Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match;
        Assert.True(match.Welcome);
        Assert.Equal("Chill", match.BotDifficulty);
        var botId = match.Players.Single(p => p.IsBot).PlayerId;

        // The bot doesn't call while the player hasn't, right up to the pick clock.
        await WaitPhase(c, match.MatchId, "TargetSelection");
        var view = (await Env(c, match.MatchId)).Match;
        while (DateTimeOffset.UtcNow < view.PhaseDeadline!.Value.AddMilliseconds(-400))
        {
            Assert.DoesNotContain(botId, (await Env(c, match.MatchId)).Match.TargetLocked);
            await Task.Delay(200);
        }

        // Once the player has called (here, the pick clock: a nudge, then they call), the bot calls too and the round goes on.
        var round = (await Env(c, match.MatchId)).Match.RoundId;
        await c.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = 5 });
        await c.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await WaitPhase(c, match.MatchId, "FingerSelection");

        // A web player (not Lagos Life) gets the bot they asked for.
        var (web, _) = await _factory.PlayerAsync("Web Newcomer");
        var normal = (await (await web.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Oga", scoreTarget = 3 })).Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match;
        Assert.False(normal.Welcome);
        Assert.Equal("Oga", normal.BotDifficulty);
    }

    [Fact]
    public async Task The_first_win_pays_a_bonus_once_and_a_one_point_welcome_loss_is_a_good_game()
    {
        var (a, _) = await LagosAsync("First Winner");
        var (b, bId) = await LagosAsync("Close Loser");
        var first = await AWinsAChallenge(a, b, bId);
        var aId = first.Winners.Single();

        var bonus = first.Rewards[aId].Lines.Where(l => l.Label == "First win bonus!").ToList();
        Assert.Equal(100, bonus.Single(l => l.Currency == "RoundPoints").Amount);
        // Paid in full: Lagos Life's half-coins rule doesn't shrink it.
        Assert.Equal(50, bonus.Single(l => l.Currency == "GameCoins").Amount);
        var good = first.Rewards[bId].Lines.Where(l => l.Label.StartsWith("Good game")).ToList();
        Assert.Equal(25, good.Single(l => l.Currency == "RoundPoints").Amount);
        Assert.Equal(10, good.Single(l => l.Currency == "GameCoins").Amount);

        // Only the first win ever.
        var second = await AWinsAChallenge(a, b, bId);
        Assert.DoesNotContain(second.Rewards[aId].Lines, l => l.Label == "First win bonus!");

        // Web players get neither.
        var (w1, _) = await _factory.PlayerAsync("Web Winner");
        var (w2, w2Id) = await _factory.PlayerAsync("Web Loser");
        var web = await AWinsAChallenge(w1, w2, w2Id);
        Assert.DoesNotContain(web.Rewards.Values.SelectMany(r => r.Lines), l => l.Label == "First win bonus!" || l.Label.StartsWith("Good game"));
    }
}
