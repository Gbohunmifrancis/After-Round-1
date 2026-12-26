using AfterRound1.Rules;
using AfterRound1.Rules.Bots;

namespace AfterRound1.Api.Domain;

public sealed class Player
{
    public required string Id { get; init; }
    public required string DisplayName { get; set; }
    public string AvatarId { get; set; } = "avatar-1";

    /// <summary>
    /// When the picture is a character's (one the player owns), that character's id: an admin re-arting the character changes the picture
    /// too, and losing the character puts the player back on a starter face (Content/AvatarService).
    /// </summary>
    public string? AvatarCharacterId { get; set; }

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

    /// <summary>Optional premium character persona (catalog item of category Character). Its powers apply in casual rooms.</summary>
    public string? EquippedCharacter { get; set; }

    /// <summary>Bots only: the character they play as (name, art, difficulty and powers come from it).</summary>
    public string? CharacterId { get; set; }

    /// <summary>Bots only: decision quality.</summary>
    public BotDifficulty? BotDifficulty { get; set; }

    /// <summary>Slap duel record (bots too, so everyone shares one leaderboard). SlapLostToday resets each UTC day (daily loss cap).</summary>
    public long SlapsLanded { get; set; }
    public long SlapsTaken { get; set; }
    public long SlapCoinsWon { get; set; }
    public long SlapCoinsLost { get; set; }
    public DateOnly? SlapLossDay { get; set; }
    public long SlapLostToday { get; set; }
    /// <summary>Coins won from bots and guests today (capped by DuelConfig.DailyBotWinCap so neither can be farmed).</summary>
    public DateOnly? BotWinDay { get; set; }
    public long BotWonToday { get; set; }

    /// <summary>
    /// Coins still owed from a refunded or charged-back purchase that had already been spent (Payments/CoinClawback). Collected from
    /// the balance before the player can spend coins again.
    /// </summary>
    public long CoinDebt { get; set; }

    /// <summary>Null for bots and guests. Stored lower-case; unique across players (and on its look-alike skeleton).</summary>
    public string? Username { get; set; }

    /// <summary>Look-alike skeleton of <see cref="Username"/> (UsernamePolicy.Normalize); unique in the database.</summary>
    public string? UsernameSkeleton { get; set; }

    public string? PasswordHash { get; set; }

    /// <summary>Google account id ("sub") once the player signs in with Google (Auth/GoogleSignIn). Unique; null otherwise.</summary>
    public string? GoogleSub { get; set; }

    /// <summary>
    /// Lagos Life (Vatar) player, "live:p_…" or "test:t_…", for accounts made by opening the game inside Lagos Life (Auth/VatarSignIn).
    /// They have no email or password and sign in only through Lagos Life. Unique; null otherwise.
    /// </summary>
    public string? VatarId { get; set; }

    /// <summary>Came in from Lagos Life: their own economy and weekly board (Economy/LagosLife.cs).</summary>
    public bool IsVatar => VatarId is not null && !IsBot;

    /// <summary>
    /// Playgama player, for accounts made by opening the game on Playgama (Payments/Playgama.cs): "pg:{Playgama player id}" when Playgama
    /// vouches for the player, else "pgdev:{hash}" of a device key kept in Playgama's storage. No email or password: Playgama is the only
    /// way in. Unique; null otherwise.
    /// </summary>
    public string? PlaygamaId { get; set; }

    /// <summary>Came in from Playgama: pays only through Playgama and has no email (the page hides account screens).</summary>
    public bool IsPlaygama => PlaygamaId is not null && !IsBot;

    /// <summary>
    /// Their coins are never at stake against another player: slap duels with them are practice and no mission or tournament asks for coins.
    /// Vatar allows stakes only in its world's own money, through its own matches (Payments/LagosStakedMatches.cs); Playgama allows none.
    /// </summary>
    public bool NoCoinStakes => IsVatar || IsPlaygama;

    /// <summary>A Lagos Life player from the live world (not the sandbox, whose purchases are test payments).</summary>
    public bool IsVatarLive => IsVatar && VatarId!.StartsWith("live:", StringComparison.Ordinal);

    /// <summary>Sign-in email as typed. Null for bots and guests.</summary>
    public string? Email { get; set; }

    /// <summary>Trimmed, lower-case email; unique in the database (case-insensitive sign-in).</summary>
    public string? EmailNormalized { get; set; }

    /// <summary><see cref="Roles.Player"/>, <see cref="Roles.Admin"/> or <see cref="Roles.Guest"/>; carried in the access token.</summary>
    public string Role { get; set; } = Roles.Player;

    /// <summary>Failed sign-ins since the last success; five in a row locks the account for 15 minutes.</summary>
    public int FailedLoginCount { get; set; }
    public DateTimeOffset? LockedUntil { get; set; }
    public DateTimeOffset? LastLoginAt { get; set; }

    public DateTimeOffset? TermsAcceptedAt { get; set; }
    public DateOnly? LastDailyClaim { get; set; }
    public int DailyStreak { get; set; }

    /// <summary>When the account proved it owns <see cref="Email"/> (a code from the verification email). Null = not verified yet.</summary>
    public DateTimeOffset? EmailVerifiedAt { get; set; }

    /// <summary>Feature-update (marketing) emails. Players opt out from their profile or any update's unsubscribe link.</summary>
    public bool EmailFeatureUpdates { get; set; } = true;

    /// <summary>Suspension by an admin (Moderation/ModerationService): from when, until when (null = indefinitely), why and by whom.</summary>
    public DateTimeOffset? SuspendedAt { get; set; }
    public DateTimeOffset? SuspendedUntil { get; set; }
    public string? SuspensionReason { get; set; }
    public string? SuspendedBy { get; set; }

    /// <summary>Fraud score (Moderation/FraudService): points for suspicious acts, halving every week from <see cref="FraudUpdatedAt"/>.</summary>
    public double FraudScore { get; set; }
    public DateTimeOffset? FraudUpdatedAt { get; set; }

    /// <summary>The score crossed the check line: the next sign-in must answer the secret question (or reset the password by email).</summary>
    public bool IdentityCheckRequired { get; set; }
    public int IdentityCheckFailures { get; set; }

    /// <summary>A question only the owner can answer, and the answer's hash (normalized: case, spaces and punctuation don't matter).</summary>
    public string? SecretQuestion { get; set; }
    public string? SecretAnswerHash { get; set; }

    public bool EmailVerified => EmailVerifiedAt is not null;

    /// <summary>Suspended right now (a suspension with an end date lifts by itself when it passes).</summary>
    public bool IsSuspendedAt(DateTimeOffset now) => SuspendedAt is not null && (SuspendedUntil is null || SuspendedUntil > now);

    public bool IsAdmin => Role == Roles.Admin && !IsBot;

    /// <summary>A guest: plays without an account (no email, username or password) until they sign up. See Auth/GuestPolicy.cs.</summary>
    public bool IsGuest => Role == Roles.Guest && !IsBot;
}

public static class Roles
{
    public const string Player = "player";
    public const string Admin = "admin";

    /// <summary>Plays on one device without an account; removed after <c>Auth:GuestRetentionDays</c> of inactivity unless they sign up.</summary>
    public const string Guest = "guest";

    /// <summary>Roles an admin can assign (guests become players by signing up, never by a role change).</summary>
    public static bool IsValid(string? role) => role is Player or Admin;

    /// <summary>The role carried in the access token and shown to the account owner.</summary>
    public static string Of(Player p) => p.IsAdmin ? Admin : p.IsGuest ? Guest : Player;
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

    /// <summary>The host's speed: the table plays at it.</summary>
    public AfterRound1.Api.Game.GameSpeed Speed { get; set; } = AfterRound1.Api.Game.GameSpeed.Normal;

    /// <summary>When each seated person's room screen last asked for the room (it does every two seconds while it is open).</summary>
    public System.Collections.Concurrent.ConcurrentDictionary<string, DateTimeOffset> SeenAt { get; } = new();

    /// <summary>People invited to this room and what they said (the room shows it): player id → the invite.</summary>
    public System.Collections.Concurrent.ConcurrentDictionary<string, RoomInvite> Invites { get; } = new();
}

/// <summary>An invite to a room. <see cref="Status"/>: Pending, Accepted (they joined) or Declined.</summary>
public sealed record RoomInvite(string PlayerId, string DisplayName, string AvatarId, string InvitedBy, string Status, DateTimeOffset At);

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

    /// <summary>The challenger's speed; the match plays at the slower of theirs and the acceptor's.</summary>
    public AfterRound1.Api.Game.GameSpeed Speed { get; init; } = AfterRound1.Api.Game.GameSpeed.Normal;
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
    /// <summary>A playable persona or bot personality, with art and optional powers.</summary>
    Character,
    /// <summary>An uploaded sound effect or music track that replaces a synthesized one.</summary>
    Sound,
}

public enum ItemTier
{
    Common,
    Rare,
    Epic,
    Legendary,
    Mythic,
}

/// <summary>A power a character or skin grants, and how many times it can be used per match.</summary>
public sealed record PowerGrant(PowerKind Kind, int UsesPerMatch);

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
    bool DefaultOwned)
{
    /// <summary>Main art (card, avatar or hand image) or audio file URL. Uploaded files live under /uploads.</summary>
    public string? AssetUrl { get; init; }

    /// <summary>Extra art: for hands the duel sprites (guardTwo, guardOne, slapSide) and fingers-0..5; for characters a portrait.</summary>
    public IReadOnlyDictionary<string, string> Assets { get; init; } = new Dictionary<string, string>();

    public ItemTier Tier { get; init; } = ItemTier.Common;

    /// <summary>Hands only: slap strength (1.00–1.60).</summary>
    public decimal Power { get; init; } = 1m;

    /// <summary>Hands only: slap resistance (1.00–1.60).</summary>
    public decimal Guard { get; init; } = 1m;

    /// <summary>Diabolical items carry powers that bend the rules (casual rooms only).</summary>
    public IReadOnlyList<PowerGrant> Powers { get; init; } = Array.Empty<PowerGrant>();

    public bool Diabolical => Powers.Count > 0;

    /// <summary>Characters only: can be dealt as a computer opponent, at this difficulty.</summary>
    public BotDifficulty? BotDifficulty { get; init; }

    /// <summary>Sounds only: the game event it plays on (for example "slap.hit", "music.match").</summary>
    public string? SoundEvent { get; init; }

    public string? Region { get; init; }

    /// <summary>
    /// Characters only: a Story Mode character (god, herald, elder). Never sold, never dealt as a random bot or listed as a bot to play;
    /// gods join a player's inventory when the player beats them in Story Mode.
    /// </summary>
    public bool StoryOnly { get; init; }

    /// <summary>
    /// Never sold: earned by a feat instead (for example <c>daily-streak-7</c>, the 7-day daily-reward streak, see Economy/StreakRewards.cs).
    /// The shop shows it locked with how to earn it until the player owns it.
    /// </summary>
    public string? Unlock { get; init; }

    /// <summary>
    /// Characters only: the personality an admin set in the dashboard (title, frame, lines, perks, theme). Null means the default written in
    /// code (Economy/CharacterKits.cs).
    /// </summary>
    public AfterRound1.Api.Economy.CharacterKit? Kit { get; init; }

    public bool Enabled { get; init; } = true;
    public int SortOrder { get; init; }
    public DateTimeOffset UpdatedAt { get; init; }
}

/// <summary>A file an admin uploaded (image or audio), served from /uploads/{FileName}.</summary>
public sealed record UploadedAsset(string Id, string FileName, string OriginalName, string ContentType, long Bytes, string Kind, string Sha256, string UploadedBy, DateTimeOffset UploadedAt)
{
    public string Url => $"/uploads/{FileName}";
}

public enum UsernameClass
{
    /// <summary>Never available (admin, support, brand words).</summary>
    System,
    /// <summary>Words that resonate with the game; premium, sold for coins.</summary>
    Game,
    /// <summary>Names of well-known people; premium.</summary>
    Celebrity,
}

/// <summary>A reserved username. Players cannot register it; premium ones can be bought when <see cref="ForSale"/>.</summary>
public sealed record ReservedUsername(string Name, UsernameClass Class, long PriceGameCoins, bool ForSale, string? OwnerPlayerId = null, DateTimeOffset? SoldAt = null);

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
    /// <summary>Money arrived but did not match the order (underpaid, wrong currency, short amount): not fulfilled, needs a human.</summary>
    NeedsReview,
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

    // ---- Bachs state (all optional; filled by webhooks and reconciliation) ----
    public DateTimeOffset? ExpiresAt { get; set; }
    /// <summary>Checkout session status as last seen (<c>open</c>, <c>completed</c>, <c>expired</c>, <c>cancelled</c>).</summary>
    public string? CheckoutStatus { get; set; }
    /// <summary><c>payment_status</c> from checkout.completed or GET checkout-session.</summary>
    public string? PaymentStatus { get; set; }
    /// <summary>Uppercase collection state from the last collection.* webhook (SUCCEEDED, ACCEPTED, OVERPAID, UNDERPAID, FAILED, EXPIRED).</summary>
    public string? ProviderStatus { get; set; }
    public string? AmountReceived { get; set; }
    public DateTimeOffset? LastReconciledAt { get; set; }

    /// <summary>Set when something about this order needs a human (amount mismatch, refund shortfall, dispute). See <see cref="ReviewReason"/>.</summary>
    public bool Flagged { get; set; }
    public string? ReviewReason { get; set; }

    public long CoinsGranted { get; set; }
    public long CoinsReversed { get; set; }
    /// <summary>Coins that could not be clawed back on a refund or lost dispute because the player had already spent them (recorded debt).</summary>
    public long CoinsDebt { get; set; }

    public string? RefundId { get; set; }
    public string? RefundReference { get; set; }
    /// <summary><c>processing</c>, <c>paid</c> or <c>failed</c>.</summary>
    public string? RefundStatus { get; set; }
    public string? RefundReason { get; set; }
    public DateTimeOffset? RefundRequestedAt { get; set; }
    public DateTimeOffset? RefundedAt { get; set; }
    public int RefundAttempts { get; set; }

    public string? DisputeId { get; set; }
    public string? DisputeStatus { get; set; }
    public bool CoinsFrozen { get; set; }
    /// <summary>Coins moved out of the player's balance (ledger debit <c>dispute_freeze</c>) while a dispute is open; credited back if it is won.</summary>
    public long CoinsFrozenAmount { get; set; }
    public OrderStatus? StatusBeforeDispute { get; set; }

    public void Flag(string reason)
    {
        Flagged = true;
        ReviewReason = string.IsNullOrEmpty(ReviewReason) || ReviewReason == reason ? reason : $"{ReviewReason}; {reason}";
    }
}

/// <summary>One row per Bachs event id (deliveries are at-least-once). <see cref="Deliveries"/> counts repeats.</summary>
public sealed record ProcessedWebhook(string EventId, string Type, DateTimeOffset ProcessedAt, string Outcome, string? OrderId = null, DateTimeOffset? EventCreatedAt = null, int Deliveries = 1);

public sealed record AdminAuditEntry(DateTimeOffset At, string Actor, string Action, string Target, string? Detail);
