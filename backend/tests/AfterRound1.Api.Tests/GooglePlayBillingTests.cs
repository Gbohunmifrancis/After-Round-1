using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Payments;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

/// <summary>Stands in for Google Play: tokens "paid-*" are purchases, "pending-*" pending, "other-*" made by another account.</summary>
public sealed class FakeGooglePlay : IGooglePlayVerifier
{
    public bool Enabled => true;

    /// <summary>Tokens Google has voided (refunded / charged back).</summary>
    public List<string> Voided { get; } = new();

    public Task<IReadOnlyList<GoogleVoidedPurchase>> VoidedSinceAsync(DateTimeOffset since, CancellationToken ct = default) =>
        Task.FromResult<IReadOnlyList<GoogleVoidedPurchase>>(Voided.Select(t => new GoogleVoidedPurchase(t, $"GPA.{t}", DateTimeOffset.UtcNow)).ToList());

    public Task<GooglePurchaseState?> GetAsync(string productId, string purchaseToken, CancellationToken ct = default) => Task.FromResult<GooglePurchaseState?>(purchaseToken switch
    {
        _ when purchaseToken.StartsWith("paid-") => new GooglePurchaseState(0, 0, $"GPA.{purchaseToken}", null),
        _ when purchaseToken.StartsWith("pending-") => new GooglePurchaseState(2, 0, null, null),
        _ when purchaseToken.StartsWith("other-") => new GooglePurchaseState(0, 0, "GPA.other", "someone-else"),
        _ => null,
    });
}

public sealed class GooglePlayFactory : AppFactory
{
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(s => s.AddSingleton<IGooglePlayVerifier>(Google));
    }

    public FakeGooglePlay Google { get; } = new();
}

public class GooglePlayBillingTests : IClassFixture<GooglePlayFactory>
{
    private readonly GooglePlayFactory _factory;

    public GooglePlayBillingTests(GooglePlayFactory factory) => _factory = factory;

    private static string Token(string kind) => $"{kind}-{Guid.NewGuid():N}";

    [Fact]
    public async Task A_paid_play_purchase_credits_the_pack_once()
    {
        var (client, _) = await _factory.PlayerAsync("Buyer");
        var products = await client.GetFromJsonAsync<JsonElement>("/api/v1/purchases/google/products");
        Assert.True(products.GetProperty("enabled").GetBoolean());
        // The Play Console's six products, in shop order.
        Assert.Equal(["coins_500_game", "coins_1200", "coins_3000", "coins_6500", "coins_14000", "coins_30000"], products.GetProperty("products").EnumerateArray().Select(p => p.GetProperty("productId").GetString()));
        Assert.Contains(products.GetProperty("products").EnumerateArray(), p => p.GetProperty("productId").GetString() == "coins_500_game" && p.GetProperty("coins").GetInt64() == 500);

        var before = (await client.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64();
        var token = Token("paid");
        var first = await (await client.PostAsJsonAsync("/api/v1/purchases/google", new { productId = "coins_500_game", purchaseToken = token, price = 700m, currency = "ngn" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("credited", first.GetProperty("status").GetString());
        Assert.Equal(before + 500, first.GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64());

        // The same token again (a retry or a replay) never pays twice.
        var again = await (await client.PostAsJsonAsync("/api/v1/purchases/google", new { productId = "coins_500_game", purchaseToken = token, price = 700m, currency = "NGN" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(before + 500, again.GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64());

        // Recorded once for the admin Revenue chart, at the price Google listed.
        var row = _factory.Services.GetRequiredService<AfterRound1.Api.Persistence.Db>().Read(ctx => ctx.GooglePlayPurchases.Single(g => g.OrderId == $"GPA.{token}"));
        Assert.Equal((500L, 700m, "NGN"), (row.Coins, row.Amount!.Value, row.Currency));
    }

    [Fact]
    public async Task Unknown_pending_foreign_and_guest_purchases_are_not_credited()
    {
        var (client, _) = await _factory.PlayerAsync("Careful");
        Assert.Equal("INVALID_PURCHASE", await TestAuth.CodeOf(await client.PostAsJsonAsync("/api/v1/purchases/google", new { productId = "coins_500_game", purchaseToken = Token("fake") })));
        Assert.Equal("INVALID_PURCHASE", await TestAuth.CodeOf(await client.PostAsJsonAsync("/api/v1/purchases/google", new { productId = "hand_gold", purchaseToken = Token("paid") })));
        Assert.Equal("INVALID_PURCHASE", await TestAuth.CodeOf(await client.PostAsJsonAsync("/api/v1/purchases/google", new { productId = "coins_500_game", purchaseToken = Token("other") })));
        var pending = await (await client.PostAsJsonAsync("/api/v1/purchases/google", new { productId = "coins_1200", purchaseToken = Token("pending") })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("pending", pending.GetProperty("status").GetString());

        var anonymous = _factory.CreateClient();
        var guest = await (await anonymous.PostAsJsonAsync("/api/v1/auth/guest", new { })).Content.ReadFromJsonAsync<JsonElement>();
        var guestClient = _factory.CreateClient();
        guestClient.DefaultRequestHeaders.Authorization = new("Bearer", guest.GetProperty("accessToken").GetString());
        var res = await guestClient.PostAsJsonAsync("/api/v1/purchases/google", new { productId = "coins_500_game", purchaseToken = Token("paid") });
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
    }

    [Fact]
    public async Task A_refunded_purchase_is_taken_back_and_spent_coins_become_debt()
    {
        var (client, me) = await _factory.PlayerAsync("Refunder");
        async Task<long> Coins() => (await client.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64();
        var token = Token("paid");
        (await client.PostAsJsonAsync("/api/v1/purchases/google", new { productId = "coins_1200", purchaseToken = token })).EnsureSuccessStatusCode();
        var start = await Coins();

        // Spend most of it, then Google refunds the purchase.
        var catalog = await client.GetFromJsonAsync<JsonElement>("/api/v1/shop/catalog");
        var item = catalog.EnumerateArray().Where(i => !i.GetProperty("owned").GetBoolean() && i.GetProperty("priceGameCoins").GetInt64() is > 0 and var p && p <= start)
            .OrderByDescending(i => i.GetProperty("priceGameCoins").GetInt64()).First();
        (await client.PostAsJsonAsync("/api/v1/shop/purchase", new { itemId = item.GetProperty("id").GetString() })).EnsureSuccessStatusCode();
        var left = await Coins();
        _factory.Google.Voided.Add(token);
        var billing = _factory.Services.GetRequiredService<GooglePlayBilling>();
        Assert.Equal(1, await billing.ProcessVoidedAsync(CancellationToken.None));
        Assert.Equal(0, await billing.ProcessVoidedAsync(CancellationToken.None)); // once

        // What was left is taken now; the rest is owed, and nothing can be bought until it is paid back.
        Assert.Equal(Math.Max(0, left - 1200), await Coins());
        var owed = 1200 - Math.Min(left, 1200);
        if (owed > 0)
        {
            var refused = await client.PostAsJsonAsync("/api/v1/shop/purchase", new { itemId = "chant-talking-drum" });
            Assert.Equal("COIN_DEBT", await TestAuth.CodeOf(refused));
        }
    }
}
