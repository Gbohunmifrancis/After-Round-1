using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using AfterRound1.Api.Infrastructure;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Payments;

// ---- Wire shapes ------------------------------------------------------------------------------------------
// Field names follow https://docs.bachs.io/docs/openapi/openapi.json (CreateCheckoutSessionRequest, CreateCheckoutSessionResponse,
// CheckoutSessionApiResponse, CreateRefundRequest, RefundResponse). Responses are read leniently: unknown fields are ignored and
// money fields accept either a JSON string or a number.

public sealed record CheckoutSessionRequest
{
    [JsonPropertyName("pricing")] public required CheckoutPricing Pricing { get; init; }
    [JsonPropertyName("customer")] public CheckoutCustomer? Customer { get; init; }
    [JsonPropertyName("success_url")] public required string SuccessUrl { get; init; }
    [JsonPropertyName("cancel_url")] public required string CancelUrl { get; init; }
    [JsonPropertyName("reference")] public required string Reference { get; init; }
    [JsonPropertyName("metadata")] public Dictionary<string, string>? Metadata { get; init; }
    [JsonPropertyName("expires_in_minutes")] public int ExpiresInMinutes { get; init; } = 60;
    [JsonPropertyName("payment_method_types")] public string[]? PaymentMethodTypes { get; init; }
    [JsonPropertyName("customer_creation")] public string? CustomerCreation { get; init; }
}

public sealed record CheckoutPricing(
    [property: JsonPropertyName("currency")] string Currency,
    [property: JsonPropertyName("amount")] string Amount);

/// <summary>New-customer form of <c>customer</c>; Bachs requires both email and name when it is sent.</summary>
public sealed record CheckoutCustomer(
    [property: JsonPropertyName("email")] string Email,
    [property: JsonPropertyName("name")] string Name);

public sealed record CheckoutSessionResponse
{
    [JsonPropertyName("checkout_id")] public string CheckoutId { get; init; } = "";
    [JsonPropertyName("checkout_url")] public string CheckoutUrl { get; init; } = "";
    [JsonPropertyName("status")] public string? Status { get; init; }
    [JsonPropertyName("expires_at")] public DateTimeOffset? ExpiresAt { get; init; }
    [JsonPropertyName("created_at")] public DateTimeOffset? CreatedAt { get; init; }
    [JsonPropertyName("reference")] public string? Reference { get; init; }
}

/// <summary><c>GET /v1/checkout-sessions/{checkout_id}</c>. Used to reconcile; never a reason to fulfil.</summary>
public sealed record CheckoutSessionDetails
{
    [JsonPropertyName("checkout_id")] public string CheckoutId { get; init; } = "";
    /// <summary><c>open</c>, <c>completed</c>, <c>expired</c> or <c>cancelled</c>.</summary>
    [JsonPropertyName("status")] public string? Status { get; init; }
    /// <summary><c>requires_payment_method</c> … <c>processing</c>, <c>succeeded</c>, <c>failed</c>, <c>canceled</c>.</summary>
    [JsonPropertyName("payment_status")] public string? PaymentStatus { get; init; }
    [JsonPropertyName("amount"), JsonConverter(typeof(LenientStringConverter))] public string? Amount { get; init; }
    [JsonPropertyName("currency")] public string? Currency { get; init; }
    [JsonPropertyName("reference")] public string? Reference { get; init; }
    [JsonPropertyName("charge")] public CheckoutCharge? Charge { get; init; }
    [JsonPropertyName("payment_method")] public string? PaymentMethod { get; init; }
    [JsonPropertyName("expires_at")] public DateTimeOffset? ExpiresAt { get; init; }
    [JsonPropertyName("completed_at")] public DateTimeOffset? CompletedAt { get; init; }
}

public sealed record CheckoutCharge
{
    /// <summary>The payment id; this is the value <c>POST /v1/refunds</c> takes as <c>charge_id</c>.</summary>
    [JsonPropertyName("payment_id")] public string? PaymentId { get; init; }
    [JsonPropertyName("status")] public string? Status { get; init; }
    [JsonPropertyName("amount"), JsonConverter(typeof(LenientStringConverter))] public string? Amount { get; init; }
    [JsonPropertyName("currency")] public string? Currency { get; init; }
    [JsonPropertyName("is_refundable")] public bool? IsRefundable { get; init; }
}

public sealed record RefundRequest
{
    [JsonPropertyName("charge_id")] public required string ChargeId { get; init; }
    [JsonPropertyName("reference")] public required string Reference { get; init; }
    /// <summary>Omitted for a full refund (the only kind this integration issues; a payment takes one refund).</summary>
    [JsonPropertyName("amount")] public string? Amount { get; init; }
    [JsonPropertyName("reason")] public string? Reason { get; init; }
    [JsonPropertyName("idempotency_key")] public string? IdempotencyKey { get; init; }
    /// <summary>Sandbox only: <c>success</c> or <c>failed</c>.</summary>
    [JsonPropertyName("simulated_outcome")] public string? SimulatedOutcome { get; init; }
}

public sealed record RefundResponse
{
    [JsonPropertyName("refund_id")] public string RefundId { get; init; } = "";
    [JsonPropertyName("charge_id")] public string? ChargeId { get; init; }
    [JsonPropertyName("reference")] public string? Reference { get; init; }
    /// <summary><c>processing</c>, <c>success</c> or <c>failed</c>.</summary>
    [JsonPropertyName("status")] public string? Status { get; init; }
    [JsonPropertyName("requested_amount"), JsonConverter(typeof(LenientStringConverter))] public string? RequestedAmount { get; init; }
    [JsonPropertyName("refunded_amount"), JsonConverter(typeof(LenientStringConverter))] public string? RefundedAmount { get; init; }
    [JsonPropertyName("reason")] public string? Reason { get; init; }
    [JsonPropertyName("created_at")] public DateTimeOffset? CreatedAt { get; init; }
}

/// <summary>Bachs' flat error object: <c>{ detail, error_code, doc_url, errors? }</c>.</summary>
public sealed record BachsError
{
    [JsonPropertyName("detail")] public string? Detail { get; init; }
    [JsonPropertyName("error_code")] public string? ErrorCode { get; init; }
    [JsonPropertyName("doc_url")] public string? DocUrl { get; init; }
    [JsonPropertyName("errors")] public List<BachsFieldError>? Errors { get; init; }
}

public sealed record BachsFieldError(
    [property: JsonPropertyName("field")] string? Field,
    [property: JsonPropertyName("message")] string? Message,
    [property: JsonPropertyName("type")] string? Type);

/// <summary>Reads a JSON string, number or boolean into a string so a type change on Bachs' side never breaks deserialisation.</summary>
public sealed class LenientStringConverter : JsonConverter<string?>
{
    public override string? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) => reader.TokenType switch
    {
        JsonTokenType.String => reader.GetString(),
        JsonTokenType.Number => reader.TryGetDecimal(out var d) ? d.ToString(CultureInfo.InvariantCulture) : Encoding.UTF8.GetString(reader.ValueSpan),
        JsonTokenType.True => "true",
        JsonTokenType.False => "false",
        JsonTokenType.Null => null,
        _ => SkipAndNull(ref reader),
    };

    public override void Write(Utf8JsonWriter writer, string? value, JsonSerializerOptions options)
    {
        if (value is null) writer.WriteNullValue();
        else writer.WriteStringValue(value);
    }

    private static string? SkipAndNull(ref Utf8JsonReader reader)
    {
        reader.Skip();
        return null;
    }
}

public static class BachsErrors
{
    public const string ProviderErrorCode = "PAYMENT_PROVIDER_ERROR";
    public const string DataKey = "bachs_error_code";
    public const string StatusKey = "bachs_http_status";

    /// <summary>The Bachs <c>error_code</c> carried on an <see cref="ApiException"/> raised by the client, if any.</summary>
    public static string? BachsErrorCode(this ApiException ex) => ex.Data[DataKey] as string;

    public static int? BachsHttpStatus(this ApiException ex) => ex.Data[StatusKey] as int?;
}

/// <summary>Isolates provider-specific logic so PaymentService never sees HTTP.</summary>
public interface IBachsClient
{
    Task<CheckoutSessionResponse> CreateCheckoutSessionAsync(CheckoutSessionRequest request, string idempotencyKey, CancellationToken ct = default);
    Task<CheckoutSessionDetails> GetCheckoutSessionAsync(string checkoutId, CancellationToken ct = default);
    Task<RefundResponse> CreateRefundAsync(RefundRequest request, string idempotencyKey, CancellationToken ct = default);
}

/// <summary>
/// Real Bachs client: bearer auth, base URL from the key prefix, per-attempt timeout, and bounded retries with jitter on 5xx, 429 and
/// timeouts. Every attempt of a POST re-sends the identical body with the same <c>Idempotency-Key</c>, so a retry can never double-create.
/// </summary>
public sealed class HttpBachsClient : IBachsClient
{
    internal static readonly JsonSerializerOptions Json = new()
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        PropertyNameCaseInsensitive = true,
        NumberHandling = JsonNumberHandling.AllowReadingFromString,
    };

    private readonly HttpClient _http;
    private readonly BachsOptions _options;
    private readonly ILogger<HttpBachsClient> _log;

    public HttpBachsClient(HttpClient http, IOptions<BachsOptions> options, ILogger<HttpBachsClient> log)
    {
        _http = http;
        _options = options.Value;
        _log = log;
        _http.BaseAddress = new Uri(_options.ResolvedBaseUrl + "/");
        _http.Timeout = TimeSpan.FromSeconds(Math.Max(1, _options.RequestTimeoutSeconds));
        _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", _options.ApiKey.Trim());
        _http.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
    }

    public Task<CheckoutSessionResponse> CreateCheckoutSessionAsync(CheckoutSessionRequest request, string idempotencyKey, CancellationToken ct = default) =>
        SendAsync<CheckoutSessionResponse>(HttpMethod.Post, "v1/checkout-sessions", request, idempotencyKey, ct);

    public Task<CheckoutSessionDetails> GetCheckoutSessionAsync(string checkoutId, CancellationToken ct = default) =>
        SendAsync<CheckoutSessionDetails>(HttpMethod.Get, $"v1/checkout-sessions/{Uri.EscapeDataString(checkoutId)}", null, null, ct);

    public Task<RefundResponse> CreateRefundAsync(RefundRequest request, string idempotencyKey, CancellationToken ct = default) =>
        SendAsync<RefundResponse>(HttpMethod.Post, "v1/refunds", request, idempotencyKey, ct);

    private async Task<T> SendAsync<T>(HttpMethod method, string path, object? body, string? idempotencyKey, CancellationToken ct)
    {
        var json = body is null ? null : JsonSerializer.Serialize(body, body.GetType(), Json);
        var attempts = Math.Max(1, _options.MaxAttempts);
        for (var attempt = 1; ; attempt++)
        {
            using var msg = new HttpRequestMessage(method, path);
            if (json is not null)
            {
                msg.Content = new StringContent(json, Encoding.UTF8, "application/json");
            }

            if (idempotencyKey is not null)
            {
                msg.Headers.TryAddWithoutValidation("Idempotency-Key", idempotencyKey);
            }

            HttpResponseMessage response;
            try
            {
                response = await _http.SendAsync(msg, ct);
            }
            catch (Exception ex) when (!ct.IsCancellationRequested && ex is HttpRequestException or TaskCanceledException or TimeoutException)
            {
                if (attempt < attempts)
                {
                    _log.LogWarning("Bachs {Method} {Path} attempt {Attempt}/{Attempts} failed ({Error}); retrying with the same idempotency key", method, path, attempt, attempts, ex.GetType().Name);
                    await Task.Delay(Backoff(attempt, null), ct);
                    continue;
                }

                _log.LogError("Bachs {Method} {Path} failed after {Attempts} attempts: {Error}", method, path, attempts, ex.GetType().Name);
                throw Provider($"Bachs did not respond ({ex.GetType().Name}).", null, null, 504);
            }

            using (response)
            {
                var text = await response.Content.ReadAsStringAsync(ct);
                var status = (int)response.StatusCode;
                if (response.IsSuccessStatusCode)
                {
                    try
                    {
                        return JsonSerializer.Deserialize<T>(text, Json) ?? throw new JsonException("empty body");
                    }
                    catch (JsonException ex)
                    {
                        _log.LogError("Bachs {Method} {Path} returned {Status} with an unreadable body ({Error}); request id {RequestId}", method, path, status, ex.Message, RequestId(response));
                        throw Provider("Bachs returned an unreadable response.", null, status, 502);
                    }
                }

                var error = ParseError(text);
                var retryable = status >= 500 || response.StatusCode == HttpStatusCode.TooManyRequests;
                if (retryable && attempt < attempts)
                {
                    _log.LogWarning("Bachs {Method} {Path} returned {Status} {ErrorCode} (attempt {Attempt}/{Attempts}, request id {RequestId}); retrying with the same idempotency key",
                        method, path, status, error?.ErrorCode, attempt, attempts, RequestId(response));
                    await Task.Delay(Backoff(attempt, response.Headers.RetryAfter?.Delta), ct);
                    continue;
                }

                _log.LogError("Bachs {Method} {Path} failed: {Status} {ErrorCode} {Detail} (request id {RequestId}, docs {DocUrl}){FieldErrors}",
                    method, path, status, error?.ErrorCode ?? "UNKNOWN", error?.Detail, RequestId(response), error?.DocUrl,
                    error?.Errors is { Count: > 0 } fe ? " fields: " + string.Join("; ", fe.Select(f => $"{f.Field}: {f.Message}")) : "");
                var detail = error?.Detail ?? (text.Length > 200 ? text[..200] : text);
                throw Provider($"Bachs returned {status} {error?.ErrorCode ?? "UNKNOWN"}: {detail}", error?.ErrorCode, status, status == 404 ? 404 : 502);
            }
        }
    }

    private TimeSpan Backoff(int attempt, TimeSpan? retryAfter)
    {
        var baseMs = Math.Max(0, _options.RetryBaseDelayMilliseconds);
        var exponential = baseMs * Math.Pow(2, attempt - 1);
        var jitter = Random.Shared.NextDouble() * baseMs;
        var ms = Math.Min(exponential + jitter, 10_000);
        if (retryAfter is { } ra && ra.TotalMilliseconds > ms)
        {
            ms = Math.Min(ra.TotalMilliseconds, 10_000);
        }

        return TimeSpan.FromMilliseconds(ms);
    }

    private static BachsError? ParseError(string text)
    {
        try
        {
            return string.IsNullOrWhiteSpace(text) ? null : JsonSerializer.Deserialize<BachsError>(text, Json);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static string? RequestId(HttpResponseMessage response) =>
        response.Headers.TryGetValues("x-request-id", out var values) ? values.FirstOrDefault() : null;

    private static ApiException Provider(string message, string? bachsCode, int? httpStatus, int status)
    {
        var ex = new ApiException(BachsErrors.ProviderErrorCode, message, status);
        ex.Data[BachsErrors.DataKey] = bachsCode;
        ex.Data[BachsErrors.StatusKey] = httpStatus;
        return ex;
    }
}

/// <summary>
/// Development stand-in, used automatically when no API key is configured. It never talks to Bachs: the checkout URL points at the local
/// <c>/checkout/sandbox</c> page, whose buttons deliver a webhook signed with the configured (dev) secret. Fulfilment still only happens
/// through that verified webhook.
/// </summary>
public sealed class FakeBachsClient : IBachsClient
{
    private readonly BachsOptions _options;
    private readonly ISystemClock _clock;
    private readonly ConcurrentDictionary<string, (CheckoutSessionRequest Request, DateTimeOffset ExpiresAt)> _sessions = new();

    public FakeBachsClient(IOptions<BachsOptions> options, ISystemClock clock)
    {
        _options = options.Value;
        _clock = clock;
    }

    public Task<CheckoutSessionResponse> CreateCheckoutSessionAsync(CheckoutSessionRequest request, string idempotencyKey, CancellationToken ct = default)
    {
        var id = "chk_fake_" + Guid.NewGuid().ToString("N")[..16];
        var expires = _clock.UtcNow.AddMinutes(request.ExpiresInMinutes);
        _sessions[id] = (request, expires);
        var sandbox = _options.SuccessUrl.Replace("/checkout/return", "/checkout/sandbox");
        var url = $"{sandbox}?checkout_id={id}&reference={Uri.EscapeDataString(request.Reference)}&amount={Uri.EscapeDataString(request.Pricing.Amount)}&currency={Uri.EscapeDataString(request.Pricing.Currency)}";
        return Task.FromResult(new CheckoutSessionResponse { CheckoutId = id, CheckoutUrl = url, Status = "open", ExpiresAt = expires, CreatedAt = _clock.UtcNow, Reference = request.Reference });
    }

    public Task<CheckoutSessionDetails> GetCheckoutSessionAsync(string checkoutId, CancellationToken ct = default)
    {
        if (!_sessions.TryGetValue(checkoutId, out var s))
        {
            throw new ApiException(BachsErrors.ProviderErrorCode, "Bachs returned 404 NOT_FOUND: Checkout session not found", 404);
        }

        var expired = _clock.UtcNow >= s.ExpiresAt;
        return Task.FromResult(new CheckoutSessionDetails
        {
            CheckoutId = checkoutId,
            Status = expired ? "expired" : "open",
            PaymentStatus = "requires_payment_method",
            Amount = s.Request.Pricing.Amount,
            Currency = s.Request.Pricing.Currency,
            Reference = s.Request.Reference,
            ExpiresAt = s.ExpiresAt,
        });
    }

    public Task<RefundResponse> CreateRefundAsync(RefundRequest request, string idempotencyKey, CancellationToken ct = default) =>
        Task.FromResult(new RefundResponse
        {
            RefundId = "rfnd_fake_" + Guid.NewGuid().ToString("N")[..16],
            ChargeId = request.ChargeId,
            Reference = request.Reference,
            Status = "processing",
            Reason = request.Reason,
            CreatedAt = _clock.UtcNow,
        });
}
