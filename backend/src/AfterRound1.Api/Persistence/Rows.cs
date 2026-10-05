using AfterRound1.Api.Domain;

namespace AfterRound1.Api.Persistence;

// Tables whose shape differs from the domain objects the services use (or that have no domain object at all).
// Domain classes that map one-to-one (Player, LedgerEntry, CreditHold, CatalogItem, InventoryItem, UploadedAsset, PaymentOrder,
// ProcessedWebhook, AdminAuditEntry) are mapped directly in GameDbContext.

/// <summary>A player's balances. Only <c>EconomyService</c> writes it, in the same transaction as the ledger row that explains the change.</summary>
public sealed class BalanceRow
{
    public required string PlayerId { get; init; }
    public long RoundPoints { get; set; }
    public long GameCoinsAvailable { get; set; }
    public long GameCoinsHeld { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }

    public Balance ToBalance() => new() { RoundPoints = RoundPoints, GameCoinsAvailable = GameCoinsAvailable, GameCoinsHeld = GameCoinsHeld };
}

/// <summary>A reserved username keyed by its look-alike skeleton (UsernamePolicy.Normalize).</summary>
public sealed class ReservedUsernameRow
{
    public required string Key { get; init; }
    public required string Name { get; set; }
    public UsernameClass Class { get; set; }
    public long PriceGameCoins { get; set; }
    public bool ForSale { get; set; }
    public string? OwnerPlayerId { get; set; }
    public DateTimeOffset? SoldAt { get; set; }

    public ReservedUsername ToDomain() => new(Name, Class, PriceGameCoins, ForSale, OwnerPlayerId, SoldAt);

    public static ReservedUsernameRow From(string key, ReservedUsername r) => new()
    {
        Key = key,
        Name = r.Name,
        Class = r.Class,
        PriceGameCoins = r.PriceGameCoins,
        ForSale = r.ForSale,
        OwnerPlayerId = r.OwnerPlayerId,
        SoldAt = r.SoldAt,
    };
}

/// <summary>
/// One refresh token. Only a SHA-256 hash of the token is stored. Tokens rotate: each refresh marks the presented token used and issues
/// a new one in the same family; presenting a used or revoked token again revokes the whole family (reuse detection).
/// </summary>
public sealed class RefreshToken
{
    public required string Id { get; init; }
    public required string PlayerId { get; init; }
    public required string FamilyId { get; init; }
    public required string TokenHash { get; init; }
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset ExpiresAt { get; init; }
    public DateTimeOffset? UsedAt { get; set; }
    public string? ReplacedById { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }
    public string? RevokedReason { get; set; }
    public string? UserAgent { get; init; }
}

/// <summary>A finished match (completed or abandoned). Live match state stays in memory; this is the durable history.</summary>
public sealed class MatchRecord
{
    public required string Id { get; init; }
    public string? RoomId { get; init; }
    public required string RulesetId { get; init; }
    public int RulesetVersion { get; init; }
    public required string Mode { get; init; }
    public string? GroupFormat { get; init; }
    public bool Ranked { get; init; }
    public bool VsComputer { get; init; }
    public required string Phase { get; init; }
    public required string Outcome { get; init; }
    public string? AbandonedBy { get; init; }
    public int Seed { get; init; }
    public int RoundsPlayed { get; init; }

    /// <summary>jsonb: seats (id, name, bot, hand, placement, escaped, abandoned).</summary>
    public required string PlayersJson { get; init; }

    /// <summary>jsonb: the MatchResultView sent to clients (winners, scores, rewards, standings, duels).</summary>
    public required string ResultJson { get; init; }

    /// <summary>jsonb: per-round results with their replay hashes.</summary>
    public required string RoundsJson { get; init; }

    /// <summary>jsonb: resolved slap duels.</summary>
    public required string DuelsJson { get; init; }

    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset? StartedAt { get; init; }
    public DateTimeOffset EndedAt { get; init; }
}

/// <summary>One seat in a finished match, for "my matches" queries.</summary>
public sealed class MatchParticipant
{
    public required string MatchId { get; init; }
    public required string PlayerId { get; init; }
    public required string DisplayName { get; init; }
    public bool IsBot { get; init; }
    public int? Placement { get; init; }
    public bool Won { get; init; }
    public bool Abandoned { get; init; }
    public long RoundPoints { get; init; }
    public long GameCoins { get; init; }
    public DateTimeOffset EndedAt { get; init; }
}

/// <summary>
/// Score of one member on one leaderboard period, maintained in the same transaction as the event that earned it. Redis sorted sets
/// are the real-time index over these rows (see Leaderboards/LeaderboardStore.cs).
/// </summary>
public sealed class LeaderboardScore
{
    public required string Board { get; init; }
    public required string Period { get; init; }
    public required string Member { get; init; }
    public long Score { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

/// <summary>Small durable settings (feature flags, seed markers).</summary>
public sealed class AppSetting
{
    public required string Key { get; init; }
    public required string Value { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}
