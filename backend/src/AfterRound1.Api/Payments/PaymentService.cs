using System.Text.Json;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Payments;

public sealed record OrderView(string Id, string ProductId, string ProductName, string Amount, string Currency, string Status, string? CheckoutUrl, string? CheckoutId, DateTimeOffset CreatedAt, DateTimeOffset? FulfilledAt, string? FailureReason);

public sealed record WebhookOutcome(string EventId, string Type, string Outcome, string? OrderId);

/// <summary>
/// Orders are persisted before redirect; only a verified webhook fulfils. Duplicate webhooks return success without a second ledger entry.
/// </summary>
public sealed class PaymentService
{
    private readonly InMemoryStore _store;
    private readonly IBachsClient _bachs;
    private readonly ShopService _shop;
    private readonly FeatureFlags _flags;
    private readonly ISystemClock _clock;
    private readonly BachsOptions _options;
    private readonly ILogger<PaymentService> _log;

    public PaymentService(InMemoryStore store, IBachsClient bachs, ShopService shop, FeatureFlags flags, ISystemClock clock, IOptions<BachsOptions> options, ILogger<PaymentService> log)
    {
        _store = store;
        _bachs = bachs;
        _shop = shop;
        _flags = flags;
        _clock = clock;
        _options = options.Value;
        _log = log;
    }

    public async Task<PaymentOrder> CreateOrderAsync(Player player, string productId, string idempotencyKey, CancellationToken ct)
    {
        if (!_flags.PaymentsEnabled)
        {
            throw new ApiException("PAYMENTS_DISABLED", "Purchases are paused right now.", 503);
        }

        if (!_store.Catalog.TryGetValue(productId, out var product) || product.PriceMoney is null)
        {
            throw ApiException.NotFound("Product");
        }

        var existing = _store.Orders.Values.FirstOrDefault(o => o.PlayerId == player.Id && o.IdempotencyKey == idempotencyKey);
        if (existing is not null)
        {
            return existing;
        }

        var order = new PaymentOrder
        {
            Id = Ids.New("ord"),
            PlayerId = player.Id,
            ProductId = product.Id,
            Amount = product.PriceMoney,
            Currency = product.MoneyCurrency ?? _options.Currency,
            IdempotencyKey = idempotencyKey,
            CreatedAt = _clock.UtcNow,
            UpdatedAt = _clock.UtcNow,
        };
        order.Metadata["player_id"] = player.Id;
        order.Metadata["product_id"] = product.Id;
        _store.Orders[order.Id] = order;

        var session = await _bachs.CreateCheckoutSessionAsync(new CheckoutSessionRequest(
            new CheckoutPricing(order.Currency, order.Amount),
            $"{_options.SuccessUrl}?order_id={order.Id}",
            $"{_options.CancelUrl}?order_id={order.Id}",
            order.Id,
            new Dictionary<string, string>(order.Metadata),
            60,
            null), ct);

        order.CheckoutId = session.CheckoutId;
        order.CheckoutUrl = session.CheckoutUrl;
        order.Status = OrderStatus.CheckoutOpen;
        order.UpdatedAt = _clock.UtcNow;
        _store.OrderIdByCheckoutId[session.CheckoutId] = order.Id;
        return order;
    }

    public PaymentOrder Require(string orderId) => _store.Orders.GetValueOrDefault(orderId) ?? throw ApiException.NotFound("Order");

    public IReadOnlyList<OrderView> ForPlayer(string playerId) =>
        _store.Orders.Values.Where(o => o.PlayerId == playerId).OrderByDescending(o => o.CreatedAt).Select(View).ToList();

    public OrderView View(PaymentOrder o) => new(o.Id, o.ProductId, _store.Catalog.GetValueOrDefault(o.ProductId)?.Name ?? o.ProductId, o.Amount, o.Currency, o.Status.ToString(), o.CheckoutUrl, o.CheckoutId, o.CreatedAt, o.FulfilledAt, o.FailureReason);

    /// <summary>Processes a verified webhook envelope. Idempotent on the event id.</summary>
    public WebhookOutcome ProcessWebhook(string rawBody)
    {
        using var doc = JsonDocument.Parse(rawBody);
        var root = doc.RootElement;
        var eventId = root.GetProperty("id").GetString() ?? throw new ApiException("BAD_WEBHOOK", "Missing event id.");
        var type = root.GetProperty("type").GetString() ?? "unknown";

        if (_store.ProcessedWebhooks.TryGetValue(eventId, out var seen))
        {
            return new WebhookOutcome(eventId, type, "duplicate:" + seen.Outcome, null);
        }

        var data = root.TryGetProperty("data", out var d) ? d : default;
        string? checkoutId = data.ValueKind == JsonValueKind.Object && data.TryGetProperty("checkout_id", out var c) ? c.GetString() : null;
        string? reference = data.ValueKind == JsonValueKind.Object && data.TryGetProperty("reference", out var r) ? r.GetString() : null;
        var order = ResolveOrder(checkoutId, reference);

        var outcome = "ignored";
        if (order is not null)
        {
            lock (_store.LockFor(order.PlayerId))
            {
                outcome = Apply(order, type, data, eventId);
            }
        }
        else if (type.StartsWith("collection.", StringComparison.Ordinal) || type.StartsWith("checkout.", StringComparison.Ordinal))
        {
            outcome = "order_not_found";
            _log.LogWarning("Webhook {EventId} ({Type}) did not match an order (checkout {CheckoutId})", eventId, type, checkoutId);
        }

        _store.ProcessedWebhooks[eventId] = new ProcessedWebhook(eventId, type, _clock.UtcNow, outcome);
        return new WebhookOutcome(eventId, type, outcome, order?.Id);
    }

    private PaymentOrder? ResolveOrder(string? checkoutId, string? reference)
    {
        if (checkoutId is not null && _store.OrderIdByCheckoutId.TryGetValue(checkoutId, out var id))
        {
            return _store.Orders[id];
        }

        return reference is not null ? _store.Orders.GetValueOrDefault(reference) : null;
    }

    private string Apply(PaymentOrder order, string type, JsonElement data, string eventId)
    {
        order.LastWebhookEventId = eventId;
        order.UpdatedAt = _clock.UtcNow;
        switch (type)
        {
            case "collection.succeeded":
            case "checkout.completed":
            {
                if (order.Status is OrderStatus.Fulfilled or OrderStatus.Refunded)
                {
                    return "already_fulfilled";
                }

                var amount = data.TryGetProperty("amount", out var a) ? a.GetString() : null;
                var currency = data.TryGetProperty("currency", out var cu) ? cu.GetString() : null;
                if (amount is not null && currency is not null && (!decimal.TryParse(amount, out var paid) || paid != decimal.Parse(order.Amount) || !string.Equals(currency, order.Currency, StringComparison.OrdinalIgnoreCase)))
                {
                    order.Status = OrderStatus.Failed;
                    order.FailureReason = $"Amount mismatch: expected {order.Amount} {order.Currency}, got {amount} {currency}";
                    return "amount_mismatch";
                }

                order.ChargeId = data.TryGetProperty("charge_id", out var ch) ? ch.GetString() : order.ChargeId;
                order.Status = OrderStatus.Paid;
                order.PaidAt = _clock.UtcNow;
                var product = _store.Catalog[order.ProductId];
                _shop.GrantFromOrder(order.PlayerId, product, eventId);
                order.Status = OrderStatus.Fulfilled;
                order.FulfilledAt = _clock.UtcNow;
                return "fulfilled";
            }
            case "collection.failed":
            case "checkout.failed":
                order.Status = OrderStatus.Failed;
                order.FailureReason = data.TryGetProperty("failure_reason", out var f) ? f.GetString() : "Payment failed";
                return "failed";
            case "checkout.expired":
                if (order.Status is OrderStatus.CheckoutOpen or OrderStatus.Created)
                {
                    order.Status = OrderStatus.Expired;
                }

                return "expired";
            case "checkout.cancelled":
                if (order.Status is OrderStatus.CheckoutOpen or OrderStatus.Created)
                {
                    order.Status = OrderStatus.Cancelled;
                }

                return "cancelled";
            case "refund.succeeded":
                order.Status = OrderStatus.Refunded;
                return "refunded";
            case "dispute.opened":
                order.Status = OrderStatus.Disputed;
                return "disputed";
            default:
                return "ignored";
        }
    }
}
