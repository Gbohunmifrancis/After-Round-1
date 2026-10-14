using System.Globalization;
using System.Linq.Expressions;
using System.Text.Json;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Payments;

/// <summary>
/// Player-facing order view. <see cref="State"/> is what a client should render: <c>processing</c> until a verified webhook decides the order,
/// then <c>fulfilled</c>, <c>failed</c>, <c>expired</c>, <c>cancelled</c>, <c>review</c>, <c>refunded</c> or <c>disputed</c>.
/// </summary>
public sealed record OrderView(string Id, string ProductId, string ProductName, string Amount, string Currency, string Status, string? CheckoutUrl, string? CheckoutId, DateTimeOffset CreatedAt, DateTimeOffset? FulfilledAt, string? FailureReason, string State = "processing", string? RefundStatus = null);

public sealed record AdminOrderView(
    string Id, string PlayerId, string ProductId, string Amount, string Currency, string Status, string State,
    string? CheckoutId, string? CheckoutStatus, string? PaymentStatus, string? ProviderStatus, string? ChargeId, string? AmountReceived,
    bool Flagged, string? ReviewReason, string? FailureReason,
    long CoinsGranted, long CoinsReversed, long CoinsDebt, bool CoinsFrozen, long CoinsFrozenAmount,
    string? RefundId, string? RefundStatus, string? RefundReason, DateTimeOffset? RefundedAt,
    string? DisputeId, string? DisputeStatus, string? LastWebhookEventId,
    DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt, DateTimeOffset? ExpiresAt, DateTimeOffset? FulfilledAt, DateTimeOffset? LastReconciledAt);

public sealed record WebhookOutcome(string EventId, string Type, string Outcome, string? OrderId);

/// <summary>
/// Orders are persisted (PostgreSQL) before redirect; only a verified webhook fulfils (never the redirect, never GET checkout-session).
/// Every event is deduplicated on its id (primary key of <c>processed_webhooks</c>), every ledger write carries an order-scoped idempotency
/// key (unique in the ledger; the grant is <c>fulfil:{orderId}</c>), and fulfilment is guarded by the order status under the player lock.
/// One webhook is one database transaction: the processed-event row, the order update, the ledger entries and any inventory change commit
/// together or not at all (and the cached order is restored on rollback), so a replayed, reordered or concurrent delivery, even on another
/// API instance, can never grant twice.
/// </summary>
public sealed class PaymentService
{
    private static readonly HashSet<string> SucceededStatuses = new(StringComparer.OrdinalIgnoreCase) { "SUCCEEDED", "ACCEPTED", "OVERPAID" };

    private readonly InMemoryStore _store;
    private readonly IBachsClient _bachs;
    private readonly ShopService _shop;
    private readonly EconomyService _economy;
    private readonly FeatureFlags _flags;
    private readonly ISystemClock _clock;
    private readonly BachsOptions _options;
    private readonly ILogger<PaymentService> _log;
    private readonly Db _db;
    private readonly object _webhookGate = new();

    public PaymentService(InMemoryStore store, IBachsClient bachs, ShopService shop, EconomyService economy, FeatureFlags flags, ISystemClock clock, IOptions<BachsOptions> options,
        ILogger<PaymentService> log, Db db)
    {
        _db = db;
        _store = store;
        _bachs = bachs;
        _shop = shop;
        _economy = economy;
        _flags = flags;
        _clock = clock;
        _options = options.Value;
        _log = log;
    }

    public static string CheckoutIdempotencyKey(string orderId) => $"order_{orderId}";

    // ---- Checkout --------------------------------------------------------------------------------------------

    public async Task<PaymentOrder> CreateOrderAsync(Player player, string productId, string idempotencyKey, CancellationToken ct)
    {
        // Guests can't pay: their coins are deleted with them if they never sign up (GuestPolicy).
        player.RequireAccount("buy coins");
        if (!_flags.PaymentsEnabled || (_options.IsFake && !_options.FakeAllowed))
        {
            // Without a real payment provider (no BACHS_API_KEY outside Development) nothing can be bought: a fake checkout would let
            // anyone mark their own order as paid.
            throw new ApiException("PAYMENTS_DISABLED", "Purchases are paused right now.", 503);
        }

        if (!_store.Catalog.TryGetValue(productId, out var product) || product.PriceMoney is null || !product.Enabled)
        {
            throw ApiException.NotFound("Product");
        }

        PaymentOrder order;
        using (_db.LockPlayer(player.Id))
        {
            var existing = Find(o => o.PlayerId == player.Id && o.IdempotencyKey == idempotencyKey);
            if (existing is not null)
            {
                return existing;
            }

            order = new PaymentOrder
            {
                Id = Ids.New("ord"),
                PlayerId = player.Id,
                ProductId = product.Id,
                Amount = NormalizeAmount(product.PriceMoney),
                Currency = (product.MoneyCurrency ?? _options.Currency).ToUpperInvariant(),
                IdempotencyKey = idempotencyKey,
                CreatedAt = _clock.UtcNow,
                UpdatedAt = _clock.UtcNow,
            };
            order.Metadata["order_id"] = order.Id;
            order.Metadata["player_id"] = player.Id;
            order.Metadata["product_id"] = product.Id;
            // Persisted before the customer is sent anywhere.
            _db.Tx(ctx => ctx.Orders.Add(order));
            _store.Orders[order.Id] = order;
        }

        var request = new CheckoutSessionRequest
        {
            Pricing = new CheckoutPricing(order.Currency, order.Amount),
            // Pass the buyer only when we know their email; otherwise the hosted page collects it.
            Customer = string.IsNullOrWhiteSpace(player.Email) ? null : new CheckoutCustomer(player.Email.Trim(), player.DisplayName),
            // Bachs appends ?checkout_id= to the success URL, so it carries no query string of its own.
            SuccessUrl = _options.SuccessUrl,
            CancelUrl = AppendQuery(_options.CancelUrl, "order_id", order.Id),
            Reference = order.Id,
            Metadata = new Dictionary<string, string>(order.Metadata),
            ExpiresInMinutes = Math.Clamp(_options.CheckoutExpiresInMinutes, 1, 1440),
            PaymentMethodTypes = _options.PaymentMethodTypeList(),
            CustomerCreation = string.IsNullOrWhiteSpace(_options.CustomerCreation) ? null : _options.CustomerCreation.Trim(),
        };

        CheckoutSessionResponse session;
        try
        {
            session = await _bachs.CreateCheckoutSessionAsync(request, CheckoutIdempotencyKey(order.Id), ct);
        }
        catch (ApiException ex)
        {
            Mutate(order, o =>
            {
                o.Status = OrderStatus.Failed;
                o.FailureReason = "Could not start checkout. Please try again.";
                o.UpdatedAt = _clock.UtcNow;
            });

            _log.LogError("Checkout creation failed for order {OrderId}: {Code} {BachsCode} {Message}", order.Id, ex.Code, ex.BachsErrorCode(), ex.Message);
            throw;
        }

        if (string.IsNullOrWhiteSpace(session.CheckoutId) || string.IsNullOrWhiteSpace(session.CheckoutUrl))
        {
            throw new ApiException(BachsErrors.ProviderErrorCode, "Bachs did not return a checkout URL.", 502);
        }

        Mutate(order, o =>
        {
            o.CheckoutId = session.CheckoutId;
            o.CheckoutUrl = session.CheckoutUrl;
            o.CheckoutStatus = session.Status ?? "open";
            o.ExpiresAt = session.ExpiresAt;
            if (o.Status == OrderStatus.Created)
            {
                o.Status = OrderStatus.CheckoutOpen;
            }

            o.UpdatedAt = _clock.UtcNow;
        });
        _store.OrderIdByCheckoutId[session.CheckoutId] = order.Id;

        _log.LogInformation("Checkout {CheckoutId} opened for order {OrderId} ({Amount} {Currency})", session.CheckoutId, order.Id, order.Amount, order.Currency);
        return order;
    }

    public PaymentOrder Require(string orderId) => Find(o => o.Id == orderId) ?? throw ApiException.NotFound("Order");

    public PaymentOrder RequireByCheckoutId(string checkoutId) =>
        (_store.OrderIdByCheckoutId.TryGetValue(checkoutId, out var id) ? _store.Orders.GetValueOrDefault(id) : null)
        ?? Find(o => o.CheckoutId == checkoutId) ?? throw ApiException.NotFound("Order");

    public IReadOnlyList<OrderView> ForPlayer(string playerId) =>
        _store.Orders.Values.Where(o => o.PlayerId == playerId).OrderByDescending(o => o.CreatedAt).Select(View).ToList();

    /// <summary>
    /// Finds an order in the cache, or else in the database (an order created by another API instance), caching what it finds.
    /// </summary>
    private PaymentOrder? Find(Expression<Func<PaymentOrder, bool>> predicate)
    {
        var compiled = predicate.Compile();
        var cached = _store.Orders.Values.FirstOrDefault(compiled);
        if (cached is not null)
        {
            return cached;
        }

        var stored = _db.Read(ctx => ctx.Orders.AsNoTracking().Where(predicate).OrderByDescending(o => o.CreatedAt).FirstOrDefault());
        if (stored is null)
        {
            return null;
        }

        var order = _store.Orders.GetOrAdd(stored.Id, stored);
        if (order.CheckoutId is { } checkout)
        {
            _store.OrderIdByCheckoutId[checkout] = order.Id;
        }

        return order;
    }

    /// <summary>
    /// Changes a cached order and writes it, under the buyer's lock, inside the open transaction (or its own). If the transaction rolls back
    /// the cached order is put back exactly as it was.
    /// </summary>
    private T Mutate<T>(PaymentOrder order, Func<PaymentOrder, T> change) => _db.Tx(ctx =>
    {
        _db.LockPlayer(order.PlayerId);
        var before = EntityCopy.Snapshot(order);
        _db.OnRollback(() => EntityCopy.CopyInto(before, order));
        var result = change(order);
        // Inner work (ledger, inventory) may have flushed and cleared the tracker; attach the order fresh for this write.
        ctx.ChangeTracker.Clear();
        ctx.Orders.Update(order);
        ctx.SaveChanges();
        return result;
    });

    private void Mutate(PaymentOrder order, Action<PaymentOrder> change) => Mutate(order, o =>
    {
        change(o);
        return 0;
    });

    public OrderView View(PaymentOrder o) => new(o.Id, o.ProductId, _store.Catalog.GetValueOrDefault(o.ProductId)?.Name ?? o.ProductId, o.Amount, o.Currency, o.Status.ToString(),
        o.CheckoutUrl, o.CheckoutId, o.CreatedAt, o.FulfilledAt, o.FailureReason, StateOf(o), o.RefundStatus);

    public AdminOrderView AdminView(PaymentOrder o) => new(o.Id, o.PlayerId, o.ProductId, o.Amount, o.Currency, o.Status.ToString(), StateOf(o),
        o.CheckoutId, o.CheckoutStatus, o.PaymentStatus, o.ProviderStatus, o.ChargeId, o.AmountReceived,
        o.Flagged, o.ReviewReason, o.FailureReason,
        o.CoinsGranted, o.CoinsReversed, o.CoinsDebt, o.CoinsFrozen, o.CoinsFrozenAmount,
        o.RefundId, o.RefundStatus, o.RefundReason, o.RefundedAt,
        o.DisputeId, o.DisputeStatus, o.LastWebhookEventId,
        o.CreatedAt, o.UpdatedAt, o.ExpiresAt, o.FulfilledAt, o.LastReconciledAt);

    public IReadOnlyList<AdminOrderView> AdminOrders(string? status, bool? flagged, int take) =>
        _store.Orders.Values
            .Where(o => status is null || o.Status.ToString().Equals(status, StringComparison.OrdinalIgnoreCase))
            .Where(o => flagged is null || o.Flagged == flagged)
            .OrderByDescending(o => o.CreatedAt).Take(Math.Clamp(take, 1, 500)).Select(AdminView).ToList();

    public IReadOnlyList<ProcessedWebhook> WebhookLog(string? orderId, int take) =>
        _db.Read(ctx => ctx.ProcessedWebhooks.AsNoTracking()
            .Where(w => orderId == null || w.OrderId == orderId)
            .OrderByDescending(w => w.ProcessedAt).Take(Math.Clamp(take, 1, 1000)).ToList());

    public static string StateOf(PaymentOrder o) => o.Status switch
    {
        OrderStatus.Fulfilled => "fulfilled",
        OrderStatus.Failed => "failed",
        OrderStatus.Expired => "expired",
        OrderStatus.Cancelled => "cancelled",
        OrderStatus.Refunded => "refunded",
        OrderStatus.Disputed => "disputed",
        OrderStatus.NeedsReview => "review",
        _ => "processing",
    };

    // ---- Reconciliation (GET checkout-session). Never fulfils. ------------------------------------------------

    /// <summary>
    /// Refreshes an open order from <c>GET /v1/checkout-sessions/{id}</c>: records the checkout and payment status and marks it Expired or
    /// Cancelled when Bachs says so. A completed session stays "processing" until the verified webhook arrives. Provider errors are logged
    /// and swallowed so the return page keeps working.
    /// </summary>
    public async Task<PaymentOrder> ReconcileAsync(PaymentOrder order, bool force, CancellationToken ct)
    {
        if (order.CheckoutId is null)
        {
            return order;
        }

        var open = order.Status is OrderStatus.Created or OrderStatus.CheckoutOpen;
        if (open && !_options.IsFake && order.CheckoutId.StartsWith("chk_fake_", StringComparison.Ordinal))
        {
            // Opened by the fake client before the real key was set: Bachs has never heard of it, so it can only expire (nothing was paid).
            Mutate(order, o =>
            {
                o.Status = OrderStatus.Expired;
                o.LastReconciledAt = _clock.UtcNow;
            });
            _log.LogInformation("Order {OrderId} was a fake-mode checkout; marked expired now that live payments are on", order.Id);
            return order;
        }

        if (!force && (!open || (order.LastReconciledAt is { } last && _clock.UtcNow - last < TimeSpan.FromSeconds(_options.ReconcileMinGapSeconds))))
        {
            return order;
        }

        CheckoutSessionDetails details;
        try
        {
            details = await _bachs.GetCheckoutSessionAsync(order.CheckoutId, ct);
        }
        catch (ApiException ex)
        {
            _log.LogWarning("Reconcile of order {OrderId} (checkout {CheckoutId}) failed: {BachsCode} {Message}", order.Id, order.CheckoutId, ex.BachsErrorCode(), ex.Message);
            Mutate(order, o => o.LastReconciledAt = _clock.UtcNow);
            return order;
        }

        Mutate(order, order =>
        {
            order.LastReconciledAt = _clock.UtcNow;
            order.CheckoutStatus = details.Status ?? order.CheckoutStatus;
            order.PaymentStatus = details.PaymentStatus ?? order.PaymentStatus;
            order.ChargeId ??= details.Charge?.PaymentId;
            order.ExpiresAt = details.ExpiresAt ?? order.ExpiresAt;
            if (order.Status is OrderStatus.Created or OrderStatus.CheckoutOpen)
            {
                switch (details.Status?.ToLowerInvariant())
                {
                    case "expired":
                        order.Status = OrderStatus.Expired;
                        order.UpdatedAt = _clock.UtcNow;
                        _log.LogInformation("Order {OrderId} marked Expired from checkout {CheckoutId}", order.Id, order.CheckoutId);
                        break;
                    case "cancelled":
                    case "canceled":
                        order.Status = OrderStatus.Cancelled;
                        order.UpdatedAt = _clock.UtcNow;
                        break;
                    case "completed":
                        // Paid at Bachs but no verified webhook yet: keep showing "processing". The reconciler warns if this persists.
                        _log.LogInformation("Checkout {CheckoutId} for order {OrderId} is completed ({PaymentStatus}); awaiting the collection.succeeded webhook", order.CheckoutId, order.Id, details.PaymentStatus);
                        break;
                }
            }
        });

        return order;
    }

    /// <summary>Background pass: refresh open orders that have been waiting a while (bounded per pass to respect Bachs rate limits).</summary>
    public async Task<int> ReconcileOpenOrdersAsync(int maxOrders, CancellationToken ct)
    {
        var now = _clock.UtcNow;
        var due = _store.Orders.Values
            .Where(o => o.Status is OrderStatus.CheckoutOpen && o.CheckoutId is not null && now - o.CreatedAt > TimeSpan.FromMinutes(2))
            .OrderBy(o => o.LastReconciledAt ?? DateTimeOffset.MinValue)
            .Take(maxOrders)
            .ToList();
        foreach (var order in due)
        {
            await ReconcileAsync(order, force: false, ct);
            if (order.Status == OrderStatus.CheckoutOpen && order.CheckoutStatus == "completed" && now - order.UpdatedAt > TimeSpan.FromMinutes(10))
            {
                _log.LogWarning("Order {OrderId}: checkout {CheckoutId} completed over 10 minutes ago but no collection.succeeded webhook has been verified. Check the webhook endpoint and secret in the Bachs portal.", order.Id, order.CheckoutId);
            }
        }

        return due.Count;
    }

    // ---- Refunds -------------------------------------------------------------------------------------------

    /// <summary>
    /// Issues a full refund (<c>POST /v1/refunds</c>). Coins are only reversed when the <c>refund.paid</c> webhook arrives. A payment takes one
    /// refund; after a failed refund a new attempt gets a new reference.
    /// </summary>
    public async Task<PaymentOrder> RequestRefundAsync(string orderId, string? reason, CancellationToken ct)
    {
        var order = Require(orderId);
        if (order.ChargeId is null && order.CheckoutId is not null)
        {
            await ReconcileAsync(order, force: true, ct);
        }

        var reference = Mutate(order, order =>
        {
            if (order.Status is not (OrderStatus.Fulfilled or OrderStatus.NeedsReview))
            {
                throw new ApiException("ORDER_NOT_REFUNDABLE", $"Only fulfilled or under-review orders can be refunded (this one is {order.Status}).", 409);
            }

            if (order.RefundStatus is "requested" or "processing" or "paid")
            {
                throw new ApiException("REFUND_EXISTS", $"This order already has a refund ({order.RefundStatus}).", 409);
            }

            if (string.IsNullOrWhiteSpace(order.ChargeId))
            {
                throw new ApiException("NO_CHARGE", "No Bachs charge is recorded for this order yet.", 409);
            }

            order.RefundAttempts++;
            var reference = order.RefundAttempts == 1 ? $"refund_{order.Id}" : $"refund_{order.Id}_{order.RefundAttempts}";
            order.RefundReference = reference;
            order.RefundStatus = "requested";
            order.RefundReason = reason;
            order.RefundRequestedAt = _clock.UtcNow;
            order.UpdatedAt = _clock.UtcNow;
            return reference;
        });

        RefundResponse refund;
        try
        {
            refund = await _bachs.CreateRefundAsync(new RefundRequest
            {
                ChargeId = order.ChargeId!,
                Reference = reference,
                Reason = string.IsNullOrWhiteSpace(reason) ? null : reason,
                IdempotencyKey = reference,
            }, reference, ct);
        }
        catch (ApiException ex)
        {
            Mutate(order, o =>
            {
                o.RefundStatus = "failed";
                o.UpdatedAt = _clock.UtcNow;
            });

            _log.LogError("Refund for order {OrderId} was refused: {BachsCode} {Message}", order.Id, ex.BachsErrorCode(), ex.Message);
            throw;
        }

        Mutate(order, order =>
        {
            order.RefundId = refund.RefundId;
            // The refund.* webhook is authoritative; a webhook that raced ahead of this response wins.
            if (order.RefundStatus == "requested")
            {
                order.RefundStatus = refund.Status?.ToLowerInvariant() == "failed" ? "failed" : "processing";
            }

            order.UpdatedAt = _clock.UtcNow;
        });

        _log.LogInformation("Refund {RefundId} ({Reference}) requested for order {OrderId}", refund.RefundId, reference, order.Id);
        return order;
    }

    // ---- Webhooks ------------------------------------------------------------------------------------------

    /// <summary>Processes a verified webhook body. Idempotent on the event id; unknown event types are acknowledged and logged.</summary>
    public WebhookOutcome ProcessWebhook(string rawBody)
    {
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(rawBody);
        }
        catch (JsonException)
        {
            throw new ApiException("BAD_WEBHOOK", "Webhook body is not JSON.");
        }

        using (doc)
        {
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                throw new ApiException("BAD_WEBHOOK", "Webhook body is not an object.");
            }

            var eventId = Str(root, "id") ?? throw new ApiException("BAD_WEBHOOK", "Missing event id.");
            var type = Str(root, "type") ?? "unknown";
            var createdAt = DateTimeOffset.TryParse(Str(root, "created_at"), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var c) ? c : (DateTimeOffset?)null;
            var data = root.TryGetProperty("data", out var d) && d.ValueKind == JsonValueKind.Object ? d : default;

            lock (_webhookGate)
            {
                try
                {
                    return _db.Tx(ctx => Process(ctx, eventId, type, createdAt, data));
                }
                catch (Exception ex) when (Db.IsUniqueViolation(ex, "pk_processed_webhooks"))
                {
                    // The same event was processed concurrently (another API instance): it is a duplicate now.
                    return _db.Tx(ctx => Process(ctx, eventId, type, createdAt, data));
                }
            }
        }
    }

    private WebhookOutcome Process(GameDbContext ctx, string eventId, string type, DateTimeOffset? createdAt, JsonElement data)
    {
        var seen = ctx.ProcessedWebhooks.FromSql($"SELECT * FROM processed_webhooks WHERE event_id = {eventId} FOR UPDATE").AsNoTracking().AsEnumerable().SingleOrDefault();
        if (seen is not null)
        {
            ctx.ProcessedWebhooks.Update(seen with { Deliveries = seen.Deliveries + 1 });
            _log.LogInformation("Duplicate delivery of webhook {EventId} ({Type}) ignored", eventId, type);
            return new WebhookOutcome(eventId, type, "duplicate:" + seen.Outcome, seen.OrderId);
        }

        // Claim the event id first: a concurrent delivery of the same event waits on this row and then sees it as a duplicate.
        ctx.ProcessedWebhooks.Add(new ProcessedWebhook(eventId, type, _clock.UtcNow, "processing", null, createdAt));
        ctx.SaveChanges();
        ctx.ChangeTracker.Clear();

        var order = ResolveOrder(type, data);
        string outcome;
        if (order is not null)
        {
            outcome = Mutate(order, o => Apply(o, type, data, eventId));
        }
        else if (IsHandled(type))
        {
            outcome = "order_not_found";
            _log.LogWarning("Webhook {EventId} ({Type}) did not match an order (reference {Reference}, checkout {CheckoutId}, charge {ChargeId})",
                eventId, type, Str(data, "reference"), Str(data, "checkout_id"), Str(data, "charge_id"));
        }
        else
        {
            outcome = "ignored";
            _log.LogInformation("Webhook {EventId} of unhandled type {Type} acknowledged", eventId, type);
        }

        ctx.ChangeTracker.Clear();
        ctx.ProcessedWebhooks.Update(new ProcessedWebhook(eventId, type, _clock.UtcNow, outcome, order?.Id, createdAt));
        ctx.SaveChanges();
        _log.LogInformation("Webhook {EventId} ({Type}) -> {Outcome} for order {OrderId}", eventId, type, outcome, order?.Id);
        return new WebhookOutcome(eventId, type, outcome, order?.Id);
    }

    private static bool IsHandled(string type) =>
        type.StartsWith("collection.", StringComparison.Ordinal) || type.StartsWith("checkout.", StringComparison.Ordinal) ||
        type.StartsWith("refund.", StringComparison.Ordinal) || type.StartsWith("dispute.", StringComparison.Ordinal);

    private PaymentOrder? ResolveOrder(string type, JsonElement data)
    {
        if (data.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        if (type.StartsWith("refund.", StringComparison.Ordinal))
        {
            var refundId = Str(data, "refund_id");
            var refundRef = Str(data, "reference");
            var charge = Str(data, "charge_id");
            return (refundId is null ? null : Find(o => o.RefundId == refundId))
                   ?? (refundRef is null ? null : Find(o => o.RefundReference == refundRef))
                   ?? (charge is null ? null : Find(o => o.ChargeId == charge));
        }

        if (type.StartsWith("dispute.", StringComparison.Ordinal))
        {
            var charge = Str(data, "charge_id");
            return charge is null ? null : Find(o => o.ChargeId == charge);
        }

        // collection.* and checkout.*: our order id is the checkout reference.
        var reference = Str(data, "reference");
        if (reference is not null && Find(o => o.Id == reference) is { } byRef)
        {
            return byRef;
        }

        var checkoutId = Str(data, "checkout_id");
        return checkoutId is null ? null : Find(o => o.CheckoutId == checkoutId);
    }

    private string Apply(PaymentOrder order, string type, JsonElement data, string eventId)
    {
        order.LastWebhookEventId = eventId;
        order.UpdatedAt = _clock.UtcNow;
        switch (type)
        {
            case "collection.succeeded":
                return OnCollectionSucceeded(order, data);
            case "collection.failed":
            {
                order.ChargeId ??= Str(data, "charge_id");
                if (order.Status is OrderStatus.Fulfilled or OrderStatus.Refunded or OrderStatus.Disputed)
                {
                    return "ignored_already_fulfilled";
                }

                var status = Str(data, "status")?.ToUpperInvariant();
                order.ProviderStatus = status ?? "FAILED";
                order.Status = OrderStatus.Failed;
                order.FailureReason = Str(data, "reason") ?? Str(data, "failure_reason") ?? (status == "EXPIRED" ? "Nobody paid before the charge closed." : "Payment failed");
                return "failed";
            }
            case "collection.underpaid":
            {
                order.ChargeId ??= Str(data, "charge_id");
                order.ProviderStatus = "UNDERPAID";
                order.AmountReceived = Str(data, "amount_paid");
                var note = $"Underpaid: received {Str(data, "amount_paid") ?? "?"} of {Str(data, "amount_expected") ?? order.Amount} {Str(data, "currency") ?? order.Currency}";
                order.Flag(note);
                if (order.Status is OrderStatus.Fulfilled or OrderStatus.Refunded or OrderStatus.Disputed)
                {
                    return "flagged_after_fulfilment";
                }

                order.Status = OrderStatus.NeedsReview;
                return "underpaid_review";
            }
            case "checkout.completed":
            {
                order.CheckoutStatus = "completed";
                order.PaymentStatus = Str(data, "payment_status") ?? order.PaymentStatus;
                if (data.ValueKind == JsonValueKind.Object && data.TryGetProperty("charge", out var charge) && charge.ValueKind == JsonValueKind.Object)
                {
                    order.ChargeId ??= Str(charge, "id") ?? Str(charge, "charge_id") ?? Str(charge, "payment_id");
                }

                // Never fulfils: only collection.succeeded does.
                return "recorded";
            }
            case "checkout.expired":
                order.CheckoutStatus = "expired";
                if (order.Status is OrderStatus.CheckoutOpen or OrderStatus.Created)
                {
                    order.Status = OrderStatus.Expired;
                    return "expired";
                }

                return "ignored_not_open";
            case "checkout.cancelled":
                order.CheckoutStatus = "cancelled";
                if (order.Status is OrderStatus.CheckoutOpen or OrderStatus.Created)
                {
                    order.Status = OrderStatus.Cancelled;
                    return "cancelled";
                }

                return "ignored_not_open";
            case "refund.created":
                order.RefundId ??= Str(data, "refund_id");
                if (order.RefundStatus is "paid" or "failed")
                {
                    return "ignored_refund_final";
                }

                order.RefundStatus = "processing";
                return "refund_processing";
            case "refund.paid":
            {
                order.RefundId ??= Str(data, "refund_id");
                if (order.RefundStatus == "paid")
                {
                    return "already_refunded";
                }

                order.RefundStatus = "paid";
                order.RefundedAt = _clock.UtcNow;
                Reverse(order, "coin_purchase_refund");
                order.Status = OrderStatus.Refunded;
                return "refunded";
            }
            case "refund.failed":
                order.RefundId ??= Str(data, "refund_id");
                if (order.RefundStatus == "paid")
                {
                    return "ignored_refund_final";
                }

                order.RefundStatus = "failed";
                order.Flag("Refund failed" + (Str(data, "reason") is { } why ? $": {why}" : ""));
                return "refund_failed";
            case "dispute.created":
            case "dispute.updated":
                return OnDispute(order, data);
            default:
                _log.LogInformation("Webhook type {Type} has no handler; acknowledged", type);
                return "ignored";
        }
    }

    private string OnCollectionSucceeded(PaymentOrder order, JsonElement data)
    {
        var status = (Str(data, "status") ?? "SUCCEEDED").ToUpperInvariant();
        order.ProviderStatus = status;
        order.ChargeId = Str(data, "charge_id") ?? order.ChargeId;

        if (order.Status is OrderStatus.Fulfilled or OrderStatus.Refunded)
        {
            return "already_fulfilled";
        }

        if (order.Status is OrderStatus.Disputed)
        {
            order.Flag($"collection.succeeded ({status}) arrived for a disputed order");
            return "flagged_disputed";
        }

        if (!SucceededStatuses.Contains(status))
        {
            return Review(order, "unexpected_status", $"collection.succeeded with status {status}");
        }

        var checkoutId = Str(data, "checkout_id");
        if (checkoutId is not null && order.CheckoutId is not null && checkoutId != order.CheckoutId)
        {
            return Review(order, "checkout_mismatch", $"Payment for checkout {checkoutId} matched order reference with checkout {order.CheckoutId}");
        }

        var currency = Str(data, "currency");
        if (currency is null || !string.Equals(currency, order.Currency, StringComparison.OrdinalIgnoreCase))
        {
            return Review(order, "currency_mismatch", $"Currency mismatch: expected {order.Currency}, got {currency ?? "none"}");
        }

        // OVERPAID reports what arrived in received_amount; otherwise amount is what was collected.
        var received = (status == "OVERPAID" ? Str(data, "received_amount") : null) ?? Str(data, "received_amount") ?? Str(data, "amount");
        order.AmountReceived = received;
        if (!TryMoney(received, out var paid) || !TryMoney(order.Amount, out var due))
        {
            return Review(order, "amount_missing", $"Amount unreadable: {received ?? "none"}");
        }

        if (paid < due)
        {
            return Review(order, "amount_mismatch", $"Amount mismatch: expected {order.Amount} {order.Currency}, got {received} {currency}");
        }

        Fulfil(order);
        if (status == "OVERPAID" || paid > due)
        {
            order.Flag($"Overpaid by {Str(data, "overpaid_amount") ?? (paid - due).ToString("0.00", CultureInfo.InvariantCulture)} {order.Currency}; fulfilled, consider refunding the difference");
        }

        return "fulfilled";
    }

    private static string Review(PaymentOrder order, string outcome, string reason)
    {
        order.Status = OrderStatus.NeedsReview;
        order.Flag(reason);
        return outcome;
    }

    private void Fulfil(PaymentOrder order)
    {
        order.Status = OrderStatus.Paid;
        order.PaidAt = _clock.UtcNow;
        var product = _store.Catalog[order.ProductId];
        // Ledger key is fulfil:{orderId}: one grant per order no matter how many success events arrive.
        _shop.GrantFromOrder(order.PlayerId, product, order.Id);
        order.CoinsGranted = product.Category == CatalogCategory.CoinPack ? product.GrantsGameCoins : 0;
        order.Status = OrderStatus.Fulfilled;
        order.FulfilledAt = _clock.UtcNow;
        order.FailureReason = null;
    }

    /// <summary>
    /// Takes back what the order granted (refund paid or dispute lost). Coins already frozen by a dispute count first; the rest is debited
    /// from the available balance but never below zero. Anything the player already spent is recorded as <see cref="PaymentOrder.CoinsDebt"/>
    /// and the order is flagged for review. No negative balances are created.
    /// </summary>
    private void Reverse(PaymentOrder order, string reasonCode)
    {
        var product = _store.Catalog.GetValueOrDefault(order.ProductId);
        if (product is not null && product.Category != CatalogCategory.CoinPack)
        {
            _shop.RemoveFromInventory(order.PlayerId, product.Id);
        }

        order.CoinsReversed += order.CoinsFrozenAmount;
        order.CoinsFrozenAmount = 0;
        order.CoinsFrozen = false;

        var outstanding = order.CoinsGranted - order.CoinsReversed - order.CoinsDebt;
        if (outstanding <= 0)
        {
            return;
        }

        var available = _economy.GetBalance(order.PlayerId).GameCoinsAvailable;
        var debit = Math.Min(outstanding, Math.Max(0, available));
        if (debit > 0)
        {
            _economy.Post(order.PlayerId, Currency.GameCoins, -debit, reasonCode, "order", order.Id, $"reverse:{order.Id}:{Guid.NewGuid():N}", "bachs-webhook");
            order.CoinsReversed += debit;
        }

        var shortfall = outstanding - debit;
        if (shortfall > 0)
        {
            order.CoinsDebt += shortfall;
            order.Flag($"Player had already spent {shortfall} of the {order.CoinsGranted} purchased coins; recorded as debt");
            _log.LogWarning("Order {OrderId}: could only reverse {Debit} of {Outstanding} coins for player {PlayerId}; {Shortfall} recorded as debt", order.Id, debit, outstanding, order.PlayerId, shortfall);
        }
    }

    // Freeze, unfreeze and reversal entries are keyed per step (a fresh key each time): an order can be disputed, won and disputed
    // again, or refunded and then lose a dispute, and each step must really move coins. Replayed webhooks are already dropped by their
    // event id (inside the same transaction) before any of this runs.
    private string OnDispute(PaymentOrder order, JsonElement data)
    {
        var status = Str(data, "status")?.ToLowerInvariant() ?? "needs_response";
        order.DisputeId = Str(data, "dispute_id") ?? order.DisputeId;
        order.DisputeStatus = status;

        if (status == "won")
        {
            if (order.CoinsFrozenAmount > 0)
            {
                _economy.Post(order.PlayerId, Currency.GameCoins, order.CoinsFrozenAmount, "dispute_unfreeze", "order", order.Id, $"dispute_unfreeze:{order.Id}:{Guid.NewGuid():N}", "bachs-webhook");
                order.CoinsFrozenAmount = 0;
            }

            order.CoinsFrozen = false;
            if (order.Status == OrderStatus.Disputed)
            {
                order.Status = order.StatusBeforeDispute ?? OrderStatus.Fulfilled;
            }

            return "dispute_won_unfrozen";
        }

        if (order.Status != OrderStatus.Disputed)
        {
            order.StatusBeforeDispute = order.Status;
            order.Status = OrderStatus.Disputed;
        }

        if (status == "lost")
        {
            Reverse(order, "coin_purchase_chargeback");
            order.Flag("Dispute lost");
            return "dispute_lost_reversed";
        }

        // Open dispute: freeze the grant by moving the coins out of the available balance (never below zero).
        order.Flag($"Disputed ({status})" + (Str(data, "reason") is { } why ? $": {why}" : ""));
        if (!order.CoinsFrozen)
        {
            order.CoinsFrozen = true;
            var outstanding = order.CoinsGranted - order.CoinsReversed - order.CoinsDebt;
            var available = _economy.GetBalance(order.PlayerId).GameCoinsAvailable;
            var freeze = Math.Min(Math.Max(0, outstanding), Math.Max(0, available));
            if (freeze > 0)
            {
                _economy.Post(order.PlayerId, Currency.GameCoins, -freeze, "dispute_freeze", "order", order.Id, $"dispute_freeze:{order.Id}:{Guid.NewGuid():N}", "bachs-webhook");
                order.CoinsFrozenAmount = freeze;
            }
        }

        return "disputed_frozen";
    }

    // ---- Helpers -------------------------------------------------------------------------------------------

    /// <summary>Lenient field read: strings as-is, numbers in invariant culture, anything else null.</summary>
    private static string? Str(JsonElement obj, string name)
    {
        if (obj.ValueKind != JsonValueKind.Object || !obj.TryGetProperty(name, out var v))
        {
            return null;
        }

        return v.ValueKind switch
        {
            JsonValueKind.String => v.GetString(),
            JsonValueKind.Number => v.GetRawText(),
            _ => null,
        };
    }

    private static bool TryMoney(string? value, out decimal amount) =>
        decimal.TryParse(value, NumberStyles.Number, CultureInfo.InvariantCulture, out amount);

    private static string NormalizeAmount(string amount) =>
        TryMoney(amount, out var d) ? d.ToString("0.00", CultureInfo.InvariantCulture) : amount;

    private static string AppendQuery(string url, string key, string value) =>
        $"{url}{(url.Contains('?') ? '&' : '?')}{key}={Uri.EscapeDataString(value)}";
}
