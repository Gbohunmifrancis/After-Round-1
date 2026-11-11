using System.Text.Json;
using System.Text.Json.Serialization;
using AfterRound1.Api.Domain;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace AfterRound1.Api.Persistence;

/// <summary>
/// The relational system of record (PostgreSQL). Table and column names are snake_case; enums are stored as strings; structured values
/// (catalog art maps, powers, order metadata, match results) are jsonb. See docs/persistence.md for the schema and how to add an entity.
/// </summary>
public sealed class GameDbContext : DbContext
{
    public GameDbContext(DbContextOptions<GameDbContext> options) : base(options)
    {
    }

    public DbSet<Player> Players => Set<Player>();
    public DbSet<BalanceRow> Balances => Set<BalanceRow>();
    public DbSet<LedgerEntry> Ledger => Set<LedgerEntry>();
    public DbSet<CreditHold> Holds => Set<CreditHold>();
    public DbSet<CatalogItem> Catalog => Set<CatalogItem>();
    public DbSet<InventoryItem> Inventory => Set<InventoryItem>();
    public DbSet<UploadedAsset> Assets => Set<UploadedAsset>();
    public DbSet<ReservedUsernameRow> ReservedUsernames => Set<ReservedUsernameRow>();
    public DbSet<AdminAuditEntry> AdminAudit => Set<AdminAuditEntry>();
    public DbSet<PaymentOrder> Orders => Set<PaymentOrder>();
    public DbSet<ProcessedWebhook> ProcessedWebhooks => Set<ProcessedWebhook>();
    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();
    public DbSet<MatchRecord> Matches => Set<MatchRecord>();
    public DbSet<MatchParticipant> MatchParticipants => Set<MatchParticipant>();
    public DbSet<LeaderboardScore> LeaderboardScores => Set<LeaderboardScore>();
    public DbSet<AppSetting> Settings => Set<AppSetting>();
    public DbSet<StoryPlayer> StoryPlayers => Set<StoryPlayer>();
    public DbSet<StoryLevelProgress> StoryProgress => Set<StoryLevelProgress>();
    public DbSet<StoryLevelOverride> StoryOverrides => Set<StoryLevelOverride>();
    public DbSet<PlayerActivityDay> ActivityDays => Set<PlayerActivityDay>();
    public DbSet<AnalyticsPlayer> AnalyticsPlayers => Set<AnalyticsPlayer>();
    public DbSet<PlayerSession> Sessions => Set<PlayerSession>();
    public DbSet<OnlineSample> OnlineSamples => Set<OnlineSample>();
    public DbSet<PlayerPlatformDay> PlatformDays => Set<PlayerPlatformDay>();
    public DbSet<MatchPlatform> MatchPlatforms => Set<MatchPlatform>();
    public DbSet<GooglePlayPurchase> GooglePlayPurchases => Set<GooglePlayPurchase>();
    public DbSet<CoinReversalRow> CoinReversals => Set<CoinReversalRow>();
    public DbSet<VatarMatchRow> VatarMatches => Set<VatarMatchRow>();
    public DbSet<TournamentRow> Tournaments => Set<TournamentRow>();
    public DbSet<TournamentEntryRow> TournamentEntries => Set<TournamentEntryRow>();
    public DbSet<ItemGrant> ItemGrants => Set<ItemGrant>();
    public DbSet<PlayerNotice> Notices => Set<PlayerNotice>();

    // Account security, email and moderation (Persistence/AccountRows.cs).
    public DbSet<EmailOutboxRow> EmailOutbox => Set<EmailOutboxRow>();
    public DbSet<EmailTemplateRow> EmailTemplates => Set<EmailTemplateRow>();
    public DbSet<EmailCampaign> EmailCampaigns => Set<EmailCampaign>();
    public DbSet<OneTimeCode> OneTimeCodes => Set<OneTimeCode>();
    public DbSet<AuthThrottle> AuthThrottles => Set<AuthThrottle>();
    public DbSet<DeviceSighting> DeviceSightings => Set<DeviceSighting>();

    // Bans and friends (Persistence/SocialRows.cs).
    public DbSet<BanRow> Bans => Set<BanRow>();
    public DbSet<Friendship> Friendships => Set<Friendship>();
    public DbSet<PuzzleDayRow> PuzzleDays => Set<PuzzleDayRow>();

    // Lagos Life daily missions and weekly leagues (Persistence/LagosRows.cs).
    public DbSet<MissionDayRow> MissionDays => Set<MissionDayRow>();
    public DbSet<LeagueGroupRow> LeagueGroups => Set<LeagueGroupRow>();
    public DbSet<LeagueMemberRow> LeagueMembers => Set<LeagueMemberRow>();

    /// <summary>Players' notes to the developer (Social/FeedbackService).</summary>
    public DbSet<AfterRound1.Api.Social.FeedbackRow> Feedback => Set<AfterRound1.Api.Social.FeedbackRow>();

    /// <summary>Offline matches against the computer synced from the mobile app (Game/OfflineMatchService).</summary>
    public DbSet<AfterRound1.Api.Game.OfflineMatchRow> OfflineMatches => Set<AfterRound1.Api.Game.OfflineMatchRow>();

    /// <summary>Phones registered for push notifications (Social/PushService).</summary>
    public DbSet<AfterRound1.Api.Social.PushDeviceRow> PushDevices => Set<AfterRound1.Api.Social.PushDeviceRow>();

    /// <summary>Provider settings shared by the app and the design-time factory (dotnet ef).</summary>
    public static DbContextOptionsBuilder Configure(DbContextOptionsBuilder o, string connectionString) => o
        .UseNpgsql(connectionString, npgsql => npgsql.MigrationsHistoryTable("__ef_migrations_history"))
        .UseSnakeCaseNamingConvention()
        .UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking);

    /// <summary>Serializer for jsonb columns: camelCase, enums as strings.</summary>
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() },
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    /// <summary>OpponentHistory is stored as written by System.Text.Json defaults (PascalCase, as docs/story-mode-minds.md shows it).</summary>
    public static readonly JsonSerializerOptions HistoryJson = new();

    protected override void ConfigureConventions(ModelConfigurationBuilder c)
    {
        // Npgsql only writes UTC offsets to timestamptz; normalise anything parsed from a provider with another offset.
        c.Properties<DateTimeOffset>().HaveConversion<UtcConverter>();
        c.Properties<Currency>().HaveConversion<string>().HaveMaxLength(16);
        c.Properties<LedgerDirection>().HaveConversion<string>().HaveMaxLength(16);
        c.Properties<HoldStatus>().HaveConversion<string>().HaveMaxLength(16);
        c.Properties<CatalogCategory>().HaveConversion<string>().HaveMaxLength(24);
        c.Properties<ItemTier>().HaveConversion<string>().HaveMaxLength(16);
        c.Properties<BotDifficulty>().HaveConversion<string>().HaveMaxLength(16);
        c.Properties<UsernameClass>().HaveConversion<string>().HaveMaxLength(16);
        c.Properties<OrderStatus>().HaveConversion<string>().HaveMaxLength(24);
    }

    protected override void OnModelCreating(ModelBuilder m)
    {
        m.Entity<Player>(b =>
        {
            b.ToTable("players");
            b.HasKey(p => p.Id);
            b.Property(p => p.Id).HasMaxLength(64);
            b.Property(p => p.DisplayName).HasMaxLength(48);
            b.Property(p => p.Username).HasMaxLength(32);
            b.Property(p => p.UsernameSkeleton).HasMaxLength(32);
            b.Property(p => p.Email).HasMaxLength(254);
            b.Property(p => p.EmailNormalized).HasMaxLength(254);
            b.Property(p => p.Role).HasMaxLength(16);
            b.Property(p => p.AvatarId).HasMaxLength(256);
            b.Property(p => p.AvatarCharacterId).HasMaxLength(64);
            b.Property(p => p.CharacterId).HasMaxLength(64);
            b.Property(p => p.EquippedCharacter).HasMaxLength(64);
            b.Ignore(p => p.IsAdmin);
            b.Ignore(p => p.IsGuest);
            b.Ignore(p => p.EmailVerified);
            b.Property(p => p.SuspensionReason).HasMaxLength(500);
            b.Property(p => p.SuspendedBy).HasMaxLength(120);
            b.Property(p => p.SecretQuestion).HasMaxLength(160);
            b.Property(p => p.SecretAnswerHash).HasMaxLength(200);
            b.Property(p => p.GoogleSub).HasMaxLength(64);
            b.Property(p => p.VatarId).HasMaxLength(96);
            b.Property(p => p.PlaygamaId).HasMaxLength(96);
            b.Ignore(p => p.IsVatar);
            b.Ignore(p => p.IsPlaygama);
            // The guest sweeper looks for inactive guests.
            b.HasIndex(p => new { p.Role, p.LastSeenAt });
            b.HasIndex(p => p.Username).IsUnique();
            b.HasIndex(p => p.UsernameSkeleton).IsUnique();
            b.HasIndex(p => p.EmailNormalized).IsUnique();
            b.HasIndex(p => p.GoogleSub).IsUnique();
            b.HasIndex(p => p.VatarId).IsUnique();
            b.HasIndex(p => p.PlaygamaId).IsUnique();
            b.HasIndex(p => p.CharacterId).IsUnique().HasFilter("is_bot");
        });

        m.Entity<BalanceRow>(b =>
        {
            b.ToTable("balances", t =>
            {
                // Money safety at the database level: no balance can ever go negative, whatever the code does.
                t.HasCheckConstraint("ck_balances_non_negative", "round_points >= 0 AND game_coins_available >= 0 AND game_coins_held >= 0");
            });
            b.HasKey(x => x.PlayerId);
            b.Property(x => x.PlayerId).HasMaxLength(64);
        });

        m.Entity<LedgerEntry>(b =>
        {
            b.ToTable("ledger_entries", t => t.HasCheckConstraint("ck_ledger_entries_amount_positive", "amount > 0"));
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasMaxLength(64);
            b.Property(e => e.PlayerId).HasMaxLength(64);
            b.Property(e => e.IdempotencyKey).HasMaxLength(200);
            b.Property(e => e.ReasonCode).HasMaxLength(64);
            b.Property(e => e.ReferenceType).HasMaxLength(64);
            b.Property(e => e.ReferenceId).HasMaxLength(200);
            b.Property(e => e.Actor).HasMaxLength(120);
            b.Property(e => e.EconomyVersion).HasMaxLength(32);
            // Insertion order (timestamps can tie); used to list newest first.
            b.Property<long>("Seq").UseIdentityAlwaysColumn();
            b.HasIndex(e => e.IdempotencyKey).IsUnique();
            b.HasIndex(e => new { e.PlayerId, e.Timestamp });
            b.HasIndex(e => new { e.Currency, e.Direction, e.Timestamp });
            // Analytics: coin flows per day over a date range (every direction at once).
            b.HasIndex(e => e.Timestamp);
        });

        m.Entity<CreditHold>(b =>
        {
            b.ToTable("credit_holds", t => t.HasCheckConstraint("ck_credit_holds_amount_positive", "amount > 0"));
            b.HasKey(h => h.Id);
            b.Property(h => h.Id).HasMaxLength(64);
            b.Property(h => h.PlayerId).HasMaxLength(64);
            b.Property(h => h.ReferenceId).HasMaxLength(200);
            b.HasIndex(h => new { h.PlayerId, h.Status });
            b.HasIndex(h => h.Status);
        });

        m.Entity<CatalogItem>(b =>
        {
            b.ToTable("catalog_items");
            b.HasKey(i => i.Id);
            b.Property(i => i.Id).HasMaxLength(64);
            b.Property(i => i.Name).HasMaxLength(64);
            b.Property(i => i.PriceMoney).HasMaxLength(24);
            b.Property(i => i.MoneyCurrency).HasMaxLength(8);
            b.Property(i => i.Theme).HasMaxLength(48);
            b.Property(i => i.AssetUrl).HasMaxLength(512);
            b.Property(i => i.SoundEvent).HasMaxLength(48);
            b.Property(i => i.Region).HasMaxLength(96);
            b.Property(i => i.Unlock).HasMaxLength(32);
            b.Property(i => i.Power).HasPrecision(4, 2);
            b.Property(i => i.Guard).HasPrecision(4, 2);
            b.Property(i => i.Assets).HasColumnType("jsonb").HasConversion(JsonConverter<IReadOnlyDictionary<string, string>, Dictionary<string, string>>(), JsonComparer<IReadOnlyDictionary<string, string>>());
            b.Property(i => i.Powers).HasColumnType("jsonb").HasConversion(JsonConverter<IReadOnlyList<PowerGrant>, List<PowerGrant>>(), JsonComparer<IReadOnlyList<PowerGrant>>());
            b.Property(i => i.Kit).HasColumnType("jsonb").HasConversion(
                new ValueConverter<AfterRound1.Api.Economy.CharacterKit?, string?>(
                    v => v == null ? null : JsonSerializer.Serialize(v, Json),
                    v => v == null ? null : JsonSerializer.Deserialize<AfterRound1.Api.Economy.CharacterKit>(v, Json)),
                JsonComparer<AfterRound1.Api.Economy.CharacterKit?>());
            b.Ignore(i => i.Diabolical);
            b.HasIndex(i => i.Category);
        });

        m.Entity<InventoryItem>(b =>
        {
            b.ToTable("inventory_items");
            b.HasKey(i => new { i.PlayerId, i.ItemId });
            b.Property(i => i.PlayerId).HasMaxLength(64);
            b.Property(i => i.ItemId).HasMaxLength(64);
            b.Property(i => i.Source).HasMaxLength(32);
        });

        m.Entity<UploadedAsset>(b =>
        {
            b.ToTable("uploaded_assets");
            b.HasKey(a => a.Id);
            b.Property(a => a.Id).HasMaxLength(64);
            b.Property(a => a.FileName).HasMaxLength(128);
            b.Property(a => a.OriginalName).HasMaxLength(256);
            b.Property(a => a.ContentType).HasMaxLength(64);
            b.Property(a => a.Kind).HasMaxLength(16);
            b.Property(a => a.Sha256).HasMaxLength(64);
            b.Property(a => a.UploadedBy).HasMaxLength(120);
            b.Ignore(a => a.Url);
        });

        m.Entity<ReservedUsernameRow>(b =>
        {
            b.ToTable("reserved_usernames");
            b.HasKey(r => r.Key);
            b.Property(r => r.Key).HasMaxLength(32);
            b.Property(r => r.Name).HasMaxLength(32);
            b.Property(r => r.OwnerPlayerId).HasMaxLength(64);
        });

        m.Entity<AdminAuditEntry>(b =>
        {
            b.ToTable("admin_audit");
            b.Property<long>("Id").UseIdentityAlwaysColumn();
            b.HasKey("Id");
            b.Property(a => a.Actor).HasMaxLength(120);
            b.Property(a => a.Action).HasMaxLength(64);
            b.Property(a => a.Target).HasMaxLength(200);
            b.HasIndex(a => a.At);
        });

        m.Entity<PaymentOrder>(b =>
        {
            b.ToTable("payment_orders");
            b.HasKey(o => o.Id);
            b.Property(o => o.Id).HasMaxLength(64);
            b.Property(o => o.PlayerId).HasMaxLength(64);
            b.Property(o => o.ProductId).HasMaxLength(64);
            b.Property(o => o.IdempotencyKey).HasMaxLength(200);
            b.Property(o => o.Metadata).HasColumnType("jsonb").HasConversion(JsonConverter<Dictionary<string, string>, Dictionary<string, string>>(), JsonComparer<Dictionary<string, string>>());
            b.HasIndex(o => new { o.PlayerId, o.IdempotencyKey }).IsUnique();
            b.HasIndex(o => o.CheckoutId).IsUnique();
            b.HasIndex(o => o.ChargeId);
            b.HasIndex(o => o.RefundId);
            b.HasIndex(o => o.RefundReference);
            b.HasIndex(o => new { o.Status, o.CreatedAt });
            // Analytics: revenue and refunds per day.
            b.HasIndex(o => o.FulfilledAt);
            b.HasIndex(o => o.RefundedAt);
        });

        m.Entity<ProcessedWebhook>(b =>
        {
            b.ToTable("processed_webhooks");
            // The event id is the primary key: a delivery is processed at most once, across every API instance.
            b.HasKey(w => w.EventId);
            b.Property(w => w.EventId).HasMaxLength(128);
            b.Property(w => w.Type).HasMaxLength(64);
            b.Property(w => w.Outcome).HasMaxLength(64);
            b.Property(w => w.OrderId).HasMaxLength(64);
            b.HasIndex(w => new { w.OrderId, w.ProcessedAt });
            b.HasIndex(w => w.ProcessedAt);
        });

        m.Entity<RefreshToken>(b =>
        {
            b.ToTable("refresh_tokens");
            b.HasKey(t => t.Id);
            b.Property(t => t.Id).HasMaxLength(64);
            b.Property(t => t.PlayerId).HasMaxLength(64);
            b.Property(t => t.FamilyId).HasMaxLength(64);
            b.Property(t => t.TokenHash).HasMaxLength(64);
            b.Property(t => t.ReplacedById).HasMaxLength(64);
            b.Property(t => t.RevokedReason).HasMaxLength(64);
            b.Property(t => t.UserAgent).HasMaxLength(256);
            b.HasIndex(t => t.TokenHash).IsUnique();
            b.HasIndex(t => t.FamilyId);
            b.HasIndex(t => new { t.PlayerId, t.ExpiresAt });
        });

        m.Entity<MatchRecord>(b =>
        {
            b.ToTable("match_records");
            b.HasKey(r => r.Id);
            b.Property(r => r.Id).HasMaxLength(64);
            b.Property(r => r.RoomId).HasMaxLength(64);
            b.Property(r => r.RulesetId).HasMaxLength(64);
            b.Property(r => r.Mode).HasMaxLength(16);
            b.Property(r => r.GroupFormat).HasMaxLength(16);
            b.Property(r => r.Phase).HasMaxLength(16);
            b.Property(r => r.Outcome).HasMaxLength(16);
            b.Property(r => r.AbandonedBy).HasMaxLength(64);
            b.Property(r => r.PlayersJson).HasColumnName("players").HasColumnType("jsonb");
            b.Property(r => r.ResultJson).HasColumnName("result").HasColumnType("jsonb");
            b.Property(r => r.RoundsJson).HasColumnName("rounds").HasColumnType("jsonb");
            b.Property(r => r.DuelsJson).HasColumnName("duels").HasColumnType("jsonb");
            b.HasIndex(r => r.EndedAt);
        });

        m.Entity<MatchParticipant>(b =>
        {
            b.ToTable("match_participants");
            b.HasKey(p => new { p.MatchId, p.PlayerId });
            b.Property(p => p.MatchId).HasMaxLength(64);
            b.Property(p => p.PlayerId).HasMaxLength(64);
            b.Property(p => p.DisplayName).HasMaxLength(48);
            b.HasIndex(p => new { p.PlayerId, p.EndedAt });
            // Analytics: top players and per-day counts over a date range.
            b.HasIndex(p => p.EndedAt);
            b.HasOne<MatchRecord>().WithMany().HasForeignKey(p => p.MatchId).OnDelete(DeleteBehavior.Cascade);
        });

        m.Entity<LeaderboardScore>(b =>
        {
            b.ToTable("leaderboard_scores");
            b.HasKey(s => new { s.Board, s.Period, s.Member });
            b.Property(s => s.Board).HasMaxLength(32);
            b.Property(s => s.Period).HasMaxLength(48);
            b.Property(s => s.Member).HasMaxLength(64);
            b.HasIndex(s => new { s.Board, s.Period, s.Score });
        });

        m.Entity<AppSetting>(b =>
        {
            b.ToTable("app_settings");
            b.HasKey(s => s.Key);
            b.Property(s => s.Key).HasMaxLength(96);
        });

        // ---- Story Mode (docs/story-mode.md, docs/story-api.md) ----
        m.Entity<StoryPlayer>(b =>
        {
            b.ToTable("story_players");
            b.HasKey(x => x.PlayerId);
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.ClanId).HasMaxLength(32);
            b.Property(x => x.FingerHistory).HasColumnType("jsonb").HasConversion(
                new ValueConverter<OpponentHistory?, string?>(v => v == null ? null : JsonSerializer.Serialize(v, HistoryJson), v => v == null ? null : JsonSerializer.Deserialize<OpponentHistory>(v, HistoryJson)),
                new ValueComparer<OpponentHistory?>((a, b) => JsonSerializer.Serialize(a, HistoryJson) == JsonSerializer.Serialize(b, HistoryJson),
                    v => JsonSerializer.Serialize(v, HistoryJson).GetHashCode(StringComparison.Ordinal), v => v == null ? null : v.Clone()));
            b.HasIndex(x => x.ClanId);
        });

        m.Entity<StoryLevelProgress>(b =>
        {
            b.ToTable("story_level_progress");
            b.HasKey(x => new { x.PlayerId, x.LevelId });
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.LevelId).HasMaxLength(16);
            b.Property(x => x.FirstClearMatchId).HasMaxLength(64);
            b.Ignore(x => x.Cleared);
            b.HasIndex(x => x.LevelId);
        });

        m.Entity<StoryLevelOverride>(b =>
        {
            b.ToTable("story_level_overrides");
            b.HasKey(x => x.LevelId);
            b.Property(x => x.LevelId).HasMaxLength(16);
            b.Property(x => x.Mind).HasMaxLength(8);
            b.Property(x => x.Hints).HasMaxLength(16);
            b.Property(x => x.UpdatedBy).HasMaxLength(120);
            b.Property(x => x.Powers).HasColumnType("jsonb").HasConversion(
                new ValueConverter<List<StoryPowerSetting>?, string?>(v => v == null ? null : JsonSerializer.Serialize(v, Json), v => v == null ? null : JsonSerializer.Deserialize<List<StoryPowerSetting>>(v, Json)),
                new ValueComparer<List<StoryPowerSetting>?>((a, b) => JsonSerializer.Serialize(a, Json) == JsonSerializer.Serialize(b, Json),
                    v => JsonSerializer.Serialize(v, Json).GetHashCode(StringComparison.Ordinal), v => v == null ? null : v.ToList()));
            b.Ignore(x => x.IsEmpty);
        });

        MapAnalytics(m);

        AccountModel.Configure(m);
        SocialModel.Configure(m);
        LagosModel.Configure(m);
        m.Entity<CoinReversalRow>(b =>
        {
            b.ToTable("coin_reversals");
            b.HasKey(x => x.Key);
            b.Property(x => x.Key).HasMaxLength(200);
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.Source).HasMaxLength(32);
            b.Property(x => x.Reference).HasMaxLength(128);
            b.HasIndex(x => x.PlayerId);
        });
        m.Entity<TournamentRow>(b =>
        {
            b.ToTable("tournaments");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasMaxLength(64);
            b.Property(x => x.Name).HasMaxLength(80);
            b.Property(x => x.Status).HasMaxLength(16);
            b.Property(x => x.PrizeCharacterId).HasMaxLength(64);
            b.Property(x => x.CreatedBy).HasMaxLength(64);
            b.Property(x => x.CancelReason).HasMaxLength(300);
            b.HasIndex(x => x.Status);
            b.HasIndex(x => x.StartsAt);
        });

        m.Entity<TournamentEntryRow>(b =>
        {
            b.ToTable("tournament_entries");
            b.HasKey(x => new { x.TournamentId, x.PlayerId });
            b.Property(x => x.TournamentId).HasMaxLength(64);
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.HasIndex(x => x.PlayerId);
        });

        m.Entity<VatarMatchRow>(b =>
        {
            b.ToTable("vatar_matches");
            b.HasKey(x => x.VatarMatchId);
            b.Property(x => x.VatarMatchId).HasMaxLength(64);
            b.Property(x => x.Mode).HasMaxLength(8);
            b.Property(x => x.MatchId).HasMaxLength(64);
            b.Property(x => x.Nonce).HasMaxLength(256);
            b.Property(x => x.PlayersJson).HasColumnType("jsonb");
            b.Property(x => x.Status).HasMaxLength(16);
            b.Property(x => x.Winner).HasMaxLength(96);
            b.Property(x => x.LastError).HasMaxLength(500);
            b.HasIndex(x => x.Status);
            b.HasIndex(x => x.MatchId);
        });
    }

    /// <summary>jsonb conversion (and comparer) for a mutable value type, for mappings outside this file.</summary>
    public static (ValueConverter<T, string> Converter, ValueComparer<T> Comparer) JsonValueParts<T>() where T : new() =>
        (new(v => JsonSerializer.Serialize(v, Json), v => JsonSerializer.Deserialize<T>(v, Json) ?? new T()),
         new((a, b) => JsonSerializer.Serialize(a, Json) == JsonSerializer.Serialize(b, Json), v => JsonSerializer.Serialize(v, Json).GetHashCode(StringComparison.Ordinal), v => JsonSerializer.Deserialize<T>(JsonSerializer.Serialize(v, Json), Json)!));

    /// <summary>Analytics and admin-operations tables (Persistence/AnalyticsRows.cs, docs/analytics.md).</summary>
    private static void MapAnalytics(ModelBuilder m)
    {
        m.Entity<PlayerActivityDay>(b =>
        {
            b.ToTable("player_activity_days");
            // The natural key: one row per player per calendar day.
            b.HasKey(x => new { x.PlayerId, x.Day });
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.HasIndex(x => new { x.Day, x.PlayerId });
        });

        m.Entity<AnalyticsPlayer>(b =>
        {
            b.ToTable("analytics_players");
            b.HasKey(x => x.PlayerId);
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.HasIndex(x => x.CreatedAt);
            b.HasIndex(x => x.SignedUpAt);
        });

        m.Entity<PlayerSession>(b =>
        {
            b.ToTable("player_sessions");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasMaxLength(64);
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.HasIndex(x => x.StartedAt);
            b.HasIndex(x => new { x.PlayerId, x.StartedAt });
            b.HasIndex(x => x.EndedAt).HasFilter("ended_at IS NULL");
        });

        m.Entity<PlayerPlatformDay>(b =>
        {
            b.ToTable("player_platform_days");
            b.HasKey(x => new { x.PlayerId, x.Day, x.Platform });
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.Platform).HasMaxLength(16);
            b.HasIndex(x => new { x.Day, x.Platform });
        });

        m.Entity<GooglePlayPurchase>(b =>
        {
            b.ToTable("google_play_purchases");
            b.HasKey(x => x.TokenHash);
            b.Property(x => x.TokenHash).HasMaxLength(64);
            b.Property(x => x.OrderId).HasMaxLength(128);
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.ProductId).HasMaxLength(64);
            b.Property(x => x.Currency).HasMaxLength(3);
            b.Property(x => x.Amount).HasPrecision(14, 2);
            b.HasIndex(x => x.CreditedAt);
        });

        m.Entity<VatarPurchase>(b =>
        {
            b.ToTable("vatar_purchases");
            b.HasKey(x => x.PurchaseId);
            b.Property(x => x.PurchaseId).HasMaxLength(128);
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.VatarPlayerId).HasMaxLength(96);
            b.Property(x => x.ProductId).HasMaxLength(64);
            b.Property(x => x.Currency).HasMaxLength(3);
            b.Property(x => x.Mode).HasMaxLength(8);
            b.Property(x => x.Amount).HasPrecision(14, 2);
            b.HasIndex(x => x.CreditedAt);
            b.HasIndex(x => x.PlayerId);
        });

        m.Entity<MatchPlatform>(b =>
        {
            b.ToTable("match_platforms");
            b.HasKey(x => new { x.MatchId, x.PlayerId });
            b.Property(x => x.MatchId).HasMaxLength(64);
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.Platform).HasMaxLength(16);
            b.HasIndex(x => new { x.Day, x.Platform });
        });

        m.Entity<OnlineSample>(b =>
        {
            b.ToTable("online_samples");
            b.HasKey(x => x.At);
        });

        m.Entity<ItemGrant>(b =>
        {
            b.ToTable("item_grants");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).UseIdentityAlwaysColumn();
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.ItemId).HasMaxLength(64);
            b.Property(x => x.Action).HasMaxLength(16);
            b.Property(x => x.Source).HasMaxLength(16);
            b.Property(x => x.Reason).HasMaxLength(300);
            b.Property(x => x.Actor).HasMaxLength(120);
            b.Property(x => x.IdempotencyKey).HasMaxLength(200);
            b.HasIndex(x => x.IdempotencyKey).IsUnique();
            b.HasIndex(x => new { x.PlayerId, x.At });
        });

        m.Entity<PlayerNotice>(b =>
        {
            b.ToTable("player_notices");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasMaxLength(64);
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.Kind).HasMaxLength(32);
            b.Property(x => x.Title).HasMaxLength(160);
            b.Property(x => x.Body).HasMaxLength(500);
            b.Property(x => x.ItemId).HasMaxLength(64);
            // "What hasn't this player seen yet": the unseen ones only.
            b.HasIndex(x => new { x.PlayerId, x.CreatedAt }).HasFilter("seen_at IS NULL");
        });
    }

    private static ValueConverter<TModel, string> JsonConverter<TModel, TConcrete>() where TConcrete : TModel, new() =>
        new(v => JsonSerializer.Serialize(v, Json), v => (TModel)(object)(JsonSerializer.Deserialize<TConcrete>(v, Json) ?? new TConcrete())!);

    private static ValueComparer<T> JsonComparer<T>() =>
        new((a, b) => JsonSerializer.Serialize(a, Json) == JsonSerializer.Serialize(b, Json), v => JsonSerializer.Serialize(v, Json).GetHashCode(StringComparison.Ordinal), v => v);

    private sealed class UtcConverter : ValueConverter<DateTimeOffset, DateTimeOffset>
    {
        public UtcConverter() : base(v => v.ToUniversalTime(), v => v)
        {
        }
    }
}
