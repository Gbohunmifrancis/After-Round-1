using System.Text.RegularExpressions;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Content;

public sealed record PowerGrantInput(string Kind, int? UsesPerMatch);

/// <summary>Admin create/update of any catalogue item: hands, characters, sounds, outfits, rooms, chants and coin packs.</summary>
public sealed record CatalogItemInput(
    string? Id,
    string Category,
    string Name,
    string? Description,
    long? PriceGameCoins,
    string? PriceMoney,
    long? GrantsGameCoins,
    string? Theme,
    bool? DefaultOwned,
    string? AssetUrl,
    Dictionary<string, string>? Assets,
    string? Tier,
    decimal? Power,
    decimal? Guard,
    List<PowerGrantInput>? Powers,
    string? BotDifficulty,
    string? SoundEvent,
    string? Region,
    bool? Enabled,
    int? SortOrder,
    bool? StoryOnly = null,
    CharacterKitInput? Kit = null,
    bool? ResetKit = null);

/// <summary>A character's personality as edited in the dashboard; every field is required when a kit is sent.</summary>
public sealed record CharacterKitInput(string? Title, string? Frame, string? Entrance, List<string>? Taunts, string? Victory, List<PerkInput>? Perks, string? Theme);

public sealed record PerkInput(string Kind, int Value);

public sealed record PowerView(string Kind, string Name, string Description, int UsesPerMatch);

public sealed record CatalogItemView(
    string Id, string Category, string Name, string Description, long PriceGameCoins, string? PriceMoney, string? MoneyCurrency, long GrantsGameCoins,
    string Theme, bool DefaultOwned, string? AssetUrl, IReadOnlyDictionary<string, string> Assets, string Tier, decimal Power, decimal Guard,
    IReadOnlyList<PowerView> Powers, bool Diabolical, string? BotDifficulty, string? SoundEvent, string? Region, bool Enabled, int SortOrder, DateTimeOffset UpdatedAt,
    bool StoryOnly = false, int? NeedleMs = null, string? NeedleSpeed = null, string? Unlock = null, CharacterKitView? Kit = null, bool KitEdited = false);

/// <summary>
/// Everything an admin can manage at runtime: hands, characters (and the bots that play as them), sounds, other
/// cosmetics, powers and uploaded art. Also resolves which diabolical powers a player brings into a match.
/// </summary>
public sealed partial class ContentService
{
    private readonly InMemoryStore _store;
    private readonly ISystemClock _clock;
    private readonly Db _db;
    private readonly PlayerRepository _players;

    public ContentService(InMemoryStore store, ISystemClock clock, Db db, PlayerRepository players)
    {
        _store = store;
        _clock = clock;
        _db = db;
        _players = players;
    }

    /// <summary>
    /// Startup (after the catalog is loaded): every bot character is a player from the start, so it shows in the directory and on the
    /// leaderboard. Bot players are stored with stable ids (<c>bot_{characterId}</c>) and survive restarts with their records.
    /// </summary>
    public void EnsureBots()
    {
        foreach (var c in Items(CatalogCategory.Character).Where(c => c.BotDifficulty is not null))
        {
            var bot = EnsureBot(c, c.BotDifficulty!.Value);
            // New art or a new name for the character since the bot was created: its bot follows.
            if (bot.DisplayName != c.Name || bot.AvatarId != (c.AssetUrl ?? bot.AvatarId))
            {
                SyncBotsFor(c);
            }
        }
    }

    /// <summary>
    /// The persistent bot player of a story character (gods and heralds), created once with the stable id <c>bot_{characterId}</c> so it
    /// keeps its record and rank. The character itself stays out of the random bot pool (<see cref="CatalogItem.StoryOnly"/>).
    /// </summary>
    public Player EnsureStoryBot(CatalogItem character, BotDifficulty displayDifficulty) => EnsureBot(character, displayDifficulty);

    /// <summary>Story characters that have a bot player.</summary>
    public bool IsStoryBot(Player p) => p.IsBot && p.CharacterId is { } c && _store.Catalog.TryGetValue(c, out var item) && item.StoryOnly;

    public static string BotIdFor(string characterId) => $"bot_{characterId}";

    /// <summary>Writes a catalog item, then updates the cache.</summary>
    private void Save(CatalogItem item, bool isNew)
    {
        _db.Tx(ctx =>
        {
            if (isNew)
            {
                ctx.Catalog.Add(item);
            }
            else
            {
                ctx.Catalog.Update(item);
            }
        });
        _store.Catalog[item.Id] = item;
    }

    [GeneratedRegex("^[a-z0-9][a-z0-9-]{1,63}$")]
    private static partial Regex IdPattern();

    public static CatalogItemView View(CatalogItem i) => new(
        i.Id, i.Category.ToString(), i.Name, i.Description, i.PriceGameCoins, i.PriceMoney, i.MoneyCurrency, i.GrantsGameCoins, i.Theme, i.DefaultOwned,
        i.AssetUrl, i.Assets, i.Tier.ToString(), i.Power, i.Guard,
        i.Powers.Select(p => new PowerView(p.Kind.ToString(), Rules.Powers.DisplayName(p.Kind), Rules.Powers.Description(p.Kind), p.UsesPerMatch)).ToList(),
        i.Diabolical, i.BotDifficulty?.ToString(), i.SoundEvent, i.Region, i.Enabled, i.SortOrder, i.UpdatedAt, i.StoryOnly,
        i.Category == CatalogCategory.HandSkin ? NeedleMs(i) : null,
        i.Category == CatalogCategory.HandSkin ? HandNeedle.Label(NeedleMs(i)) : null, i.Unlock,
        i.Category == CatalogCategory.Character ? CharacterKits.View(i) : null, i.Kit is not null);

    public IReadOnlyList<CatalogItem> Items(CatalogCategory? category = null, bool includeDisabled = false) =>
        _store.Catalog.Values
            .Where(i => (category is null || i.Category == category) && (includeDisabled || i.Enabled))
            .OrderBy(i => i.Category).ThenBy(i => i.SortOrder).ThenBy(i => i.PriceGameCoins).ThenBy(i => i.Name)
            .ToList();

    public CatalogItem Require(string id) => _store.Catalog.GetValueOrDefault(id) ?? throw ApiException.NotFound("Item");

    public static IReadOnlyList<PowerView> AllPowers() =>
        Enum.GetValues<PowerKind>().Where(k => k != PowerKind.None)
            .Select(k => new PowerView(k.ToString(), Rules.Powers.DisplayName(k), Rules.Powers.Description(k), Rules.Powers.DefaultUses(k))).ToList();

    public CatalogItem Upsert(CatalogItemInput input, string actor)
    {
        if (!Enum.TryParse<CatalogCategory>(input.Category, true, out var category))
        {
            throw new ApiException("INVALID_CATEGORY", $"Category must be one of {string.Join(", ", Enum.GetNames<CatalogCategory>())}.");
        }

        var name = (input.Name ?? string.Empty).Trim();
        if (name.Length is < 2 or > 48)
        {
            throw new ApiException("INVALID_NAME", "Names are 2–48 characters.");
        }

        var id = string.IsNullOrWhiteSpace(input.Id) ? $"{Prefix(category)}-{Slug(name)}" : input.Id.Trim().ToLowerInvariant();
        if (!IdPattern().IsMatch(id))
        {
            throw new ApiException("INVALID_ID", "Ids are lower-case letters, numbers and dashes.");
        }

        _store.Catalog.TryGetValue(id, out var existing);
        if (existing is not null && existing.Category != category)
        {
            throw new ApiException("CATEGORY_MISMATCH", $"{id} is a {existing.Category}; categories cannot be changed.", 409);
        }

        var price = input.PriceGameCoins ?? existing?.PriceGameCoins ?? 0;
        if (price is < 0 or > 10_000_000)
        {
            throw new ApiException("INVALID_PRICE", "Price must be between 0 and 10,000,000 coins.");
        }

        var tier = existing?.Tier ?? ItemTier.Common;
        if (input.Tier is not null && !Enum.TryParse(input.Tier, true, out tier))
        {
            throw new ApiException("INVALID_TIER", $"Tier must be one of {string.Join(", ", Enum.GetNames<ItemTier>())}.");
        }

        var power = input.Power ?? existing?.Power ?? 1m;
        var guard = input.Guard ?? existing?.Guard ?? 1m;
        if (category == CatalogCategory.HandSkin && (power is < 1m or > 1.6m || guard is < 1m or > 1.6m))
        {
            throw new ApiException("INVALID_STATS", "Power and Guard must stay between 1.00 and 1.60 (BUILD.md §5).");
        }

        var powers = existing?.Powers ?? Array.Empty<PowerGrant>();
        if (input.Powers is not null)
        {
            if (category is not (CatalogCategory.HandSkin or CatalogCategory.Character))
            {
                throw new ApiException("POWERS_NOT_ALLOWED", "Only hands and characters can carry powers.");
            }

            powers = input.Powers.Select(p =>
            {
                if (!Enum.TryParse<PowerKind>(p.Kind, true, out var kind) || kind == PowerKind.None)
                {
                    throw new ApiException("INVALID_POWER", $"Unknown power {p.Kind}.");
                }

                var uses = p.UsesPerMatch ?? Rules.Powers.DefaultUses(kind);
                if (uses is < 1 or > 9)
                {
                    throw new ApiException("INVALID_POWER_USES", "Powers can be used 1–9 times per match.");
                }

                return new PowerGrant(kind, uses);
            }).DistinctBy(p => p.Kind).ToList();
        }

        var bot = existing?.BotDifficulty;
        if (input.BotDifficulty is not null)
        {
            if (category != CatalogCategory.Character)
            {
                throw new ApiException("BOT_NOT_ALLOWED", "Only characters can be computer opponents.");
            }

            bot = input.BotDifficulty is "" or "none" ? null
                : Enum.TryParse<BotDifficulty>(input.BotDifficulty, true, out var d) ? d
                : throw new ApiException("INVALID_DIFFICULTY", "Difficulty is Chill, Sharp or Oga.");
        }

        var soundEvent = input.SoundEvent ?? existing?.SoundEvent;
        if (category == CatalogCategory.Sound)
        {
            if (soundEvent is null || CatalogSeed.SoundEvents.All(e => e.Event != soundEvent))
            {
                throw new ApiException("INVALID_SOUND_EVENT", $"Pick one of: {string.Join(", ", CatalogSeed.SoundEvents.Select(e => e.Event))}.");
            }
        }

        var asset = input.AssetUrl ?? existing?.AssetUrl;
        var assets = input.Assets ?? existing?.Assets.ToDictionary(kv => kv.Key, kv => kv.Value) ?? new Dictionary<string, string>();
        foreach (var url in assets.Values.Append(asset ?? "/assets/x"))
        {
            CheckLocalUrl(url);
        }

        string? money = existing?.PriceMoney;
        string? moneyCurrency = existing?.MoneyCurrency;
        long grants = input.GrantsGameCoins ?? existing?.GrantsGameCoins ?? 0;
        if (category == CatalogCategory.CoinPack)
        {
            money = input.PriceMoney ?? money ?? throw new ApiException("PRICE_REQUIRED", "Coin packs need a money price (for example \"1500.00\").");
            if (!decimal.TryParse(money, System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var m) || m <= 0)
            {
                throw new ApiException("INVALID_PRICE", "Money prices look like \"1500.00\".");
            }

            money = m.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);
            moneyCurrency ??= "NGN";
            if (grants <= 0)
            {
                throw new ApiException("INVALID_GRANT", "Coin packs must grant coins.");
            }
        }

        var item = new CatalogItem(id, category, name, (input.Description ?? existing?.Description ?? string.Empty).Trim(), price, money, moneyCurrency, grants,
            input.Theme ?? existing?.Theme ?? "lagos-night", input.DefaultOwned ?? existing?.DefaultOwned ?? false)
        {
            AssetUrl = asset,
            Assets = assets,
            Tier = tier,
            Power = power,
            Guard = guard,
            Powers = powers,
            BotDifficulty = bot,
            SoundEvent = category == CatalogCategory.Sound ? soundEvent : null,
            Region = input.Region ?? existing?.Region,
            StoryOnly = category == CatalogCategory.Character && (input.StoryOnly ?? existing?.StoryOnly ?? false),
            // How a not-for-sale item is earned is set by the game (the seed), never by an edit.
            Unlock = existing?.Unlock,
            Kit = category != CatalogCategory.Character ? null
                : input.ResetKit == true ? null
                : input.Kit is not null ? BuildKit(input.Kit)
                : existing?.Kit,
            Enabled = input.Enabled ?? existing?.Enabled ?? true,
            SortOrder = input.SortOrder ?? existing?.SortOrder ?? 0,
            UpdatedAt = _clock.UtcNow,
        };

        if (category == CatalogCategory.Sound && item.Enabled)
        {
            // One active upload per sound event.
            foreach (var other in _store.Catalog.Values.Where(i => i.Category == CatalogCategory.Sound && i.SoundEvent == item.SoundEvent && i.Id != id && i.Enabled))
            {
                Save(other with { Enabled = false, UpdatedAt = _clock.UtcNow }, isNew: false);
            }
        }

        Save(item, existing is null);
        SyncBotsFor(item);
        SyncPicturesFor(item);
        if (item is { Category: CatalogCategory.Character, BotDifficulty: { } level, Enabled: true })
        {
            EnsureBot(item, level);
        }
        Audit(actor, existing is null ? "catalog.create" : "catalog.update", id, $"{category} {name}");
        return item;
    }

    public CatalogItem SetEnabled(string id, bool enabled, string actor)
    {
        var item = Require(id);
        if (!enabled && item.DefaultOwned)
        {
            throw new ApiException("DEFAULT_ITEM", "Starter items cannot be disabled.", 409);
        }

        var next = item with { Enabled = enabled, UpdatedAt = _clock.UtcNow };
        Save(next, isNew: false);
        Audit(actor, enabled ? "catalog.enable" : "catalog.disable", id, null);
        return next;
    }

    /// <summary>Checks an edited character personality: known frame and perks, sensible lengths, a local theme file.</summary>
    private static Economy.CharacterKit BuildKit(CharacterKitInput k)
    {
        static string Text(string? s, string field, int max) =>
            string.IsNullOrWhiteSpace(s) ? throw new ApiException("INVALID_KIT", $"The character needs a {field}.")
            : s.Trim().Length > max ? throw new ApiException("INVALID_KIT", $"The {field} can be at most {max} characters.")
            : s.Trim();

        var title = Text(k.Title, "title", 40);
        var frame = (k.Frame ?? "").Trim().ToLowerInvariant();
        if (!Economy.CharacterKits.Frames.Contains(frame))
        {
            throw new ApiException("INVALID_KIT", $"Frame must be one of {string.Join(", ", Economy.CharacterKits.Frames)}.");
        }

        var taunts = (k.Taunts ?? []).Where(t => !string.IsNullOrWhiteSpace(t)).Select(t => Text(t, "taunt", 100)).ToList();
        if (taunts.Count is < 1 or > 8)
        {
            throw new ApiException("INVALID_KIT", "Give the character 1 to 8 taunts.");
        }

        var perks = new List<Economy.PerkGrant>();
        foreach (var p in k.Perks ?? [])
        {
            if (!Enum.TryParse<Economy.PerkKind>(p.Kind, true, out var kind))
            {
                throw new ApiException("INVALID_KIT", $"Unknown perk {p.Kind}.");
            }

            if (p.Value == 0)
            {
                continue;
            }

            var max = Economy.CharacterKits.MaxPerk(kind);
            if (p.Value < 0 || p.Value > max)
            {
                throw new ApiException("INVALID_KIT", $"{Economy.CharacterKits.Name(kind)} can be 0 to {max}.");
            }

            perks.Add(new Economy.PerkGrant(kind, p.Value));
        }

        var theme = string.IsNullOrWhiteSpace(k.Theme) ? null : k.Theme.Trim();
        if (theme is not null)
        {
            CheckLocalUrl(theme);
        }

        return new Economy.CharacterKit(title, frame, Text(k.Entrance, "entrance line", 140), taunts, Text(k.Victory, "victory line", 140),
            perks.DistinctBy(p => p.Kind).ToList(), theme);
    }

    /// <summary>
    /// Players using a character's picture as their own follow the character's art: a re-art reaches every one of them (Content/AvatarService
    /// sets <see cref="Player.AvatarCharacterId"/> when they choose it).
    /// </summary>
    private void SyncPicturesFor(CatalogItem item)
    {
        if (item.Category != CatalogCategory.Character || AvatarService.ArtOf(item) is not { } art)
        {
            return;
        }

        foreach (var p in _store.Players.Values.Where(p => p.AvatarCharacterId == item.Id && p.AvatarId != art).ToList())
        {
            _players.Update(p, x => x.AvatarId = art);
        }
    }

    /// <summary>Bots play as characters: renaming or re-arting a character renames its bot everywhere, leaderboard included.</summary>
    private void SyncBotsFor(CatalogItem item)
    {
        if (item.Category != CatalogCategory.Character || !_store.BotIdByCharacter.TryGetValue(item.Id, out var botId) || !_store.Players.TryGetValue(botId, out var bot))
        {
            return;
        }

        _players.Update(bot, b =>
        {
            b.DisplayName = item.Name;
            b.AvatarId = item.AssetUrl ?? b.AvatarId;
            b.Tagline = item.Description;
            if (item.BotDifficulty is { } d)
            {
                b.BotDifficulty = d;
            }
        });
    }

    /// <summary>The bot player for a character (created once, so its record and rank persist).</summary>
    public Player BotFor(BotDifficulty difficulty, int seatIndex, ISet<string>? exclude = null)
    {
        // Story characters (gods, heralds) only ever play in Story Mode.
        // A random bot of that difficulty (any bot when none is left), never one already at the table: always handing out the same
        // first bot kept a few bots playing (and climbing the leaderboard) while the rest never moved.
        var candidates = Items(CatalogCategory.Character).Where(c => c.BotDifficulty is not null && !c.StoryOnly && (exclude is null || !exclude.Contains(c.Id))).ToList();
        var level = candidates.Where(c => c.BotDifficulty == difficulty).ToList();
        var pool = level.Count > 0 ? level : candidates;
        var pick = pool.Count > 0 ? pool[Random.Shared.Next(pool.Count)] : null;
        if (pick is null)
        {
            // No bot characters configured: a nameless house bot.
            pick = new CatalogItem("char-house-bot", CatalogCategory.Character, "House Bot", "", 0, null, null, 0, "lagos-night", false) { AssetUrl = "/assets/avatars/avatar-bot.webp", BotDifficulty = difficulty };
        }

        return EnsureBot(pick, difficulty);
    }

    /// <summary>Every bot that plays outside Story Mode (one player per bot character), created on first use.</summary>
    public IReadOnlyList<Player> AllBots() =>
        Items(CatalogCategory.Character).Where(c => c.BotDifficulty is not null && !c.StoryOnly).Select(c => EnsureBot(c, c.BotDifficulty!.Value)).ToList();

    private Player EnsureBot(CatalogItem pick, BotDifficulty difficulty)
    {
        if (_store.BotIdByCharacter.TryGetValue(pick.Id, out var known) && _store.Players.TryGetValue(known, out var cached))
        {
            return cached;
        }

        lock (_store.BotIdByCharacter)
        {
            if (_store.BotIdByCharacter.TryGetValue(pick.Id, out known) && _store.Players.TryGetValue(known, out cached))
            {
                return cached;
            }

            var bot = new Player
            {
                Id = BotIdFor(pick.Id),
                DisplayName = pick.Name,
                AvatarId = pick.AssetUrl ?? "avatar-bot",
                IsBot = true,
                CharacterId = pick.Id,
                BotDifficulty = pick.BotDifficulty ?? difficulty,
                EquippedHandSkin = HandForBot(pick.BotDifficulty ?? difficulty, pick.Id),
                EquippedCharacter = pick.Id,
                CreatedAt = _clock.UtcNow,
                LastSeenAt = _clock.UtcNow,
                Tagline = pick.Description,
            };
            try
            {
                _players.Insert(bot);
            }
            catch (Exception ex) when (Db.IsUniqueViolation(ex))
            {
                // Another instance created it first: load theirs.
                var stored = _db.Read(ctx => ctx.Players.AsNoTracking().First(p => p.Id == bot.Id));
                _store.IndexPlayer(stored);
                return stored;
            }

            return bot;
        }
    }

    private string HandForBot(BotDifficulty difficulty, string seed)
    {
        var tier = difficulty switch { BotDifficulty.Chill => ItemTier.Common, BotDifficulty.Sharp => ItemTier.Rare, _ => ItemTier.Epic };
        var hands = Items(CatalogCategory.HandSkin).Where(h => h.Tier == tier).OrderBy(h => h.Id).ToList();
        return hands.Count == 0 ? "hand-classic" : hands[Math.Abs(seed.GetHashCode(StringComparison.Ordinal)) % hands.Count].Id;
    }

    /// <summary>Powers a player brings into a match: from their equipped character and hand (bots from their character and hand).</summary>
    public IReadOnlyList<PowerGrant> PowersFor(Player p)
    {
        var grants = new List<PowerGrant>();
        foreach (var id in new[] { p.EquippedCharacter ?? p.CharacterId, p.EquippedHandSkin })
        {
            if (id is not null && _store.Catalog.TryGetValue(id, out var item) && item.Enabled)
            {
                grants.AddRange(item.Powers);
            }
        }

        return grants.GroupBy(g => g.Kind).Select(g => new PowerGrant(g.Key, g.Max(x => x.UsesPerMatch))).ToList();
    }

    public (decimal Power, decimal Guard) HandStats(string handSkinId) =>
        _store.Catalog.TryGetValue(handSkinId, out var h) && h.Category == CatalogCategory.HandSkin ? (h.Power, h.Guard) : (1m, 1m);

    /// <summary>The slap-duel needle speed of a hand: cheaper hands sweep faster (Rules.HandNeedle).</summary>
    public static int NeedleMs(CatalogItem hand) => HandNeedle.PeriodMs(hand.PriceGameCoins, hand.Diabolical, DuelTuning);

    public int HandNeedleMs(string handSkinId) =>
        _store.Catalog.TryGetValue(handSkinId, out var h) && h.Category == CatalogCategory.HandSkin ? NeedleMs(h) : HandNeedle.PeriodMs(0, false, DuelTuning);

    private static readonly DuelConfig DuelTuning = new();

    /// <summary>Uploaded sounds that replace the built-in ones, keyed by game event.</summary>
    public IReadOnlyDictionary<string, string> SoundOverrides() =>
        Items(CatalogCategory.Sound).Where(s => s.SoundEvent is not null && s.AssetUrl is not null).GroupBy(s => s.SoundEvent!).ToDictionary(g => g.Key, g => g.First().AssetUrl!);

    public void Audit(string actor, string action, string target, string? detail) =>
        _db.Tx(ctx => ctx.AdminAudit.Add(new AdminAuditEntry(_clock.UtcNow, actor, action, target, detail is { Length: > 2000 } d ? d[..2000] : detail)));

    public IReadOnlyList<AdminAuditEntry> AuditLog(int take) =>
        _db.Read(ctx => ctx.AdminAudit.AsNoTracking().OrderByDescending(a => EF.Property<long>(a, "Id")).Take(Math.Clamp(take, 1, 2000)).ToList());

    private static void CheckLocalUrl(string url)
    {
        if (!(url.StartsWith("/assets/", StringComparison.Ordinal) || url.StartsWith("/uploads/", StringComparison.Ordinal)) || url.Contains("..", StringComparison.Ordinal))
        {
            throw new ApiException("INVALID_ASSET_URL", "Art and sounds must be uploaded files (/uploads/...) or built-in assets (/assets/...).");
        }
    }

    private static string Prefix(CatalogCategory c) => c switch
    {
        CatalogCategory.HandSkin => "hand",
        CatalogCategory.Character => "char",
        CatalogCategory.Sound => "sound",
        CatalogCategory.Outfit => "outfit",
        CatalogCategory.RoomTheme => "room",
        CatalogCategory.ChantPack => "chant",
        _ => "coins",
    };

    private static string Slug(string name)
    {
        var s = Regex.Replace(name.ToLowerInvariant(), "[^a-z0-9]+", "-").Trim('-');
        return s.Length > 40 ? s[..40] : s.Length < 2 ? "item" : s;
    }
}
