using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Game;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

public sealed class MatchClockFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Game:FixedSeed"] = "77",
        ["Game:LobbyCountdownSeconds"] = "0",
        ["Game:RevealSeconds"] = "0",
        ["Game:ReconnectGraceSeconds"] = "600",
    };
}

/// <summary>
/// Every game against people (rooms, quick matches, challenges) runs on a match clock (RoomService, MatchOrchestrator.EndOnTime): when it runs out the leader wins; level at the top
/// is a draw that shares the win prize equally, with no slap duel.
/// </summary>
public class MatchClockTests : IClassFixture<MatchClockFactory>
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } };
    private readonly MatchClockFactory _factory;

    public MatchClockTests(MatchClockFactory factory) => _factory = factory;

    private static async Task<MatchEnvelope> Env(HttpClient c, string matchId) => (await c.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;

    private static async Task WaitPhase(HttpClient c, string matchId, params string[] phases)
    {
        for (var i = 0; i < 300 && Array.IndexOf(phases, (await Env(c, matchId)).Match.Phase) < 0; i++) await Task.Delay(50);
        Assert.Contains((await Env(c, matchId)).Match.Phase, phases);
    }

    /// <summary>A 1v1 room of two people, started, with both at the table.</summary>
    private async Task<(HttpClient A, string AId, HttpClient B, string BId, string MatchId)> RoomMatch(string slapDuel)
    {
        var (a, aId) = await _factory.PlayerAsync("Clock A");
        var (b, bId) = await _factory.PlayerAsync("Clock B");
        var room = await (await a.PostAsJsonAsync("/api/v1/rooms", new { mode = "1v1", scoreTarget = 5, auction = false, slapDuel, timeLimitMinutes = 3 })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(3, room.GetProperty("timeLimitMinutes").GetInt32());
        var code = room.GetProperty("code").GetString()!;
        (await b.PostAsync($"/api/v1/rooms/{code}/join", null)).EnsureSuccessStatusCode();
        _factory.Services.GetRequiredService<PresenceService>().Connected(bId);
        var start = await (await a.PostAsync($"/api/v1/rooms/{code}/start", null)).Content.ReadFromJsonAsync<JsonElement>();
        var matchId = start.GetProperty("match").GetProperty("matchId").GetString()!;
        (await b.GetAsync($"/api/v1/matches/{matchId}")).EnsureSuccessStatusCode();
        return (a, aId, b, bId, matchId);
    }

    /// <summary>One round: A calls 5, B calls 9, and the hands decide who (if anyone) hits.</summary>
    private static async Task PlayRound(HttpClient a, HttpClient b, string matchId, int fa, int fb)
    {
        await WaitPhase(a, matchId, "TargetSelection");
        var round = (await Env(a, matchId)).Match.RoundId;
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = 5 });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = 9 });
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await WaitPhase(a, matchId, "FingerSelection");
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/finger", new { value = fa });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/finger", new { value = fb });
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
    }

    /// <summary>Runs the clock out (the ticker ends the match on its next pass).</summary>
    private void ClockOut(string matchId)
    {
        var s = _factory.Services.GetRequiredService<MatchOrchestrator>().Require(matchId);
        lock (s.Lock)
        {
            s.EndsAt = DateTimeOffset.UtcNow.AddSeconds(-1);
        }
    }

    [Fact]
    public async Task A_room_picks_its_clock_and_it_starts_with_the_first_round()
    {
        var (c, _) = await _factory.PlayerAsync("Clock Host");
        var picked = await (await c.PostAsJsonAsync("/api/v1/rooms", new { mode = "group", maxPlayers = 4, timeLimitMinutes = 10 })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(10, picked.GetProperty("timeLimitMinutes").GetInt32());
        // Anything but 3, 5 or 10 minutes is the default 5; there is no room without a clock.
        var odd = await (await c.PostAsJsonAsync("/api/v1/rooms", new { mode = "group", maxPlayers = 4, timeLimitMinutes = 0 })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(5, odd.GetProperty("timeLimitMinutes").GetInt32());

        var (a, _, _, _, matchId) = await RoomMatch("Off");
        await WaitPhase(a, matchId, "TargetSelection");
        var endsAt = (await Env(a, matchId)).Match.EndsAt;
        Assert.NotNull(endsAt);
        Assert.InRange((endsAt!.Value - DateTimeOffset.UtcNow).TotalSeconds, 170, 181);
    }

    [Fact]
    public async Task Quick_matches_challenges_and_computer_games_run_on_the_clock()
    {
        async Task<double?> SecondsLeft(HttpClient a, HttpClient b, string matchId)
        {
            (await b.GetAsync($"/api/v1/matches/{matchId}")).EnsureSuccessStatusCode();
            await WaitPhase(a, matchId, "TargetSelection");
            var endsAt = (await Env(a, matchId)).Match.EndsAt;
            await a.PostAsync($"/api/v1/matches/{matchId}/leave", null);
            return endsAt is { } e ? (e - DateTimeOffset.UtcNow).TotalSeconds : null;
        }

        var (q1, _) = await _factory.PlayerAsync("Quick One");
        var (q2, _) = await _factory.PlayerAsync("Quick Two");
        await q1.PostAsJsonAsync("/api/v1/matchmaking/queue", new { scoreTarget = 9 });
        var paired = await (await q2.PostAsJsonAsync("/api/v1/matchmaking/queue", new { scoreTarget = 9 })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.InRange((await SecondsLeft(q1, q2, paired.GetProperty("matchId").GetString()!))!.Value, 290, 301);

        var (c1, _) = await _factory.PlayerAsync("Challenger");
        var (c2, c2Id) = await _factory.PlayerAsync("Challenged");
        var ch = await (await c1.PostAsJsonAsync("/api/v1/challenges", new { challengedPlayerId = c2Id, scoreTarget = 3, useAuction = false })).Content.ReadFromJsonAsync<JsonElement>();
        var accepted = await (await c2.PostAsync($"/api/v1/challenges/{ch.GetProperty("id").GetString()}/accept", null)).Content.ReadFromJsonAsync<MatchEnvelope>(Json);
        Assert.InRange((await SecondsLeft(c2, c1, accepted!.Match.MatchId))!.Value, 290, 301);

        var (solo, _) = await _factory.PlayerAsync("Solo");
        var cpu = (await (await solo.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 3, auction = false })).Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match;
        await WaitPhase(solo, cpu.MatchId, "TargetSelection");
        var cpuEnds = (await Env(solo, cpu.MatchId)).Match.EndsAt;
        Assert.NotNull(cpuEnds);
        Assert.InRange((cpuEnds!.Value - DateTimeOffset.UtcNow).TotalSeconds, 290, 301);
    }

    [Fact]
    public async Task Level_when_time_runs_out_is_a_draw_that_shares_the_win_prize_with_no_slap()
    {
        // Slap duel on stakes: a draw still has none.
        var (a, aId, b, bId, matchId) = await RoomMatch("Stakes");
        await PlayRound(a, b, matchId, 2, 3); // 5: A
        await PlayRound(a, b, matchId, 4, 5); // 9: B
        await WaitPhase(a, matchId, "TargetSelection");
        ClockOut(matchId);
        await WaitPhase(a, matchId, "Completed");

        var result = (await Env(a, matchId)).Match.Result!;
        Assert.Equal("Drawn", result.Outcome);
        Assert.True(result.TimeUp);
        Assert.Empty(result.Winners);
        Assert.Equal(new[] { aId, bId }.Order(), result.SharedDraw!.Order());
        Assert.Empty(result.Duels ?? []);
        var lineA = Assert.Single(result.Rewards[aId].Lines, l => l.Currency == "RoundPoints" && l.Label.StartsWith("Draw on time"));
        var lineB = Assert.Single(result.Rewards[bId].Lines, l => l.Currency == "RoundPoints" && l.Label.StartsWith("Draw on time"));
        Assert.Equal(50, lineA.Amount);
        Assert.Equal(lineA.Amount, lineB.Amount);
        Assert.Equal(result.Rewards[aId].GameCoins, result.Rewards[bId].GameCoins);
    }

    [Fact]
    public async Task Ahead_when_time_runs_out_wins()
    {
        var (a, aId, b, bId, matchId) = await RoomMatch("Off");
        await PlayRound(a, b, matchId, 2, 3); // 5: A leads 1-0
        await WaitPhase(a, matchId, "TargetSelection");
        ClockOut(matchId);
        await WaitPhase(a, matchId, "Completed");

        var result = (await Env(b, matchId)).Match.Result!;
        Assert.Equal("Won", result.Outcome);
        Assert.True(result.TimeUp);
        Assert.Equal(new[] { aId }, result.Winners);
        Assert.Empty(result.SharedDraw ?? []);
        Assert.Contains(result.Rewards[aId].Lines, l => l.Label == "Match win");
        Assert.DoesNotContain(result.Rewards[bId].Lines, l => l.Label.StartsWith("Draw on time"));
    }
}
