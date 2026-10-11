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
            throw new ApiException("VATAR_SESSION_INVALID", "Lagos Life couldn't confirm who you are.", 401);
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
    public async Task Rooms_made_in_Lagos_Life_are_friendly()
    {
        var (c, _) = await LagosAsync(NewVatarId());
        var room = await (await c.PostAsJsonAsync("/api/v1/rooms", new { mode = "group", maxPlayers = 4, slapDuel = "Stakes" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Practice", room.GetProperty("slapDuel").GetString());
    }

    [Fact]
    public async Task A_duel_with_a_Lagos_Life_player_moves_no_coins()
    {
        var (a, session) = await LagosAsync(NewVatarId(), "Lagos Slapper");
        var aId = session.GetProperty("player").GetProperty("id").GetString()!;
        var (b, bId) = await _factory.PlayerAsync("Web Loser");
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
        Assert.Equal(aId, duel.SlapperId);
        Assert.False(duel.Stakes);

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

        Assert.Equal("Hit", env.Match.Result!.Duels!.Single().Outcome);
        var ledgerB = await b.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger");
        Assert.DoesNotContain(ledgerB.EnumerateArray(), e => e.GetProperty("reasonCode").GetString() == "slap_loss");
    }
}
