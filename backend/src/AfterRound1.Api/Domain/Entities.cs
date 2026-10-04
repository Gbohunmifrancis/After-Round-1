using AfterRound1.Rules;
using AfterRound1.Rules.Bots;

namespace AfterRound1.Api.Domain;

public sealed class Player
{
    public required string Id { get; init; }
    public required string DisplayName { get; set; }
    public string AvatarId { get; set; } = "avatar-1";
    public bool IsBot { get; init; }
    public string? City { get; set; }
    public string Tagline { get; set; } = "";
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset LastSeenAt { get; set; }
    public int Wins { get; set; }
    public int Losses { get; set; }
    public int Draws { get; set; }
    public int MatchesPlayed { get; set; }
    public int WinStreak { get; set; }
    public int BestWinStreak { get; set; }
    public int Abandonments { get; set; }
    public string EquippedHandSkin { get; set; } = "hand-classic";
    public string EquippedOutfit { get; set; } = "outfit-lagos-vibes";
    public string EquippedRoomTheme { get; set; } = "room-lagos-night";
    public string EquippedChantPack { get; set; } = "chant-classic";

    /// <summary>Null for guests. Stored lower-case; unique across players.</summary>
    public string? Username { get; set; }
    public string? PasswordHash { get; set; }
    public string? Email { get; set; }
    public bool IsGuest { get; set; } = true;
    public DateTimeOffset? TermsAcceptedAt { get; set; }
    public DateOnly? LastDailyClaim { get; set; }
    public int DailyStreak { get; set; }
}

public enum RoomStatus
{
    Open,
    InMatch,
    Closed,
}

public sealed class Room
{
    public required string Id { get; init; }
    public required string Code { get; init; }
    public required string HostId { get; init; }
    public required string Name { get; set; }
    public required Ruleset Ruleset { get; set; }
    public bool IsPublic { get; set; }
    public RoomStatus Status { get; set; } = RoomStatus.Open;
    public List<string> PlayerIds { get; } = new();
    public Dictionary<string, BotDifficulty> Bots { get; } = new();
    public string? MatchId { get; set; }
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset ExpiresAt { get; set; }
}

public enum ChallengeStatus
{
    Pending,
    Accepted,
    Declined,
    Expired,
    Cancelled,
}

public sealed class Challenge
{
    public required string Id { get; init; }
    public required string ChallengerId { get; init; }
    public string? ChallengedId { get; init; }
    public required string Token { get; init; }
    public required int ScoreTarget { get; init; }
    public bool Ranked { get; init; }
    public bool UseAuction { get; init; }
    public ChallengeStatus Status { get; set; } = ChallengeStatus.Pending;
    public string? MatchId { get; set; }
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset ExpiresAt { get; init; }
}

public enum Currency
{
    RoundPoints,
    GameCoins,
}

public enum LedgerDirection
{
    Credit,
    Debit,
    Hold,
    Release,
    Capture,
}

public sealed record LedgerEntry(
    string Id,
    string PlayerId,
    Currency Currency,
    long Amount,
    LedgerDirection Direction,
    string ReasonCode,
    string ReferenceType,
    string ReferenceId,
    string IdempotencyKey,
    long BalanceBefore,
    long BalanceAfter,
    long HeldAfter,
    string Actor,
    string EconomyVersion,
    DateTimeOffset Timestamp);

public sealed class Balance
{
    public long RoundPoints { get; set; }
    public long GameCoinsAvailable { get; set; }
    public long GameCoinsHeld { get; set; }
}

public enum HoldStatus
{
    Active,
    Released,
    Captured,
}

public sealed class CreditHold
{
    public required string Id { get; init; }
    public required string PlayerId { get; init; }
    public required long Amount { get; init; }
    public required string ReferenceId { get; init; }
    public HoldStatus Status { get; set; } = HoldStatus.Active;
    public DateTimeOffset CreatedAt { get; init; }
}

public enum CatalogCategory
{
    HandSkin,
    Outfit,
    RoomTheme,
    ChantPack,
    CoinPack,
}

public sealed record CatalogItem(
    string Id,
    CatalogCategory Category,
    string Name,
    string Description,
    long PriceGameCoins,
    string? PriceMoney,
    string? MoneyCurrency,
    long GrantsGameCoins,
    string Theme,
    bool DefaultOwned);

public sealed record InventoryItem(string PlayerId, string ItemId, DateTimeOffset AcquiredAt, string Source);

public enum OrderStatus
{
    Created,
    CheckoutOpen,
    Paid,
    Fulfilled,
    Cancelled,
    Expired,
    Failed,
    Refunded,
    Disputed,
}

public sealed class PaymentOrder
{
    public required string Id { get; init; }
    public required string PlayerId { get; init; }
    public required string ProductId { get; init; }
    public required string Amount { get; init; }
    public required string Currency { get; init; }
    public required string IdempotencyKey { get; init; }
    public string? CheckoutId { get; set; }
    public string? CheckoutUrl { get; set; }
    public string? ChargeId { get; set; }
    public OrderStatus Status { get; set; } = OrderStatus.Created;
    public string? FailureReason { get; set; }
    public string? LastWebhookEventId { get; set; }
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset UpdatedAt { get; set; }
    public DateTimeOffset? PaidAt { get; set; }
    public DateTimeOffset? FulfilledAt { get; set; }
    public Dictionary<string, string> Metadata { get; } = new();
}

public sealed record ProcessedWebhook(string EventId, string Type, DateTimeOffset ProcessedAt, string Outcome);
