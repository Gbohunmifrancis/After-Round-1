using AfterRound1.Api.Auth;
using AfterRound1.Api.Content;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Leaderboards;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Storage;

namespace AfterRound1.Api.Persistence;

public sealed class DatabaseOptions
{
    public const string Section = "Database";

    /// <summary>Apply pending EF Core migrations at startup (set <c>Database__MigrateOnStartup=false</c> to run them out of band).</summary>
    public bool MigrateOnStartup { get; set; } = true;

    /// <summary>
    /// Npgsql connection pool size, used when the connection string does not set <c>Maximum Pool Size</c> itself. Keep it below
    /// PostgreSQL's <c>max_connections</c> (100 by default) minus what admin tools and migrations need. Database calls are synchronous
    /// (they run under player locks), so this is also the most threads that can be waiting on PostgreSQL at once.
    /// </summary>
    public int MaxPoolSize { get; set; } = 90;
}

/// <summary>
/// Runs once at startup, before the API serves anything: migrate, seed, load the caches from PostgreSQL, make sure every bot character
/// has its player, release credit holds whose matches died with the previous process, bootstrap admins, and rebuild missing leaderboards.
/// </summary>
public sealed class DataBootstrapper
{
    private const string ReservedSeedMarker = "seed:reserved-usernames:v1";
    private readonly IServiceProvider _services;
    private readonly ILogger<DataBootstrapper> _log;

    public DataBootstrapper(IServiceProvider services, ILogger<DataBootstrapper> log)
    {
        _services = services;
        _log = log;
    }

    public void Run(bool migrate)
    {
        var db = _services.GetRequiredService<Db>();
        var store = _services.GetRequiredService<InMemoryStore>();
        var clock = _services.GetRequiredService<ISystemClock>();
        var settings = _services.GetRequiredService<SettingsRepository>();

        using (var ctx = db.CreateContext())
        {
            if (migrate)
            {
                // Create the database and the history table first, so a first start doesn't log a failed history query.
                var creator = ctx.GetService<IRelationalDatabaseCreator>();
                if (!creator.Exists())
                {
                    creator.Create();
                }

                ctx.GetService<IHistoryRepository>().CreateIfNotExists();
                ctx.Database.Migrate();
                _log.LogInformation("Database schema is at migration {Migration}", ctx.Database.GetAppliedMigrations().LastOrDefault());
            }
            else if (ctx.Database.GetPendingMigrations().Any())
            {
                _log.LogWarning("Database:MigrateOnStartup is off and there are pending migrations. Apply them (dotnet ef database update) before serving traffic.");
            }
        }

        SeedCatalog(db, clock);
        ReviseCatalog(db, clock, settings);
        GrantCarriedAway(db, clock, settings);
        SeedReservedUsernames(db, settings);
        settings.LoadFlags(_services.GetRequiredService<FeatureFlags>());
        LoadCaches(db, store);

        _services.GetRequiredService<ContentService>().EnsureBots();
        _services.GetRequiredService<AfterRound1.Api.Story.StoryContentService>().EnsureStoryBots();
        ReleaseStaleHolds();
        _services.GetRequiredService<AccountService>().BootstrapAdmins();
        // Starter faces only, and character pictures only for players who own the character.
        _services.GetRequiredService<AvatarService>().Tidy();

        // Registers the player board's ledger source, then rebuilds any leaderboard set Redis is missing.
        _services.GetRequiredService<LeaderboardService>();
        _services.GetRequiredService<LeaderboardStore>().EnsureAllBuilt(new[] { LeaderboardStore.Players, AfterRound1.Api.Economy.LagosLifeEconomy.Board });
        _log.LogInformation("Loaded {Players} players ({Bots} bots), {Catalog} catalog items, {Orders} orders from PostgreSQL",
            store.Players.Count, store.Players.Values.Count(p => p.IsBot), store.Catalog.Count, store.Orders.Count);
    }

    /// <summary>Launch catalogue: inserts items that don't exist yet. Admin edits to existing items are never overwritten.</summary>
    private static void SeedCatalog(Db db, ISystemClock clock)
    {
        var existing = db.Read(ctx => ctx.Catalog.AsNoTracking().Select(i => i.Id).ToHashSet());
        // Story characters (gods, heralds, the elder) are catalog characters too (StoryOnly).
        var missing = CatalogSeed.Items.Concat(AfterRound1.Api.Story.StoryContentService.CatalogItems()).Where(i => !existing.Contains(i.Id)).Select(i => i with { UpdatedAt = clock.UtcNow }).ToList();
        if (missing.Count == 0)
        {
            return;
        }

        try
        {
            db.Tx(ctx => ctx.Catalog.AddRange(missing));
        }
        catch (Exception ex) when (Db.IsUniqueViolation(ex))
        {
            // Another instance seeded at the same time.
        }
    }

    private const string CharacterRevisionMarker = "seed:catalog:character-powers:v6";

    /// <summary>The items the current revision rewrites: every character's duel power, and the repriced characters and coin packs.</summary>
    private static readonly string[] Revised =
        ["char-the-conductor", "char-kechi", "char-tunde-rockz", "char-baba-byte", "char-madam-koi-koi", "char-mai-gadi", "coins-500", "coins-1200", "coins-3000",
         "room-lagos-night", "room-yard-game-day", "room-owambe-gold",
         // The pack hands got their full pose sets (tools/armory/extend_pack.py).
         "hand-carnival-flare", "hand-whisper-palm", "hand-solar-palm", "hand-mirror-palm", "hand-cocoa-clutch", "hand-iron-palm", "hand-anchor-palm",
         "hand-echo-palm", "hand-river-glass", "hand-echo-bronze", "hand-plateau-frost", "hand-thunderclap-palm", "hand-gold-thread-palm"];

    /// <summary>
    /// Once per revision: characters' powers moved out of the number round (The Conductor's Third Eye and Shapeshift became slap-duel
    /// powers), every character got a duel power, and characters and coin packs were repriced to line up with each other. The stored
    /// rows of the <see cref="Revised"/> items take the seed's name, description, powers and prices; everything else an admin edited is kept.
    /// </summary>
    private static void ReviseCatalog(Db db, ISystemClock clock, SettingsRepository settings)
    {
        if (settings.Get(CharacterRevisionMarker) is not null)
        {
            return;
        }

        var revised = CatalogSeed.Items.Where(i => Revised.Contains(i.Id)).ToDictionary(i => i.Id);
        db.Tx(ctx =>
        {
            foreach (var row in ctx.Catalog.AsTracking().Where(i => revised.Keys.Contains(i.Id)).ToList())
            {
                var seed = revised[row.Id];
                ctx.Entry(row).CurrentValues.SetValues(row with
                {
                    Name = seed.Name,
                    Powers = seed.Powers,
                    Description = seed.Description,
                    PriceGameCoins = seed.PriceGameCoins,
                    PriceMoney = seed.PriceMoney,
                    GrantsGameCoins = seed.GrantsGameCoins,
                    SortOrder = seed.SortOrder,
                    AssetUrl = seed.AssetUrl,
                    Assets = seed.Assets,
                    UpdatedAt = clock.UtcNow,
                });
            }

            ctx.SaveChanges();
        });
        settings.Set(CharacterRevisionMarker, DateTimeOffset.UtcNow.ToString("O"));
    }

    private const string CarriedAwayMarker = "seed:catalog:carried-away:v1";

    /// <summary>
    /// Once: the new Carried Away slap-duel power goes to Carnival Flare and Madam Koi-Koi. Only their powers and descriptions are
    /// rewritten from the seed; prices and anything else an admin edited are kept.
    /// </summary>
    private static void GrantCarriedAway(Db db, ISystemClock clock, SettingsRepository settings)
    {
        if (settings.Get(CarriedAwayMarker) is not null)
        {
            return;
        }

        string[] ids = ["hand-carnival-flare", "char-madam-koi-koi"];
        var seeds = CatalogSeed.Items.Where(i => ids.Contains(i.Id)).ToDictionary(i => i.Id);
        db.Tx(ctx =>
        {
            foreach (var row in ctx.Catalog.AsTracking().Where(i => ids.Contains(i.Id)).ToList())
            {
                ctx.Entry(row).CurrentValues.SetValues(row with { Powers = seeds[row.Id].Powers, Description = seeds[row.Id].Description, UpdatedAt = clock.UtcNow });
            }

            ctx.SaveChanges();
        });
        settings.Set(CarriedAwayMarker, DateTimeOffset.UtcNow.ToString("O"));
    }

    /// <summary>The built-in reserved names, written once (admins can release or reprice them afterwards).</summary>
    private static void SeedReservedUsernames(Db db, SettingsRepository settings)
    {
        if (settings.Get(ReservedSeedMarker) is not null)
        {
            return;
        }

        var existing = db.Read(ctx => ctx.ReservedUsernames.AsNoTracking().Select(r => r.Key).ToHashSet());
        var rows = UsernamePolicy.SeedEntries().DistinctBy(e => e.Key).Where(e => !existing.Contains(e.Key)).Select(e => ReservedUsernameRow.From(e.Key, e.Entry)).ToList();
        try
        {
            db.Tx(ctx => ctx.ReservedUsernames.AddRange(rows));
        }
        catch (Exception ex) when (Db.IsUniqueViolation(ex))
        {
        }

        settings.Set(ReservedSeedMarker, DateTimeOffset.UtcNow.ToString("O"));
    }

    private static void LoadCaches(Db db, InMemoryStore store)
    {
        using var ctx = db.CreateContext();
        foreach (var p in ctx.Players.AsNoTracking())
        {
            store.IndexPlayer(p);
        }

        foreach (var b in ctx.Balances.AsNoTracking())
        {
            store.Balances[b.PlayerId] = b.ToBalance();
        }

        foreach (var i in ctx.Catalog.AsNoTracking())
        {
            store.Catalog[i.Id] = i;
        }

        foreach (var i in ctx.Inventory.AsNoTracking())
        {
            store.Inventory[InMemoryStore.InventoryKey(i.PlayerId, i.ItemId)] = i;
        }

        foreach (var o in ctx.Orders.AsNoTracking())
        {
            store.Orders[o.Id] = o;
            if (o.CheckoutId is { } c)
            {
                store.OrderIdByCheckoutId[c] = o.Id;
            }
        }

        foreach (var r in ctx.ReservedUsernames.AsNoTracking())
        {
            store.ReservedUsernames[r.Key] = r.ToDomain();
        }
    }

    private void ReleaseStaleHolds() => _services.GetRequiredService<StaleHoldSweeper>().Sweep();
}
