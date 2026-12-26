using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Payments;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

/// <summary>
/// Stands in for Vatar's API. Sessions are "sess|{mode}|{playerId}|{name}"; anything else is invalid. Purchases are whatever a test puts
/// in <see cref="Purchases"/>; delivering one is recorded in <see cref="Delivered"/>.
/// </summary>
public sealed class FakeVatar : IVatarClient
{
    public ConcurrentDictionary<string, VatarPurchaseState> Purchases { get; } = new();
    public ConcurrentDictionary<string, int> Delivered { get; } = new();

    public bool Enabled => true;

    public Task<VatarPlayer> VerifySessionAsync(string session, CancellationToken ct = default)
    {
        var parts = session.Split('|');
        if (parts.Length != 4 || parts[0] != "sess")
        {
            throw new ApiException("VATAR_SESSION_INVALID", "We couldn't confirm who you are.", 401);
        }

        return Task.FromResult(new VatarPlayer(parts[2], parts[3], parts[1]));
    }

    public Task<VatarPurchaseState?> GetPurchaseAsync(string mode, string purchaseId, CancellationToken ct = default) =>
        Task.FromResult(Purchases.TryGetValue(purchaseId, out var p) && p.Mode == mode ? p : null);

    public Task<bool> DeliverAsync(string mode, string purchaseId, CancellationToken ct = default)
    {
        if (!Purchases.TryGetValue(purchaseId, out var p) || p.Status == "refunded")
        {
            return Task.FromResult(false);
        }

        Delivered.AddOrUpdate(purchaseId, 1, (_, n) => n + 1);
        Purchases[purchaseId] = p with { Status = "delivered" };
        return Task.FromResult(true);
    }
}

public sealed class VatarFactory : AppFactory
{
    public const string TestWebhookSecret = "vtr_whsec_test_unit";
    public const string LiveWebhookSecret = "vtr_whsec_live_unit";

    public FakeVatar Vatar { get; } = new();

    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Vatar:TestWebhookSecret"] = TestWebhookSecret,
        ["Vatar:LiveWebhookSecret"] = LiveWebhookSecret,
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

public class VatarTests : IClassFixture<VatarFactory>
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } };
    private readonly VatarFactory _factory;

    public VatarTests(VatarFactory factory) => _factory = factory;

    private static string NewVatarId(string mode = VatarMode.Test) => (mode == VatarMode.Live ? "p_" : "t_") + Guid.NewGuid().ToString("N")[..12];

    private async Task<(HttpClient Client, JsonElement Session)> LagosAsync(string vatarPlayerId, string name = "Ada Lagos", string mode = VatarMode.Test)
    {
        var res = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/vatar", new { session = $"sess|{mode}|{vatarPlayerId}|{name}" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var session = await res.Content.ReadFromJsonAsync<JsonElement>();
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", session.GetProperty("accessToken").GetString());
        return (client, session);
    }

    private static async Task<long> Coins(HttpClient c) =>
        (await c.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64();

    private string Paid(string vatarPlayerId, string productId = "coins_600", decimal amount = 500, string mode = VatarMode.Test, string status = "paid")
    {
        var id = $"pur_{Guid.NewGuid():N}";
        _factory.Vatar.Purchases[id] = new VatarPurchaseState(id, productId, vatarPlayerId, amount, "NGN", status, mode);
        return id;
    }

    [Fact]
    public async Task Opening_in_Lagos_Life_makes_one_full_account_per_player_and_mode()
    {
        var vid = NewVatarId();
        var (_, first) = await LagosAsync(vid, "Ada  Lagos\u0007");
        var account = first.GetProperty("account");
        Assert.True(account.GetProperty("lagosLife").GetBoolean());
        Assert.False(account.GetProperty("isGuest").GetBoolean());
        Assert.True(!account.TryGetProperty("email", out var emailField) || emailField.ValueKind == JsonValueKind.Null);
        var player = first.GetProperty("player");
        Assert.Equal("Ada  Lagos", player.GetProperty("displayName").GetString());
        Assert.False(string.IsNullOrEmpty(player.GetProperty("username").GetString()));
        Assert.True(first.GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64() > 0);

        // Coming back (or a second tab) is the same account; the same id in the other mode is someone else's sandbox account.
        var (_, again) = await LagosAsync(vid, "Renamed In Lagos Life");
        Assert.Equal(player.GetProperty("id").GetString(), again.GetProperty("player").GetProperty("id").GetString());
        var (_, live) = await LagosAsync(vid, mode: VatarMode.Live);
        Assert.NotEqual(player.GetProperty("id").GetString(), live.GetProperty("player").GetProperty("id").GetString());

        var bad = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/vatar", new { session = "vtr1.forged" });
        Assert.Equal(HttpStatusCode.Unauthorized, bad.StatusCode);
        Assert.Equal("VATAR_SESSION_INVALID", await TestAuth.CodeOf(bad));

        // No email or password: password sign-in has nothing to match.
        var email = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/login", new { email = $"{vid}@lagoslife.app", password = "whatever-long" });
        Assert.NotEqual(HttpStatusCode.OK, email.StatusCode);
    }

    [Fact]
    public async Task Lagos_Life_packs_are_their_own_list_within_Vatars_price_limits()
    {
        var (c, _) = await LagosAsync(NewVatarId());
        var packs = await c.GetFromJsonAsync<JsonElement>("/api/v1/vatar/products");
        var list = packs.EnumerateArray().Select(p => (Id: p.GetProperty("productId").GetString()!, Coins: p.GetProperty("coins").GetInt64(), Price: p.GetProperty("priceNaira").GetInt32())).ToList();
        Assert.Equal([("coins_600", 600L, 500), ("coins_1500", 1_500L, 1_000), ("coins_3500", 3_500L, 2_000), ("coins_10000", 10_000L, 5_000), ("coins_25000", 25_000L, 10_000)], list);
        Assert.All(list, p => Assert.InRange(p.Price, VatarBilling.MinPriceNaira, VatarBilling.MaxPriceNaira));

        // The startup check refuses a list Vatar would reject.
        Assert.Throws<InvalidOperationException>(() => VatarBilling.ValidateProducts([new("too_cheap", "x", 10, 99)]));
        Assert.Throws<InvalidOperationException>(() => VatarBilling.ValidateProducts([new("too_dear", "x", 10, 50_001)]));
        Assert.Throws<InvalidOperationException>(() => VatarBilling.ValidateProducts([new("same", "x", 10, 500), new("same", "y", 20, 600)]));
        Assert.Throws<InvalidOperationException>(() => VatarBilling.ValidateProducts(Enumerable.Range(0, 21).Select(i => new VatarProduct($"p{i}", "x", 10, 500)).ToList()));
        VatarBilling.ValidateProducts([new("edge_low", "x", 10, 100), new("edge_high", "y", 10, 50_000)]);
    }

    [Fact]
    public async Task A_paid_purchase_is_credited_once_and_marked_delivered()
    {
        var vid = NewVatarId();
        var (c, session) = await LagosAsync(vid);
        var before = await Coins(c);
        var id = Paid(vid, "coins_1500", 1_000);

        var first = await (await c.PostAsync($"/api/v1/vatar/purchases/{id}/claim", null)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("credited", first.GetProperty("status").GetString());
        Assert.Equal(1_500, first.GetProperty("coins").GetInt64());
        Assert.Equal(before + 1_500, first.GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64());
        Assert.Equal(1, _factory.Vatar.Delivered[id]);

        // The page's recovery (Vatar.purchases) and onPurchase may both claim it again: never paid twice, not re-delivered.
        var again = await (await c.PostAsync($"/api/v1/vatar/purchases/{id}/claim", null)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("already_credited", again.GetProperty("status").GetString());
        Assert.Equal(before + 1_500, await Coins(c));
        Assert.Equal(1, _factory.Vatar.Delivered[id]);

        // Recorded for the Revenue chart, with its mode (sandbox is left out of revenue).
        var row = _factory.Services.GetRequiredService<AfterRound1.Api.Persistence.Db>().Read(ctx => ctx.Set<AfterRound1.Api.Persistence.VatarPurchase>().Single(v => v.PurchaseId == id));
        Assert.Equal((session.GetProperty("player").GetProperty("id").GetString(), vid, 1_500L, 1_000m, "test"), (row.PlayerId, row.VatarPlayerId, row.Coins, row.Amount, row.Mode));
        Assert.NotNull(row.DeliveredAt);

        // Sandbox purchases are booked under their own ledger reason.
        var ledger = await c.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger");
        Assert.Contains(ledger.EnumerateArray(), e => e.GetProperty("reasonCode").GetString() == "coin_purchase_test" && e.GetProperty("amount").GetInt64() == 1_500);
    }

    [Fact]
    public async Task Foreign_refunded_unpaid_unknown_and_underpriced_purchases_are_never_credited()
    {
        var vid = NewVatarId();
        var (c, _) = await LagosAsync(vid);
        var before = await Coins(c);

        async Task<(HttpStatusCode, string)> Claim(string id)
        {
            var res = await c.PostAsync($"/api/v1/vatar/purchases/{id}/claim", null);
            return (res.StatusCode, await TestAuth.CodeOf(res));
        }

        Assert.Equal((HttpStatusCode.Forbidden, "INVALID_PURCHASE"), await Claim(Paid(NewVatarId())));
        Assert.Equal((HttpStatusCode.Conflict, "PURCHASE_REFUNDED"), await Claim(Paid(vid, status: "refunded")));
        Assert.Equal((HttpStatusCode.NotFound, "PURCHASE_NOT_PAID"), await Claim("pur_never_paid"));
        Assert.Equal((HttpStatusCode.BadRequest, "INVALID_PURCHASE"), await Claim(Paid(vid, "hand-gold", 500)));
        // Priced below our list in the Vatar dashboard: refused rather than selling coins cheap.
        Assert.Equal((HttpStatusCode.BadRequest, "INVALID_PURCHASE"), await Claim(Paid(vid, "coins_25000", 100)));
        // A live purchase for this sandbox player's id isn't theirs.
        Assert.Equal((HttpStatusCode.NotFound, "PURCHASE_NOT_PAID"), await Claim(Paid(vid, mode: VatarMode.Live)));
        Assert.Equal(before, await Coins(c));

        // A normal web account can't claim Lagos Life purchases at all.
        var (web, _) = await _factory.PlayerAsync("Web Player");
        var res = await web.PostAsync($"/api/v1/vatar/purchases/{Paid(vid)}/claim", null);
        Assert.Equal((HttpStatusCode.Forbidden, "NOT_LAGOS_LIFE"), (res.StatusCode, await TestAuth.CodeOf(res)));
    }

    private async Task<HttpResponseMessage> Webhook(string body, string? secret)
    {
        var raw = Encoding.UTF8.GetBytes(body);
        using var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/webhooks/vatar") { Content = new ByteArrayContent(raw) };
        req.Content.Headers.ContentType = new("application/json");
        req.Headers.Add("X-Vatar-Event", "purchase.paid");
        req.Headers.Add("X-Vatar-Delivery", Guid.NewGuid().ToString("N"));
        if (secret is not null)
        {
            req.Headers.Add("X-Vatar-Signature", VatarWebhookVerifier.Sign(secret, raw));
        }

        return await _factory.CreateClient().SendAsync(req);
    }

    private static string PaidEvent(string purchaseId, string vatarPlayerId, string mode = "test") => JsonSerializer.Serialize(new
    {
        id = $"evt_{Guid.NewGuid():N}",
        type = "purchase.paid",
        mode,
        createdAt = DateTimeOffset.UtcNow,
        data = new { purchaseId, productId = "coins_600", playerId = vatarPlayerId, amount = 500, currency = "NGN" },
    });

    [Fact]
    public async Task A_signed_purchase_paid_webhook_credits_the_player_once()
    {
        var vid = NewVatarId();
        var (c, _) = await LagosAsync(vid);
        var before = await Coins(c);
        var id = Paid(vid);
        var body = PaidEvent(id, vid);

        Assert.Equal(HttpStatusCode.Unauthorized, (await Webhook(body, null)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Webhook(body, "vtr_whsec_test_wrong")).StatusCode);
        Assert.Equal(before, await Coins(c));

        var ok = await Webhook(body, VatarFactory.TestWebhookSecret);
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal("credited", (await ok.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("outcome").GetString());
        Assert.Equal(before + 600, await Coins(c));

        // Vatar retries (and the page's own claim) change nothing.
        Assert.Equal(HttpStatusCode.OK, (await Webhook(body, VatarFactory.TestWebhookSecret)).StatusCode);
        await c.PostAsync($"/api/v1/vatar/purchases/{id}/claim", null);
        Assert.Equal(before + 600, await Coins(c));

        // Signed with the test secret but claiming to be live: ignored. Other events are acknowledged.
        var spoof = await Webhook(PaidEvent(Paid(vid), vid, "live"), VatarFactory.TestWebhookSecret);
        Assert.Equal("ignored", (await spoof.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("outcome").GetString());
        var started = await Webhook("""{"id":"evt_1","type":"match.started","mode":"test","data":{}}""", VatarFactory.TestWebhookSecret);
        Assert.Equal(HttpStatusCode.OK, started.StatusCode);
        Assert.Equal(before + 600, await Coins(c));

        // A refunded purchase is acknowledged (no endless retries) but not credited.
        var refunded = await Webhook(PaidEvent(Paid(vid, status: "refunded"), vid), VatarFactory.TestWebhookSecret);
        Assert.Equal(HttpStatusCode.OK, refunded.StatusCode);
        Assert.Equal(before + 600, await Coins(c));
    }

    [Fact]
    public async Task Rooms_opened_from_Lagos_Life_slap_for_practice()
    {
        static async Task<string?> SlapDuelOf(HttpClient host, string? asked)
        {
            var room = await (await host.PostAsJsonAsync("/api/v1/rooms", new { mode = "group", maxPlayers = 4, slapDuel = asked })).Content.ReadFromJsonAsync<JsonElement>();
            return room.GetProperty("slapDuel").GetString();
        }

        var (lagos, _) = await LagosAsync(NewVatarId());
        Assert.Equal("Practice", await SlapDuelOf(lagos, "Stakes"));
        Assert.Equal("Practice", await SlapDuelOf(lagos, null));
        Assert.Equal("Off", await SlapDuelOf(lagos, "Off"));

        var (web, _) = await _factory.PlayerAsync("Web Host");
        Assert.Equal("Stakes", await SlapDuelOf(web, "Stakes"));
    }

    /// <summary>
    /// Vatar's rules: players stake only the world's own money, through its own matches. Coins of ours, which are sold there, never move
    /// between a Lagos Life player and anyone else, whoever wins.
    /// </summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task No_coins_move_in_a_slap_duel_with_a_Lagos_Life_player(bool lagosWins)
    {
        var (lagos, session) = await LagosAsync(NewVatarId(), "Lagos Slapper");
        var lagosId = session.GetProperty("player").GetProperty("id").GetString()!;
        var (web, webId) = await _factory.PlayerAsync("Web Slapper");
        var env = await WinAndSlap(lagosWins ? lagos : web, lagosWins ? web : lagos, lagosWins ? webId : lagosId);

        var resolved = env.Match.Result!.Duels!.Single();
        Assert.Equal(lagosWins ? lagosId : webId, resolved.SlapperId);
        Assert.Equal("Hit", resolved.Outcome);
        Assert.False(resolved.Stakes);
        Assert.Equal(0, resolved.Coins);
        foreach (var c in new[] { lagos, web })
        {
            var ledger = await c.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger");
            Assert.DoesNotContain(ledger.EnumerateArray(), e => e.GetProperty("reasonCode").GetString()!.StartsWith("slap_"));
        }
    }

    [Fact]
    public async Task A_win_over_a_person_pays_half_the_coins_and_counts_on_the_weekly_board()
    {
        var (a, session) = await LagosAsync(NewVatarId(), "Lagos Winner");
        var aId = session.GetProperty("player").GetProperty("id").GetString()!;
        var (b, bId) = await _factory.PlayerAsync("Web Loser");
        await WinAndSlap(a, b, bId);

        // The win is 50 coins on the web.
        var ledger = await a.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger");
        Assert.Contains(ledger.EnumerateArray(), e => e.GetProperty("reasonCode").GetString() == "reward_match_win" && e.GetProperty("currency").GetString() == "GameCoins" && e.GetProperty("amount").GetInt64() == 25);
        var board = await a.GetFromJsonAsync<JsonElement>("/api/v1/leaderboards?scope=weekly&board=lagos");
        Assert.Contains(board.GetProperty("rows").EnumerateArray(), r => r.GetProperty("playerId").GetString() == aId);
        Assert.DoesNotContain(board.GetProperty("rows").EnumerateArray(), r => r.GetProperty("playerId").GetString() == bId);
    }

    /// <summary>A first-to-1 challenge that <paramref name="a"/> wins, then <paramref name="a"/>'s slap on the beat; the finished match.</summary>
    private static async Task<MatchEnvelope> WinAndSlap(HttpClient a, HttpClient b, string bId)
    {
        var ch = await (await a.PostAsJsonAsync("/api/v1/challenges", new { challengedPlayerId = bId, scoreTarget = 1, useAuction = false })).Content.ReadFromJsonAsync<JsonElement>();
        var accept = await b.PostAsync($"/api/v1/challenges/{ch.GetProperty("id").GetString()}/accept", null);
        accept.EnsureSuccessStatusCode();
        var matchId = (await accept.Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match.MatchId;

        async Task<MatchEnvelope> Env() => (await a.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;
        async Task WaitPhase(string phase)
        {
            for (var i = 0; i < 100 && (await Env()).Match.Phase != phase; i++) await Task.Delay(50);
        }

        // A picks 5, B picks 9; 2 + 3 = 5: A wins and gets to slap B.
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
        await WaitPhase("SlapDuel");

        var duel = (await Env()).Match.Duel!;
        var offset = duel.ServerNowMs - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var wait = duel.StartsAtMs + (long)(duel.ZoneCenter * duel.SlapperPeriodMs) - (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + offset);
        if (wait > 0) await Task.Delay((int)wait);
        (await a.PostAsJsonAsync($"/api/v1/matches/{matchId}/duel/press", new { duelId = duel.DuelId })).EnsureSuccessStatusCode();

        MatchEnvelope env;
        var deadline = DateTime.UtcNow.AddSeconds(15);
        do
        {
            await Task.Delay(100);
            env = await Env();
        } while (env.Match.Phase != "Completed" && DateTime.UtcNow < deadline);

        Assert.Equal("Completed", env.Match.Phase);
        return env;
    }

    [Fact]
    public async Task Lagos_Life_players_get_a_small_trickle_of_free_coins_and_nothing_from_the_computer()
    {
        var (c, session) = await LagosAsync(NewVatarId());
        var id = session.GetProperty("player").GetProperty("id").GetString()!;
        // 100 starter coins (web players get 300).
        Assert.Equal(100, session.GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64());

        // Half the daily chest.
        var status = await c.GetFromJsonAsync<JsonElement>("/api/v1/rewards/daily");
        var claim = await (await c.PostAsync("/api/v1/rewards/daily/claim", null)).Content.ReadFromJsonAsync<JsonElement>();
        var (web, _) = await _factory.PlayerAsync("Web Chest");
        var webClaim = await (await web.PostAsync("/api/v1/rewards/daily/claim", null)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(webClaim.GetProperty("coins").GetInt64() / 2, claim.GetProperty("coins").GetInt64());
        Assert.True(status.ValueKind == JsonValueKind.Object);

        var economy = _factory.Services.GetRequiredService<AfterRound1.Api.Economy.EconomyService>();
        Assert.Equal(0, economy.FaucetCoins(id, AfterRound1.Api.Economy.LagosFaucet.ComputerMatch, 50));
        Assert.Equal(25, economy.FaucetCoins(id, AfterRound1.Api.Economy.LagosFaucet.HumanMatch, 50));
        Assert.Equal(1, economy.FaucetCoins(id, AfterRound1.Api.Economy.LagosFaucet.HumanMatch, 1));
        Assert.Equal(50, economy.FaucetCoins(_factory.Services.GetRequiredService<InMemoryStore>().Players.Values.First(p => !p.IsBot && !p.IsVatar).Id, AfterRound1.Api.Economy.LagosFaucet.ComputerMatch, 50));
    }

    [Fact]
    public async Task The_computer_never_pays_or_takes_coins_from_a_Lagos_Life_player()
    {
        var (c, _) = await LagosAsync(NewVatarId(), "Bot Basher");
        var before = await Coins(c);
        var duels = new List<bool>();
        for (var i = 0; i < 3; i++)
        {
            var start = await c.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 1, useAuction = false });
            start.EnsureSuccessStatusCode();
            var id = (await start.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("match").GetProperty("matchId").GetString()!;
            await PlayOut(c, id, TimeSpan.FromSeconds(90), duels);
        }

        // Round Points still come (for levels), but not one coin from the computer, the match or the slap duel, either way. The only
        // coins are the welcome rewards (a first win, once ever; a one-point loss in a welcome game), paid on purpose.
        var ledger = (await c.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger")).EnumerateArray().ToList();
        Assert.DoesNotContain(ledger, e => e.GetProperty("currency").GetString() == "GameCoins" && e.GetProperty("reasonCode").GetString() is not ("starter_grant" or "welcome_first_win" or "welcome_good_game"));
        Assert.Contains(ledger, e => e.GetProperty("currency").GetString() == "RoundPoints");
        Assert.All(duels, stakes => Assert.False(stakes));
        var welcome = ledger.Where(e => e.GetProperty("currency").GetString() == "GameCoins" && e.GetProperty("reasonCode").GetString()!.StartsWith("welcome_")).Sum(e => e.GetProperty("amount").GetInt64());
        Assert.Equal(before + welcome, await Coins(c));

        // Computer points never count on the Lagos Life board.
        var me = await c.GetFromJsonAsync<JsonElement>("/api/v1/leaderboards?scope=weekly&board=lagos");
        Assert.True(!me.TryGetProperty("me", out var row) || row.ValueKind == JsonValueKind.Null);
    }

    /// <summary>Plays a match to the end with the first legal moves; records each slap duel's stakes flag.</summary>
    private static async Task PlayOut(HttpClient c, string matchId, TimeSpan limit, List<bool> duels)
    {
        var deadline = DateTime.UtcNow + limit;
        string? seenDuel = null;
        while (DateTime.UtcNow < deadline)
        {
            var e = await c.GetFromJsonAsync<JsonElement>($"/api/v1/matches/{matchId}");
            var m = e.GetProperty("match");
            var phase = m.GetProperty("phase").GetString();
            if (phase is "Completed" or "Abandoned")
            {
                return;
            }

            if (phase == "SlapDuel" && m.TryGetProperty("duel", out var duel) && duel.ValueKind == JsonValueKind.Object && duel.GetProperty("duelId").GetString() != seenDuel)
            {
                seenDuel = duel.GetProperty("duelId").GetString();
                duels.Add(duel.GetProperty("stakes").GetBoolean());
            }

            var mine = e.TryGetProperty("mine", out var mv) && mv.ValueKind == JsonValueKind.Object ? mv : default;
            var round = m.TryGetProperty("roundId", out var r) ? r.GetString() : null;
            if (phase == "TargetSelection" && mine.ValueKind == JsonValueKind.Object && !mine.GetProperty("targetLocked").GetBoolean() && m.TryGetProperty("snapshot", out var snap) && snap.ValueKind == JsonValueKind.Object)
            {
                var t = snap.GetProperty("targets").EnumerateArray().FirstOrDefault(x => x.GetProperty("status").GetString() == "Reachable");
                if (t.ValueKind == JsonValueKind.Object)
                {
                    await c.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = t.GetProperty("target").GetInt32() });
                    await c.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
                }
            }
            else if (phase == "FingerSelection" && mine.ValueKind == JsonValueKind.Object && !mine.GetProperty("fingerLocked").GetBoolean() && m.TryGetProperty("snapshot", out var s2) && s2.ValueKind == JsonValueKind.Object)
            {
                var me = s2.GetProperty("playerFingers").EnumerateObject().First();
                foreach (var pf in s2.GetProperty("playerFingers").EnumerateObject())
                {
                    if (m.GetProperty("players").EnumerateArray().Any(p => p.GetProperty("playerId").GetString() == pf.Name && !p.GetProperty("isBot").GetBoolean()))
                    {
                        me = pf;
                    }
                }

                await c.PostAsJsonAsync($"/api/v1/rounds/{round}/finger", new { value = me.Value.GetProperty("legalValues")[0].GetInt32() });
                await c.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
            }

            await Task.Delay(80);
        }

        throw new TimeoutException("The computer match didn't finish.");
    }

    [Fact]
    public async Task The_crown_is_for_Lagos_Life_only_and_the_weekly_number_one_wins_it()
    {
        var (lagosClient, session) = await LagosAsync(NewVatarId(VatarMode.Live), "Crown Chaser", VatarMode.Live); // the crown is for the live world
        var champId = session.GetProperty("player").GetProperty("id").GetString()!;
        var crownId = AfterRound1.Api.Economy.LagosLifeEconomy.CrownItemId;

        // Hidden from web players' shop and never sold to them; Lagos Life players see it at its very high price.
        var (web, _) = await _factory.PlayerAsync("Web Window Shopper");
        var webShop = await web.GetFromJsonAsync<JsonElement>("/api/v1/shop/catalog");
        Assert.DoesNotContain(webShop.EnumerateArray(), i => i.GetProperty("id").GetString() == crownId);
        Assert.Equal(HttpStatusCode.NotFound, (await web.PostAsJsonAsync("/api/v1/shop/purchase", new { itemId = crownId })).StatusCode);
        var lagosShop = await lagosClient.GetFromJsonAsync<JsonElement>("/api/v1/shop/catalog");
        var crown = lagosShop.EnumerateArray().Single(i => i.GetProperty("id").GetString() == crownId);
        Assert.Equal(250_000, crown.GetProperty("priceGameCoins").GetInt64());
        Assert.Equal("INSUFFICIENT_CREDITS", await TestAuth.CodeOf(await lagosClient.PostAsJsonAsync("/api/v1/shop/purchase", new { itemId = crownId })));

        // A week: the champion's points against people count; computer points don't.
        var economy = _factory.Services.GetRequiredService<AfterRound1.Api.Economy.EconomyService>();
        // The week starts just now, so other tests' points (the podium test's) aren't in it.
        var start = DateTimeOffset.UtcNow.AddMilliseconds(-1);
        var week = $"T-{Guid.NewGuid():N}"[..12];
        economy.Post(champId, AfterRound1.Api.Domain.Currency.RoundPoints, 5_000_000, "reward_match_win", "match", "m1", $"{week}:a");
        economy.Post(champId, AfterRound1.Api.Domain.Currency.RoundPoints, 9_000_000, "reward_cpu_match_win", "match", "m2", $"{week}:b");
        var crowns = _factory.Services.GetRequiredService<AfterRound1.Api.Economy.LagosCrownService>();
        await Task.Delay(5);
        var period = new AfterRound1.Api.Leaderboards.LeaderboardPeriod("weekly", week, start, DateTimeOffset.UtcNow);
        var won = crowns.Crown(period);
        Assert.NotNull(won);
        Assert.Equal((champId, 5_000_000L, "character"), (won!.PlayerId, won.Score, won.Prize));

        // In their inventory now, with a notice; the same week is never crowned twice.
        var after = await lagosClient.GetFromJsonAsync<JsonElement>("/api/v1/shop/catalog");
        Assert.True(after.EnumerateArray().Single(i => i.GetProperty("id").GetString() == crownId).GetProperty("owned").GetBoolean());
        Assert.Null(crowns.Crown(period));

        // Winning again pays coins instead.
        var before = await Coins(lagosClient);
        var week2 = $"T-{Guid.NewGuid():N}"[..12];
        var start2 = DateTimeOffset.UtcNow.AddMilliseconds(-1);
        economy.Post(champId, AfterRound1.Api.Domain.Currency.RoundPoints, 6_000_000, "reward_match_win", "match", "m3", $"{week2}:a");
        await Task.Delay(5);
        var again = crowns.Crown(new AfterRound1.Api.Leaderboards.LeaderboardPeriod("weekly", week2, start2, DateTimeOffset.UtcNow));
        Assert.Equal("coins", again!.Prize);
        Assert.Equal(before + 10_000, await Coins(lagosClient));

        // The crown page: the prize, the race and the winners.
        var page = await lagosClient.GetFromJsonAsync<JsonElement>("/api/v1/lagos/crown");
        Assert.Equal(crownId, page.GetProperty("prize").GetProperty("itemId").GetString());
        Assert.True(page.GetProperty("prize").GetProperty("owned").GetBoolean());
        Assert.Contains(page.GetProperty("winners").EnumerateArray(), w => w.GetProperty("week").GetString() == week);
        Assert.Equal(1_000, page.GetProperty("minScore").GetInt64());
    }

    [Fact]
    public async Task Second_and_third_on_the_crown_board_get_consolation_coins_once()
    {
        var economy = _factory.Services.GetRequiredService<AfterRound1.Api.Economy.EconomyService>();
        var crowns = _factory.Services.GetRequiredService<AfterRound1.Api.Economy.LagosCrownService>();
        var players = new List<(HttpClient Client, string Id)>();
        foreach (var name in new[] { "Podium One", "Podium Two", "Podium Three", "Podium Four" })
        {
            var (c, session) = await LagosAsync(NewVatarId(VatarMode.Live), name, VatarMode.Live);
            players.Add((c, session.GetProperty("player").GetProperty("id").GetString()!));
        }

        var week = $"T-{Guid.NewGuid():N}"[..12];
        var start = DateTimeOffset.UtcNow.AddMilliseconds(-1);
        long[] scores = [40_000_000, 30_000_000, 20_000_000, 10_000_000];
        for (var i = 0; i < 4; i++)
        {
            economy.Post(players[i].Id, AfterRound1.Api.Domain.Currency.RoundPoints, scores[i], "reward_match_win", "match", $"m{i}", $"{week}:{i}");
        }

        var before = new List<long>();
        foreach (var p in players)
        {
            before.Add(await Coins(p.Client));
        }

        await Task.Delay(5);
        var period = new AfterRound1.Api.Leaderboards.LeaderboardPeriod("weekly", week, start, DateTimeOffset.UtcNow);
        Assert.Equal(players[0].Id, crowns.Crown(period)!.PlayerId);
        Assert.Equal(before[1] + 5_000, await Coins(players[1].Client));
        Assert.Equal(before[2] + 2_500, await Coins(players[2].Client));
        Assert.Equal(before[3], await Coins(players[3].Client));

        // The week is done: running it again pays nobody twice.
        Assert.Null(crowns.Crown(period));
        Assert.Equal(before[1] + 5_000, await Coins(players[1].Client));

        var page = await players[1].Client.GetFromJsonAsync<JsonElement>("/api/v1/lagos/crown");
        Assert.Equal((5_000L, 2_500L), (page.GetProperty("secondCoins").GetInt64(), page.GetProperty("thirdCoins").GetInt64()));
    }

    [Fact]
    public async Task A_week_crowned_before_places_had_prizes_still_pays_its_2nd_and_3rd_once()
    {
        var economy = _factory.Services.GetRequiredService<AfterRound1.Api.Economy.EconomyService>();
        var crowns = _factory.Services.GetRequiredService<AfterRound1.Api.Economy.LagosCrownService>();
        var settings = _factory.Services.GetRequiredService<AfterRound1.Api.Persistence.SettingsRepository>();
        var players = new List<(HttpClient Client, string Id)>();
        foreach (var name in new[] { "Old Week One", "Old Week Two", "Old Week Three" })
        {
            var (c, session) = await LagosAsync(NewVatarId(VatarMode.Live), name, VatarMode.Live);
            players.Add((c, session.GetProperty("player").GetProperty("id").GetString()!));
        }

        var week = $"T-{Guid.NewGuid():N}"[..12];
        var start = DateTimeOffset.UtcNow.AddMilliseconds(-1);
        long[] scores = [70_000_000, 60_000_000, 50_000_000];
        for (var i = 0; i < 3; i++)
        {
            economy.Post(players[i].Id, AfterRound1.Api.Domain.Currency.RoundPoints, scores[i], "reward_match_win", "match", $"o{i}", $"{week}:{i}");
        }

        var before = new List<long>();
        foreach (var p in players)
        {
            before.Add(await Coins(p.Client));
        }

        // The old code crowned it (the winner got Adé Eko) and paid nobody else.
        await Task.Delay(5);
        var period = new AfterRound1.Api.Leaderboards.LeaderboardPeriod("weekly", week, start, DateTimeOffset.UtcNow);
        settings.Set($"lagos.crown.week:{week}", players[0].Id);
        Assert.Null(crowns.Crown(period));

        crowns.PayPlaces(period);
        crowns.PayPlaces(period);
        Assert.Equal(before[0], await Coins(players[0].Client));
        Assert.Equal(before[1] + 5_000, await Coins(players[1].Client));
        Assert.Equal(before[2] + 2_500, await Coins(players[2].Client));
    }
}

/// <summary>The production default: the daily chest pays no coins, the streak still counts.</summary>
public sealed class DailyChestOffFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?> { ["Rewards:DailyChestCoins"] = "false" };
}

public class DailyChestOffTests : IClassFixture<DailyChestOffFactory>
{
    private readonly DailyChestOffFactory _factory;

    public DailyChestOffTests(DailyChestOffFactory factory) => _factory = factory;

    [Fact]
    public async Task The_daily_check_in_keeps_the_streak_but_pays_no_coins()
    {
        var (c, _) = await _factory.PlayerAsync("Check In");
        var before = (await c.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64();
        var status = await c.GetFromJsonAsync<JsonElement>("/api/v1/rewards/daily");
        Assert.All(status.GetProperty("track").EnumerateArray(), d => Assert.Equal(0, d.GetProperty("coins").GetInt64()));

        var claim = await (await c.PostAsync("/api/v1/rewards/daily/claim", null)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(0, claim.GetProperty("coins").GetInt64());
        Assert.Equal(1, claim.GetProperty("streak").GetInt32());
        Assert.Equal(before, claim.GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64());
        var ledger = await c.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger");
        Assert.DoesNotContain(ledger.EnumerateArray(), e => e.GetProperty("reasonCode").GetString()!.StartsWith("daily_reward"));
    }
}
