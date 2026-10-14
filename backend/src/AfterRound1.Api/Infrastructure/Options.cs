namespace AfterRound1.Api.Infrastructure;

public sealed class AuthOptions
{
    public const string Section = "Auth";
    public const string DevSecret = "dev-only-change-me-after-round-1-secret-key-32chars!";

    /// <summary>HS256 signing key (at least 32 characters). Also read from <c>AUTH_SECRET</c>. Production refuses to start with the dev value.</summary>
    public string Secret { get; set; } = DevSecret;
    public string Issuer { get; set; } = "after-round-1";
    public string Audience { get; set; } = "after-round-1-players";

    /// <summary>
    /// OAuth client ids whose Google ID tokens are accepted (web, then Android). Also read from <c>GOOGLE_CLIENT_IDS</c> (comma-separated).
    /// The first one is the web client the site's Google button uses. Empty = Google sign-in is off.
    /// </summary>
    public List<string> GoogleClientIds { get; set; } = [];

    /// <summary>Lifetime of the access JWT.</summary>
    public int AccessTokenMinutes { get; set; } = 30;

    /// <summary>Lifetime of a refresh token (each refresh rotates it and starts a new lifetime).</summary>
    public int RefreshTokenDays { get; set; } = 30;

    /// <summary>
    /// Sign-in / sign-up / refresh / guest attempts per client address per minute. Generous on purpose: Nigerian mobile carriers put many
    /// players behind one carrier-grade NAT address. IPv6 clients are grouped by their /64 (one household or phone). Brute force against a
    /// single account is stopped by <see cref="LoginPermitPerMinutePerAccount"/> and the progressive sign-in backoff
    /// (<c>Accounts:LoginBackoff</c>) instead.
    /// </summary>
    public int PermitPerMinute { get; set; } = 120;

    /// <summary>Sign-in attempts per account (email) per minute, from any address, on top of the progressive backoff (Accounts:LoginBackoff).</summary>
    public int LoginPermitPerMinutePerAccount { get; set; } = 10;

    /// <summary>Guests not seen for this many days are deleted with everything they earned (GuestSweeper). They keep it all by signing up.</summary>
    public int GuestRetentionDays { get; set; } = 30;

    /// <summary>How often the guest sweeper runs.</summary>
    public int GuestSweepMinutes { get; set; } = 60;
}

/// <summary>
/// Admins sign in like everyone else (email + password); the <c>admin</c> role is stored on the account and carried in the JWT.
/// <c>ADMIN_EMAIL</c> + <c>ADMIN_PASSWORD</c> create (or promote) a bootstrap admin at startup; <c>ADMIN_EMAILS</c> (comma-separated)
/// are promoted when they sign up (and at startup if they already have an account).
/// </summary>
public sealed class AdminOptions
{
    public const string Section = "Admin";

    public string? Email { get; set; }
    public string? Password { get; set; }

    /// <summary>Username for the bootstrap admin when it is created (system names are allowed here and only here).</summary>
    public string Username { get; set; } = "admin";

    public List<string> Emails { get; set; } = new();

    public bool IsAdminEmail(string normalizedEmail) =>
        Emails.Any(e => string.Equals(e.Trim(), normalizedEmail, StringComparison.OrdinalIgnoreCase))
        || (Email is { Length: > 0 } boot && string.Equals(boot.Trim(), normalizedEmail, StringComparison.OrdinalIgnoreCase));
}

/// <summary>Request limits outside sign-in (section "RateLimits").</summary>
public sealed class RateLimitOptions
{
    public const string Section = "RateLimits";

    /// <summary>API requests per player (or per address when signed out) per minute.</summary>
    public int PerMinute { get; set; } = 600;

    /// <summary>Challenges, rooms, matches, friend requests, invites and queue joins per player per minute.</summary>
    public int CreatePerMinute { get; set; } = 30;

    /// <summary>Lagos Life sign-ins per client address per minute (mobile networks share addresses widely).</summary>
    public int VatarSignInPerMinute { get; set; } = 3000;

    /// <summary>Real-time hub calls per connection per second (picks, drops, presses, bids, watches).</summary>
    public int HubCallsPerSecond { get; set; } = 15;
}

public sealed class GameOptions
{
    public const string Section = "Game";
    public int LobbyCountdownSeconds { get; set; } = 4;
    /// <summary>How long the reveal stays on the table before the next drop (fractions allowed).</summary>
    public double RevealSeconds { get; set; } = 1.5;

    /// <summary>
    /// When nobody hits the total, everyone keeps their number and the table drops again straight away (back to finger selection),
    /// instead of starting a new round with a new number pick. Story levels keep the classic flow.
    /// </summary>
    public bool RedropOnMiss { get; set; } = true;
    public int ReconnectGraceSeconds { get; set; } = 30;

    /// <summary>How long a started match waits for everybody to open the table before no-shows are taken off it.</summary>
    public int LobbyJoinWaitSeconds { get; set; } = 40;
    public int StarterGameCoins { get; set; } = 300;
    public int MatchmakingBotSuggestSeconds { get; set; } = 8;
    public int RoomExpiryMinutes { get; set; } = 60;
    public int ChallengeExpiryMinutes { get; set; } = 10;
    /// <summary>Slap duel pacing: hands rise and wind up, then the gauge is live for 4 s; the result animation, then a short gap.</summary>
    public int DuelIntroMs { get; set; } = 1200;
    public int DuelResolveMs { get; set; } = 1800;
    public int DuelGapMs { get; set; } = 700;
    /// <summary>Set for deterministic test runs; null uses a random seed per match.</summary>
    public int? FixedSeed { get; set; }

    /// <summary>
    /// A finished match stays in memory this long (result screen, rematch, late refreshes), then it is dropped; its durable record
    /// (<c>/matches/{id}/record</c>, admin replay) stays in PostgreSQL.
    /// </summary>
    public int FinishedMatchRetentionMinutes { get; set; } = 10;

    /// <summary>Matches the ticker advances at once (deadlines, bot turns, rewards). 0 = one per CPU core.</summary>
    public int TickParallelism { get; set; }
}

/// <summary>Who's around: the player directory and the live presence feed (lobby hub topic "presence").</summary>
public sealed class PresenceOptions
{
    public const string Section = "Presence";

    /// <summary>Presence changes are coalesced and pushed to watchers at most this often, as one "PresenceBatch".</summary>
    public int BroadcastIntervalMs { get; set; } = 1000;

    /// <summary>At most this many changed players per batch (the most recent changes); the online count is always exact.</summary>
    public int MaxBatchRows { get; set; } = 20;

    /// <summary>The directory is computed from a snapshot of every player rebuilt at most this often (0 = on every request).</summary>
    public int DirectoryCacheMs { get; set; } = 2000;
}

/// <summary>Live leaderboard pushes (lobby hub topics "leaderboard:{scope}" and "clanboard").</summary>
public sealed class LeaderboardOptions
{
    public const string Section = "Leaderboard";

    /// <summary>After matches end, the boards being watched are pushed at most this often, and only when they changed.</summary>
    public int PushIntervalMs { get; set; } = 2000;
}

/// <summary>SignalR settings for many long-lived connections (section "SignalR").</summary>
public sealed class RealtimeOptions
{
    public const string Section = "SignalR";

    /// <summary>
    /// Fan hub messages out through Redis so clients connected to other API instances get them. Off by default: the game runs on one
    /// instance (live matches, rooms and presence are in-process), where the backplane only adds a Redis round trip to every message.
    /// </summary>
    public bool RedisBackplane { get; set; }

    /// <summary>Server pings idle connections this often (the browser client expects one within 30 s).</summary>
    public int KeepAliveSeconds { get; set; } = 15;

    /// <summary>A connection that has sent nothing (not even a ping) for this long is closed (the browser client pings every 15 s).</summary>
    public int ClientTimeoutSeconds { get; set; } = 30;

    /// <summary>Largest message a client may send (game actions are tiny).</summary>
    public int MaximumReceiveMessageSizeKb { get; set; } = 32;

    /// <summary>Hub calls a single connection may have in flight at once.</summary>
    public int MaximumParallelInvocationsPerClient { get; set; } = 1;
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

    /// <summary>
    /// Whether the daily chest pays Game Coins (the 7-day track). Off: the check-in still keeps the streak and unlocks the streak character,
    /// but pays no coins (too many free coins otherwise).
    /// </summary>
    public bool DailyChestCoins { get; set; }

    /// <summary>Daily caps on what matches against the computer pay (0 = no cap): bots can't be farmed by script for coins or rank.</summary>
    public int ComputerDailyGameCoins { get; set; } = 300;
    public int ComputerDailyRoundPoints { get; set; } = 1500;

    /// <summary>
    /// Daily caps on the prizes for beating the computer (win and place prizes, 0 = no cap), apart from the extras' caps above: still worth
    /// playing every day, but no endless scripted wins against an easy bot.
    /// </summary>
    public int ComputerDailyPrizeGameCoins { get; set; } = 500;
    public int ComputerDailyPrizeRoundPoints { get; set; } = 2000;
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
    public const string DevWebhookSecret = "dev-webhook-secret";
    public const string SandboxBaseUrl = "https://sandbox-api.bachs.io";
    public const string LiveBaseUrl = "https://api.bachs.io";

    /// <summary>Optional. When empty the base URL is inferred from the key prefix (<c>sk_live_</c> = production, anything else = sandbox).</summary>
    public string? BaseUrl { get; set; }

    /// <summary>Secret key (<c>sk_sandbox_...</c> or <c>sk_live_...</c>). Also read from the plain <c>BACHS_API_KEY</c> env var. Never logged.</summary>
    public string ApiKey
    {
        get => _apiKey;
        set => _apiKey = value?.Trim() ?? "";
    }

    private string _apiKey = "";

    /// <summary>Current webhook signing secret. Also read from <c>BACHS_WEBHOOK_SECRET</c>.</summary>
    public string WebhookSecret { get; set; } = DevWebhookSecret;

    /// <summary>Previous signing secret, accepted during a rotation window. Also read from <c>BACHS_WEBHOOK_SECRET_PREVIOUS</c>.</summary>
    public string? WebhookSecretPrevious { get; set; }

    /// <summary>Null (default) = automatic: fake when no API key is configured, real client when one is. Set explicitly to force a mode.</summary>
    public bool? UseFake { get; set; }

    public string SuccessUrl { get; set; } = "http://localhost:3000/checkout/return";
    public string CancelUrl { get; set; } = "http://localhost:3000/checkout/cancel";
    public string Currency { get; set; } = "NGN";

    /// <summary>Optional comma-separated corridor list, e.g. <c>NGN_CARD,NGN_BANK_TRANSFER</c>. Empty = every corridor the account is enabled for.</summary>
    public string? PaymentMethodTypes { get; set; }

    /// <summary>Optional <c>customer_creation</c> value (<c>if_required</c> or <c>always</c>). Empty = Bachs default.</summary>
    public string? CustomerCreation { get; set; }

    public int CheckoutExpiresInMinutes { get; set; } = 60;
    public int WebhookToleranceSeconds { get; set; } = 300;
    public int RequestTimeoutSeconds { get; set; } = 20;

    /// <summary>Total attempts for a request that fails with a 5xx, 429 or timeout (same Idempotency-Key on every attempt).</summary>
    public int MaxAttempts { get; set; } = 3;
    public int RetryBaseDelayMilliseconds { get; set; } = 400;

    /// <summary>Background reconciler period. 0 disables it. Only runs with the real client.</summary>
    public int ReconcileIntervalSeconds { get; set; } = 120;

    /// <summary>Minimum gap between two GET checkout-session calls for the same order (return-page polling is throttled to this).</summary>
    public int ReconcileMinGapSeconds { get; set; } = 5;

    public bool IsFake => UseFake ?? string.IsNullOrWhiteSpace(ApiKey);

    /// <summary>
    /// Lets the fake client (and its /dev/bachs/simulate helper) run outside Development, for a staging copy. Never in production: with
    /// it, anyone can mark their own order as paid.
    /// </summary>
    public bool AllowFakeOutsideDevelopment { get; set; }

    /// <summary>Set at startup: Development, or <see cref="AllowFakeOutsideDevelopment"/>. Fake payments and the default webhook secret
    /// are only honoured when this is true.</summary>
    public bool FakeAllowed { get; set; }
    public bool IsLiveKey => ApiKey.StartsWith("sk_live_", StringComparison.Ordinal);
    public bool IsSandboxKey => ApiKey.StartsWith("sk_sandbox_", StringComparison.Ordinal);

    /// <summary>Human-readable mode for logs and /health. Never contains the key.</summary>
    public string Mode => IsFake ? "fake" : IsLiveKey ? "live" : "sandbox";

    public string ResolvedBaseUrl => ResolveBaseUrl(ApiKey, BaseUrl);

    public static string ResolveBaseUrl(string? apiKey, string? explicitBaseUrl)
    {
        if (!string.IsNullOrWhiteSpace(explicitBaseUrl))
        {
            return explicitBaseUrl.Trim().TrimEnd('/');
        }

        return apiKey is not null && apiKey.StartsWith("sk_live_", StringComparison.Ordinal) ? LiveBaseUrl : SandboxBaseUrl;
    }

    /// <summary>Every secret a webhook may be signed with: the current one first, then the previous one during a rotation.</summary>
    public IReadOnlyList<string> WebhookSecrets() =>
        new[] { WebhookSecret, WebhookSecretPrevious }.Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s!.Trim())
            // The development secret is public (it's in the repo): outside Development a webhook signed with it is forged.
            .Where(s => FakeAllowed || s != DevWebhookSecret).Distinct().ToList();

    public string[]? PaymentMethodTypeList()
    {
        var list = (PaymentMethodTypes ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(t => t.ToUpperInvariant()).Distinct().ToArray();
        return list.Length == 0 ? null : list;
    }

    /// <summary>Configuration errors that must stop the API from starting. Empty when the configuration is usable.</summary>
    public IReadOnlyList<string> StartupErrors()
    {
        var errors = new List<string>();
        var key = ApiKey.Trim();
        if (UseFake == false && key.Length == 0)
        {
            errors.Add("Bachs:UseFake is false but no Bachs API key is configured (set BACHS_API_KEY or Bachs__ApiKey).");
        }

        if (key.Length > 0 && !IsLiveKey && !IsSandboxKey)
        {
            errors.Add("The Bachs API key must start with sk_sandbox_ or sk_live_.");
        }

        if (IsLiveKey && (string.IsNullOrWhiteSpace(WebhookSecret) || WebhookSecret.Trim() == DevWebhookSecret))
        {
            errors.Add("A live Bachs key is configured with the default development webhook secret. Set BACHS_WEBHOOK_SECRET (or Bachs__WebhookSecret) to the endpoint's signing secret.");
        }

        if (!IsFake && string.IsNullOrWhiteSpace(WebhookSecret))
        {
            errors.Add("No Bachs webhook secret is configured.");
        }

        if (!string.IsNullOrWhiteSpace(BaseUrl) && key.Length > 0)
        {
            var host = Uri.TryCreate(BaseUrl, UriKind.Absolute, out var u) ? u.Host : "";
            if (IsLiveKey && host.Contains("sandbox", StringComparison.OrdinalIgnoreCase))
            {
                errors.Add("A live Bachs key is configured against a sandbox base URL. Remove Bachs__BaseUrl to infer it from the key.");
            }
            else if (IsSandboxKey && host.Equals("api.bachs.io", StringComparison.OrdinalIgnoreCase))
            {
                errors.Add("A sandbox Bachs key is configured against the production base URL. Remove Bachs__BaseUrl to infer it from the key.");
            }
        }

        if (CheckoutExpiresInMinutes is < 1 or > 1440)
        {
            errors.Add("Bachs:CheckoutExpiresInMinutes must be between 1 and 1440.");
        }

        return errors;
    }
}

/// <summary>Runtime feature flags; admin can flip them without a deploy (kill switches).</summary>
public sealed class FeatureFlags
{
    public volatile bool AuctionEnabled = true;
    public volatile bool BotsEnabled = true;
    public volatile bool OneVsOneEnabled = true;
    public volatile bool PaymentsEnabled = true;
    /// <summary>Diabolical powers (characters and skins). Off stops every power in every room.</summary>
    public volatile bool PowersEnabled = true;
    /// <summary>End-of-match slap duels. Off skips the duel everywhere (no coins move).</summary>
    public volatile bool SlapDuelEnabled = true;

    public object Snapshot() => new { auctionEnabled = AuctionEnabled, botsEnabled = BotsEnabled, oneVsOneEnabled = OneVsOneEnabled, paymentsEnabled = PaymentsEnabled, powersEnabled = PowersEnabled, slapDuelEnabled = SlapDuelEnabled };
}

/// <summary>Story Mode (docs/story-mode.md). Level tuning lives in the script and the admin overrides; these are the global knobs.</summary>
public sealed class StoryOptions
{
    public const string Section = "Story";

    /// <summary>Default phase timers for story matches (a level can override them).</summary>
    public int TargetSeconds { get; set; } = 15;
    public int FingerSeconds { get; set; } = 10;

    /// <summary>
    /// Multiplies the minds' lock and finger delays (MindBrain.LockDelayMs / FingerDelayMs). 1 in production; test hosts lower it so
    /// whole levels run in seconds. The minds' choices are unchanged.
    /// </summary>
    public double MindDelayScale { get; set; } = 1.0;

    /// <summary>How much of the stored finger history a mind starts a match with (OpponentHistory.CarryForward weight).</summary>
    public double HistoryCarryWeight { get; set; } = 0.5;
}
