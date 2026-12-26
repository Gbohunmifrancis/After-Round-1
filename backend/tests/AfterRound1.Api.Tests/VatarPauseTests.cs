using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Game;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

/// <summary>
/// A Vatar world pauses the game when the phone goes to the background or its pay sheet opens, and asks that timers stop until it goes on
/// (docs/vatar.md). A match in which nobody else is waiting stands still for that time (MatchOrchestrator.Pause).
/// </summary>
public class VatarPauseTests : IClassFixture<VatarFactory>
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } };
    private readonly VatarFactory _factory;

    public VatarPauseTests(VatarFactory factory) => _factory = factory;

    private async Task<HttpClient> LagosAsync(string name)
    {
        var res = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/vatar", new { session = $"sess|test|t_{Guid.NewGuid().ToString("N")[..12]}|{name}" });
        res.EnsureSuccessStatusCode();
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("accessToken").GetString());
        return client;
    }

    private static async Task<MatchView> View(HttpClient c, string matchId) => (await c.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!.Match;

    private static async Task<MatchView> WaitFor(HttpClient c, string matchId, Func<MatchView, bool> done)
    {
        for (var until = DateTime.UtcNow.AddSeconds(20); DateTime.UtcNow < until; await Task.Delay(25))
        {
            var m = await View(c, matchId);
            if (done(m)) return m;
        }

        throw new TimeoutException($"Never came; the match is in {(await View(c, matchId)).Phase}");
    }

    /// <summary>The computer makes its next move at once. (In a player's first games it takes up to six seconds for each.)</summary>
    private void Hurry(string matchId)
    {
        var s = _factory.Services.GetRequiredService<MatchOrchestrator>().Require(matchId);
        lock (s.Lock)
        {
            foreach (var a in s.BotActions) a.DueAt = DateTimeOffset.MinValue;
        }
    }

    /// <summary>A match against the computer, at the first number pick.</summary>
    private static async Task<string> AgainstTheComputer(HttpClient c, int scoreTarget = 3, bool useAuction = false)
    {
        var start = await c.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Sharp", scoreTarget, useAuction });
        start.EnsureSuccessStatusCode();
        var id = (await start.Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match.MatchId;
        await WaitFor(c, id, m => m.Phase == "TargetSelection");
        return id;
    }

    /// <summary>Asks for a pause or its end; whether the match stands still afterwards.</summary>
    private static async Task<bool> Pause(HttpClient c, string matchId, bool paused)
    {
        var res = await c.PostAsJsonAsync($"/api/v1/matches/{matchId}/pause", new { paused });
        res.EnsureSuccessStatusCode();
        return (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("paused").GetBoolean();
    }

    /// <summary>Time goes by at this table: everything it has noted lies that much further back. Then the ticker gets three passes.</summary>
    private async Task Later(string matchId, TimeSpan by)
    {
        var s = _factory.Services.GetRequiredService<MatchOrchestrator>().Require(matchId);
        lock (s.Lock)
        {
            s.PausedAt -= by;
            s.PhaseDeadline -= by;
            s.EndsAt -= by;
            foreach (var p in s.Players) p.LastSeenAt -= by;
            foreach (var a in s.Round!.Auctions.Values) a.ClosesAt -= by;
        }

        await Task.Delay(800);
    }

    [Fact]
    public async Task A_match_against_the_computer_stands_still_and_goes_on_where_it_was()
    {
        var me = await LagosAsync("Called Away");
        var matchId = await AgainstTheComputer(me, useAuction: true);
        Assert.True(await Pause(me, matchId, true));
        var before = await View(me, matchId);
        Assert.True(before.Paused);

        // Five minutes: longer than a pick may take and than anyone may be away.
        await Later(matchId, TimeSpan.FromMinutes(5));
        var during = await View(me, matchId);
        Assert.True(during.Paused);
        Assert.Equal(("TargetSelection", before.RoundId, false), (during.Phase, during.RoundId, during.Overtime));
        Assert.Equal(before.TargetLocked, during.TargetLocked);

        Assert.False(await Pause(me, matchId, false));
        var after = await View(me, matchId);
        Assert.False(after.Paused);
        Assert.Equal(("TargetSelection", before.RoundId, false), (after.Phase, after.RoundId, after.Overtime));
        // As much time to pick, and to play, as when it stopped.
        Assert.InRange(Left(after.PhaseDeadline, after) - Left(before.PhaseDeadline, before), -3, 0.5);
        Assert.InRange(Left(after.EndsAt, after) - Left(before.EndsAt, before), -3, 0.5);
        Assert.InRange(Left(after.Auctions[0].ClosesAt, after) - Left(before.Auctions[0].ClosesAt, before), -3, 0.5);

        static double Left(DateTimeOffset? end, MatchView m) => (end!.Value - m.ServerTime).TotalSeconds;
    }

    [Fact]
    public async Task A_move_goes_on_with_the_match()
    {
        var me = await LagosAsync("Straight Back");
        var matchId = await AgainstTheComputer(me);
        Assert.True(await Pause(me, matchId, true));
        await Later(matchId, TimeSpan.FromMinutes(2));

        var round = (await View(me, matchId)).RoundId;
        (await me.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = 5 })).EnsureSuccessStatusCode();
        var after = await View(me, matchId);
        Assert.False(after.Paused);
        Assert.True(after.PhaseDeadline > after.ServerTime);
    }

    [Fact]
    public async Task A_game_that_never_comes_back_does_not_hold_its_match_for_ever()
    {
        var me = await LagosAsync("Gone Home");
        var matchId = await AgainstTheComputer(me);
        Assert.True(await Pause(me, matchId, true));
        await Later(matchId, TimeSpan.FromMinutes(11));
        Assert.False((await View(me, matchId)).Paused);
    }

    [Fact]
    public async Task Other_people_at_the_table_are_not_made_to_wait()
    {
        var a = await LagosAsync("Table A");
        var b = await LagosAsync("Table B");
        var bId = (await b.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("player").GetProperty("id").GetString()!;
        var ch = await (await a.PostAsJsonAsync("/api/v1/challenges", new { challengedPlayerId = bId, scoreTarget = 3, useAuction = false })).Content.ReadFromJsonAsync<JsonElement>();
        var accept = await b.PostAsync($"/api/v1/challenges/{ch.GetProperty("id").GetString()}/accept", null);
        accept.EnsureSuccessStatusCode();
        var matchId = (await accept.Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match.MatchId;
        await WaitFor(a, matchId, m => m.Phase == "TargetSelection");

        Assert.False(await Pause(a, matchId, true));
        Assert.False((await View(b, matchId)).Paused);
    }

    [Fact]
    public async Task Only_a_player_of_a_world_at_that_table_can_pause_it()
    {
        var (web, _) = await _factory.PlayerAsync("Web Player");
        var theirs = await AgainstTheComputer(web);
        Assert.False(await Pause(web, theirs, true));

        var stranger = await LagosAsync("Stranger");
        Assert.False(await Pause(stranger, theirs, true));
        Assert.False((await View(web, theirs)).Paused);
    }

    [Fact]
    public async Task A_slap_duel_that_was_interrupted_starts_over()
    {
        var me = await LagosAsync("Mid Slap");
        var matchId = await AgainstTheComputer(me, scoreTarget: 1);
        await Win(me, matchId);
        var duel = (await WaitFor(me, matchId, m => m.Phase == "SlapDuel" && m.Duel is { Status: "Live" })).Duel!;
        Assert.True(await Pause(me, matchId, true));
        await Later(matchId, TimeSpan.FromMinutes(3));
        var during = (await View(me, matchId)).Duel!;
        Assert.Equal((duel.DuelId, "Live", false, false), (during.DuelId, during.Status, during.SlapperPressed, during.DefenderPressed));

        Assert.False(await Pause(me, matchId, false));
        var again = (await View(me, matchId)).Duel!;
        Assert.Equal((duel.DuelId, duel.Index, "Live"), (again.DuelId, again.Index, again.Status));
        // The whole gauge again: the needle starts after the intro, and every press counts from there.
        Assert.True(again.StartsAtMs > duel.StartsAtMs);
        Assert.InRange(again.StartsAtMs - again.ServerNowMs, -1500, 200);
        Assert.Equal(1, again.Count);
    }

    /// <summary>Calls 5 and lays exactly what makes the total 5: a first-to-1 match is won in its first round.</summary>
    private async Task Win(HttpClient me, string matchId)
    {
        var round = (await View(me, matchId)).RoundId;
        (await me.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = 5 })).EnsureSuccessStatusCode();
        (await me.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { })).EnsureSuccessStatusCode();
        var bot = (await WaitFor(me, matchId, m =>
        {
            Hurry(matchId);
            return m.Phase == "FingerSelection" && m.FingerLocked.Count == 1;
        })).FingerLocked[0];
        var laid = _factory.Services.GetRequiredService<MatchOrchestrator>().Require(matchId).Round!.Fingers[bot];
        (await me.PostAsJsonAsync($"/api/v1/rounds/{round}/finger", new { value = 5 - laid })).EnsureSuccessStatusCode();
        (await me.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { })).EnsureSuccessStatusCode();
    }
}
