using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Payments;
using AfterRound1.Api.Persistence;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Tests;

/// <summary>Stands in for Vatar's match API: matches are whatever a test puts in <see cref="Matches"/>; results posted are recorded.</summary>
public sealed class FakeVatarMatches : IVatarMatchApi
{
    public ConcurrentDictionary<string, VatarMatchState> Matches { get; } = new();
    public ConcurrentQueue<(string MatchId, string Mode, string Nonce, string Winner)> Posted { get; } = new();

    /// <summary>Answers to give, in order, per match (then Settled).</summary>
    public ConcurrentDictionary<string, ConcurrentQueue<VatarResultOutcome>> Answers { get; } = new();

    public bool LiveEnabled { get; set; }

    public bool Enabled(string mode) => mode == VatarMode.Test || LiveEnabled;

    public Task<VatarMatchState?> GetAsync(string mode, string matchId, CancellationToken ct = default) =>
        Task.FromResult(Matches.TryGetValue(matchId, out var m) && m.Mode == mode ? m : null);

    public Task<(VatarResultOutcome Outcome, string? Error)> PostResultAsync(string mode, string matchId, string nonce, string winner, CancellationToken ct = default)
    {
        Posted.Enqueue((matchId, mode, nonce, winner));
        var outcome = Answers.TryGetValue(matchId, out var q) && q.TryDequeue(out var next) ? next : VatarResultOutcome.Settled;
        return Task.FromResult<(VatarResultOutcome, string?)>((outcome, outcome == VatarResultOutcome.Settled ? null : outcome.ToString()));
    }

    public bool PostedFor(string matchId, string winner) => Posted.Any(p => p.MatchId == matchId && p.Winner == winner);
}

public sealed class LagosStakeFactory : AppFactory
{
    public FakeVatar Vatar { get; } = new();
    public FakeVatarMatches VatarMatches { get; } = new();

    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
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
        builder.ConfigureTestServices(s =>
        {
            s.AddSingleton<IVatarClient>(Vatar);
            s.AddSingleton<IVatarMatchApi>(VatarMatches);
        });
    }
}

/// <summary>
/// Lagos Life staked matches (Payments/LagosStakedMatches.cs): Vatar holds the stakes, we play the match and post its result, signed
/// with the results secret.
/// </summary>
public class LagosStakedMatchTests : IClassFixture<LagosStakeFactory>
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } };
    private readonly LagosStakeFactory _factory;

    public LagosStakedMatchTests(LagosStakeFactory factory) => _factory = factory;

    private static string NewVatarId() => "t_" + Guid.NewGuid().ToString("N")[..12];

    private async Task<HttpClient> LagosAsync(string vatarPlayerId, string name, string mode = VatarMode.Test)
    {
        var res = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/vatar", new { session = $"sess|{mode}|{vatarPlayerId}|{name}" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var session = await res.Content.ReadFromJsonAsync<JsonElement>();
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", session.GetProperty("accessToken").GetString());
        return client;
    }

    private string NewMatch(string status, params (string Id, string Name)[] players)
    {
        var id = "vm_" + Guid.NewGuid().ToString("N")[..10];
        _factory.VatarMatches.Matches[id] = new VatarMatchState(id, status, 1_000, players.Length, players.Select(p => new VatarMatchPlayer(p.Id, p.Name)).ToList(), null, VatarMode.Test, "nonce-" + id, 1_000L * players.Length);
        return id;
    }

    /// <summary>The game asks to play the Vatar match, then opens our match (as the match page does: that's how a player is at the table).</summary>
    internal static async Task<string> Play(HttpClient c, string vatarMatchId)
    {
        var res = await c.PostAsync($"/api/v1/vatar/matches/{vatarMatchId}/play", null);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var matchId = (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("matchId").GetString()!;
        (await c.GetAsync($"/api/v1/matches/{matchId}")).EnsureSuccessStatusCode();
        return matchId;
    }

    private static async Task<MatchEnvelope> Env(HttpClient c, string matchId) => (await c.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;

    private static async Task WaitPhase(HttpClient c, string matchId, params string[] phases)
    {
        for (var i = 0; i < 300 && Array.IndexOf(phases, (await Env(c, matchId)).Match.Phase) < 0; i++) await Task.Delay(50);
        Assert.Contains((await Env(c, matchId)).Match.Phase, phases);
    }

    /// <summary>Three rounds, <paramref name="a"/> hitting 5 each time (the fingers change: nobody can show the same finger twice in a row).</summary>
    internal static async Task FirstWins(HttpClient a, HttpClient b, string matchId)
    {
        foreach (var (fa, fb) in new[] { (2, 3), (1, 4), (3, 2) })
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

        await WaitPhase(a, matchId, "Completed");
    }

    private async Task WaitPosted(string vatarMatchId, string winner)
    {
        for (var i = 0; i < 200 && !_factory.VatarMatches.PostedFor(vatarMatchId, winner); i++) await Task.Delay(50);
        Assert.True(_factory.VatarMatches.PostedFor(vatarMatchId, winner), $"no result {winner} for {vatarMatchId}");
    }

    private VatarMatchRow? Row(string vatarMatchId) =>
        _factory.Services.GetRequiredService<Db>().Read(ctx => ctx.VatarMatches.AsNoTracking().FirstOrDefault(r => r.VatarMatchId == vatarMatchId));

    [Fact]
    public void The_result_signature_matches_Vatars_recipe()
    {
        // Computed independently (Python hmac/hashlib) from the docs' Node example: HMAC-SHA256 of
        // "POST\n<path>\n<timestamp>\n<nonce>\n<hex sha256 of the body>" with the results secret.
        Assert.Equal(
            "v1=e2723df916a71b40623f6521666e632dd782b592b3a265fa1c3daef37127bc31",
            VatarResultSignature.Sign("vtr_rsec_test_unit", "POST", "/api/games/v1/matches/m_abc123/result", "1700000000", "nonce-xyz", """{"winner":"p_winner"}"""));
    }

    [Fact]
    public async Task The_client_sends_the_exact_signed_request()
    {
        var handler = new Capture();
        var options = Options.Create(new VatarOptions { TestSecret = "vtr_test_unit", TestResultsSecret = "vtr_rsec_test_unit" });
        var client = new VatarMatchClient(options, new OneClient(handler), new FixedClock(DateTimeOffset.FromUnixTimeSeconds(1_700_000_000)), NullLogger<VatarMatchClient>.Instance);

        var (outcome, _) = await client.PostResultAsync(VatarMode.Test, "m_abc123", "nonce-xyz", "p_winner");

        Assert.Equal(VatarResultOutcome.Settled, outcome);
        var req = handler.Request!;
        Assert.Equal(HttpMethod.Post, req.Method);
        Assert.Equal("https://lagoslife.app/api/games/v1/matches/m_abc123/result", req.RequestUri!.ToString());
        Assert.Equal("Bearer vtr_test_unit", req.Headers.Authorization!.ToString());
        Assert.Equal("1700000000", req.Headers.GetValues("X-Vatar-Timestamp").Single());
        Assert.Equal("v1=e2723df916a71b40623f6521666e632dd782b592b3a265fa1c3daef37127bc31", req.Headers.GetValues("X-Vatar-Signature").Single());
        Assert.Equal("""{"winner":"p_winner"}""", handler.Body);

        // No results secret for a mode: nothing is sent, and the matches are off for it.
        Assert.False(client.Enabled(VatarMode.Live));
        Assert.Equal(VatarResultOutcome.Rejected, (await client.PostResultAsync(VatarMode.Live, "m_abc123", "n", "draw")).Outcome);
        // Ids go into a URL path: anything odd is refused before a request is made.
        Assert.Null(await client.GetAsync(VatarMode.Test, "../purchases/x"));
    }

    [Fact]
    public async Task The_winner_of_our_game_is_posted_and_Vatar_pays_the_pot()
    {
        var (va, vb) = (NewVatarId(), NewVatarId());
        var a = await LagosAsync(va, "Ada");
        var b = await LagosAsync(vb, "Bayo");
        var id = NewMatch(VatarMatchStatus.Playing, (va, "Ada"), (vb, "Bayo"));

        // Both games ask; both get the same match of ours. Nobody else can.
        var matchId = await Play(a, id);
        Assert.Equal(matchId, await Play(b, id));
        var outsider = await LagosAsync(NewVatarId(), "Chidi");
        Assert.Equal(HttpStatusCode.Forbidden, (await outsider.PostAsync($"/api/v1/vatar/matches/{id}/play", null)).StatusCode);
        var (web, _) = await _factory.PlayerAsync("Web Only");
        Assert.Equal(HttpStatusCode.Forbidden, (await web.PostAsync($"/api/v1/vatar/matches/{id}/play", null)).StatusCode);

        var view = (await Env(a, matchId)).Match;
        Assert.Equal(1_000, view.LagosStake!.Stake);
        Assert.Equal(2_000, view.LagosStake.Pot);
        Assert.Equal(1_900, view.LagosStake.WinnerTakes);
        Assert.Equal("Practice", view.SlapDuel);

        await FirstWins(a, b, matchId);
        await WaitPosted(id, va);
        Assert.Equal(id, _factory.VatarMatches.Posted.First(p => p.MatchId == id).MatchId);
        Assert.Equal("nonce-" + id, _factory.VatarMatches.Posted.First(p => p.MatchId == id).Nonce);
        for (var i = 0; i < 50 && Row(id)?.Status != LagosMatchRowStatus.Settled; i++) await Task.Delay(50);
        Assert.Equal(LagosMatchRowStatus.Settled, Row(id)!.Status);
        Assert.Single(_factory.VatarMatches.Posted, p => p.MatchId == id);

        // One staked game per stake: no rematch here.
        var rematch = await a.PostAsync($"/api/v1/matches/{matchId}/rematch", null);
        Assert.Equal("LAGOS_STAKE_NO_REMATCH", await TestAuth.CodeOf(rematch));
    }

    [Fact]
    public async Task A_friendly_is_the_first_choice_and_is_played_and_posted_without_a_stake()
    {
        var (va, vb) = (NewVatarId(), NewVatarId());
        var a = await LagosAsync(va, "Friend A");
        var b = await LagosAsync(vb, "Friend B");
        // Vatar allows matches first and stakes later: until then friendlies are all that its players can play.
        var choices = (await a.GetFromJsonAsync<JsonElement>("/api/v1/vatar/stakes")).GetProperty("stakes").EnumerateArray().Select(s => s.GetInt64()).ToArray();
        Assert.Equal([0, 100, 500, 1_000, 5_000], choices);

        var id = NewMatch(VatarMatchStatus.Playing, (va, "Friend A"), (vb, "Friend B"));
        _factory.VatarMatches.Matches[id] = _factory.VatarMatches.Matches[id] with { Stake = 0, Pot = 0 };
        var matchId = await Play(a, id);
        Assert.Equal(matchId, await Play(b, id));
        var view = (await Env(a, matchId)).Match;
        Assert.Equal((0, 0, 0), (view.LagosStake!.Stake, view.LagosStake.Pot, view.LagosStake.WinnerTakes));

        await WaitPhase(a, matchId, "TargetSelection");
        (await b.PostAsync($"/api/v1/matches/{matchId}/leave", null)).EnsureSuccessStatusCode();
        await WaitPosted(id, "draw");
    }

    [Fact]
    public async Task Leaving_before_the_first_round_is_a_draw_and_every_stake_comes_back()
    {
        var (va, vb) = (NewVatarId(), NewVatarId());
        var a = await LagosAsync(va, "Leaver");
        var b = await LagosAsync(vb, "Stayer");
        var id = NewMatch(VatarMatchStatus.Playing, (va, "Leaver"), (vb, "Stayer"));
        var matchId = await Play(a, id);
        await Play(b, id);

        await WaitPhase(a, matchId, "TargetSelection");
        (await a.PostAsync($"/api/v1/matches/{matchId}/leave", null)).EnsureSuccessStatusCode();

        await WaitPosted(id, "draw");
        Assert.DoesNotContain(_factory.VatarMatches.Posted, p => p.MatchId == id && p.Winner != "draw");
    }

    [Fact]
    public async Task A_result_Vatar_couldnt_take_is_tried_again_and_a_lost_game_refunds()
    {
        var (va, vb) = (NewVatarId(), NewVatarId());
        var a = await LagosAsync(va, "Retry A");
        var b = await LagosAsync(vb, "Retry B");
        var id = NewMatch(VatarMatchStatus.Playing, (va, "Retry A"), (vb, "Retry B"));
        _factory.VatarMatches.Answers[id] = new ConcurrentQueue<VatarResultOutcome>([VatarResultOutcome.Retry]);
        var matchId = await Play(a, id);
        await Play(b, id);
        await WaitPhase(a, matchId, "TargetSelection");
        (await b.PostAsync($"/api/v1/matches/{matchId}/leave", null)).EnsureSuccessStatusCode();

        // The first post is refused for now: it stays to settle, with the attempt counted.
        await WaitPosted(id, "draw");
        for (var i = 0; i < 50 && Row(id)?.Attempts != 1; i++) await Task.Delay(50);
        Assert.Equal(LagosMatchRowStatus.Settling, Row(id)!.Status);
        Assert.Equal(1, Row(id)!.Attempts);

        // The next try (the worker's sweep when it is due) settles it.
        var staked = _factory.Services.GetRequiredService<LagosStakedMatches>();
        await staked.SettleAsync(id);
        Assert.Equal(LagosMatchRowStatus.Settled, Row(id)!.Status);
        Assert.Equal(2, _factory.VatarMatches.Posted.Count(p => p.MatchId == id));

        // A staked match whose game of ours is gone (a restart mid-match) is posted as a draw by the sweep.
        var orphan = "vm_orphan_" + Guid.NewGuid().ToString("N")[..6];
        _factory.Services.GetRequiredService<Db>().Tx(ctx =>
        {
            ctx.VatarMatches.Add(new VatarMatchRow { VatarMatchId = orphan, Mode = VatarMode.Test, MatchId = "match_gone", Nonce = "n", PlayersJson = "{}", CreatedAt = DateTimeOffset.UtcNow });
            ctx.SaveChanges();
        });
        await staked.SweepAsync();
        await WaitPosted(orphan, "draw");
    }

    [Fact]
    public async Task The_sandboxs_test_bot_is_played_by_the_computer_and_only_in_the_sandbox()
    {
        // The bot takes a seat in the world, and never opens our game: a while after the start, the computer sits down for it.
        var (va, bot) = (NewVatarId(), NewVatarId());
        var a = await LagosAsync(va, "Tester");
        var id = NewMatch(VatarMatchStatus.Playing, (va, "Tester"), (bot, "Test bot"));
        Assert.Equal("LAGOS_PLAYER_NOT_READY", await TestAuth.CodeOf(await a.PostAsync($"/api/v1/vatar/matches/{id}/play", null)));
        _factory.VatarMatches.Matches[id] = _factory.VatarMatches.Matches[id] with { StartedAt = DateTimeOffset.UtcNow - LagosStakedMatches.TestBotGrace };
        var matchId = await Play(a, id);

        var view = (await Env(a, matchId)).Match;
        Assert.Single(view.Players, p => p.IsBot);
        Assert.Equal(2_000, view.LagosStake!.Pot);
        await WaitPhase(a, matchId, "TargetSelection");
        (await a.PostAsync($"/api/v1/matches/{matchId}/leave", null)).EnsureSuccessStatusCode();
        await WaitPosted(id, "draw");

        // Its win is posted under the id that the world gave it.
        var second = NewMatch(VatarMatchStatus.Playing, (va, "Tester"), (bot, "Test bot"));
        _factory.VatarMatches.Matches[second] = _factory.VatarMatches.Matches[second] with { StartedAt = DateTimeOffset.UtcNow - LagosStakedMatches.TestBotGrace };
        var secondId = await Play(a, second);
        var state = _factory.Services.GetRequiredService<AfterRound1.Api.Game.MatchOrchestrator>().Require(secondId);
        Assert.Equal(bot, state.LagosStake!.VatarIdByPlayer[state.Players.Single(p => p.IsBot).PlayerId]);

        // Never with real game money: there a missing player is waited for, however long it takes.
        _factory.VatarMatches.LiveEnabled = true;
        var (vl, gone) = ("p_" + NewVatarId()[2..], "p_" + NewVatarId()[2..]);
        var live = await LagosAsync(vl, "Real", VatarMode.Live);
        var liveMatch = NewMatch(VatarMatchStatus.Playing, (vl, "Real"), (gone, "Never Opened"));
        _factory.VatarMatches.Matches[liveMatch] = _factory.VatarMatches.Matches[liveMatch] with { Mode = VatarMode.Live, StartedAt = DateTimeOffset.UtcNow.AddMinutes(-30) };
        Assert.Equal("LAGOS_PLAYER_NOT_READY", await TestAuth.CodeOf(await live.PostAsync($"/api/v1/vatar/matches/{liveMatch}/play", null)));
    }

    [Fact]
    public async Task Only_a_playing_match_is_played_and_only_with_the_results_secret()
    {
        var va = NewVatarId();
        var a = await LagosAsync(va, "Waiter");
        var open = NewMatch(VatarMatchStatus.Open, (va, "Waiter"), (NewVatarId(), "Someone"));
        Assert.Equal("LAGOS_MATCH_NOT_PLAYING", await TestAuth.CodeOf(await a.PostAsync($"/api/v1/vatar/matches/{open}/play", null)));

        // A seat whose player never opened the game: wait for them.
        var notReady = NewMatch(VatarMatchStatus.Playing, (va, "Waiter"), (NewVatarId(), "Never Opened"));
        Assert.Equal("LAGOS_PLAYER_NOT_READY", await TestAuth.CodeOf(await a.PostAsync($"/api/v1/vatar/matches/{notReady}/play", null)));
        Assert.Equal(HttpStatusCode.NotFound, (await a.PostAsync("/api/v1/vatar/matches/vm_unknown/play", null)).StatusCode);

        var stakes = await a.GetFromJsonAsync<JsonElement>("/api/v1/vatar/stakes");
        Assert.True(stakes.GetProperty("enabled").GetBoolean());
        var (web, _) = await _factory.PlayerAsync("Web Stakes");
        Assert.False((await web.GetFromJsonAsync<JsonElement>("/api/v1/vatar/stakes")).GetProperty("enabled").GetBoolean());
    }

    private sealed class Capture : HttpMessageHandler
    {
        public HttpRequestMessage? Request { get; private set; }
        public string? Body { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Request = request;
            Body = request.Content is null ? null : await request.Content.ReadAsStringAsync(ct);
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(new { id = "m_abc123", status = "done" }) };
        }
    }

    private sealed class OneClient(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private sealed class FixedClock(DateTimeOffset now) : ISystemClock
    {
        public DateTimeOffset UtcNow => now;
    }
}
