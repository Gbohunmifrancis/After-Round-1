using AfterRound1.Api.Content;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Story;

/// <summary>A level as it plays now: the script's values with the admin's overrides applied.</summary>
public sealed record StoryLevelSettings(
    ScriptLevel Script,
    int Number,
    string ChapterId,
    int ChapterIndex,
    bool IsGod,
    string Mind,
    int ScoreTarget,
    int TargetSeconds,
    int FingerSeconds,
    HintLevel Hints,
    int Whispers,
    IReadOnlyList<StoryPowerSetting> Powers,
    bool Enabled)
{
    public string Id => Script.Id;
    public bool IsFinale => Script.IsFinale;

    public MindProfile Profile => MindProfiles.Get(Mind) ?? MindProfiles.ForLevel(Number);
}

/// <summary>Who the placeholders in dialogue resolve to.</summary>
public sealed record StoryReader(string PlayerName, ScriptClan? Clan);

/// <summary>
/// Story Mode content: the script (levels, dialogue, clans), the art paths and map nodes, story characters as catalog characters, the
/// admin's level overrides (PostgreSQL), and placeholder resolution ({player}, {clan}, {craft}).
/// </summary>
public sealed class StoryContentService
{
    public const string FinaleChapterId = "finale";
    public const int FinaleChapterIndex = 6;

    private readonly Db _db;
    private readonly InMemoryStore _store;
    private readonly ContentService _content;
    private readonly StoryOptions _options;

    public StoryContentService(Db db, InMemoryStore store, ContentService content, IOptions<StoryOptions> options)
    {
        _db = db;
        _store = store;
        _content = content;
        _options = options.Value;
    }

    public static StoryScriptData Script => StoryResources.Script;

    public static StoryArtData Art => StoryResources.Art;

    public static IReadOnlyList<ScriptLevel> Levels => Script.Levels;

    public static ScriptLevel? Level(string id) => Levels.FirstOrDefault(l => string.Equals(l.Id, id, StringComparison.OrdinalIgnoreCase));

    public static int NumberOf(ScriptLevel level) => Levels.ToList().IndexOf(level) + 1;

    /// <summary>
    /// Every story character: the script's gods and heralds plus the elder (who speaks in the dialogue and has art in the manifest but
    /// no entry in the script's character list).
    /// </summary>
    public static IReadOnlyList<ScriptCharacter> Characters { get; } = Script.Characters.Any(c => c.Id == "elder")
        ? Script.Characters
        : Script.Characters.Append(new ScriptCharacter("elder", "elder", "The Elder", "your clan's elder", null, "elder")).ToList();

    public static ScriptCharacter? Character(string id) => Characters.FirstOrDefault(c => c.Id == id);

    public static ScriptClan? Clan(string? id) => id is null ? null : Script.Clans.FirstOrDefault(c => c.Id == id);

    public static ScriptChapter? Chapter(string id) => Script.Chapters.FirstOrDefault(c => c.Id == id);

    public static int ChapterIndexOf(ScriptLevel level) => Chapter(level.Chapter)?.Index ?? FinaleChapterIndex;

    public static bool IsGodLevel(ScriptLevel level) => Character(level.Opponent)?.Kind == "god";

    /// <summary>The bot seats of a level: its opponent, or the gods of the Council.</summary>
    public static IReadOnlyList<string> OpponentCharacters(ScriptLevel level) => level.IsFinale ? level.Group! : new[] { level.Opponent };

    /// <summary>First clear: <c>40 + 20 × chapter</c> Game Coins, doubled for a god (docs/story-mode.md §6).</summary>
    public static long FirstClearCoins(ScriptLevel level) => (40 + 20 * ChapterIndexOf(level)) * (IsGodLevel(level) ? 2 : 1);

    /// <summary>The catalog hand a clan's saved-clan reward names (<c>rewardHand</c> is the hand's art key, e.g. "owambe-gold" → hand-gold-palm).</summary>
    public string? RewardHandId(ScriptClan clan)
    {
        if (_store.Catalog.ContainsKey($"hand-{clan.RewardHand}"))
        {
            return $"hand-{clan.RewardHand}";
        }

        return _store.Catalog.Values.FirstOrDefault(i => i.Category == CatalogCategory.HandSkin && (i.AssetUrl ?? "").Contains($"/armory/{clan.RewardHand}/", StringComparison.Ordinal))?.Id
               ?? $"hand-{clan.RewardHand}";
    }

    // ------------------------------------------------------------------ catalog characters

    /// <summary>
    /// Every story character (gods, heralds, the elder) as a catalog Character with <see cref="CatalogItem.StoryOnly"/>: the story art by
    /// default (admins replace it in the catalog editor), and for gods and heralds the powers of their level, so an unlocked god plays
    /// with its powers in casual rooms. Seeded once; admin edits are never overwritten.
    /// </summary>
    public static IReadOnlyList<CatalogItem> CatalogItems() => Characters.Select(c =>
    {
        var art = DefaultArt(c.Id);
        var level = Levels.FirstOrDefault(l => !l.IsFinale && l.Opponent == c.Id);
        var powers = (level?.Powers ?? Array.Empty<ScriptPower>())
            .Select(p => Enum.TryParse<PowerKind>(p.Kind, true, out var k) ? new PowerGrant(k, p.Uses) : null).OfType<PowerGrant>().ToList();
        return new CatalogItem(c.Id, CatalogCategory.Character, c.Name, Capitalize(c.Title), 0, null, null, 0, "story", false)
        {
            AssetUrl = art.Avatar,
            Assets = new Dictionary<string, string> { ["portrait"] = art.Portrait, ["avatar"] = art.Avatar },
            Tier = c.Kind == "god" ? ItemTier.Mythic : c.Kind == "herald" ? ItemTier.Legendary : ItemTier.Rare,
            Powers = powers,
            StoryOnly = true,
            Region = level is null ? null : Chapter(level.Chapter)?.Title,
            SortOrder = 900 + (level is null ? 99 : NumberOf(level)),
        };
    }).ToList();

    public static ArtCharacter DefaultArt(string characterId) =>
        Art.Characters.TryGetValue(characterId, out var a) ? a : new ArtCharacter($"/assets/story/portraits/{characterId}.webp", $"/assets/story/portraits/{characterId}-avatar.webp");

    /// <summary>The persistent bot player of every god and herald (stable id bot_{characterId}), so they rank with their records.</summary>
    public void EnsureStoryBots()
    {
        foreach (var c in Script.Characters.Where(c => c.Kind is "god" or "herald"))
        {
            if (_store.Catalog.TryGetValue(c.Id, out var item))
            {
                _content.EnsureStoryBot(item, DisplayDifficulty(c.Id));
            }
        }
    }

    public Player StoryBot(string characterId)
    {
        var item = _store.Catalog.GetValueOrDefault(characterId) ?? CatalogItems().First(i => i.Id == characterId);
        return _content.EnsureStoryBot(item, DisplayDifficulty(characterId));
    }

    /// <summary>Only for directory display (story bots are driven by minds, never by Chill/Sharp/Oga).</summary>
    private static BotDifficulty DisplayDifficulty(string characterId)
    {
        var level = Levels.FirstOrDefault(l => OpponentCharacters(l).Contains(characterId));
        var chapter = level is null ? FinaleChapterIndex : ChapterIndexOf(level);
        return chapter <= 1 ? BotDifficulty.Chill : chapter <= 3 ? BotDifficulty.Sharp : BotDifficulty.Oga;
    }

    public StoryCharacterView CharacterView(string characterId, ISet<string>? owned)
    {
        var c = Character(characterId) ?? new ScriptCharacter(characterId, "elder", characterId, "", null, characterId);
        var item = _store.Catalog.GetValueOrDefault(c.Id);
        var art = DefaultArt(c.Id);
        var avatar = item?.AssetUrl ?? art.Avatar;
        var customPortrait = item?.Assets.GetValueOrDefault("portrait") is { } p && p != art.Portrait ? p : null;
        var portrait = customPortrait ?? (avatar != art.Avatar ? avatar : art.Portrait);
        return new StoryCharacterView(c.Id, c.Kind, item?.Name ?? c.Name, c.Title, c.God, portrait, avatar,
            c.Kind is "god" or "herald" ? ContentService.BotIdFor(c.Id) : null,
            c.Kind == "god" ? owned?.Contains(c.Id) ?? false : null);
    }

    public ClanView ClanView(ScriptClan c)
    {
        var art = Art.Clans.TryGetValue(c.Id, out var a) ? a : new ArtClan($"/assets/story/clans/{c.Id}-banner.webp", $"/assets/story/clans/{c.Id}-emblem.webp");
        return new ClanView(c.Id, c.Name, c.Craft, c.Color, c.Motto, art.Banner, art.Emblem, RewardHandId(c)!);
    }

    public static string RegionBackground(string region) =>
        Art.Regions.TryGetValue(region, out var r) ? r.Background : $"/assets/story/regions/{region}.webp";

    public static MapNodeView MapNode(int number) => Art.Nodes.TryGetValue(number.ToString(), out var n) ? new MapNodeView(n.X, n.Y) : new MapNodeView(0.5, 0.5);

    // ------------------------------------------------------------------ levels and overrides

    public IReadOnlyDictionary<string, StoryLevelOverride> Overrides() =>
        _db.Read(ctx => ctx.StoryOverrides.AsNoTracking().ToList()).ToDictionary(o => o.LevelId);

    public IReadOnlyList<StoryLevelSettings> EffectiveLevels()
    {
        var overrides = Overrides();
        return Levels.Select(l => Effective(l, overrides.GetValueOrDefault(l.Id))).ToList();
    }

    public StoryLevelSettings Effective(ScriptLevel level) => Effective(level, _db.Read(ctx => ctx.StoryOverrides.AsNoTracking().FirstOrDefault(o => o.LevelId == level.Id)));

    public StoryLevelSettings Defaults(ScriptLevel level) => Effective(level, null);

    public StoryLevelSettings Effective(ScriptLevel level, StoryLevelOverride? o)
    {
        var hints = Enum.TryParse<HintLevel>(o?.Hints ?? level.Hints, true, out var h) ? h : HintLevel.None;
        var mind = o?.Mind is { } m && MindProfiles.Get(m) is { } valid ? valid.Id : MindProfiles.Get(level.Mind)?.Id ?? MindProfiles.ForLevel(NumberOf(level)).Id;
        var powers = o?.Powers ?? level.Powers.Select(p => new StoryPowerSetting(p.Kind, p.Uses)).ToList();
        return new StoryLevelSettings(
            level,
            NumberOf(level),
            level.Chapter,
            ChapterIndexOf(level),
            IsGodLevel(level),
            mind,
            level.IsFinale ? 0 : o?.ScoreTarget ?? level.ScoreTarget,
            o?.TargetSeconds ?? _options.TargetSeconds,
            o?.FingerSeconds ?? _options.FingerSeconds,
            hints,
            o?.Whispers ?? level.Whispers,
            powers,
            o?.Enabled ?? true);
    }

    // ------------------------------------------------------------------ dialogue

    public static string Resolve(string text, StoryReader reader) => text
        .Replace("{player}", reader.PlayerName, StringComparison.Ordinal)
        .Replace("{clan}", reader.Clan?.Name ?? "your clan", StringComparison.Ordinal)
        .Replace("{craft}", reader.Clan?.Craft ?? "your people", StringComparison.Ordinal);

    public static IReadOnlyList<DialogueLineView> Resolve(IReadOnlyList<ScriptLine>? lines, StoryReader reader) =>
        (lines ?? Array.Empty<ScriptLine>()).Select(l => new DialogueLineView(l.Speaker, Resolve(l.Line, reader))).ToList();

    public static StoryScriptView ScriptView(StoryReader reader)
    {
        var chapters = Script.Chapters.ToDictionary(c => c.Id, c => new ChapterScriptView(Resolve(c.Intro, reader), Resolve(c.Outro, reader)));
        chapters[FinaleChapterId] = new ChapterScriptView(Array.Empty<DialogueLineView>(), Array.Empty<DialogueLineView>());
        var levels = Levels.ToDictionary(l => l.Id, l => new LevelScriptView(
            Resolve(l.Intro, reader),
            l.WinRound.Select(x => Resolve(x, reader)).ToList(),
            l.LoseRound.Select(x => Resolve(x, reader)).ToList(),
            Resolve(l.PlayerWins, reader),
            Resolve(l.PlayerLoses, reader),
            l.Bow is null ? null : Resolve(l.Bow, reader)));
        return new StoryScriptView(Resolve(Script.Prologue, reader), Resolve(Script.ClanChosen, reader), Resolve(Script.Epilogue, reader), chapters, levels);
    }

    private static string Capitalize(string s) => s.Length == 0 ? s : char.ToUpperInvariant(s[0]) + s[1..];
}
