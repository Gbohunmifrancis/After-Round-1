using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Payments;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

/// <summary>Records checkout requests and lets a test script what GET checkout-session returns.</summary>
public sealed class RecordingBachsClient : IBachsClient
{
    public List<(CheckoutSessionRequest Request, string IdempotencyKey)> Created { get; } = new();
    public List<(RefundRequest Request, string IdempotencyKey)> Refunds { get; } = new();
    public Dictionary<string, CheckoutSessionDetails> Sessions { get; } = new();
    public bool FailCreate { get; set; }
    public int GetCalls { get; private set; }

    public Task<CheckoutSessionResponse> CreateCheckoutSessionAsync(CheckoutSessionRequest request, string idempotencyKey, CancellationToken ct = default)
    {
        lock (Created)
        {
            Created.Add((request, idempotencyKey));
        }

        if (FailCreate)
        {
            var ex = new ApiException("PAYMENT_PROVIDER_ERROR", "Bachs returned 400 VALIDATION_ERROR: bad", 502);
            ex.Data[BachsErrors.DataKey] = "VALIDATION_ERROR";
            throw ex;
        }

        var id = "chk_rec_" + Guid.NewGuid().ToString("N")[..12];
        lock (Sessions)
        {
            Sessions[id] = new CheckoutSessionDetails { CheckoutId = id, Status = "open", Reference = request.Reference };
        }

        return Task.FromResult(new CheckoutSessionResponse { CheckoutId = id, CheckoutUrl = "https://checkout.bachs.io/c/" + id, Status = "open", ExpiresAt = DateTimeOffset.UtcNow.AddHours(1) });
    }

    public Task<CheckoutSessionDetails> GetCheckoutSessionAsync(string checkoutId, CancellationToken ct = default)
    {
        GetCalls++;
        lock (Sessions)
        {
            return Task.FromResult(Sessions[checkoutId]);
        }
    }

    public Task<RefundResponse> CreateRefundAsync(RefundRequest request, string idempotencyKey, CancellationToken ct = default)
    {
        Refunds.Add((request, idempotencyKey));
        return Task.FromResult(new RefundResponse { RefundId = "rfnd_rec_" + Guid.NewGuid().ToString("N")[..12], ChargeId = request.ChargeId, Reference = request.Reference, Status = "processing" });
    }
}

/// <summary>Host with two webhook secrets (rotation) and a recording Bachs client in place of the network.</summary>
public sealed class BachsApiFactory : WebApplicationFactory<Program>
{
    public const string Secret = "whsec_current";
    public const string PreviousSecret = "whsec_previous";
    public const string AdminKey = "pay-admin";
    public RecordingBachsClient Bachs { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");
        builder.ConfigureAppConfiguration((_, cfg) => cfg.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Bachs:UseFake"] = "true",
            ["Bachs:WebhookSecret"] = Secret,
            ["Bachs:WebhookSecretPrevious"] = PreviousSecret,
            ["Bachs:SuccessUrl"] = "https://game.example/checkout/return",
            ["Bachs:CancelUrl"] = "https://game.example/checkout/cancel",
            ["Bachs:ReconcileMinGapSeconds"] = "0",
            ["Admin:ApiKey"] = AdminKey,
        }));
        builder.ConfigureTestServices(s => s.AddSingleton<IBachsClient>(Bachs));
    }
}

public class BachsWebhookTests : IClassFixture<BachsApiFactory>
{
    private readonly BachsApiFactory _factory;

    public BachsWebhookTests(BachsApiFactory factory)
    {
        _factory = factory;
    }

    // ---- helpers -------------------------------------------------------------------------------------------

    private async Task<(HttpClient Client, string PlayerId)> GuestAsync(string name = "Buyer")
    {
        var client = _factory.CreateClient();
        var res = await client.PostAsJsonAsync("/api/v1/auth/guest", new { displayName = name });
        res.EnsureSuccessStatusCode();
        var doc = await res.Content.ReadFromJsonAsync<JsonElement>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", doc.GetProperty("token").GetString());
        return (client, doc.GetProperty("player").GetProperty("id").GetString()!);
    }

    private static async Task<JsonElement> OrderAsync(HttpClient client, string productId = "coins-500")
    {
        var res = await client.PostAsJsonAsync("/api/v1/orders", new { productId, idempotencyKey = Guid.NewGuid().ToString("N") });
        res.EnsureSuccessStatusCode();
        return await res.Content.ReadFromJsonAsync<JsonElement>();
    }

    private async Task<(HttpStatusCode Status, string? Outcome)> DeliverAsync(string type, object data, string? eventId = null, string? secret = null, Action<HttpRequestMessage, string, string>? sign = null)
    {
        var body = JsonSerializer.Serialize(new { id = eventId ?? "evt_" + Guid.NewGuid().ToString("N"), type, created_at = DateTimeOffset.UtcNow, organization_id = "acct_test", data });
        var ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString();
        using var msg = new HttpRequestMessage(HttpMethod.Post, "/api/v1/webhooks/bachs") { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        if (sign is not null)
        {
            sign(msg, ts, body);
        }
        else
        {
            msg.Headers.Add(BachsWebhookVerifier.HeaderV2, BachsWebhookVerifier.SignatureV2(ts, body, secret ?? BachsApiFactory.Secret));
        }

        var res = await _factory.CreateClient().SendAsync(msg);
        if (!res.IsSuccessStatusCode)
        {
            return (res.StatusCode, null);
        }

        return (res.StatusCode, (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("outcome").GetString());
    }

    private static object Succeeded(JsonElement order, string? status = "SUCCEEDED", string? amount = null, string? currency = null, object? extra = null)
    {
        var d = new Dictionary<string, object?>
        {
            ["charge_id"] = "ch_" + order.GetProperty("id").GetString(),
            ["checkout_id"] = order.GetProperty("checkoutId").GetString(),
            ["reference"] = order.GetProperty("id").GetString(),
            ["status"] = status,
            ["amount"] = amount ?? order.GetProperty("amount").GetString(),
            ["currency"] = currency ?? order.GetProperty("currency").GetString(),
            ["settlement_amount"] = "1.00",
            ["customer"] = new { id = (string?)null },
            ["metadata"] = new { },
            ["some_future_field"] = new { nested = true },
        };
        if (extra is not null)
        {
            foreach (var p in extra.GetType().GetProperties())
            {
                d[p.Name] = p.GetValue(extra);
            }
        }

        return d;
    }

    private async Task<long> CoinsAsync(HttpClient client, string playerId) =>
        (await client.GetFromJsonAsync<JsonElement>($"/api/v1/players/{playerId}/balances")).GetProperty("gameCoinsAvailable").GetInt64();

    private async Task<JsonElement> AdminOrderAsync(string orderId)
    {
        var admin = _factory.CreateClient();
        admin.DefaultRequestHeaders.Add("X-Admin-Key", BachsApiFactory.AdminKey);
        return (await admin.GetFromJsonAsync<JsonElement>($"/api/v1/admin/orders/{orderId}")).GetProperty("order");
    }

    private async Task<(JsonElement Order, HttpClient Client, string PlayerId, long Before)> FulfilledOrderAsync()
    {
        var (client, me) = await GuestAsync();
        var start = await CoinsAsync(client, me);
        var before = await CoinsAsync(client, me);
        var order = await OrderAsync(client);
        Assert.Equal("fulfilled", (await DeliverAsync("collection.succeeded", Succeeded(order))).Outcome);
        Assert.Equal(before + 500, await CoinsAsync(client, me));
        return (order, client, me, before);
    }

    // ---- checkout creation ---------------------------------------------------------------------------------

    [Fact]
    public async Task Order_creates_checkout_with_reference_idempotency_key_and_no_customer_for_guests()
    {
        var (client, me) = await GuestAsync();
        var start = await CoinsAsync(client, me);
        var order = await OrderAsync(client);
        var orderId = order.GetProperty("id").GetString()!;
        var (req, key) = _factory.Bachs.Created.Single(c => c.Request.Reference == orderId);

        Assert.Equal("order_" + orderId, key);
        Assert.Equal("NGN", req.Pricing.Currency);
        Assert.Equal("500.00", req.Pricing.Amount);
        Assert.Equal("https://game.example/checkout/return", req.SuccessUrl); // Bachs appends ?checkout_id=
        Assert.Equal($"https://game.example/checkout/cancel?order_id={orderId}", req.CancelUrl);
        Assert.Null(req.Customer);
        Assert.Equal(me, req.Metadata!["player_id"]);
        Assert.True(req.Metadata.Count <= 20);
        Assert.Equal("CheckoutOpen", order.GetProperty("status").GetString());
        Assert.Equal("processing", order.GetProperty("state").GetString());
        Assert.StartsWith("https://checkout.bachs.io/", order.GetProperty("checkoutUrl").GetString());
    }

    [Fact]
    public async Task Order_passes_customer_when_player_has_email()
    {
        var (client, me) = await GuestAsync("Ada");
        var start = await CoinsAsync(client, me);
        _factory.Services.GetRequiredService<InMemoryStore>().Players[me].Email = "ada@example.com";
        var order = await OrderAsync(client);
        var (req, _) = _factory.Bachs.Created.Single(c => c.Request.Reference == order.GetProperty("id").GetString());
        Assert.Equal(new CheckoutCustomer("ada@example.com", "Ada"), req.Customer);
    }

    [Fact]
    public async Task Provider_error_on_create_returns_provider_error_and_fails_order()
    {
        var (client, _) = await GuestAsync();
        _factory.Bachs.FailCreate = true;
        try
        {
            var res = await client.PostAsJsonAsync("/api/v1/orders", new { productId = "coins-500", idempotencyKey = Guid.NewGuid().ToString("N") });
            Assert.Equal(HttpStatusCode.BadGateway, res.StatusCode);
            var body = await res.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("PAYMENT_PROVIDER_ERROR", body.GetProperty("code").GetString());
            var orders = await client.GetFromJsonAsync<JsonElement>("/api/v1/orders");
            Assert.Equal("Failed", orders[0].GetProperty("status").GetString());
        }
        finally
        {
            _factory.Bachs.FailCreate = false;
        }
    }

    // ---- signatures ----------------------------------------------------------------------------------------

    [Fact]
    public async Task Webhook_signature_variants_over_http()
    {
        var (client, me) = await GuestAsync();
        var start = await CoinsAsync(client, me);
        var order = await OrderAsync(client);

        // Wrong secret, stale timestamp and tampered body are all 401 and change nothing.
        Assert.Equal(HttpStatusCode.Unauthorized, (await DeliverAsync("collection.succeeded", Succeeded(order), secret: "nope")).Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await DeliverAsync("collection.succeeded", Succeeded(order), sign: (m, _, b) =>
        {
            var old = DateTimeOffset.UtcNow.AddMinutes(-10).ToUnixTimeSeconds().ToString();
            m.Headers.Add(BachsWebhookVerifier.HeaderV2, BachsWebhookVerifier.SignatureV2(old, b, BachsApiFactory.Secret));
        })).Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await DeliverAsync("collection.succeeded", Succeeded(order), sign: (m, ts, b) =>
        {
            m.Headers.Add(BachsWebhookVerifier.HeaderV2, BachsWebhookVerifier.SignatureV2(ts, b.Replace("500.00", "5.00"), BachsApiFactory.Secret));
        })).Status);
        Assert.Equal("CheckoutOpen", (await client.GetFromJsonAsync<JsonElement>($"/api/v1/orders/{order.GetProperty("id").GetString()}")).GetProperty("status").GetString());

        // Legacy header pair signed with the previous (rotating) secret is accepted.
        var (status, outcome) = await DeliverAsync("collection.succeeded", Succeeded(order), sign: (m, ts, b) =>
        {
            m.Headers.Add(BachsWebhookVerifier.HeaderLegacy, BachsWebhookVerifier.Sign(BachsApiFactory.PreviousSecret, ts, b));
            m.Headers.Add(BachsWebhookVerifier.HeaderTimestamp, ts);
        });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("fulfilled", outcome);
        Assert.Equal(start + 500, await CoinsAsync(client, me));
    }

    [Fact]
    public async Task Rotation_header_with_two_v1_values_is_accepted()
    {
        var (client, _) = await GuestAsync();
        var order = await OrderAsync(client);
        var (status, outcome) = await DeliverAsync("collection.succeeded", Succeeded(order), sign: (m, ts, b) =>
            m.Headers.Add(BachsWebhookVerifier.HeaderV2, BachsWebhookVerifier.SignatureV2(ts, b, "whsec_some_newer_secret", BachsApiFactory.Secret)));
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("fulfilled", outcome);
    }

    // ---- collection.* ---------------------------------------------------------------------------------------

    [Fact]
    public async Task Succeeded_fulfils_once_even_with_duplicate_and_replayed_events()
    {
        var (client, me) = await GuestAsync();
        var start = await CoinsAsync(client, me);
        var order = await OrderAsync(client);
        var orderId = order.GetProperty("id").GetString()!;
        var eventId = "evt_dup_" + Guid.NewGuid().ToString("N");

        Assert.Equal("fulfilled", (await DeliverAsync("collection.succeeded", Succeeded(order), eventId)).Outcome);
        Assert.StartsWith("duplicate", (await DeliverAsync("collection.succeeded", Succeeded(order), eventId)).Outcome);
        // A different event id for the same payment (e.g. replayed from the portal) still cannot grant twice.
        Assert.Equal("already_fulfilled", (await DeliverAsync("collection.succeeded", Succeeded(order))).Outcome);
        Assert.Equal(start + 500, await CoinsAsync(client, me));

        var view = await client.GetFromJsonAsync<JsonElement>($"/api/v1/orders/{orderId}");
        Assert.Equal("Fulfilled", view.GetProperty("status").GetString());
        Assert.Equal("fulfilled", view.GetProperty("state").GetString());

        var admin = _factory.CreateClient();
        admin.DefaultRequestHeaders.Add("X-Admin-Key", BachsApiFactory.AdminKey);
        var log = await admin.GetFromJsonAsync<JsonElement>($"/api/v1/admin/payments/webhooks?orderId={orderId}");
        var row = log.EnumerateArray().Single(w => w.GetProperty("eventId").GetString() == eventId);
        Assert.Equal(2, row.GetProperty("deliveries").GetInt32());
        Assert.Equal("fulfilled", row.GetProperty("outcome").GetString());
    }

    [Fact]
    public async Task Order_is_found_by_checkout_id_when_reference_is_absent()
    {
        var (client, me) = await GuestAsync();
        var start = await CoinsAsync(client, me);
        var order = await OrderAsync(client);
        var data = new { charge_id = "ch_x", checkout_id = order.GetProperty("checkoutId").GetString(), status = "SUCCEEDED", amount = "500.00", currency = "NGN" };
        Assert.Equal("fulfilled", (await DeliverAsync("collection.succeeded", data)).Outcome);
        Assert.Equal(start + 500, await CoinsAsync(client, me));
    }

    [Fact]
    public async Task Accepted_with_full_amount_fulfils()
    {
        var (client, me) = await GuestAsync();
        var start = await CoinsAsync(client, me);
        var order = await OrderAsync(client);
        Assert.Equal("fulfilled", (await DeliverAsync("collection.succeeded", Succeeded(order, "ACCEPTED"))).Outcome);
        Assert.Equal(start + 500, await CoinsAsync(client, me));
    }

    [Fact]
    public async Task Overpaid_fulfils_using_received_amount_and_flags()
    {
        var (client, me) = await GuestAsync();
        var start = await CoinsAsync(client, me);
        var order = await OrderAsync(client);
        var data = Succeeded(order, "OVERPAID", extra: new { expected_amount = "500.00", received_amount = "650.00", overpaid_amount = "150.00" });
        Assert.Equal("fulfilled", (await DeliverAsync("collection.succeeded", data)).Outcome);
        Assert.Equal(start + 500, await CoinsAsync(client, me));
        var admin = await AdminOrderAsync(order.GetProperty("id").GetString()!);
        Assert.True(admin.GetProperty("flagged").GetBoolean());
        Assert.Contains("Overpaid by 150.00", admin.GetProperty("reviewReason").GetString());
        Assert.Equal("650.00", admin.GetProperty("amountReceived").GetString());
    }

    [Fact]
    public async Task Overpaid_status_with_short_received_amount_is_not_fulfilled()
    {
        var (client, me) = await GuestAsync();
        var start = await CoinsAsync(client, me);
        var order = await OrderAsync(client);
        var data = Succeeded(order, "OVERPAID", amount: "500.00", extra: new { received_amount = "400.00" });
        Assert.Equal("amount_mismatch", (await DeliverAsync("collection.succeeded", data)).Outcome);
        Assert.Equal(start, await CoinsAsync(client, me));
    }

    [Fact]
    public async Task Amount_or_currency_mismatch_is_flagged_for_review_not_fulfilled()
    {
        var (client, me) = await GuestAsync();
        var start = await CoinsAsync(client, me);
        var shortOrder = await OrderAsync(client);
        Assert.Equal("amount_mismatch", (await DeliverAsync("collection.succeeded", Succeeded(shortOrder, amount: "499.99"))).Outcome);
        var fxOrder = await OrderAsync(client);
        Assert.Equal("currency_mismatch", (await DeliverAsync("collection.succeeded", Succeeded(fxOrder, currency: "USD"))).Outcome);
        var weirdOrder = await OrderAsync(client);
        Assert.Equal("unexpected_status", (await DeliverAsync("collection.succeeded", Succeeded(weirdOrder, "PENDING"))).Outcome);

        Assert.Equal(start, await CoinsAsync(client, me));
        foreach (var o in new[] { shortOrder, fxOrder, weirdOrder })
        {
            var view = await client.GetFromJsonAsync<JsonElement>($"/api/v1/orders/{o.GetProperty("id").GetString()}");
            Assert.Equal("NeedsReview", view.GetProperty("status").GetString());
            Assert.Equal("review", view.GetProperty("state").GetString());
        }

        var admin = await AdminOrderAsync(fxOrder.GetProperty("id").GetString()!);
        Assert.True(admin.GetProperty("flagged").GetBoolean());
        Assert.Contains("expected NGN, got USD", admin.GetProperty("reviewReason").GetString());

        // A later, correct success event for the same order still fulfils it.
        Assert.Equal("fulfilled", (await DeliverAsync("collection.succeeded", Succeeded(shortOrder))).Outcome);
        Assert.Equal(start + 500, await CoinsAsync(client, me));
    }

    [Fact]
    public async Task Underpaid_is_never_fulfilled()
    {
        var (client, me) = await GuestAsync();
        var start = await CoinsAsync(client, me);
        var order = await OrderAsync(client);
        var data = new { charge_id = "ch_u", reference = order.GetProperty("id").GetString(), checkout_id = order.GetProperty("checkoutId").GetString(), amount_paid = "300.00", amount_expected = "500.00", amount_remaining = "200.00", currency = "NGN", status = "UNDERPAID", metadata = new { } };
        Assert.Equal("underpaid_review", (await DeliverAsync("collection.underpaid", data)).Outcome);
        Assert.Equal(start, await CoinsAsync(client, me));
        var admin = await AdminOrderAsync(order.GetProperty("id").GetString()!);
        Assert.Equal("NeedsReview", admin.GetProperty("status").GetString());
        Assert.Contains("Underpaid: received 300.00 of 500.00 NGN", admin.GetProperty("reviewReason").GetString());
    }

    [Fact]
    public async Task Failed_marks_order_failed_with_reason()
    {
        var (client, _) = await GuestAsync();
        var order = await OrderAsync(client);
        var data = new { charge_id = "ch_f", reference = order.GetProperty("id").GetString(), status = "FAILED", amount = "500.00", currency = "NGN", reason = "Payment authorization failed" };
        Assert.Equal("failed", (await DeliverAsync("collection.failed", data)).Outcome);
        var view = await client.GetFromJsonAsync<JsonElement>($"/api/v1/orders/{order.GetProperty("id").GetString()}");
        Assert.Equal("Failed", view.GetProperty("status").GetString());
        Assert.Equal("Payment authorization failed", view.GetProperty("failureReason").GetString());
    }

    [Fact]
    public async Task Failed_after_fulfilment_does_not_regress()
    {
        var (order, client, _, _) = await FulfilledOrderAsync();
        var data = new { reference = order.GetProperty("id").GetString(), status = "FAILED", reason = "late retry declined" };
        Assert.Equal("ignored_already_fulfilled", (await DeliverAsync("collection.failed", data)).Outcome);
        Assert.Equal("Fulfilled", (await client.GetFromJsonAsync<JsonElement>($"/api/v1/orders/{order.GetProperty("id").GetString()}")).GetProperty("status").GetString());
    }

    // ---- checkout.* -----------------------------------------------------------------------------------------

    [Fact]
    public async Task Checkout_completed_records_payment_status_but_does_not_fulfil()
    {
        var (client, me) = await GuestAsync();
        var start = await CoinsAsync(client, me);
        var order = await OrderAsync(client);
        var data = new { checkout_id = order.GetProperty("checkoutId").GetString(), status = "completed", mode = "payment", payment_status = "paid", amount = "500.00", currency = "NGN", reference = order.GetProperty("id").GetString(), charge = new { id = "ch_cc", status = "succeeded" } };
        Assert.Equal("recorded", (await DeliverAsync("checkout.completed", data)).Outcome);
        Assert.Equal(start, await CoinsAsync(client, me));
        var admin = await AdminOrderAsync(order.GetProperty("id").GetString()!);
        Assert.Equal("CheckoutOpen", admin.GetProperty("status").GetString());
        Assert.Equal("paid", admin.GetProperty("paymentStatus").GetString());
        Assert.Equal("ch_cc", admin.GetProperty("chargeId").GetString());
    }

    [Fact]
    public async Task Checkout_expired_marks_expired_only_when_open()
    {
        var (client, _) = await GuestAsync();
        var order = await OrderAsync(client);
        var data = new { checkout_id = order.GetProperty("checkoutId").GetString(), status = "expired", payment_status = (string?)null, reference = order.GetProperty("id").GetString() };
        Assert.Equal("expired", (await DeliverAsync("checkout.expired", data)).Outcome);
        Assert.Equal("Expired", (await client.GetFromJsonAsync<JsonElement>($"/api/v1/orders/{order.GetProperty("id").GetString()}")).GetProperty("status").GetString());

        var (paid, _, _, _) = await FulfilledOrderAsync();
        Assert.Equal("ignored_not_open", (await DeliverAsync("checkout.expired", new { checkout_id = paid.GetProperty("checkoutId").GetString(), reference = paid.GetProperty("id").GetString() })).Outcome);
    }

    [Fact]
    public async Task Unknown_and_unmatched_events_are_acknowledged()
    {
        var (status, outcome) = await DeliverAsync("payout.paid", new { payout_id = "po_1" });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("ignored", outcome);
        (status, outcome) = await DeliverAsync("collection.succeeded", new { reference = "ord_does_not_exist", status = "SUCCEEDED", amount = "1.00", currency = "NGN" });
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("order_not_found", outcome);
    }

    // ---- refunds -------------------------------------------------------------------------------------------

    [Fact]
    public async Task Admin_refund_then_refund_paid_reverses_coins_once()
    {
        var (order, client, me, before) = await FulfilledOrderAsync();
        var orderId = order.GetProperty("id").GetString()!;
        var admin = _factory.CreateClient();

        Assert.Equal(HttpStatusCode.Unauthorized, (await admin.PostAsJsonAsync($"/api/v1/admin/orders/{orderId}/refund", new { reason = "x" })).StatusCode);
        admin.DefaultRequestHeaders.Add("X-Admin-Key", BachsApiFactory.AdminKey);
        var res = await admin.PostAsJsonAsync($"/api/v1/admin/orders/{orderId}/refund", new { reason = "Player asked" });
        res.EnsureSuccessStatusCode();
        var refundView = await res.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("processing", refundView.GetProperty("refundStatus").GetString());
        var refundId = refundView.GetProperty("refundId").GetString();
        var (req, key) = _factory.Bachs.Refunds.Single(r => r.Request.Reference == $"refund_{orderId}");
        Assert.Equal("ch_" + orderId, req.ChargeId);
        Assert.Equal($"refund_{orderId}", key);
        Assert.Null(req.Amount);

        // A second refund request is refused while one is in flight.
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync($"/api/v1/admin/orders/{orderId}/refund", new { reason = "again" })).StatusCode);

        var refundData = new { refund_id = refundId, charge_id = "ch_" + orderId, reference = $"refund_{orderId}", status = "processing", requested_amount = "500.00" };
        Assert.Equal("refund_processing", (await DeliverAsync("refund.created", refundData)).Outcome);
        Assert.Equal(before + 500, await CoinsAsync(client, me)); // nothing moves until paid

        var paid = new { refund_id = refundId, charge_id = "ch_" + orderId, reference = $"refund_{orderId}", status = "paid", requested_amount = "500.00", refunded_amount = "500.00" };
        Assert.Equal("refunded", (await DeliverAsync("refund.paid", paid)).Outcome);
        Assert.Equal(before, await CoinsAsync(client, me));
        Assert.Equal("already_refunded", (await DeliverAsync("refund.paid", paid)).Outcome);
        Assert.Equal(before, await CoinsAsync(client, me));

        var view = await AdminOrderAsync(orderId);
        Assert.Equal("Refunded", view.GetProperty("status").GetString());
        Assert.Equal(500, view.GetProperty("coinsReversed").GetInt64());
        Assert.Equal(0, view.GetProperty("coinsDebt").GetInt64());
        var ledger = await client.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger");
        Assert.Single(ledger.EnumerateArray(), e => e.GetProperty("reasonCode").GetString() == "coin_purchase_refund");
    }

    [Fact]
    public async Task Refund_of_spent_coins_never_goes_negative_and_records_debt()
    {
        var (order, client, me, _) = await FulfilledOrderAsync();
        var orderId = order.GetProperty("id").GetString()!;
        // Player spends all but 100 coins.
        _factory.Services.GetRequiredService<EconomyService>().Post(me, Currency.GameCoins, -(await CoinsAsync(client, me) - 100), "test_spend", "test", "t", "spend:" + orderId);

        var paid = new { refund_id = "rfnd_x", charge_id = "ch_" + orderId, reference = $"refund_{orderId}", status = "paid" };
        Assert.Equal("refunded", (await DeliverAsync("refund.paid", paid)).Outcome);
        Assert.Equal(0, await CoinsAsync(client, me));

        var view = await AdminOrderAsync(orderId);
        Assert.Equal(100, view.GetProperty("coinsReversed").GetInt64());
        Assert.Equal(400, view.GetProperty("coinsDebt").GetInt64());
        Assert.True(view.GetProperty("flagged").GetBoolean());
        Assert.Contains("recorded as debt", view.GetProperty("reviewReason").GetString());
    }

    [Fact]
    public async Task Refund_failed_keeps_coins_and_allows_a_new_attempt()
    {
        var (order, client, me, before) = await FulfilledOrderAsync();
        var orderId = order.GetProperty("id").GetString()!;
        var admin = _factory.CreateClient();
        admin.DefaultRequestHeaders.Add("X-Admin-Key", BachsApiFactory.AdminKey);
        var first = await (await admin.PostAsJsonAsync($"/api/v1/admin/orders/{orderId}/refund", new { reason = "first" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("refund_failed", (await DeliverAsync("refund.failed", new { refund_id = first.GetProperty("refundId").GetString(), charge_id = "ch_" + orderId, reference = $"refund_{orderId}", status = "failed" })).Outcome);
        Assert.Equal(before + 500, await CoinsAsync(client, me));

        (await admin.PostAsJsonAsync($"/api/v1/admin/orders/{orderId}/refund", new { reason = "second" })).EnsureSuccessStatusCode();
        Assert.Contains(_factory.Bachs.Refunds, r => r.Request.Reference == $"refund_{orderId}_2");
    }

    [Fact]
    public async Task Refund_requires_a_fulfilled_order()
    {
        var (client, _) = await GuestAsync();
        var order = await OrderAsync(client);
        var admin = _factory.CreateClient();
        admin.DefaultRequestHeaders.Add("X-Admin-Key", BachsApiFactory.AdminKey);
        var res = await admin.PostAsJsonAsync($"/api/v1/admin/orders/{order.GetProperty("id").GetString()}/refund", new { reason = "nope" });
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
    }

    // ---- disputes ------------------------------------------------------------------------------------------

    [Fact]
    public async Task Dispute_freezes_coins_and_winning_releases_them()
    {
        var (order, client, me, before) = await FulfilledOrderAsync();
        var orderId = order.GetProperty("id").GetString()!;
        var dispute = new { dispute_id = "dsp_1", charge_id = "ch_" + orderId, amount = "500.00", currency = "NGN", status = "needs_response", reason = "fraudulent" };
        Assert.Equal("disputed_frozen", (await DeliverAsync("dispute.created", dispute)).Outcome);
        Assert.Equal(before, await CoinsAsync(client, me));
        var view = await AdminOrderAsync(orderId);
        Assert.Equal("Disputed", view.GetProperty("status").GetString());
        Assert.True(view.GetProperty("coinsFrozen").GetBoolean());
        Assert.Equal(500, view.GetProperty("coinsFrozenAmount").GetInt64());

        Assert.Equal("disputed_frozen", (await DeliverAsync("dispute.updated", dispute with { status = "under_review" })).Outcome);
        Assert.Equal(before, await CoinsAsync(client, me)); // not frozen twice

        Assert.Equal("dispute_won_unfrozen", (await DeliverAsync("dispute.updated", dispute with { status = "won" })).Outcome);
        Assert.Equal(before + 500, await CoinsAsync(client, me));
        Assert.Equal("Fulfilled", (await AdminOrderAsync(orderId)).GetProperty("status").GetString());
    }

    [Fact]
    public async Task Dispute_lost_turns_frozen_coins_into_a_reversal()
    {
        var (order, client, me, before) = await FulfilledOrderAsync();
        var orderId = order.GetProperty("id").GetString()!;
        var dispute = new { dispute_id = "dsp_2", charge_id = "ch_" + orderId, status = "needs_response" };
        await DeliverAsync("dispute.created", dispute);
        Assert.Equal("dispute_lost_reversed", (await DeliverAsync("dispute.updated", dispute with { status = "lost" })).Outcome);
        Assert.Equal(before, await CoinsAsync(client, me));
        var view = await AdminOrderAsync(orderId);
        Assert.Equal(500, view.GetProperty("coinsReversed").GetInt64());
        Assert.False(view.GetProperty("coinsFrozen").GetBoolean());
        Assert.Equal("Disputed", view.GetProperty("status").GetString());
    }

    // ---- return page & reconciliation ---------------------------------------------------------------------

    [Fact]
    public async Task Return_page_lookup_by_checkout_id_reconciles_but_never_fulfils()
    {
        var (client, me) = await GuestAsync();
        var start = await CoinsAsync(client, me);
        var order = await OrderAsync(client);
        var checkoutId = order.GetProperty("checkoutId").GetString()!;
        lock (_factory.Bachs.Sessions)
        {
            _factory.Bachs.Sessions[checkoutId] = new CheckoutSessionDetails
            {
                CheckoutId = checkoutId, Status = "completed", PaymentStatus = "succeeded", Charge = new CheckoutCharge { PaymentId = "pay_rt" },
            };
        }

        var view = await client.GetFromJsonAsync<JsonElement>($"/api/v1/orders/by-checkout/{checkoutId}");
        Assert.Equal("processing", view.GetProperty("state").GetString());
        Assert.Equal("CheckoutOpen", view.GetProperty("status").GetString());
        Assert.Equal(start, await CoinsAsync(client, me));
        Assert.Equal("pay_rt", (await AdminOrderAsync(order.GetProperty("id").GetString()!)).GetProperty("chargeId").GetString());

        // Another player cannot read it.
        var (other, _) = await GuestAsync("Snoop");
        Assert.Equal(HttpStatusCode.Forbidden, (await other.GetAsync($"/api/v1/orders/by-checkout/{checkoutId}")).StatusCode);

        // The webhook is what fulfils.
        Assert.Equal("fulfilled", (await DeliverAsync("collection.succeeded", Succeeded(order))).Outcome);
        Assert.Equal("fulfilled", (await client.GetFromJsonAsync<JsonElement>($"/api/v1/orders/by-checkout/{checkoutId}")).GetProperty("state").GetString());
    }

    [Fact]
    public async Task Reconcile_marks_expired_checkouts()
    {
        var (client, _) = await GuestAsync();
        var order = await OrderAsync(client);
        var checkoutId = order.GetProperty("checkoutId").GetString()!;
        lock (_factory.Bachs.Sessions)
        {
            _factory.Bachs.Sessions[checkoutId] = new CheckoutSessionDetails { CheckoutId = checkoutId, Status = "expired" };
        }

        var view = await client.GetFromJsonAsync<JsonElement>($"/api/v1/orders/{order.GetProperty("id").GetString()}?refresh=true");
        Assert.Equal("Expired", view.GetProperty("status").GetString());
        Assert.Equal("expired", view.GetProperty("state").GetString());
    }

    [Fact]
    public async Task Admin_order_list_and_webhook_log_require_key()
    {
        var (order, _, _, _) = await FulfilledOrderAsync();
        var anonymous = _factory.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync("/api/v1/admin/orders")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync("/api/v1/admin/payments/webhooks")).StatusCode);

        anonymous.DefaultRequestHeaders.Add("X-Admin-Key", BachsApiFactory.AdminKey);
        var orders = await anonymous.GetFromJsonAsync<JsonElement>("/api/v1/admin/orders?status=Fulfilled");
        Assert.Contains(orders.EnumerateArray(), o => o.GetProperty("id").GetString() == order.GetProperty("id").GetString());
        Assert.All(orders.EnumerateArray(), o => Assert.Equal("Fulfilled", o.GetProperty("status").GetString()));
        var detail = await anonymous.GetFromJsonAsync<JsonElement>($"/api/v1/admin/orders/{order.GetProperty("id").GetString()}");
        Assert.NotEmpty(detail.GetProperty("webhooks").EnumerateArray());
    }
}
