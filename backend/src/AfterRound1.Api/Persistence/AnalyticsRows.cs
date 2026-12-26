namespace AfterRound1.Api.Persistence;

// Analytics and admin-operations tables (docs/analytics.md). Activity is recorded as rows with natural uniqueness, so counting distinct
// people is a matter of counting keys: one player is one row per calendar day, however many sessions, tabs or devices they used.

/// <summary>
/// One row per player per calendar day (in <c>Calendar:TimeZone</c>) on which the player used the app: primary key
/// <c>(player_id, day)</c>, so a player is counted once per day no matter how many sessions, tabs or devices. Humans only (bots never
/// connect). Written on sign-up and guest creation (same transaction) and on activity (sign-in refresh, /me, hub connect and heartbeats),
/// batched every few seconds with <c>ON CONFLICT DO NOTHING</c>.
/// </summary>
public sealed class PlayerActivityDay
{
    public required string PlayerId { get; init; }
    public DateOnly Day { get; init; }
    public DateTimeOffset FirstSeenAt { get; init; }
}

/// <summary>
/// How each person arrived: created as a guest or as an account, and when they signed up. Written in the same transaction as the player
/// row (and the guest upgrade), and kept when the guest sweeper deletes an inactive guest, so "guests created" and conversion stay exact
/// for days whose guests are gone. Backfilled from <c>players</c> by the migration that added it.
/// </summary>
public sealed class AnalyticsPlayer
{
    public required string PlayerId { get; init; }
    public DateTimeOffset CreatedAt { get; init; }

    /// <summary>The person started as a guest (and may have signed up later, keeping the same player id).</summary>
    public bool StartedAsGuest { get; init; }

    /// <summary>When the account was created (a direct sign-up: <see cref="CreatedAt"/>; an upgraded guest: the upgrade). Null while a guest.</summary>
    public DateTimeOffset? SignedUpAt { get; set; }
}

/// <summary>
/// A play session: from the first lobby connection (any tab or device) to the last disconnect. Reconnects within
/// <c>Analytics:SessionCoalesceSeconds</c> (default 300) continue the same session, so a flaky network or a page reload is not a new session,
/// and several tabs or devices at once are one session.
/// </summary>
public sealed class PlayerSession
{
    public required string Id { get; init; }
    public required string PlayerId { get; init; }
    public DateTimeOffset StartedAt { get; init; }

    /// <summary>Null while open. A session left open by a crash is closed at its <see cref="LastSeenAt"/> on the next start.</summary>
    public DateTimeOffset? EndedAt { get; set; }

    /// <summary>Refreshed once a minute for open sessions.</summary>
    public DateTimeOffset LastSeenAt { get; set; }
}

/// <summary>
/// Which app (web, android, ios) a player used on a calendar day: one row per (player, day, platform), so someone who played on the web and
/// on their phone the same day has two rows. Written like <see cref="PlayerActivityDay"/>: deduplicated in memory, batched every few seconds.
/// </summary>
public sealed class PlayerPlatformDay
{
    public required string PlayerId { get; init; }
    public DateOnly Day { get; init; }
    public required string Platform { get; init; }
    public DateTimeOffset FirstSeenAt { get; init; }
}

/// <summary>Which app each person sat down at a live match from (their first join of that match; a later reconnect from another app doesn't change it).</summary>
public sealed class MatchPlatform
{
    public required string MatchId { get; init; }
    public required string PlayerId { get; init; }
    public required string Platform { get; init; }
    public DateOnly Day { get; init; }
    public DateTimeOffset JoinedAt { get; init; }
}

/// <summary>
/// A Google Play coin purchase credited in the Android app, for the admin Revenue chart: keyed by the purchase token's hash (one row per
/// purchase), with the price Google listed to the buyer (as the app reported it; it doesn't decide what is credited).
/// </summary>
public sealed class GooglePlayPurchase
{
    public required string TokenHash { get; init; }
    public string? OrderId { get; init; }
    public required string PlayerId { get; init; }
    public required string ProductId { get; init; }
    public long Coins { get; init; }
    public decimal? Amount { get; init; }
    public string? Currency { get; init; }
    public DateTimeOffset CreditedAt { get; init; }
}

/// <summary>A coin pack bought through Lagos Life's pay sheet (Payments/Vatar.cs), once per Vatar purchase; live ones feed the Revenue chart.</summary>
public sealed class VatarPurchase
{
    /// <summary>The buyer of a purchase whose account has been deleted since (PlayerDeletionService): the sale stays for the books.</summary>
    public const string Nobody = "";

    public required string PurchaseId { get; init; }
    public required string PlayerId { get; init; }
    public required string VatarPlayerId { get; init; }
    public required string ProductId { get; init; }
    public long Coins { get; init; }
    public decimal Amount { get; init; }
    public string Currency { get; init; } = "NGN";
    public required string Mode { get; init; }
    public DateTimeOffset CreditedAt { get; init; }
    public DateTimeOffset? DeliveredAt { get; set; }
}

/// <summary>Concurrent players, sampled once a minute: people (not bots or admins) with a lobby connection, and how many of them were in a match.</summary>
public sealed class OnlineSample
{
    public DateTimeOffset At { get; init; }
    public int Online { get; init; }
    public int InMatch { get; init; }
}

/// <summary>
/// An item given to or taken back from a player outside the shop: admin gifts and take-backs, and the 7-day streak unlock. The unique
/// idempotency key makes a retried request (or a second streak) a no-op.
/// </summary>
public sealed class ItemGrant
{
    public long Id { get; init; }
    public required string PlayerId { get; init; }
    public required string ItemId { get; init; }

    /// <summary><c>grant</c> or <c>revoke</c>.</summary>
    public required string Action { get; init; }

    /// <summary><c>admin</c> or <c>streak</c>.</summary>
    public required string Source { get; init; }

    public string? Reason { get; init; }
    public required string Actor { get; init; }
    public required string IdempotencyKey { get; init; }

    /// <summary>The item was equipped and went back to the default.</summary>
    public bool Unequipped { get; init; }

    public DateTimeOffset At { get; init; }
}

/// <summary>An in-app notice shown the next time the player opens the app ("You received …", "… was removed").</summary>
public sealed class PlayerNotice
{
    public required string Id { get; init; }
    public required string PlayerId { get; init; }

    /// <summary><c>gift</c>, <c>take_back</c>, <c>coins_granted</c>, <c>coins_removed</c>, <c>streak_unlock</c>.</summary>
    public required string Kind { get; init; }

    public required string Title { get; init; }
    public string? Body { get; init; }
    public string? ItemId { get; init; }
    public long? Coins { get; init; }
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset? SeenAt { get; set; }
}
