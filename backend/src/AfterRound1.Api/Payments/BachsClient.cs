using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using AfterRound1.Api.Infrastructure;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Payments;

public sealed record CheckoutSessionRequest(
    [property: JsonPropertyName("pricing")] CheckoutPricing Pricing,
    [property: JsonPropertyName("success_url")] string SuccessUrl,
    [property: JsonPropertyName("cancel_url")] string CancelUrl,
    [property: JsonPropertyName("reference")] string Reference,
    [property: JsonPropertyName("metadata")] Dictionary<string, string> Metadata,
    [property: JsonPropertyName("expires_in_minutes")] int ExpiresInMinutes,
    [property: JsonPropertyName("payment_method_types")] string[]? PaymentMethodTypes);

public sealed record CheckoutPricing(
    [property: JsonPropertyName("currency")] string Currency,
    [property: JsonPropertyName("amount")] string Amount);

public sealed record CheckoutSessionResponse(
    [property: JsonPropertyName("checkout_id")] string CheckoutId,
    [property: JsonPropertyName("checkout_url")] string CheckoutUrl,
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("expires_at")] DateTimeOffset? ExpiresAt);

/// <summary>
/// Isolates provider-specific logic. Shapes follow the public Bachs docs (POST /v1/checkout-sessions with a <c>pricing</c> block, bearer API key);
/// confirm against the signed commercial agreement before production.
/// </summary>
public interface IBachsClient
{
    Task<CheckoutSessionResponse> CreateCheckoutSessionAsync(CheckoutSessionRequest request, CancellationToken ct = default);
}

public sealed class HttpBachsClient : IBachsClient
{
    private readonly HttpClient _http;

    public HttpBachsClient(HttpClient http, IOptions<BachsOptions> options)
    {
        _http = http;
        _http.BaseAddress = new Uri(options.Value.BaseUrl.TrimEnd('/') + "/");
        _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", options.Value.ApiKey);
    }

    public async Task<CheckoutSessionResponse> CreateCheckoutSessionAsync(CheckoutSessionRequest request, CancellationToken ct = default)
    {
        using var response = await _http.PostAsJsonAsync("v1/checkout-sessions", request, ct);
        if (!response.IsSuccessStatusCode)
        {
            var body = await response.Content.ReadAsStringAsync(ct);
            throw new ApiException("PAYMENT_PROVIDER_ERROR", $"Bachs returned {(int)response.StatusCode}: {body}", 502);
        }

        return await response.Content.ReadFromJsonAsync<CheckoutSessionResponse>(cancellationToken: ct)
               ?? throw new ApiException("PAYMENT_PROVIDER_ERROR", "Empty response from Bachs.", 502);
    }
}

/// <summary>Development stand-in: returns a local checkout URL and never talks to Bachs. Fulfilment still requires a (self-signed) webhook.</summary>
public sealed class FakeBachsClient : IBachsClient
{
    private readonly BachsOptions _options;

    public FakeBachsClient(IOptions<BachsOptions> options)
    {
        _options = options.Value;
    }

    public Task<CheckoutSessionResponse> CreateCheckoutSessionAsync(CheckoutSessionRequest request, CancellationToken ct = default)
    {
        var id = "chk_fake_" + Guid.NewGuid().ToString("N")[..16];
        var url = $"{_options.SuccessUrl.Replace("/checkout/return", "/checkout/sandbox")}?checkout_id={id}&reference={request.Reference}&amount={request.Pricing.Amount}&currency={request.Pricing.Currency}";
        return Task.FromResult(new CheckoutSessionResponse(id, url, "open", DateTimeOffset.UtcNow.AddMinutes(request.ExpiresInMinutes)));
    }
}
