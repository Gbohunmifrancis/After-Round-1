namespace AfterRound1.Api.Infrastructure;

public sealed class AuthOptions
{
    public const string Section = "Auth";
    public string Secret { get; set; } = "dev-only-change-me-after-round-1-secret-key-32chars!";
    public string Issuer { get; set; } = "after-round-1";
    public string Audience { get; set; } = "after-round-1-players";
    public int TokenDays { get; set; } = 30;
}

public sealed class AdminOptions
{
    public const string Section = "Admin";
    public string ApiKey { get; set; } = "dev-admin-key";
}

public sealed class GameOptions
{
    public const string Section = "Game";
    public int LobbyCountdownSeconds { get; set; } = 4;
    public int RevealSeconds { get; set; } = 7;
    public int ReconnectGraceSeconds { get; set; } = 30;
    public int StarterGameCoins { get; set; } = 300;
    public int MatchmakingBotSuggestSeconds { get; set; } = 8;
    public int RoomExpiryMinutes { get; set; } = 60;
    public int ChallengeExpiryMinutes { get; set; } = 10;
    /// <summary>Set for deterministic test runs; null uses a random seed per match.</summary>
    public int? FixedSeed { get; set; }
}

public sealed class RewardOptions
{
    public const string Section = "Rewards";
    public int MatchEntryRoundPoints { get; set; } = 10;
    public int RoundHitRoundPoints { get; set; } = 50;
    public int MatchWinRoundPoints { get; set; } = 100;
    public int StreakBonusRoundPoints { get; set; } = 75;
    public int StreakLength { get; set; } = 3;
    public int MatchEntryGameCoins { get; set; } = 5;
    public int RoundHitGameCoins { get; set; } = 10;
    public int MatchWinGameCoins { get; set; } = 50;
    public string EconomyVersion { get; set; } = "economy-v1";
}

public sealed class AuctionOptions
{
    public const string Section = "Auction";
    public long BasePrice { get; set; } = 10;
    public long MinIncrement { get; set; } = 10;
    public long MaxOpeningPrice { get; set; } = 200;
    public long PerRoundSpendCap { get; set; } = 500;
    public string FormulaVersion { get; set; } = "pricing-v1";
}

public sealed class BachsOptions
{
    public const string Section = "Bachs";
    public string BaseUrl { get; set; } = "https://sandbox-api.bachs.io";
    public string ApiKey { get; set; } = "";
    public string WebhookSecret { get; set; } = "dev-webhook-secret";
    /// <summary>When true (default in Development) checkout sessions are simulated locally and never hit Bachs.</summary>
    public bool UseFake { get; set; } = true;
    public string SuccessUrl { get; set; } = "http://localhost:3000/checkout/return";
    public string CancelUrl { get; set; } = "http://localhost:3000/checkout/cancel";
    public string Currency { get; set; } = "NGN";
    public int WebhookToleranceSeconds { get; set; } = 300;
}

/// <summary>Runtime feature flags; admin can flip them without a deploy (kill switches).</summary>
public sealed class FeatureFlags
{
    public volatile bool AuctionEnabled = true;
    public volatile bool BotsEnabled = true;
    public volatile bool OneVsOneEnabled = true;
    public volatile bool PaymentsEnabled = true;

    public object Snapshot() => new { auctionEnabled = AuctionEnabled, botsEnabled = BotsEnabled, oneVsOneEnabled = OneVsOneEnabled, paymentsEnabled = PaymentsEnabled };
}
