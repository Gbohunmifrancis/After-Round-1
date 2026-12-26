using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Payments;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

/// <summary>Lagos Life with small league groups (4), so splitting and promotion are quick to set up.</summary>
public sealed class LagosLeagueFactory : AppFactory
{
    public FakeVatar Vatar { get; } = new();

    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Leagues:GroupSize"] = "4",
        ["Leagues:PromoteTop"] = "1",
        ["Leagues:RelegateBottom"] = "1",
        ["Game:FixedSeed"] = "77",
        ["Game:LobbyCountdownSeconds"] = "0",
        ["Game:RevealSeconds"] = "0",
        ["Game:ReconnectGraceSeconds"] = "600",
        ["Game:DuelIntroMs"] = "150",
        ["Game:DuelResolveMs"] = "100",
        ["Game:DuelGapMs"] = "50",
    };

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(s => s.AddSingleton<IVatarClient>(Vatar));
    }
}

public class LagosMissionsAndLeaguesTests : IClassFixture<LagosLeagueFactory>
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } };
    private readonly LagosLeagueFactory _factory;

    public LagosMissionsAndLeaguesTests(LagosLeagueFactory factory) => _factory = factory;

    private async Task<(HttpClient Client, string PlayerId)> LagosAsync(string name)
    {
        // Live Lagos Life players: league coins never go to the sandbox world's testers.
        var vid = "p_" + Guid.NewGuid().ToString("N")[..12];
        var res = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/vatar", new { session = $"sess|{VatarMode.Live}|{vid}|{name}" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var session = await res.Content.ReadFromJsonAsync<JsonElement>();
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", session.GetProperty("accessToken").GetString());
        return (client, session.GetProperty("player").GetProperty("id").GetString()!);
    }

    private static async Task<JsonElement> Ledger(HttpClient c) => await c.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger");

    [Fact]
    public void Each_day_has_one_easy_one_medium_and_one_hard_mission_mostly_against_people()
    {
        var day = new DateOnly(2026, 10, 12);
        var solos = 0;
        for (var i = 0; i < 300; i++)
        {
            var picks = MissionService.Pick($"pl_{i}", day);
            Assert.Equal(new[] { 0, 1, 2 }, picks.Select(p => p.Difficulty));
            Assert.Equal(3, picks.Select(p => p.Kind).Distinct().Count());
            Assert.True(picks.Count(p => p.Solo) <= 1);
            solos += picks.Count(p => p.Solo);
            // The same player and day always get the same three; the next day is drawn again.
            Assert.Equal(picks.Select(p => p.Id), MissionService.Pick($"pl_{i}", day).Select(p => p.Id));
        }

        Assert.InRange(solos, 1, 300 * 3 / 4);
        Assert.Contains(Enumerable.Range(0, 50), i => !MissionService.Pick($"pl_{i}", day).Select(p => p.Id).SequenceEqual(MissionService.Pick($"pl_{i}", day.AddDays(1)).Select(p => p.Id)));
    }

    [Fact]
    public void No_mission_asks_for_a_win_with_coins_at_stake() =>
        Assert.DoesNotContain(MissionService.Pool, m => m.Title.Contains("stake", StringComparison.OrdinalIgnoreCase));

    [Fact]
    public async Task Missions_pay_round_points_once_and_all_three_pay_a_few_coins()
    {
        var (c, id) = await LagosAsync("Mission Runner");
        var missions = _factory.Services.GetRequiredService<MissionService>();
        var view = await c.GetFromJsonAsync<MissionsView>("/api/v1/lagos/missions", Json);
        Assert.Equal(3, view!.Missions.Count);
        Assert.Equal(new[] { "easy", "medium", "hard" }, view.Missions.Select(m => m.Difficulty));
        Assert.Equal(new long[] { 50, 100, 200 }, view.Missions.Select(m => m.RoundPoints));
        Assert.All(view.Missions, m => Assert.Equal(0, m.Progress));
        Assert.Equal(30, view.AllDoneCoins);

        // Halfway on the first one: no reward yet.
        var first = Enum.Parse<MissionKind>(view.Missions[0].Kind);
        if (view.Missions[0].Target > 1)
        {
            Assert.Empty(missions.Record(id, first));
        }

        var everything = Enum.GetValues<MissionKind>().ToDictionary(k => k, _ => 50);
        var done = missions.Record(id, everything);
        Assert.Equal(3, done.Count);
        Assert.True(done[^1].AllDone);
        Assert.Equal(30, done[^1].BonusCoins);
        Assert.Empty(missions.Record(id, everything));

        var ledger = await Ledger(c);
        var rewards = ledger.EnumerateArray().Where(e => e.GetProperty("reasonCode").GetString() == MissionService.RewardReason).Select(e => e.GetProperty("amount").GetInt64()).Order().ToList();
        Assert.Equal(new long[] { 50, 100, 200 }, rewards);
        Assert.Single(ledger.EnumerateArray(), e => e.GetProperty("reasonCode").GetString() == MissionService.BonusReason && e.GetProperty("amount").GetInt64() == 30);

        view = await c.GetFromJsonAsync<MissionsView>("/api/v1/lagos/missions", Json);
        Assert.True(view!.AllDone);
        Assert.True(view.BonusPaid);
        Assert.All(view.Missions, m => Assert.Equal(m.Target, m.Progress));

        // Mission points count in the league, not on the Crown of Lagos board (matches against people only).
        var league = await c.GetFromJsonAsync<LeagueView>("/api/v1/lagos/league", Json);
        Assert.Equal("Bronze", league!.League);
        Assert.Equal(350, league.Me!.Points);
        var board = await c.GetFromJsonAsync<JsonElement>("/api/v1/leaderboards?scope=weekly&board=lagos");
        Assert.DoesNotContain(board.GetProperty("rows").EnumerateArray(), r => r.GetProperty("playerId").GetString() == id);
    }

    [Fact]
    public async Task Missions_are_for_Lagos_Life_players_but_the_league_is_for_everyone()
    {
        var (web, webId) = await _factory.PlayerAsync("Web Player");
        Assert.Equal(HttpStatusCode.NotFound, (await web.GetAsync("/api/v1/lagos/missions")).StatusCode);
        Assert.Empty(_factory.Services.GetRequiredService<MissionService>().Record(webId, Enum.GetValues<MissionKind>().ToDictionary(k => k, _ => 50)));

        var league = await web.GetFromJsonAsync<LeagueView>("/api/v1/leagues", Json);
        Assert.Equal("Bronze", league!.League);
        Assert.True(league.CanJoin);
        Assert.False(league.PrizeEligible);
        Assert.StartsWith("https://", league.LagosLifeUrl);

        var (lagos, _) = await LagosAsync("Lagos Viewer");
        Assert.True((await lagos.GetFromJsonAsync<LeagueView>("/api/v1/leagues", Json))!.PrizeEligible);
    }

    [Fact]
    public async Task Players_outside_Lagos_Life_rank_and_move_but_the_coins_go_only_to_Lagos_Life_players()
    {
        var leagues = _factory.Services.GetRequiredService<LeagueService>();
        var settlement = _factory.Services.GetRequiredService<LeagueSettlementService>();
        var at = DateTimeOffset.UtcNow.AddDays(-7 * 40);

        var (web, webId) = await _factory.PlayerAsync("Web Champion");
        var (l1, l1Id) = await LagosAsync("Lagos Second");
        var (l2, l2Id) = await LagosAsync("Lagos Third");
        var (l3, l3Id) = await LagosAsync("Lagos Fourth");
        leagues.AddPoints(webId, 900, at);
        leagues.AddPoints(l1Id, 800, at.AddMinutes(1));
        leagues.AddPoints(l2Id, 700, at.AddMinutes(2));
        leagues.AddPoints(l3Id, 600, at.AddMinutes(3));
        settlement.SettleFinishedWeeks();

        async Task<long> Prize(HttpClient c) => (await Ledger(c)).EnumerateArray()
            .Where(e => e.GetProperty("reasonCode").GetString() == "league_prize").Sum(e => e.GetProperty("amount").GetInt64());
        // First place is the web player's: promoted, no coins, and told what Lagos Life would have paid. Places are never handed down.
        Assert.Equal(0, await Prize(web));
        Assert.Equal(1, leagues.View(webId).Tier);
        Assert.Equal(30, await Prize(l1));
        Assert.Equal(20, await Prize(l2));
        Assert.Equal(0, await Prize(l3));
        var notices = await web.GetFromJsonAsync<JsonElement>("/api/v1/me/notices");
        Assert.Contains(notices.EnumerateArray(), n => n.GetProperty("kind").GetString() == "league" && n.GetProperty("body").GetString()!.Contains("available in Lagos Life"));
    }

    [Fact]
    public async Task A_match_against_a_person_counts_for_the_missions_and_the_league()
    {
        var (a, aId) = await LagosAsync("Lagos Winner");
        var (b, bId) = await _factory.PlayerAsync("Web Opponent");
        var ch = await (await a.PostAsJsonAsync("/api/v1/challenges", new { challengedPlayerId = bId, scoreTarget = 1, useAuction = false })).Content.ReadFromJsonAsync<JsonElement>();
        var accept = await b.PostAsync($"/api/v1/challenges/{ch.GetProperty("id").GetString()}/accept", null);
        accept.EnsureSuccessStatusCode();
        var matchId = (await accept.Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match.MatchId;

        async Task<MatchEnvelope> Env() => (await a.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;
        async Task WaitPhase(string phase)
        {
            for (var i = 0; i < 100 && (await Env()).Match.Phase != phase; i++) await Task.Delay(50);
        }

        // A calls 5, the hands make 5: A wins.
        await WaitPhase("TargetSelection");
        var round = (await Env()).Match.RoundId;
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = 5 });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = 9 });
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await WaitPhase("FingerSelection");
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/finger", new { value = 2 });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/finger", new { value = 3 });
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });

        MatchEnvelope env;
        var deadline = DateTime.UtcNow.AddSeconds(20);
        do
        {
            await Task.Delay(100);
            env = await Env();
        } while (env.Match.Phase != "Completed" && DateTime.UtcNow < deadline);
        Assert.Equal("Completed", env.Match.Phase);

        var view = await a.GetFromJsonAsync<MissionsView>("/api/v1/lagos/missions", Json);
        var counted = new[] { nameof(MissionKind.PlayPeople), nameof(MissionKind.WinPeople), nameof(MissionKind.ExactTotal) };
        Assert.All(view!.Missions.Where(m => counted.Contains(m.Kind)), m => Assert.True(m.Progress >= 1, $"{m.Id} should have moved"));
        // A mission finished by this match shows on the result.
        foreach (var m in view.Missions.Where(m => m.Done))
        {
            Assert.Contains(env.Match.Result!.Rewards[aId].Lines, r => r.Label == $"Mission: {m.Title}");
        }

        // The match's Round Points (and any mission's) put A in a Bronze group this week, and the web player B too (leagues are for
        // everyone; only Lagos Life players are marked for the prizes).
        var league = await a.GetFromJsonAsync<LeagueView>("/api/v1/leagues", Json);
        Assert.NotNull(league!.Me);
        Assert.True(league.Me!.Points > 0);
        Assert.Contains(league.Group!, r => r.PlayerId == aId && r.IsMe && r.LagosLife);
        var webLeague = await b.GetFromJsonAsync<LeagueView>("/api/v1/leagues", Json);
        Assert.NotNull(webLeague!.Me);
        Assert.False(webLeague.Me!.LagosLife);
    }

    [Fact]
    public async Task League_weeks_fill_groups_then_move_the_top_up_the_bottom_down_and_pay_the_top_three()
    {
        var leagues = _factory.Services.GetRequiredService<LeagueService>();
        var settlement = _factory.Services.GetRequiredService<LeagueSettlementService>();
        // A week long gone (nothing else in this suite plays it), and the one after.
        var at = DateTimeOffset.UtcNow.AddDays(-7 * 30);
        var week = leagues.WeekOf(at);
        var next = leagues.WeekOf(week.End.AddHours(1));

        var players = new List<(HttpClient Client, string Id)>();
        for (var i = 0; i < 6; i++)
        {
            players.Add(await LagosAsync($"League {i}"));
        }

        // Six join: a full group of 4, then a group of 2. Points 600, 500, ... so the first joined is first.
        for (var i = 0; i < players.Count; i++)
        {
            leagues.AddPoints(players[i].Id, 600 - i * 100, at.AddMinutes(i));
        }

        leagues.AddPoints(players[3].Id, 1, at.AddMinutes(10));
        Assert.True(settlement.SettleFinishedWeeks() >= 2);
        Assert.Equal(0, settlement.SettleFinishedWeeks());

        // Group 1 (players 0-3): 1st goes up to Silver with 50 coins, 2nd and 3rd stay with 30 and 20, 4th stays (Bronze is the floor).
        async Task<long> Prize(HttpClient c) => (await Ledger(c)).EnumerateArray()
            .Where(e => e.GetProperty("reasonCode").GetString() == "league_prize").Sum(e => e.GetProperty("amount").GetInt64());
        Assert.Equal(50, await Prize(players[0].Client));
        Assert.Equal(30, await Prize(players[1].Client));
        Assert.Equal(20, await Prize(players[2].Client));
        Assert.Equal(0, await Prize(players[3].Client));
        // Group 2 (players 4-5): its own top 3.
        Assert.Equal(50, await Prize(players[4].Client));
        Assert.Equal(30, await Prize(players[5].Client));

        // Next week: the promoted players start in Silver, everyone else in Bronze.
        Assert.Equal(1, leagues.View(players[0].Id).Tier);
        Assert.Equal(0, leagues.View(players[1].Id).Tier);
        Assert.Equal(1, leagues.View(players[4].Id).Tier);
        // The two Silver players share a group: the first goes up to Gold, the last drops back to Bronze (1 in 4 of a group of 4, so 1
        // of a group of 2). Skipping a week keeps your league.
        leagues.AddPoints(players[0].Id, 500, next.Start.AddMinutes(1));
        leagues.AddPoints(players[4].Id, 5, next.Start.AddMinutes(2));
        Assert.Equal(1, settlement.SettleFinishedWeeks());
        Assert.Equal(2, leagues.View(players[0].Id).Tier);
        Assert.Equal(0, leagues.View(players[4].Id).Tier);
        Assert.Equal(0, leagues.View(players[1].Id).Tier);
        Assert.Equal(120, await Prize(players[0].Client) - 50);

        // Notices tell each player how their week went.
        var notices = await players[0].Client.GetFromJsonAsync<JsonElement>("/api/v1/me/notices");
        Assert.Contains(notices.EnumerateArray(), n => n.GetProperty("kind").GetString() == "league" && n.GetProperty("title").GetString()!.Contains("Silver"));
    }

    [Fact]
    public void A_full_group_moves_five_up_and_five_down_and_a_smaller_one_the_same_share()
    {
        var o = new LeagueOptions();
        Assert.Equal(("up", 1), Leagues.Outcome(5, 30, 0, o));
        Assert.Equal(("stay", 0), Leagues.Outcome(6, 30, 0, o));
        Assert.Equal(("stay", 2), Leagues.Outcome(25, 30, 2, o));
        Assert.Equal(("down", 1), Leagues.Outcome(26, 30, 2, o));
        Assert.Equal(("stay", 0), Leagues.Outcome(30, 30, 0, o));
        Assert.Equal(("stay", 4), Leagues.Outcome(1, 30, 4, o));
        Assert.Equal(2, Leagues.Moving(12, 30, 5));
        Assert.Equal(1, Leagues.Moving(3, 30, 5));
        Assert.Equal(new long[] { 50, 30, 20 }, o.PrizesFor(0));
        Assert.Equal(new long[] { 1_500, 1_000, 500 }, o.PrizesFor(4));
        Assert.Equal(0, Leagues.Prize(4, 4, o));
    }
}
