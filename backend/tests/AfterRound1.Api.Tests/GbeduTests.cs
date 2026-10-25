using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Game;
using AfterRound1.Api.Payments;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

public sealed class GbeduFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Game:FixedSeed"] = "77",
        ["Game:LobbyCountdownSeconds"] = "0",
        ["Game:RevealSeconds"] = "0",
        ["Game:ReconnectGraceSeconds"] = "600",
        ["Tournament:DailyEnabled"] = "false",
    };

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(s => s.AddSingleton<IVatarClient>(new FakeVatar()));
    }
}

/// <summary>Gbedu Hour (Game/GbeduHour.cs): the daily window, double Round Points from games against people, Lagos Life only.</summary>
public class GbeduTests : IClassFixture<GbeduFactory>
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } };
    private static readonly TimeSpan Lagos = TimeSpan.FromHours(1);
    private readonly GbeduFactory _factory;

    public GbeduTests(GbeduFactory factory) => _factory = factory;

    private GbeduService Service => _factory.Services.GetRequiredService<GbeduService>();

    private async Task<(HttpClient Client, string PlayerId)> LagosAsync(string name)
    {
        var res = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/vatar", new { session = $"sess|test|t_{Guid.NewGuid():N}|{name}" });
        var session = await res.Content.ReadFromJsonAsync<JsonElement>();
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", session.GetProperty("accessToken").GetString());
        return (client, session.GetProperty("player").GetProperty("id").GetString()!);
    }

    /// <summary>Today's Gbedu Hour, started <paramref name="minutesAgo"/> minutes ago (Lagos time), saved by an admin.</summary>
    private async Task StartedAgo(int minutesAgo, bool enabled = true)
    {
        var start = DateTimeOffset.UtcNow.AddMinutes(-minutesAgo) + Lagos;
        var admin = await _factory.AdminAsync();
        var res = await admin.PutAsJsonAsync("/api/v1/admin/gbedu", new { enabled, startLagos = start.ToString("HH:mm"), minutes = 60, multiplier = 2 });
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
    }

    private static async Task<MatchEnvelope> Env(HttpClient c, string matchId) => (await c.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;

    private static async Task WaitPhase(HttpClient c, string matchId, params string[] phases)
    {
        for (var i = 0; i < 300 && Array.IndexOf(phases, (await Env(c, matchId)).Match.Phase) < 0; i++) await Task.Delay(50);
        Assert.Contains((await Env(c, matchId)).Match.Phase, phases);
    }

    /// <summary>A 1v1 room between two Lagos Life players, first to 1: A calls 5, B calls 9, and A lays 2 to B's 3, so A wins.</summary>
    private async Task<(HttpClient A, string AId, MatchEnvelope Done)> PlayRoomMatch()
    {
        var (a, aId) = await LagosAsync("Gbedu A");
        var (b, bId) = await LagosAsync("Gbedu B");
        var room = await (await a.PostAsJsonAsync("/api/v1/rooms", new { mode = "1v1", scoreTarget = 1, auction = false, slapDuel = "Off" })).Content.ReadFromJsonAsync<JsonElement>();
        var code = room.GetProperty("code").GetString()!;
        (await b.PostAsync($"/api/v1/rooms/{code}/join", null)).EnsureSuccessStatusCode();
        _factory.Services.GetRequiredService<PresenceService>().Connected(bId);
        var start = await (await a.PostAsync($"/api/v1/rooms/{code}/start", null)).Content.ReadFromJsonAsync<JsonElement>();
        var matchId = start.GetProperty("match").GetProperty("matchId").GetString()!;
        (await b.GetAsync($"/api/v1/matches/{matchId}")).EnsureSuccessStatusCode();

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
        await WaitPhase(a, matchId, "Completed");
        return (a, aId, await Env(a, matchId));
    }

    private static async Task<List<JsonElement>> Ledger(HttpClient c) => (await c.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger")).EnumerateArray().ToList();

    [Fact]
    public void The_window_is_the_one_on_now_else_the_next_and_a_late_one_runs_past_midnight()
    {
        var seven = new GbeduSettings(true, "19:00", 60, 2);
        DateTimeOffset LagosTime(int day, int h, int m) => new DateTimeOffset(2026, 10, day, h, m, 0, Lagos);

        Assert.Equal((LagosTime(25, 19, 0), LagosTime(25, 20, 0)), Service.Window(LagosTime(25, 18, 30), seven));
        Assert.Equal((LagosTime(25, 19, 0), LagosTime(25, 20, 0)), Service.Window(LagosTime(25, 19, 30), seven));
        Assert.Equal((LagosTime(26, 19, 0), LagosTime(26, 20, 0)), Service.Window(LagosTime(25, 20, 0), seven));

        // 23:30 for an hour: still on at 00:10 the next day.
        var late = new GbeduSettings(true, "23:30", 60, 2);
        Assert.Equal((LagosTime(25, 23, 30), LagosTime(26, 0, 30)), Service.Window(LagosTime(26, 0, 10), late));
    }

    [Fact]
    public async Task During_the_hour_a_game_against_people_pays_its_Round_Points_again_and_says_so()
    {
        await StartedAgo(5);
        var (a, _) = await LagosAsync("Gbedu Watcher");
        var view = await a.GetFromJsonAsync<JsonElement>("/api/v1/gbedu");
        Assert.True(view.GetProperty("active").GetBoolean());
        Assert.Equal(2, view.GetProperty("multiplier").GetInt32());

        var (winner, winnerId, done) = await PlayRoomMatch();
        Assert.Contains(winnerId, done.Match.Result!.Winners);
        var ledger = await Ledger(winner);
        long Rp(string reason) => ledger.Where(e => e.GetProperty("reasonCode").GetString() == reason && e.GetProperty("currency").GetString() == "RoundPoints").Sum(e => e.GetProperty("amount").GetInt64());
        var win = Rp("reward_match_win");
        Assert.True(win > 0);
        // Everything from the match's own Round Points (the win, any round hits) is paid again, on its own line.
        var earned = ledger.Where(e => e.GetProperty("currency").GetString() == "RoundPoints" && e.GetProperty("reasonCode").GetString() is { } r && r.StartsWith("reward_") && r != GbeduService.Reason)
            .Sum(e => e.GetProperty("amount").GetInt64());
        Assert.Equal(earned, Rp(GbeduService.Reason));
        Assert.Contains(done.Match.Result.Rewards[winnerId].Lines, l => l.Label == "Gbedu Hour ×2" && l.Amount >= win);
    }

    [Fact]
    public async Task Outside_the_hour_or_switched_off_nothing_extra_and_only_Lagos_Life_sees_it()
    {
        // It started two hours ago, so the hour is over: no bonus, and the next one is tomorrow.
        await StartedAgo(120);
        var (watcher, _) = await LagosAsync("Late Watcher");
        var view = await watcher.GetFromJsonAsync<JsonElement>("/api/v1/gbedu");
        Assert.False(view.GetProperty("active").GetBoolean());
        Assert.True(view.GetProperty("startsAt").GetDateTimeOffset() > DateTimeOffset.UtcNow.AddHours(20));
        var (winner, _, _) = await PlayRoomMatch();
        Assert.DoesNotContain(await Ledger(winner), e => e.GetProperty("reasonCode").GetString() == GbeduService.Reason);

        // Switched off by an admin: not shown at all.
        await StartedAgo(5, enabled: false);
        Assert.Equal(HttpStatusCode.NoContent, (await watcher.GetAsync("/api/v1/gbedu")).StatusCode);
        var (offWinner, _, _) = await PlayRoomMatch();
        Assert.DoesNotContain(await Ledger(offWinner), e => e.GetProperty("reasonCode").GetString() == GbeduService.Reason);

        // Players outside Lagos Life never see it.
        await StartedAgo(5);
        var (web, _) = await _factory.PlayerAsync("Web Player");
        Assert.Equal(HttpStatusCode.NoContent, (await web.GetAsync("/api/v1/gbedu")).StatusCode);
    }

    [Fact]
    public async Task Computer_games_are_not_part_of_it()
    {
        await StartedAgo(5);
        var (c, _) = await LagosAsync("Gbedu Solo");
        var match = (await (await c.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 1 })).Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match;
        var s = _factory.Services.GetRequiredService<MatchOrchestrator>().Require(match.MatchId);
        Assert.Equal(1, Service.MultiplierFor(s));
    }
}
