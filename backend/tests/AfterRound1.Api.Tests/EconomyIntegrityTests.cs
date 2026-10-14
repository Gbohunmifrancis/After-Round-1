using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

/// <summary>Ledger keys can't be borrowed: a key names one write by one player, never another purchase or someone else's entry.</summary>
public class EconomyIntegrityTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public EconomyIntegrityTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private EconomyService Economy => _factory.Services.GetRequiredService<EconomyService>();

    private async Task<long> CoinsAsync(HttpClient client, string id) =>
        (await client.GetFromJsonAsync<JsonElement>($"/api/v1/players/{id}/balances")).GetProperty("gameCoinsAvailable").GetInt64();

    private static async Task<long> PriceAsync(HttpClient client, string itemId) =>
        (await client.GetFromJsonAsync<JsonElement>("/api/v1/shop/catalog")).EnumerateArray()
        .First(i => i.GetProperty("id").GetString() == itemId).GetProperty("priceGameCoins").GetInt64();

    [Fact]
    public async Task Shop_charges_every_purchase_whatever_key_the_client_sends()
    {
        var (client, me) = await _factory.PlayerAsync("Key Borrower");
        Economy.Post(me, Currency.GameCoins, 20_000, "admin_adjustment", "admin", "test", $"test-fund:{me}");
        var start = await CoinsAsync(client, me);
        var drum = await PriceAsync(client, "chant-talking-drum");
        var palm = await PriceAsync(client, "hand-gold-palm");

        // Another ledger entry's key (the starter grant), then the same client key again for a different item.
        var first = await client.PostAsJsonAsync("/api/v1/shop/purchase", new { itemId = "chant-talking-drum", idempotencyKey = $"starter:{me}" });
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        var second = await client.PostAsJsonAsync("/api/v1/shop/purchase", new { itemId = "hand-gold-palm", idempotencyKey = $"starter:{me}" });
        Assert.Equal(HttpStatusCode.OK, second.StatusCode);

        Assert.Equal(start - drum - palm, await CoinsAsync(client, me));
        var again = await client.PostAsJsonAsync("/api/v1/shop/purchase", new { itemId = "hand-gold-palm", idempotencyKey = $"starter:{me}" });
        Assert.NotEqual(HttpStatusCode.OK, again.StatusCode); // already owned, not a free replay
    }

    [Fact]
    public async Task Ledger_refuses_a_key_reused_for_a_different_write()
    {
        var (_, a) = await _factory.PlayerAsync("Key Owner");
        var (squatter, b) = await _factory.PlayerAsync("Key Squatter");
        Economy.Post(b, Currency.GameCoins, 5_000, "admin_adjustment", "admin", "test", $"test-fund:{b}");
        var key = $"daily:{a}:2099-01-01";

        // b sends a's future key with a purchase: it lands in b's own namespace, so a's later credit still pays.
        Assert.Equal(HttpStatusCode.OK, (await squatter.PostAsJsonAsync("/api/v1/shop/purchase", new { itemId = "chant-talking-drum", idempotencyKey = key })).StatusCode);

        var paid = Economy.Post(a, Currency.GameCoins, 20, "daily_reward", "daily", "2099-01-01", key);
        Assert.Equal(paid.Id, Economy.Post(a, Currency.GameCoins, 20, "daily_reward", "daily", "2099-01-01", key).Id); // a true retry is still a no-op

        Assert.Equal("IDEMPOTENCY_KEY_REUSED", Assert.Throws<ApiException>(() => Economy.Post(b, Currency.GameCoins, 20, "daily_reward", "daily", "2099-01-01", key)).Code);
        Assert.Equal("IDEMPOTENCY_KEY_REUSED", Assert.Throws<ApiException>(() => Economy.Post(a, Currency.GameCoins, -5, "shop_purchase", "catalog_item", "hand-gold-palm", key)).Code);
        Assert.Equal("IDEMPOTENCY_KEY_REUSED",
            Assert.Throws<ApiException>(() => Economy.Transfer(b, a, 5, "slap_loss", "slap_win", "slap_duel", "d1", key, $"{key}:credit", "test")).Code);
    }

    [Fact]
    public void Outside_development_the_public_dev_webhook_secret_signs_nothing()
    {
        var prod = new BachsOptions { FakeAllowed = false };
        Assert.Empty(prod.WebhookSecrets());
        Assert.Equal(new[] { "whsec_real" }, new BachsOptions { FakeAllowed = false, WebhookSecret = "whsec_real", WebhookSecretPrevious = BachsOptions.DevWebhookSecret }.WebhookSecrets());
        Assert.Equal(new[] { BachsOptions.DevWebhookSecret }, new BachsOptions { FakeAllowed = true }.WebhookSecrets());
    }

    [Fact]
    public void A_stranger_failing_sign_ins_cannot_lock_the_owner_out()
    {
        var backoff = _factory.Services.GetRequiredService<AfterRound1.Api.Auth.LoginBackoff>();
        var email = $"{Guid.NewGuid():N}@lockout.test";
        backoff.Succeeded(email, "ip:owner-home"); // the owner signed in from home before

        for (var i = 0; i < 40; i++)
        {
            backoff.Failed(email, "ip:attacker");
        }

        Assert.True(backoff.RetryAfter(email, "ip:attacker") > 60); // the guesser is slowed down hard
        Assert.Equal(0, backoff.RetryAfter(email, "ip:owner-home")); // the owner's own address isn't
        Assert.InRange(backoff.RetryAfter(email, "ip:owner-phone"), 0, 60); // and a new address waits a minute at most
    }
}
