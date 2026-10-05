using System.Collections;
using System.Net;
using System.Text;
using System.Text.Json;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Payments;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Tests;

/// <summary>Records every request and replays scripted responses (or exceptions) in order.</summary>
public sealed class StubHandler : HttpMessageHandler
{
    private readonly Queue<Func<HttpResponseMessage>> _responses = new();
    public List<(HttpMethod Method, Uri Uri, string? Body, Dictionary<string, string> Headers)> Requests { get; } = new();

    public StubHandler Respond(HttpStatusCode status, string body, Action<HttpResponseMessage>? configure = null)
    {
        _responses.Enqueue(() =>
        {
            var r = new HttpResponseMessage(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
            configure?.Invoke(r);
            return r;
        });
        return this;
    }

    public StubHandler Throw(Exception ex)
    {
        _responses.Enqueue(() => throw ex);
        return this;
    }

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var headers = request.Headers.ToDictionary(h => h.Key, h => string.Join(",", h.Value), StringComparer.OrdinalIgnoreCase);
        var body = request.Content is null ? null : await request.Content.ReadAsStringAsync(cancellationToken);
        if (request.Content?.Headers.ContentType is { } ct)
        {
            headers["Content-Type"] = ct.ToString();
        }

        Requests.Add((request.Method, request.RequestUri!, body, headers));
        return _responses.Dequeue()();
    }
}

public sealed class FixedClock : ISystemClock
{
    public DateTimeOffset UtcNow { get; set; } = DateTimeOffset.UtcNow;
}

public class BachsClientTests
{
    private const string CreatedJson = """{"checkout_id":"chk_123","checkout_url":"https://checkout.bachs.io/c/abc","status":"open","expires_at":"2026-01-24T15:30:00.000Z","created_at":"2026-01-24T14:30:00.000Z","reference":"ord_1","platform_fee":null,"some_new_field":{"x":1}}""";

    private static (HttpBachsClient Client, StubHandler Stub) Client(string key = "sk_sandbox_abc", string? baseUrl = null, int attempts = 3)
    {
        var stub = new StubHandler();
        var options = new BachsOptions { ApiKey = key, BaseUrl = baseUrl, MaxAttempts = attempts, RetryBaseDelayMilliseconds = 1 };
        return (new HttpBachsClient(new HttpClient(stub), Options.Create(options), NullLogger<HttpBachsClient>.Instance), stub);
    }

    private static CheckoutSessionRequest Request(CheckoutCustomer? customer = null, string[]? methods = null) => new()
    {
        Pricing = new CheckoutPricing("NGN", "1500.00"),
        Customer = customer,
        SuccessUrl = "https://game.example/checkout/return",
        CancelUrl = "https://game.example/checkout/cancel?order_id=ord_1",
        Reference = "ord_1",
        Metadata = new Dictionary<string, string> { ["order_id"] = "ord_1", ["player_id"] = "ply_1" },
        ExpiresInMinutes = 60,
        PaymentMethodTypes = methods,
    };

    [Fact]
    public async Task Create_checkout_sends_documented_json_auth_and_idempotency_key()
    {
        var (client, stub) = Client();
        stub.Respond(HttpStatusCode.Created, CreatedJson);

        var res = await client.CreateCheckoutSessionAsync(Request(methods: ["NGN_CARD", "NGN_BANK_TRANSFER"]), "order_ord_1");

        Assert.Equal("chk_123", res.CheckoutId);
        Assert.Equal("https://checkout.bachs.io/c/abc", res.CheckoutUrl);
        Assert.Equal("open", res.Status);
        var req = Assert.Single(stub.Requests);
        Assert.Equal(HttpMethod.Post, req.Method);
        Assert.Equal("https://sandbox-api.bachs.io/v1/checkout-sessions", req.Uri.ToString());
        Assert.Equal("Bearer sk_sandbox_abc", req.Headers["Authorization"]);
        Assert.Equal("order_ord_1", req.Headers["Idempotency-Key"]);
        Assert.StartsWith("application/json", req.Headers["Content-Type"]);

        using var body = JsonDocument.Parse(req.Body!);
        var root = body.RootElement;
        Assert.Equal("NGN", root.GetProperty("pricing").GetProperty("currency").GetString());
        Assert.Equal("1500.00", root.GetProperty("pricing").GetProperty("amount").GetString());
        Assert.Equal("https://game.example/checkout/return", root.GetProperty("success_url").GetString());
        Assert.Equal("https://game.example/checkout/cancel?order_id=ord_1", root.GetProperty("cancel_url").GetString());
        Assert.Equal("ord_1", root.GetProperty("reference").GetString());
        Assert.Equal("ply_1", root.GetProperty("metadata").GetProperty("player_id").GetString());
        Assert.Equal(60, root.GetProperty("expires_in_minutes").GetInt32());
        Assert.Equal(["NGN_CARD", "NGN_BANK_TRANSFER"], root.GetProperty("payment_method_types").EnumerateArray().Select(e => e.GetString()!).ToArray());
        // Exactly one pricing source, and no customer when we have no email.
        Assert.False(root.TryGetProperty("product_cart", out _));
        Assert.False(root.TryGetProperty("customer", out _));
        Assert.False(root.TryGetProperty("customer_creation", out _));
    }

    [Fact]
    public async Task Create_checkout_includes_customer_when_known()
    {
        var (client, stub) = Client();
        stub.Respond(HttpStatusCode.Created, CreatedJson);
        await client.CreateCheckoutSessionAsync(Request(new CheckoutCustomer("ada@example.com", "Ada")), "order_ord_1");
        using var body = JsonDocument.Parse(stub.Requests[0].Body!);
        var customer = body.RootElement.GetProperty("customer");
        Assert.Equal("ada@example.com", customer.GetProperty("email").GetString());
        Assert.Equal("Ada", customer.GetProperty("name").GetString());
        Assert.False(body.RootElement.TryGetProperty("payment_method_types", out _));
    }

    [Fact]
    public async Task Live_key_targets_production_base_url()
    {
        var (client, stub) = Client("sk_live_xyz");
        stub.Respond(HttpStatusCode.Created, CreatedJson);
        await client.CreateCheckoutSessionAsync(Request(), "order_ord_1");
        Assert.Equal("https://api.bachs.io/v1/checkout-sessions", stub.Requests[0].Uri.ToString());
    }

    [Fact]
    public async Task Error_object_maps_to_provider_error_with_bachs_code_and_no_retry_on_4xx()
    {
        var (client, stub) = Client();
        stub.Respond((HttpStatusCode)422, """{"detail":"Missing required field(s): pricing","error_code":"VALIDATION_ERROR","doc_url":"https://docs.bachs.io/x","errors":[{"field":"pricing","message":"Field required","type":"missing"}]}""");

        var ex = await Assert.ThrowsAsync<ApiException>(() => client.CreateCheckoutSessionAsync(Request(), "order_ord_1"));
        Assert.Equal("PAYMENT_PROVIDER_ERROR", ex.Code);
        Assert.Equal(502, ex.Status);
        Assert.Contains("VALIDATION_ERROR", ex.Message);
        Assert.Equal("VALIDATION_ERROR", ex.BachsErrorCode());
        Assert.Equal(422, ex.BachsHttpStatus());
        Assert.Single(stub.Requests);
    }

    [Fact]
    public async Task Idempotency_conflict_is_surfaced_not_retried()
    {
        var (client, stub) = Client();
        stub.Respond(HttpStatusCode.Conflict, """{"detail":"Idempotency-Key was already used with a different request","error_code":"IDEMPOTENCY_CONFLICT"}""");
        var ex = await Assert.ThrowsAsync<ApiException>(() => client.CreateCheckoutSessionAsync(Request(), "order_ord_1"));
        Assert.Equal("IDEMPOTENCY_CONFLICT", ex.BachsErrorCode());
        Assert.Single(stub.Requests);
    }

    [Fact]
    public async Task Retries_5xx_with_same_idempotency_key_and_identical_body()
    {
        var (client, stub) = Client();
        stub.Respond(HttpStatusCode.ServiceUnavailable, """{"detail":"down","error_code":"SERVICE_UNAVAILABLE"}""")
            .Respond(HttpStatusCode.BadGateway, "<html>bad gateway</html>")
            .Respond(HttpStatusCode.Created, CreatedJson);

        var res = await client.CreateCheckoutSessionAsync(Request(), "order_ord_1");

        Assert.Equal("chk_123", res.CheckoutId);
        Assert.Equal(3, stub.Requests.Count);
        Assert.All(stub.Requests, r => Assert.Equal("order_ord_1", r.Headers["Idempotency-Key"]));
        Assert.Single(stub.Requests.Select(r => r.Body).Distinct());
    }

    [Fact]
    public async Task Retries_are_bounded()
    {
        var (client, stub) = Client(attempts: 3);
        for (var i = 0; i < 3; i++)
        {
            stub.Respond(HttpStatusCode.InternalServerError, """{"detail":"boom","error_code":"INTERNAL_SERVER_ERROR"}""");
        }

        var ex = await Assert.ThrowsAsync<ApiException>(() => client.CreateCheckoutSessionAsync(Request(), "order_ord_1"));
        Assert.Equal("INTERNAL_SERVER_ERROR", ex.BachsErrorCode());
        Assert.Equal(3, stub.Requests.Count);
    }

    [Fact]
    public async Task Retries_timeouts_and_429()
    {
        var (client, stub) = Client();
        stub.Throw(new TaskCanceledException("timeout", new TimeoutException()))
            .Respond(HttpStatusCode.TooManyRequests, """{"detail":"slow down","error_code":"TOO_MANY_REQUESTS"}""")
            .Respond(HttpStatusCode.Created, CreatedJson);

        var res = await client.CreateCheckoutSessionAsync(Request(), "order_ord_1");
        Assert.Equal("chk_123", res.CheckoutId);
        Assert.Equal(3, stub.Requests.Count);
    }

    [Fact]
    public async Task Get_checkout_session_reads_leniently()
    {
        var (client, stub) = Client();
        stub.Respond(HttpStatusCode.OK, """
            {"checkout_id":"chk_123","status":"completed","payment_status":"succeeded","amount":1500,"currency":"NGN","reference":"ord_1",
             "charge":{"payment_id":"pay_9","status":"succeeded","amount":"1500.00","currency":"NGN","brand_new":true},
             "customer":{"id":null,"email":null,"name":null},"products":null,"unknown":[1,2,3]}
            """);

        var s = await client.GetCheckoutSessionAsync("chk_123");

        Assert.Equal(HttpMethod.Get, stub.Requests[0].Method);
        Assert.Equal("https://sandbox-api.bachs.io/v1/checkout-sessions/chk_123", stub.Requests[0].Uri.ToString());
        Assert.False(stub.Requests[0].Headers.ContainsKey("Idempotency-Key"));
        Assert.Equal("completed", s.Status);
        Assert.Equal("succeeded", s.PaymentStatus);
        Assert.Equal("1500", s.Amount);
        Assert.Equal("pay_9", s.Charge!.PaymentId);
    }

    [Fact]
    public async Task Get_unknown_checkout_maps_to_404()
    {
        var (client, stub) = Client();
        stub.Respond(HttpStatusCode.NotFound, """{"detail":"Checkout not found","error_code":"NOT_FOUND"}""");
        var ex = await Assert.ThrowsAsync<ApiException>(() => client.GetCheckoutSessionAsync("chk_missing"));
        Assert.Equal(404, ex.Status);
        Assert.Equal("NOT_FOUND", ex.BachsErrorCode());
    }

    [Fact]
    public async Task Create_refund_sends_documented_body()
    {
        var (client, stub) = Client();
        stub.Respond(HttpStatusCode.Created, """{"refund_id":"rfnd_1","charge_id":"ch_1","reference":"refund_ord_1","status":"processing","requested_amount":"1500.00","refunded_amount":null}""");

        var r = await client.CreateRefundAsync(new RefundRequest { ChargeId = "ch_1", Reference = "refund_ord_1", Reason = "Player asked", IdempotencyKey = "refund_ord_1" }, "refund_ord_1");

        Assert.Equal("rfnd_1", r.RefundId);
        Assert.Equal("processing", r.Status);
        var req = stub.Requests[0];
        Assert.Equal("https://sandbox-api.bachs.io/v1/refunds", req.Uri.ToString());
        Assert.Equal("refund_ord_1", req.Headers["Idempotency-Key"]);
        using var body = JsonDocument.Parse(req.Body!);
        Assert.Equal("ch_1", body.RootElement.GetProperty("charge_id").GetString());
        Assert.Equal("refund_ord_1", body.RootElement.GetProperty("reference").GetString());
        Assert.Equal("refund_ord_1", body.RootElement.GetProperty("idempotency_key").GetString());
        Assert.False(body.RootElement.TryGetProperty("amount", out _)); // full refund
    }
}

public class BachsOptionsTests
{
    [Theory]
    [InlineData("sk_live_abc", null, "https://api.bachs.io")]
    [InlineData("sk_sandbox_abc", null, "https://sandbox-api.bachs.io")]
    [InlineData("", null, "https://sandbox-api.bachs.io")]
    [InlineData("sk_live_abc", "", "https://api.bachs.io")]
    [InlineData("sk_sandbox_abc", "http://localhost:9999/", "http://localhost:9999")]
    public void Base_url_is_inferred_from_key_prefix_unless_set(string key, string? baseUrl, string expected)
    {
        Assert.Equal(expected, new BachsOptions { ApiKey = key, BaseUrl = baseUrl }.ResolvedBaseUrl);
    }

    [Fact]
    public void Fake_mode_is_automatic_on_missing_key_and_overridable()
    {
        Assert.True(new BachsOptions().IsFake);
        Assert.Equal("fake", new BachsOptions().Mode);
        Assert.False(new BachsOptions { ApiKey = "sk_sandbox_1" }.IsFake);
        Assert.Equal("sandbox", new BachsOptions { ApiKey = "sk_sandbox_1" }.Mode);
        Assert.Equal("live", new BachsOptions { ApiKey = "sk_live_1", WebhookSecret = "whsec" }.Mode);
        Assert.True(new BachsOptions { ApiKey = "sk_sandbox_1", UseFake = true }.IsFake);
    }

    [Fact]
    public void Live_key_with_dev_webhook_secret_fails_fast()
    {
        Assert.Contains(new BachsOptions { ApiKey = "sk_live_1" }.StartupErrors(), e => e.Contains("development webhook secret"));
        Assert.Contains(new BachsOptions { ApiKey = "sk_live_1", WebhookSecret = "" }.StartupErrors(), e => e.Contains("webhook secret"));
        Assert.Empty(new BachsOptions { ApiKey = "sk_live_1", WebhookSecret = "whsec_real" }.StartupErrors());
        Assert.Empty(new BachsOptions { ApiKey = "sk_sandbox_1" }.StartupErrors());
        Assert.Empty(new BachsOptions().StartupErrors());
    }

    [Fact]
    public void Other_dangerous_configurations_fail_fast()
    {
        Assert.NotEmpty(new BachsOptions { UseFake = false }.StartupErrors());
        Assert.NotEmpty(new BachsOptions { ApiKey = "pk_wrong" }.StartupErrors());
        Assert.NotEmpty(new BachsOptions { ApiKey = "sk_live_1", WebhookSecret = "whsec", BaseUrl = "https://sandbox-api.bachs.io" }.StartupErrors());
        Assert.NotEmpty(new BachsOptions { ApiKey = "sk_sandbox_1", BaseUrl = "https://api.bachs.io" }.StartupErrors());
        Assert.NotEmpty(new BachsOptions { CheckoutExpiresInMinutes = 2000 }.StartupErrors());
    }

    [Fact]
    public void Payment_method_types_parse_from_comma_list()
    {
        Assert.Null(new BachsOptions().PaymentMethodTypeList());
        Assert.Equal(["NGN_CARD", "NGN_BANK_TRANSFER"], new BachsOptions { PaymentMethodTypes = " ngn_card, NGN_BANK_TRANSFER ,," }.PaymentMethodTypeList()!);
    }

    [Fact]
    public void Webhook_secrets_include_previous_for_rotation()
    {
        Assert.Equal(["new", "old"], new BachsOptions { WebhookSecret = "new", WebhookSecretPrevious = "old" }.WebhookSecrets());
        Assert.Equal(["new"], new BachsOptions { WebhookSecret = "new", WebhookSecretPrevious = " " }.WebhookSecrets());
    }

    [Fact]
    public void Plain_github_secret_names_map_onto_bachs_section()
    {
        var env = new Hashtable
        {
            ["BACHS_API_KEY"] = "sk_sandbox_from_secret",
            ["BACHS_WEBHOOK_SECRET"] = "whsec_new",
            ["BACHS_WEBHOOK_SECRET_PREVIOUS"] = "whsec_old",
        };
        var mapped = BachsSetup.ResolveSecretAliases(env);
        Assert.Equal("sk_sandbox_from_secret", mapped["Bachs:ApiKey"]);
        Assert.Equal("whsec_new", mapped["Bachs:WebhookSecret"]);
        Assert.Equal("whsec_old", mapped["Bachs:WebhookSecretPrevious"]);

        // The standard Bachs__X variable wins over its plain alias.
        env["Bachs__ApiKey"] = "sk_sandbox_explicit";
        Assert.False(BachsSetup.ResolveSecretAliases(env).ContainsKey("Bachs:ApiKey"));
        Assert.Empty(BachsSetup.ResolveSecretAliases(new Hashtable { ["BACHS_API_KEY"] = "" }));
    }
}

public class BachsWebhookVerifierTests
{
    private const string Body = """{"id":"evt_1","type":"collection.succeeded","data":{"amount":"1500.00"}}""";
    private readonly FixedClock _clock = new();

    private BachsWebhookVerifier Verifier(string current = "whsec_new", string? previous = "whsec_old") =>
        new(Options.Create(new BachsOptions { WebhookSecret = current, WebhookSecretPrevious = previous }), _clock);

    private string Now => _clock.UtcNow.ToUnixTimeSeconds().ToString();

    private static HeaderDictionary Headers(params (string Key, string Value)[] pairs)
    {
        var h = new HeaderDictionary();
        foreach (var (k, v) in pairs)
        {
            h[k] = v;
        }

        return h;
    }

    [Fact]
    public void V2_with_one_signature_verifies()
    {
        var h = Headers((BachsWebhookVerifier.HeaderV2, BachsWebhookVerifier.SignatureV2(Now, Body, "whsec_new")));
        Assert.True(Verifier().Verify(h, Body, out var reason), reason);
    }

    [Fact]
    public void V2_during_rotation_accepts_any_matching_v1()
    {
        // Bachs signs with both secrets during the 24 h overlap; we may have deployed either one.
        var header = BachsWebhookVerifier.SignatureV2(Now, Body, "whsec_old", "whsec_new");
        Assert.True(Verifier("whsec_new", null).Verify(Headers((BachsWebhookVerifier.HeaderV2, header)), Body, out _));
        Assert.True(Verifier("whsec_old", null).Verify(Headers((BachsWebhookVerifier.HeaderV2, header)), Body, out _));

        // Delivery signed only with the previous secret still verifies while we hold it as WebhookSecretPrevious.
        var oldOnly = BachsWebhookVerifier.SignatureV2(Now, Body, "whsec_old");
        Assert.True(Verifier("whsec_new", "whsec_old").Verify(Headers((BachsWebhookVerifier.HeaderV2, oldOnly)), Body, out _));
        Assert.False(Verifier("whsec_new", null).Verify(Headers((BachsWebhookVerifier.HeaderV2, oldOnly)), Body, out _));
    }

    [Fact]
    public void Unknown_secret_is_rejected()
    {
        var h = Headers((BachsWebhookVerifier.HeaderV2, BachsWebhookVerifier.SignatureV2(Now, Body, "attacker")));
        Assert.False(Verifier().Verify(h, Body, out var reason));
        Assert.Equal("signature mismatch", reason);
    }

    [Fact]
    public void Legacy_header_pair_verifies()
    {
        var h = Headers((BachsWebhookVerifier.HeaderLegacy, BachsWebhookVerifier.Sign("whsec_new", Now, Body)), (BachsWebhookVerifier.HeaderTimestamp, Now));
        Assert.True(Verifier().Verify(h, Body, out var reason), reason);
        Assert.Equal("ok:legacy", reason);

        var prev = Headers((BachsWebhookVerifier.HeaderLegacy, BachsWebhookVerifier.Sign("whsec_old", Now, Body)), (BachsWebhookVerifier.HeaderTimestamp, Now));
        Assert.True(Verifier().Verify(prev, Body, out _));
    }

    [Fact]
    public void V2_is_preferred_and_unknown_schemes_fall_back_to_legacy()
    {
        var legacySig = BachsWebhookVerifier.Sign("whsec_new", Now, Body);
        // A V2 header with only an unknown scheme is not usable; the legacy pair decides.
        var h = Headers((BachsWebhookVerifier.HeaderV2, $"t={Now},v9=deadbeef"), (BachsWebhookVerifier.HeaderLegacy, legacySig), (BachsWebhookVerifier.HeaderTimestamp, Now));
        Assert.True(Verifier().Verify(h, Body, out var reason));
        Assert.Equal("ok:legacy", reason);

        // A usable V2 header is authoritative even when a (bad) legacy header is present.
        var both = Headers((BachsWebhookVerifier.HeaderV2, BachsWebhookVerifier.SignatureV2(Now, Body, "whsec_new")), (BachsWebhookVerifier.HeaderLegacy, new string('0', 64)), (BachsWebhookVerifier.HeaderTimestamp, Now));
        Assert.True(Verifier().Verify(both, Body, out reason));
        Assert.Equal("ok:v2", reason);
    }

    [Fact]
    public void Stale_and_future_timestamps_are_rejected()
    {
        var stale = (_clock.UtcNow.ToUnixTimeSeconds() - 301).ToString();
        Assert.False(Verifier().Verify(Headers((BachsWebhookVerifier.HeaderV2, BachsWebhookVerifier.SignatureV2(stale, Body, "whsec_new"))), Body, out var reason));
        Assert.Equal("timestamp outside tolerance", reason);

        var future = (_clock.UtcNow.ToUnixTimeSeconds() + 301).ToString();
        Assert.False(Verifier().Verify(Headers((BachsWebhookVerifier.HeaderV2, BachsWebhookVerifier.SignatureV2(future, Body, "whsec_new"))), Body, out _));

        var edge = (_clock.UtcNow.ToUnixTimeSeconds() - 299).ToString();
        Assert.True(Verifier().Verify(Headers((BachsWebhookVerifier.HeaderV2, BachsWebhookVerifier.SignatureV2(edge, Body, "whsec_new"))), Body, out _));
    }

    [Fact]
    public void Tampered_body_or_timestamp_is_rejected()
    {
        var header = BachsWebhookVerifier.SignatureV2(Now, Body, "whsec_new");
        Assert.False(Verifier().Verify(Headers((BachsWebhookVerifier.HeaderV2, header)), Body.Replace("1500.00", "15.00"), out var reason));
        Assert.Equal("signature mismatch", reason);
        Assert.False(Verifier().Verify(Headers((BachsWebhookVerifier.HeaderV2, header)), Body + " ", out _));

        var other = (_clock.UtcNow.ToUnixTimeSeconds() - 5).ToString();
        var swapped = header.Replace($"t={Now}", $"t={other}");
        Assert.False(Verifier().Verify(Headers((BachsWebhookVerifier.HeaderV2, swapped)), Body, out _));
    }

    [Fact]
    public void Missing_or_garbled_headers_are_rejected()
    {
        Assert.False(Verifier().Verify(Headers(), Body, out var reason));
        Assert.Equal("missing signature headers", reason);
        Assert.False(Verifier().Verify(Headers((BachsWebhookVerifier.HeaderV2, "nonsense")), Body, out _));
        Assert.False(Verifier().Verify(Headers((BachsWebhookVerifier.HeaderV2, "t=abc,v1=00")), Body, out reason));
        Assert.Equal("bad timestamp", reason);
    }

    [Fact]
    public void Signature_is_over_raw_bytes()
    {
        // Non-ASCII content must be signed exactly as received (UTF-8), not after a parse/re-serialise round trip.
        var body = """{"id":"evt_2","type":"x","data":{"name":"Adébáyọ̀  ₦"}}""";
        var bytes = Encoding.UTF8.GetBytes(body);
        var h = Headers((BachsWebhookVerifier.HeaderV2, $"t={Now},v1={BachsWebhookVerifier.Sign("whsec_new", Now, bytes)}"));
        Assert.True(Verifier().Verify(h, bytes, out _));
    }
}
