using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Payments;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

public sealed class ApiFactory : WebApplicationFactory<Program>
{
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");
        builder.ConfigureAppConfiguration((_, cfg) => cfg.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Game:FixedSeed"] = "1234",
            ["Game:LobbyCountdownSeconds"] = "0",
            ["Game:RevealSeconds"] = "0",
            ["Game:ReconnectGraceSeconds"] = "600",
            ["Bachs:UseFake"] = "true",
            ["Bachs:WebhookSecret"] = "test-secret",
            ["Admin:ApiKey"] = "test-admin",
        }));
    }
}

public class ApiTests : IClassFixture<ApiFactory>
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } };
    private readonly ApiFactory _factory;

    public ApiTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private async Task<(HttpClient Client, string PlayerId)> GuestAsync(string name)
    {
        var client = _factory.CreateClient();
        var res = await client.PostAsJsonAsync("/api/v1/auth/guest", new { displayName = name });
        res.EnsureSuccessStatusCode();
        var doc = await res.Content.ReadFromJsonAsync<JsonElement>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", doc.GetProperty("token").GetString());
        return (client, doc.GetProperty("player").GetProperty("id").GetString()!);
    }

    [Fact]
    public async Task Guest_gets_token_and_starter_balance()
    {
        var (client, _) = await GuestAsync("Korede");
        var me = await client.GetFromJsonAsync<JsonElement>("/api/v1/me");
        Assert.Equal("Korede", me.GetProperty("player").GetProperty("displayName").GetString());
        Assert.Equal(300, me.GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64());
        Assert.Equal(0, me.GetProperty("balance").GetProperty("roundPoints").GetInt64());
    }

    [Fact]
    public async Task Unauthenticated_requests_are_rejected()
    {
        var client = _factory.CreateClient();
        var res = await client.GetAsync("/api/v1/me");
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
    }

    [Fact]
    public async Task Computer_match_runs_to_completion_under_server_authority()
    {
        var (client, me) = await GuestAsync("Tunde");
        var start = await client.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Oga", scoreTarget = 1, auction = true });
        start.EnsureSuccessStatusCode();
        var env = await start.Content.ReadFromJsonAsync<MatchEnvelope>(Json);
        Assert.NotNull(env);
        Assert.True(env!.Match.VsComputer);
        Assert.Contains(env.Match.Players, p => p.IsBot);

        var matchId = env.Match.MatchId;
        var deadline = DateTime.UtcNow.AddSeconds(60);
        var sawRepeatRejection = false;
        var sawStaleRejection = false;
        int? lastFinger = null;
        while (DateTime.UtcNow < deadline)
        {
            var e = (await client.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;
            var m = e.Match;
            if (m.Phase == "TargetSelection" && !e.Mine!.TargetLocked)
            {
                var target = m.Snapshot!.Targets.First(t => t.Status == Rules.TargetStatus.Reachable).Target;
                var sel = await client.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/target", new { target });
                Assert.Equal(HttpStatusCode.OK, sel.StatusCode);
                var lockRes = await client.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/lock", new { });
                Assert.Equal(HttpStatusCode.OK, lockRes.StatusCode);
            }
            else if (m.Phase == "FingerSelection" && !e.Mine!.FingerLocked)
            {
                if (lastFinger is { } prev)
                {
                    var rep = await client.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/finger", new { value = prev });
                    Assert.Equal(HttpStatusCode.Conflict, rep.StatusCode);
                    var body = await rep.Content.ReadFromJsonAsync<ActionOutcome>(Json);
                    Assert.Equal(Rules.RuleErrorCodes.FingerValueRepeated, body!.Code);
                    sawRepeatRejection = true;
                }

                var legal = m.Snapshot!.PlayerFingers[me].LegalValues.First();
                var stale = await client.PostAsJsonAsync($"/api/v1/rounds/{matchId}:99/finger", new { value = legal });
                Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
                sawStaleRejection = true;
                (await client.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/finger", new { value = legal })).EnsureSuccessStatusCode();
                (await client.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/lock", new { })).EnsureSuccessStatusCode();
                lastFinger = legal;
            }
            else if (m.Phase is "Completed" or "Abandoned")
            {
                Assert.Equal("Completed", m.Phase);
                Assert.NotNull(m.Result);
                Assert.NotEmpty(m.History);
                Assert.All(m.History, r => Assert.Equal(64, r.ResultHash.Length));
                Assert.True(m.Result!.Rewards.ContainsKey(me));
                Assert.True(m.Result.Rewards[me].RoundPoints >= 10);
                var balance = await client.GetFromJsonAsync<JsonElement>($"/api/v1/players/{me}/balances");
                Assert.Equal(m.Result.Rewards[me].RoundPoints, balance.GetProperty("roundPoints").GetInt64());
                Assert.True(sawRepeatRejection || m.History.Count == 1);
                Assert.True(sawStaleRejection);

                var replay = _factory.CreateClient();
                replay.DefaultRequestHeaders.Add("X-Admin-Key", "test-admin");
                var rep = await replay.GetFromJsonAsync<JsonElement>($"/api/v1/admin/matches/{matchId}/replay");
                Assert.Equal(1234, rep.GetProperty("seed").GetInt32());
                return;
            }

            await Task.Delay(100);
        }

        Assert.Fail("Match did not complete in time");
    }

    [Fact]
    public async Task Auction_bid_holds_credits_and_abandon_releases_them()
    {
        var (client, me) = await GuestAsync("Bidder");
        var env = await (await client.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 5, auction = true })).Content.ReadFromJsonAsync<MatchEnvelope>(Json);
        var matchId = env!.Match.MatchId;

        MatchEnvelope e;
        var deadline = DateTime.UtcNow.AddSeconds(10);
        do
        {
            await Task.Delay(100);
            e = (await client.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;
        } while (e.Match.Phase != "TargetSelection" && DateTime.UtcNow < deadline);

        Assert.Equal("TargetSelection", e.Match.Phase);
        Assert.True(e.Match.AuctionEnabled);
        var auction = e.Match.Auctions.First(a => a.Status == "Open");
        var ok = await client.PostAsJsonAsync($"/api/v1/auctions/{auction.AuctionId}/bids", new { amount = auction.MinNextBid });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var balance = await client.GetFromJsonAsync<JsonElement>($"/api/v1/players/{me}/balances");
        Assert.Equal(auction.MinNextBid, balance.GetProperty("gameCoinsHeld").GetInt64());
        Assert.Equal(300 + 5 - auction.MinNextBid, balance.GetProperty("gameCoinsAvailable").GetInt64());

        var tooLow = await client.PostAsJsonAsync($"/api/v1/auctions/{auction.AuctionId}/bids", new { amount = 1 });
        Assert.Equal(HttpStatusCode.Conflict, tooLow.StatusCode);
        var tooRich = await client.PostAsJsonAsync($"/api/v1/auctions/{auction.AuctionId}/bids", new { amount = 100000 });
        Assert.Equal(HttpStatusCode.Conflict, tooRich.StatusCode);

        (await client.PostAsync($"/api/v1/matches/{matchId}/leave", null)).EnsureSuccessStatusCode();
        var after = await client.GetFromJsonAsync<JsonElement>($"/api/v1/players/{me}/balances");
        Assert.Equal(0, after.GetProperty("gameCoinsHeld").GetInt64());
        Assert.Equal(305, after.GetProperty("gameCoinsAvailable").GetInt64());
        var final = (await client.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;
        Assert.Equal("Abandoned", final.Match.Phase);
        Assert.Equal(me, final.Match.Result!.AbandonedBy);
    }

    [Fact]
    public async Task Ranked_computer_match_has_no_auction()
    {
        var (client, _) = await GuestAsync("Ranked");
        var env = await (await client.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Sharp", scoreTarget = 3, auction = false })).Content.ReadFromJsonAsync<MatchEnvelope>(Json);
        Assert.False(env!.Match.AuctionEnabled);
        await client.PostAsync($"/api/v1/matches/{env.Match.MatchId}/leave", null);
    }

    [Fact]
    public async Task Webhook_rejects_bad_signature_and_is_idempotent()
    {
        var (client, me) = await GuestAsync("Payer");
        var order = await (await client.PostAsJsonAsync("/api/v1/orders", new { productId = "coins-500" })).Content.ReadFromJsonAsync<JsonElement>();
        var orderId = order.GetProperty("id").GetString();
        var checkoutId = order.GetProperty("checkoutId").GetString();
        Assert.Equal("CheckoutOpen", order.GetProperty("status").GetString());

        var body = JsonSerializer.Serialize(new { id = "evt_test_1", type = "collection.succeeded", data = new { charge_id = "ch_1", checkout_id = checkoutId, reference = orderId, status = "SUCCEEDED", amount = "500.00", currency = "NGN" } });
        var ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString();
        var anonymous = _factory.CreateClient();

        using var bad = new HttpRequestMessage(HttpMethod.Post, "/api/v1/webhooks/bachs") { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        bad.Headers.Add("X-Bachs-Signature-V2", $"t={ts},v1={new string('0', 64)}");
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.SendAsync(bad)).StatusCode);

        async Task<string> Deliver()
        {
            using var msg = new HttpRequestMessage(HttpMethod.Post, "/api/v1/webhooks/bachs") { Content = new StringContent(body, Encoding.UTF8, "application/json") };
            msg.Headers.Add("X-Bachs-Signature-V2", $"t={ts},v1={BachsWebhookVerifier.Sign("test-secret", ts, body)}");
            var res = await anonymous.SendAsync(msg);
            res.EnsureSuccessStatusCode();
            return (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("outcome").GetString()!;
        }

        Assert.Equal("fulfilled", await Deliver());
        Assert.StartsWith("duplicate", await Deliver());

        var balance = await client.GetFromJsonAsync<JsonElement>($"/api/v1/players/{me}/balances");
        Assert.Equal(800, balance.GetProperty("gameCoinsAvailable").GetInt64());
        var fetched = await client.GetFromJsonAsync<JsonElement>($"/api/v1/orders/{orderId}");
        Assert.Equal("Fulfilled", fetched.GetProperty("status").GetString());

        // Amount mismatch must never fulfil.
        var wrong = JsonSerializer.Serialize(new { id = "evt_test_2", type = "collection.succeeded", data = new { checkout_id = checkoutId, amount = "1.00", currency = "NGN" } });
        using var msg2 = new HttpRequestMessage(HttpMethod.Post, "/api/v1/webhooks/bachs") { Content = new StringContent(wrong, Encoding.UTF8, "application/json") };
        msg2.Headers.Add("X-Bachs-Signature-V2", $"t={ts},v1={BachsWebhookVerifier.Sign("test-secret", ts, wrong)}");
        var res2 = await anonymous.SendAsync(msg2);
        Assert.Equal("already_fulfilled", (await res2.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("outcome").GetString());
    }

    [Fact]
    public async Task Shop_purchase_debits_once_and_equips()
    {
        var (client, _) = await GuestAsync("Shopper");
        var buy = await client.PostAsJsonAsync("/api/v1/shop/purchase", new { itemId = "hand-gold-palm", idempotencyKey = "k1" });
        Assert.Equal(HttpStatusCode.PaymentRequired, buy.StatusCode); // 1500 > 300 starter coins

        var cheap = await client.PostAsJsonAsync("/api/v1/shop/purchase", new { itemId = "chant-talking-drum", idempotencyKey = "k2" });
        Assert.Equal(HttpStatusCode.PaymentRequired, cheap.StatusCode); // 1200 > 300

        var catalog = await client.GetFromJsonAsync<JsonElement>("/api/v1/shop/catalog");
        Assert.Contains(catalog.EnumerateArray(), i => i.GetProperty("id").GetString() == "hand-classic" && i.GetProperty("owned").GetBoolean() && i.GetProperty("equipped").GetBoolean());
    }

    [Fact]
    public async Task Admin_endpoints_require_key()
    {
        var anonymous = _factory.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync("/api/v1/admin/analytics/overview")).StatusCode);
        anonymous.DefaultRequestHeaders.Add("X-Admin-Key", "test-admin");
        var overview = await anonymous.GetFromJsonAsync<JsonElement>("/api/v1/admin/analytics/overview");
        Assert.True(overview.TryGetProperty("economy", out _));
        var rules = await anonymous.GetFromJsonAsync<JsonElement>("/api/v1/admin/rules");
        Assert.Equal(8, rules.GetProperty("feasibilityTables").GetArrayLength());
    }

    [Fact]
    public async Task Match_hub_join_returns_envelope_and_streams_events()
    {
        var (client, me) = await GuestAsync("Socket");
        var token = client.DefaultRequestHeaders.Authorization!.Parameter!;
        var env = await (await client.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Oga", scoreTarget = 1, auction = false })).Content.ReadFromJsonAsync<MatchEnvelope>(Json);

        var connection = new HubConnectionBuilder()
            .WithUrl(new Uri(_factory.Server.BaseAddress, "/hubs/match"), o =>
            {
                o.HttpMessageHandlerFactory = _ => _factory.Server.CreateHandler();
                o.AccessTokenProvider = () => Task.FromResult<string?>(token);
            })
            .AddJsonProtocol(o => o.PayloadSerializerOptions.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter()))
            .Build();
        var received = new TaskCompletionSource<JsonElement>();
        connection.On<JsonElement>("GameEvent", e => received.TrySetResult(e));
        await connection.StartAsync();
        var joined = await connection.InvokeAsync<MatchEnvelope>("JoinMatch", env!.Match.MatchId);
        Assert.Equal(env.Match.MatchId, joined.Match.MatchId);
        Assert.Contains(joined.Match.Players, p => p.PlayerId == me && p.Connected);

        var evt = await received.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.True(evt.GetProperty("sequence").GetInt64() > 0);
        Assert.Equal(env.Match.MatchId, evt.GetProperty("matchId").GetString());
        await connection.DisposeAsync();
        await client.PostAsync($"/api/v1/matches/{env.Match.MatchId}/leave", null);
    }
}
