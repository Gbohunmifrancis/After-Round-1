using AfterRound1.Api.Content;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Leaderboards;
using AfterRound1.Api.Persistence;
using AfterRound1.Api.Realtime;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Story;

/// <summary>What a finished story match did, as written to the database.</summary>
public sealed record StoryRecordInput(string PlayerId, string LevelId, string? MatchId, StoryOutcome Outcome, OpponentHistory? FingerHistory = null);

/// <summary>
/// Story Mode for players (docs/story-api.md): progress and views, clan choice, starting a level (a computer match whose bots are minds),
/// recording a finished level (stars, first-clear rewards through the ledger, unlocks, saved clan, the clan board) in one transaction,
/// and the admin routes. Progress lives in PostgreSQL (story_players, story_level_progress, story_level_overrides).
/// </summary>
public sealed class StoryService
{
    public const string ClanBoard = "clans";

    private readonly Db _db;
    private readonly InMemoryStore _store;
    private readonly ISystemClock _clock;
    private readonly StoryContentService _content;
    private readonly ContentService _catalog;
    private readonly ShopService _shop;
    private readonly EconomyService _economy;
    private readonly LeaderboardStore _boards;
    private readonly MatchOrchestrator _orchestrator;
    private readonly FeatureFlags _flags;
    private readonly IGameEventPublisher _publisher;
    private readonly StoryOptions _options;
    private readonly RewardOptions _rewards;
    private readonly GameOptions _game;
    private readonly ILogger<StoryService> _log;
    private readonly LiveTopics _topics;
    private readonly LeaderboardOptions _boardOptions;
    private volatile MemberCounts? _members;
    private int _clanPushPending;
    private DateTimeOffset _clanPushLast = DateTimeOffset.MinValue;
    private int? _clanSent;

    private readonly AfterRound1.Api.Economy.MissionService? _missions;

    public StoryService(Db db, InMemoryStore store, ISystemClock clock, StoryContentService content, ContentService catalog, ShopService shop, EconomyService economy,
        LeaderboardStore boards, MatchOrchestrator orchestrator, FeatureFlags flags, IGameEventPublisher publisher, IOptions<StoryOptions> options,
        IOptions<RewardOptions> rewards, IOptions<GameOptions> game, ILogger<StoryService> log, LiveTopics topics, IOptions<LeaderboardOptions> boardOptions,
        AfterRound1.Api.Economy.MissionService? missions = null)
    {
        _missions = missions;
        _topics = topics;
        _boardOptions = boardOptions.Value;
        _db = db;
        _store = store;
        _clock = clock;
        _content = content;
        _catalog = catalog;
        _shop = shop;
        _economy = economy;
        _boards = boards;
        _orchestrator = orchestrator;
        _flags = flags;
        _publisher = publisher;
        _options = options.Value;
        _rewards = rewards.Value;
        _game = game.Value;
        _log = log;
    }

    private static IReadOnlyList<ScriptLevel> Levels => StoryContentService.Levels;

    // ------------------------------------------------------------------ progress

    private sealed record Progress(StoryPlayer? Player, IReadOnlyDictionary<string, StoryLevelProgress> Levels)
    {
        public StoryLevelProgress? Of(string levelId) => Levels.GetValueOrDefault(levelId);
        public bool Cleared(string levelId) => Of(levelId)?.Cleared ?? false;
    }

    private Progress Load(string playerId) => _db.Read(ctx => new Progress(
        ctx.StoryPlayers.AsNoTracking().FirstOrDefault(x => x.PlayerId == playerId),
        ctx.StoryProgress.AsNoTracking().Where(x => x.PlayerId == playerId).ToList().ToDictionary(x => x.LevelId)));

    /// <summary>Level n+1 opens when level n is cleared; level 1 is always open. Disabled levels stay locked until cleared.</summary>
    private static string StatusOf(StoryLevelSettings level, Progress progress)
    {
        if (progress.Cleared(level.Id))
        {
            return "cleared";
        }

        var index = Levels.ToList().FindIndex(l => l.Id == level.Id);
        var previousCleared = index == 0 || progress.Cleared(Levels[index - 1].Id);
        return previousCleared && level.Enabled ? "open" : "locked";
    }

    /// <summary>The clan can be changed until level 3 (the first god) is cleared.</summary>
    private static bool CanChangeClan(Progress progress) => Levels.Count < 3 || !progress.Cleared(Levels[2].Id);

    private static string? BestScore(StoryLevelProgress? p) =>
        p?.BestPlace is { } place ? $"escaped {StoryRules.Ordinal(place)}"
        : p?.BestScoreFor is { } f && p.BestScoreAgainst is { } a ? $"{f}–{a}" : null;

    private HashSet<string> Owned(string playerId) =>
        StoryContentService.Characters.Where(c => _store.Inventory.ContainsKey(InMemoryStore.InventoryKey(playerId, c.Id))).Select(c => c.Id).ToHashSet();

    private StoryRewardsView FirstClearReward(StoryLevelSettings level, ScriptClan? clan) => new(
        StoryContentService.FirstClearCoins(level.Script),
        _rewards.MatchWinRoundPoints,
        Unlocks(level, clan));

    /// <summary>Gods unlock themselves; the finale unlocks the clan's hand.</summary>
    private IReadOnlyList<string> Unlocks(StoryLevelSettings level, ScriptClan? clan) =>
        level.IsFinale ? clan is null ? Array.Empty<string>() : new[] { _content.RewardHandId(clan)! }
        : level.IsGod ? new[] { level.Script.Opponent }
        : Array.Empty<string>();

    public StoryView View(Player player)
    {
        var progress = Load(player.Id);
        var clan = StoryContentService.Clan(progress.Player?.ClanId);
        var reader = new StoryReader(player.DisplayName, clan);
        var owned = Owned(player.Id);
        var levels = _content.EffectiveLevels();
        var levelViews = levels.Select(l =>
        {
            var p = progress.Of(l.Id);
            return new LevelView(
                l.Id, l.ChapterId, l.Script.Index, l.Number,
                l.IsFinale ? null : _content.CharacterView(l.Script.Opponent, owned),
                l.IsFinale ? l.Script.Group!.Select(g => _content.CharacterView(g, owned)).ToList() : null,
                l.Mind, l.ScoreTarget, l.Hints.ToString(), l.Hints == HintLevel.Whisper ? l.Whispers : 0,
                l.Powers.Select(x => new StoryPowerView(x.Kind, x.Uses)).ToList(),
                StoryContentService.Resolve(l.Script.Tip, reader), StoryContentService.Resolve(l.Script.MindHint, reader),
                StatusOf(l, progress), p?.Stars ?? 0, BestScore(p), FirstClearReward(l, clan), StoryContentService.MapNode(l.Number));
        }).ToList();

        var chapters = StoryContentService.Script.Chapters
            .Select(c => (c.Id, c.Index, c.Title, c.Region, c.God))
            .Append((StoryContentService.FinaleChapterId, StoryContentService.FinaleChapterIndex, "The Council of the Count", "council", "god-nna-onuogu"))
            .Select(c =>
            {
                var mine = levelViews.Where(l => l.ChapterId == c.Item1).ToList();
                return new ChapterView(c.Item1, c.Item2, c.Item3, c.Item4, c.Item5, StoryContentService.RegionBackground(c.Item4),
                    mine.Any(l => l.Status != "locked"), mine.Count > 0 && mine.All(l => l.Status == "cleared"));
            }).ToList();

        var characters = StoryContentService.Characters.Select(c => _content.CharacterView(c.Id, owned)).ToList();
        return new StoryView(
            clan is null ? null : _content.ClanView(clan),
            CanChangeClan(progress),
            progress.Player?.PrologueSeen ?? false,
            StoryContentService.Script.Clans.Select(_content.ClanView).ToList(),
            chapters,
            levelViews,
            characters,
            levelViews.Sum(l => l.Stars),
            progress.Player?.Completed ?? false,
            progress.Player?.ClanSaved ?? false,
            levelViews.FirstOrDefault(l => l.Status == "open")?.Id,
            progress.Player?.SeenScenes ?? []);
    }

    public StoryScriptView ScriptView(Player player) =>
        StoryContentService.ScriptView(new StoryReader(player.DisplayName, StoryContentService.Clan(Load(player.Id).Player?.ClanId)));

    public void MarkPrologueSeen(Player player) => UpdatePlayerRow(player.Id, row => row.PrologueSeen = true);

    private const int MaxSeenScenes = 300;

    /// <summary>Records watched story scenes (keys like <c>lvl:c1-l1</c>, <c>res:c1-l1:win</c>) so they play only once per account.</summary>
    public void MarkScenesSeen(Player player, IEnumerable<string>? keys)
    {
        var valid = (keys ?? []).Select(k => k?.Trim() ?? "")
            .Where(k => k.Length is > 0 and <= 64 && k.All(c => char.IsAsciiLetterOrDigit(c) || c is ':' or '-' or '_' or '.'))
            .Distinct().Take(20).ToList();
        if (valid.Count == 0)
        {
            return;
        }

        UpdatePlayerRow(player.Id, row => row.SeenScenes = row.SeenScenes.Concat(valid).Distinct().TakeLast(MaxSeenScenes).ToList());
    }

    public StoryView ChooseClan(Player player, string? clanId)
    {
        var clan = StoryContentService.Clan(clanId?.Trim().ToLowerInvariant()) ?? throw new ApiException("CLAN_UNKNOWN", "Pick one of the six clans.");
        _db.Tx(_ =>
        {
            _db.LockPlayer(player.Id);
            if (Load(player.Id) is var progress && progress.Player?.ClanId != clan.Id && progress.Player?.ClanId is not null && !CanChangeClan(progress))
            {
                throw new ApiException("CLAN_LOCKED", "Your clan is sworn: it can't be changed once the first god has fallen.", 409);
            }

            UpdatePlayerRow(player.Id, row => row.ClanId = clan.Id);
        });
        _members = null;
        return View(player);
    }

    private void UpdatePlayerRow(string playerId, Action<StoryPlayer> change) => _db.Tx(ctx =>
    {
        _db.LockPlayer(playerId);
        var row = ctx.StoryPlayers.AsNoTracking().FirstOrDefault(x => x.PlayerId == playerId);
        var now = _clock.UtcNow;
        if (row is null)
        {
            row = new StoryPlayer { PlayerId = playerId, CreatedAt = now, UpdatedAt = now };
            change(row);
            ctx.StoryPlayers.Add(row);
        }
        else
        {
            change(row);
            row.UpdatedAt = now;
            ctx.StoryPlayers.Update(row);
        }
    });

    // ------------------------------------------------------------------ starting a level

    public async Task<MatchState> StartLevelAsync(Player player, string levelId, GameSpeed speed = GameSpeed.Normal)
    {
        var script = StoryContentService.Level(levelId) ?? throw new ApiException("LEVEL_UNKNOWN", "There is no such story level.", 404);
        if (!_flags.BotsEnabled)
        {
            throw new ApiException("BOTS_DISABLED", "Computer players are disabled right now.", 409);
        }

        MatchState match;
        lock (_store.LockFor(player.Id))
        {
            if (_orchestrator.ActiveMatchFor(player.Id) is not null)
            {
                throw new ApiException("ALREADY_IN_MATCH", "Finish (or leave) your current match first.", 409);
            }

            var progress = Load(player.Id);
            if (progress.Player?.ClanId is null)
            {
                throw new ApiException("CLAN_REQUIRED", "Choose your clan before you face the gods.", 409);
            }

            var level = _content.Effective(script);
            if (StatusOf(level, progress) == "locked")
            {
                throw new ApiException("LEVEL_LOCKED", "Clear the level before this one first.", 409);
            }

            match = CreateMatch(player, level, progress, MatchPace.For(speed));
            _db.Tx(ctx =>
            {
                _db.LockPlayer(player.Id);
                var row = ctx.StoryProgress.AsNoTracking().FirstOrDefault(x => x.PlayerId == player.Id && x.LevelId == level.Id);
                if (row is null)
                {
                    ctx.StoryProgress.Add(new StoryLevelProgress { PlayerId = player.Id, LevelId = level.Id, Attempts = 1, LastPlayedAt = _clock.UtcNow, UpdatedAt = _clock.UtcNow });
                }
                else
                {
                    row.Attempts++;
                    row.LastPlayedAt = _clock.UtcNow;
                    row.UpdatedAt = _clock.UtcNow;
                    ctx.StoryProgress.Update(row);
                }
            });
        }

        await _orchestrator.StartAsync(match.MatchId);
        return match;
    }

    private MatchState CreateMatch(Player player, StoryLevelSettings level, Progress progress, MatchPace pace)
    {
        var bots = StoryContentService.OpponentCharacters(level.Script).Select(_content.StoryBot).ToList();
        var stored = progress.Player?.FingerHistory ?? new OpponentHistory();
        stored.Normalize();
        var carried = stored.CarryForward(_options.HistoryCarryWeight);
        var seed = _game.FixedSeed ?? Random.Shared.Next();

        // The finale: every god its own mind and its own copy of the player's history; their knowledge of each other starts empty.
        var profile = level.Profile;
        var minds = bots.ToDictionary(b => b.Id, _ => profile);
        var histories = bots.ToDictionary(b => b.Id, _ => new Dictionary<string, OpponentHistory> { [player.Id] = carried.Clone() });
        var botPowers = bots.ToDictionary(b => b.Id, b => (IReadOnlyList<(PowerKind, int)>)(level.IsFinale
            ? (_store.Catalog.GetValueOrDefault(b.CharacterId!)?.Powers ?? Array.Empty<PowerGrant>()).Select(g => (g.Kind, g.UsesPerMatch)).ToList()
            : level.Powers.Select(p => Enum.TryParse<PowerKind>(p.Kind, true, out var k) ? (k, p.Uses) : (PowerKind.None, 0)).Where(p => p.Item1 != PowerKind.None).ToList()));

        var story = new StoryMatch
        {
            LevelId = level.Id,
            Number = level.Number,
            ChapterIndex = level.ChapterIndex,
            IsFinale = level.IsFinale,
            IsGod = level.IsGod,
            HumanId = player.Id,
            Hints = level.Hints,
            OpponentIds = bots.Select(b => b.Id).ToList(),
            Minds = minds,
            Histories = histories,
            BotPowers = botPowers,
            Salt = seed,
            // The equipped character's Oracle's Favour adds whispers (never more powers, never Round Points).
            WhispersLeft = level.Hints == HintLevel.Whisper ? Math.Max(0, level.Whispers) + CharacterKits.Perk(_store.Catalog, player.EquippedCharacter, PerkKind.StoryWhisper) : 0,
        };

        var ruleset = level.IsFinale
            ? Rulesets.Group(maxPlayers: bots.Count + 1, rounds: 120) with { RulesetId = "story-council" }
            : Rulesets.OneVsOne(Math.Clamp(level.ScoreTarget, 1, 10)) with { RulesetId = "story-1v1" };
        ruleset = ruleset with
        {
            Reservation = ReservationPolicy.Disabled,
            TargetSelectionSeconds = Math.Clamp(level.TargetSeconds, 3, 120),
            FingerSelectionSeconds = Math.Clamp(level.FingerSeconds, 3, 120),
            SlapDuel = SlapDuelMode.Stakes,
            PowersEnabled = true,
        };

        var seats = new List<MatchPlayer> { PlayerService.ToMatchPlayer(player) };
        seats.AddRange(bots.Select(b => PlayerService.ToMatchPlayer(b)));
        return _orchestrator.Create(new MatchSpec(ruleset, seats, true, null, null, null, seed, story, pace));
    }

    // ------------------------------------------------------------------ finishing a level

    /// <summary>The orchestrator's story hook (inside the match lock, after the normal rewards): records the level result.</summary>
    public StoryResultView? OnMatchFinished(MatchState s)
    {
        if (s.Story is not { } story || s.FindPlayer(story.HumanId) is not { } human)
        {
            return null;
        }

        StoryOutcome outcome;
        if (story.IsFinale)
        {
            outcome = StoryRules.Finale(s.Score.EscapeOrder, s.Score.LastLoser, human.PlayerId, human.Abandoned);
        }
        else
        {
            var opponent = story.OpponentIds.FirstOrDefault() ?? "";
            var won = s.Score.Outcome == MatchOutcome.Won && s.Score.Winners.Contains(human.PlayerId) && !human.Abandoned;
            outcome = new StoryOutcome(won, s.Score.Scores.GetValueOrDefault(human.PlayerId), s.Score.Scores.GetValueOrDefault(opponent), null);
        }

        // Persist what the minds learned (finale: any one god's copy), unless nothing was revealed.
        OpponentHistory? history = null;
        if (s.Rounds.Any(r => r.Result is not null))
        {
            history = story.OpponentIds.Select(id => story.Histories.GetValueOrDefault(id)?.GetValueOrDefault(human.PlayerId)).FirstOrDefault(h => h is not null)?.Clone();
        }

        var result = Record(new StoryRecordInput(human.PlayerId, story.LevelId, s.MatchId, outcome, history));
        // Lagos Life daily missions: "Clear a story level" (any win).
        if (outcome.Won && _missions is not null)
        {
            foreach (var m in _missions.Record(human.PlayerId, AfterRound1.Api.Economy.MissionKind.Story))
            {
                AddRewardLine(s, human.PlayerId, $"Mission: {m.Title}", Currency.RoundPoints, m.RoundPoints);
                if (m.AllDone && m.BonusCoins > 0)
                {
                    AddRewardLine(s, human.PlayerId, "All 3 daily missions", Currency.GameCoins, m.BonusCoins);
                }
            }
        }
        if (result.Rewards.GameCoins > 0)
        {
            AddRewardLine(s, human.PlayerId, "Story first clear", Currency.GameCoins, result.Rewards.GameCoins);
        }

        if (result.Rewards.RoundPoints > 0)
        {
            AddRewardLine(s, human.PlayerId, "Story first clear", Currency.RoundPoints, result.Rewards.RoundPoints);
        }

        _ = Task.Run(PushClanBoardAsync);
        return result;
    }

    private static void AddRewardLine(MatchState s, string playerId, string label, Currency currency, long amount)
    {
        s.Rewards.TryAdd(playerId, new List<RewardLine>());
        s.Rewards[playerId].Add(new RewardLine(label, currency.ToString(), amount));
    }

    /// <summary>
    /// Records one finished story match in a single transaction: attempts and results, stars (only improvements count), best score,
    /// the first clear (Game Coins and Round Points through the ledger, keys <c>story:{player}:{level}:first</c> and <c>…:first:rp</c>),
    /// god unlocks, the finale's saved clan and reward hand, the finger history, and the clan board (star delta).
    /// </summary>
    public StoryResultView Record(StoryRecordInput input)
    {
        var script = StoryContentService.Level(input.LevelId) ?? throw new ApiException("LEVEL_UNKNOWN", "There is no such story level.", 404);
        var level = _content.Effective(script);
        var now = _clock.UtcNow;
        var outcome = input.Outcome;
        return _db.Tx(ctx =>
        {
            _db.LockPlayer(input.PlayerId);
            var progress = Load(input.PlayerId);
            var player = progress.Player;
            var clan = StoryContentService.Clan(player?.ClanId);
            var row = progress.Of(level.Id);
            var isNewRow = row is null;
            row ??= new StoryLevelProgress { PlayerId = input.PlayerId, LevelId = level.Id, Attempts = 1, UpdatedAt = now };

            var previousStars = row.Stars;
            var stars = StoryRules.StarsFor(outcome, level.ScoreTarget, level.IsFinale);
            var firstClear = outcome.Won && !row.Cleared;
            var gameCoins = 0L;
            var roundPoints = 0L;
            var unlocks = new List<string>();

            if (outcome.Won)
            {
                row.Wins++;
                if (level.IsFinale)
                {
                    row.BestPlace = Math.Min(row.BestPlace ?? int.MaxValue, outcome.Place ?? 5);
                }
                else if (stars > previousStars || row.BestScoreAgainst is null || outcome.OpponentScore < row.BestScoreAgainst)
                {
                    row.BestScoreFor = outcome.MyScore;
                    row.BestScoreAgainst = outcome.OpponentScore;
                }

                row.Stars = Math.Max(row.Stars, stars);
                if (firstClear)
                {
                    row.FirstClearedAt = now;
                    row.FirstClearMatchId = input.MatchId;
                    var coinsKey = $"story:{input.PlayerId}:{level.Id}:first";
                    var pointsKey = $"{coinsKey}:rp";
                    var coins = _economy.FaucetCoins(input.PlayerId, LagosFaucet.Story, StoryContentService.FirstClearCoins(level.Script));
                    if (coins > 0 && _economy.FindByIdempotencyKey(coinsKey) is null)
                    {
                        _economy.Post(input.PlayerId, Currency.GameCoins, coins, "story_first_clear", "story_level", level.Id, coinsKey, "story");
                        gameCoins = coins;
                    }

                    if (_rewards.MatchWinRoundPoints > 0 && _economy.FindByIdempotencyKey(pointsKey) is null)
                    {
                        _economy.Post(input.PlayerId, Currency.RoundPoints, _rewards.MatchWinRoundPoints, "story_first_clear", "story_level", level.Id, pointsKey, "story");
                        roundPoints = _rewards.MatchWinRoundPoints;
                    }
                }

                // Gods bow (first defeat) and the finale saves the clan: inventory grants, ledger-free and idempotent.
                foreach (var itemId in Unlocks(level, clan))
                {
                    if (_store.Catalog.TryGetValue(itemId, out var item) && !_shop.Owns(input.PlayerId, item))
                    {
                        _shop.AddToInventory(new InventoryItem(input.PlayerId, itemId, now, "story"));
                        unlocks.Add(itemId);
                    }
                    else if (firstClear)
                    {
                        unlocks.Add(itemId);
                    }
                }
            }
            else
            {
                row.Losses++;
            }

            row.LastPlayedAt = now;
            row.UpdatedAt = now;

            // Clan board: only star improvements count, for the player's clan.
            var delta = Math.Max(0, row.Stars - previousStars);
            // Guests' stars count once they sign up (AccountService credits them then).
            if (delta > 0 && clan is not null && !(_store.Players.TryGetValue(input.PlayerId, out var storyPlayer) && storyPlayer.IsGuest))
            {
                _boards.AddScore(ClanBoard, clan.Id, delta, now);
            }

            // Nested work above flushed and cleared the tracker: stage the story rows last.
            if (isNewRow)
            {
                ctx.StoryProgress.Add(row);
            }
            else
            {
                ctx.StoryProgress.Update(row);
            }

            var clearedIds = progress.Levels.Values.Where(p => p.Cleared).Select(p => p.LevelId).ToHashSet();
            if (row.Cleared)
            {
                clearedIds.Add(level.Id);
            }

            var playerRow = player ?? new StoryPlayer { PlayerId = input.PlayerId, CreatedAt = now };
            if (input.FingerHistory is { } history)
            {
                playerRow.FingerHistory = history;
            }

            playerRow.StoryMatches++;
            playerRow.ClanSaved |= level.IsFinale && outcome.Won;
            playerRow.Completed |= Levels.All(l => clearedIds.Contains(l.Id));
            playerRow.UpdatedAt = now;
            if (player is null)
            {
                ctx.StoryPlayers.Add(playerRow);
            }
            else
            {
                ctx.StoryPlayers.Update(playerRow);
            }

            var index = Levels.ToList().FindIndex(l => l.Id == level.Id);
            var next = outcome.Won && index + 1 < Levels.Count ? Levels[index + 1].Id : null;
            var chapterLevels = Levels.Where(l => l.Chapter == level.ChapterId).Select(l => l.Id).ToList();
            var chapterCompleted = firstClear && chapterLevels.All(clearedIds.Contains) ? level.ChapterId : null;
            return new StoryResultView(level.Id, outcome.Won, stars, previousStars, firstClear, new StoryRewardsView(gameCoins, roundPoints, unlocks),
                next, chapterCompleted, playerRow.ClanSaved, playerRow.Completed);
        });
    }

    // ------------------------------------------------------------------ clan board

    public ClanBoardView ClanBoardView(string? period, string? playerId)
    {
        var scope = period is LeaderboardPeriods.Weekly or LeaderboardPeriods.Season or LeaderboardPeriods.AllTime ? period : LeaderboardPeriods.Weekly;
        var clans = StoryContentService.Script.Clans;
        var page = _boards.Read(ClanBoard, scope, 50);
        var scores = page.Top.ToDictionary(e => e.Member, e => e.Score);
        var members = MemberCountsByClan();
        var mine = playerId is null ? null : _db.Read(ctx => ctx.StoryPlayers.AsNoTracking().Where(x => x.PlayerId == playerId).Select(x => x.ClanId).FirstOrDefault());
        var rows = clans
            .Select((c, order) => (Clan: c, Order: order, Score: scores.GetValueOrDefault(c.Id)))
            .OrderByDescending(x => x.Score).ThenBy(x => x.Order)
            .Select((x, i) =>
            {
                var view = _content.ClanView(x.Clan);
                return new ClanBoardRow(x.Clan.Id, x.Clan.Name, x.Clan.Color, view.EmblemUrl, x.Score, i + 1, members.GetValueOrDefault(x.Clan.Id), x.Clan.Id == mine);
            }).ToList();
        return new ClanBoardView(scope, rows);
    }

    /// <summary>
    /// Members per clan (a GROUP BY over every story player), cached for 30 s and dropped whenever a clan is chosen or a player reset here,
    /// so the board and its live pushes don't aggregate the whole table on every request.
    /// </summary>
    private IReadOnlyDictionary<string, int> MemberCountsByClan()
    {
        if (_members is { } cached && System.Diagnostics.Stopwatch.GetElapsedTime(cached.At) < TimeSpan.FromSeconds(30))
        {
            return cached.Counts;
        }

        var counts = _db.Read(ctx => ctx.StoryPlayers.AsNoTracking().Where(x => x.ClanId != null).GroupBy(x => x.ClanId!).Select(g => new { g.Key, Count = g.Count() })
            .ToDictionary(g => g.Key, g => g.Count));
        _members = new MemberCounts(System.Diagnostics.Stopwatch.GetTimestamp(), counts);
        return counts;
    }

    private sealed record MemberCounts(long At, IReadOnlyDictionary<string, int> Counts);

    /// <summary>
    /// After story matches: the weekly clan board to the "clanboard" topic (the Clan Board panel, while it is open), at most every
    /// <c>Leaderboard:PushIntervalMs</c> and only when it changed. Nothing is computed when nobody watches.
    /// </summary>
    public async Task PushClanBoardAsync()
    {
        if (Interlocked.Exchange(ref _clanPushPending, 1) == 1)
        {
            return;
        }

        try
        {
            var wait = TimeSpan.FromMilliseconds(Math.Max(0, _boardOptions.PushIntervalMs)) - (_clock.UtcNow - _clanPushLast);
            if (wait > TimeSpan.Zero)
            {
                await Task.Delay(wait);
            }
        }
        finally
        {
            Interlocked.Exchange(ref _clanPushPending, 0);
        }

        try
        {
            _clanPushLast = _clock.UtcNow;
            if (!_topics.HasWatchers(LiveTopics.ClanBoard))
            {
                _clanSent = null;
                return;
            }

            var view = ClanBoardView(LeaderboardPeriods.Weekly, null);
            var hash = new HashCode();
            foreach (var r in view.Rows)
            {
                hash.Add(r.ClanId);
                hash.Add(r.Score);
                hash.Add(r.Members);
            }

            var signature = hash.ToHashCode();
            if (_clanSent == signature)
            {
                return;
            }

            _clanSent = signature;
            await _publisher.PublishToTopicAsync(LiveTopics.ClanBoard, "ClanBoardUpdated", view);
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "Could not push the clan board");
        }
    }

    // ------------------------------------------------------------------ admin

    public IReadOnlyList<AdminStoryLevelView> AdminLevels()
    {
        var overrides = _content.Overrides();
        var stats = Stats();
        return Levels.Select(l => AdminLevel(l, overrides.GetValueOrDefault(l.Id), stats.GetValueOrDefault(l.Id))).ToList();
    }

    private AdminStoryLevelView AdminLevel(ScriptLevel level, StoryLevelOverride? o, StoryLevelStatsView? stats)
    {
        static StoryLevelSettingsView Settings(StoryLevelSettings s) => new(s.Mind, s.ScoreTarget, s.TargetSeconds, s.FingerSeconds, s.Hints.ToString(), s.Whispers,
            s.Powers.Select(p => new StoryPowerView(p.Kind, p.Uses)).ToList(), s.Enabled);
        var overrides = new StoryLevelSettingsView(o?.Mind, o?.ScoreTarget, o?.TargetSeconds, o?.FingerSeconds, o?.Hints, o?.Whispers,
            o?.Powers?.Select(p => new StoryPowerView(p.Kind, p.Uses)).ToList(), o?.Enabled);
        return new AdminStoryLevelView(level.Id, StoryContentService.NumberOf(level), level.Chapter, level.IsFinale ? null : level.Opponent, level.Group,
            Settings(_content.Defaults(level)), overrides, Settings(_content.Effective(level, o)), stats ?? new StoryLevelStatsView(0, 0, 0, 0, 0, 0, 0),
            o?.UpdatedAt, o?.UpdatedBy);
    }

    private Dictionary<string, StoryLevelStatsView> Stats() => _db.Read(ctx => ctx.StoryProgress.AsNoTracking()
        .GroupBy(p => p.LevelId)
        .Select(g => new
        {
            g.Key,
            Players = g.Count(),
            Attempts = g.Sum(x => x.Attempts),
            Wins = g.Sum(x => x.Wins),
            Losses = g.Sum(x => x.Losses),
            Clears = g.Count(x => x.FirstClearedAt != null),
            Stars = g.Where(x => x.FirstClearedAt != null).Sum(x => x.Stars),
        }).ToList())
        .ToDictionary(x => x.Key, x => new StoryLevelStatsView(x.Players, x.Attempts, x.Wins, x.Losses, x.Clears,
            x.Players == 0 ? 0 : Math.Round((double)x.Clears / x.Players, 4), x.Clears == 0 ? 0 : Math.Round((double)x.Stars / x.Clears, 2)));

    /// <summary>PUT body: every field is optional; a field sent as null clears that override, a missing field is left alone.</summary>
    public AdminStoryLevelView UpdateLevel(string levelId, System.Text.Json.JsonElement body, string actor)
    {
        var level = StoryContentService.Level(levelId) ?? throw ApiException.NotFound("Level");
        if (body.ValueKind != System.Text.Json.JsonValueKind.Object)
        {
            throw new ApiException("INVALID_BODY", "Send a JSON object.");
        }

        var row = _db.Read(ctx => ctx.StoryOverrides.AsNoTracking().FirstOrDefault(o => o.LevelId == level.Id));
        var isNew = row is null;
        row ??= new StoryLevelOverride { LevelId = level.Id };
        foreach (var prop in body.EnumerateObject())
        {
            var v = prop.Value;
            var clear = v.ValueKind == System.Text.Json.JsonValueKind.Null;
            switch (prop.Name.ToLowerInvariant())
            {
                case "mind":
                    row.Mind = clear ? null : MindProfiles.Get(Text(v))?.Id ?? throw new ApiException("INVALID_MIND", "Mind must be M1..M16.");
                    break;
                case "scoretarget":
                    row.ScoreTarget = clear ? null : Range(v, 1, 10, "INVALID_SCORE_TARGET", "Score to win is 1–10.");
                    break;
                case "targetseconds":
                    row.TargetSeconds = clear ? null : Range(v, 3, 120, "INVALID_TIMER", "Timers are 3–120 seconds.");
                    break;
                case "fingerseconds":
                    row.FingerSeconds = clear ? null : Range(v, 3, 120, "INVALID_TIMER", "Timers are 3–120 seconds.");
                    break;
                case "hints":
                    row.Hints = clear ? null : Enum.TryParse<HintLevel>(Text(v), true, out var h) && Enum.IsDefined(h) ? h.ToString() : throw new ApiException("INVALID_HINTS", "Hints are Full, Partial, Whisper or None.");
                    break;
                case "whispers":
                    row.Whispers = clear ? null : Range(v, 0, 9, "INVALID_WHISPERS", "Whispers are 0–9.");
                    break;
                case "powers":
                    row.Powers = clear ? null : v.ValueKind != System.Text.Json.JsonValueKind.Array
                        ? throw new ApiException("INVALID_POWER", "Powers are a list of { kind, uses }.")
                        : v.EnumerateArray().Select(ParsePower).DistinctBy(p => p.Kind).ToList();
                    break;
                case "enabled":
                    row.Enabled = clear ? null : v.ValueKind is System.Text.Json.JsonValueKind.True or System.Text.Json.JsonValueKind.False ? v.GetBoolean() : throw new ApiException("INVALID_ENABLED", "enabled is true or false.");
                    break;
            }
        }

        row.UpdatedAt = _clock.UtcNow;
        row.UpdatedBy = actor;
        _db.Tx(ctx =>
        {
            if (row.IsEmpty)
            {
                ctx.StoryOverrides.Where(o => o.LevelId == level.Id).ExecuteDelete();
            }
            else if (isNew)
            {
                ctx.StoryOverrides.Add(row);
            }
            else
            {
                ctx.StoryOverrides.Update(row);
            }

            ctx.AdminAudit.Add(new AdminAuditEntry(_clock.UtcNow, actor, "story.level.update", level.Id, Truncate(body.GetRawText())));
        });

        return AdminLevel(level, row.IsEmpty ? null : row, Stats().GetValueOrDefault(level.Id));
    }

    private static string Text(System.Text.Json.JsonElement v) => v.ValueKind == System.Text.Json.JsonValueKind.String ? v.GetString() ?? "" : "";

    private static int Range(System.Text.Json.JsonElement v, int min, int max, string code, string message) =>
        v.ValueKind == System.Text.Json.JsonValueKind.Number && v.TryGetInt32(out var n) && n >= min && n <= max ? n : throw new ApiException(code, message);

    private static StoryPowerSetting ParsePower(System.Text.Json.JsonElement e)
    {
        var kind = e.ValueKind == System.Text.Json.JsonValueKind.Object && e.TryGetProperty("kind", out var k) ? Text(k) : null;
        if (!Enum.TryParse<PowerKind>(kind, true, out var parsed) || parsed == PowerKind.None || !Enum.IsDefined(parsed))
        {
            throw new ApiException("INVALID_POWER", $"Unknown power {kind}.");
        }

        var uses = e.TryGetProperty("uses", out var u) && u.TryGetInt32(out var n) ? n : Powers.DefaultUses(parsed);
        if (uses is < 1 or > 9)
        {
            throw new ApiException("INVALID_POWER_USES", "Powers can be used 1–9 times per match.");
        }

        return new StoryPowerSetting(parsed.ToString(), uses);
    }

    public AdminStoryPlayerView AdminPlayer(string playerId)
    {
        var player = _store.Players.GetValueOrDefault(playerId) ?? throw ApiException.NotFound("Player");
        var progress = Load(playerId);
        var levels = _content.EffectiveLevels();
        var rows = levels.Select(l =>
        {
            var p = progress.Of(l.Id);
            return new AdminStoryLevelProgressView(l.Id, l.Number, StatusOf(l, progress), p?.Stars ?? 0, BestScore(p), p?.Attempts ?? 0, p?.Wins ?? 0, p?.Losses ?? 0,
                p?.FirstClearedAt, p?.LastPlayedAt);
        }).ToList();
        return new AdminStoryPlayerView(playerId, player.DisplayName, progress.Player?.ClanId, progress.Player?.PrologueSeen ?? false, progress.Player?.ClanSaved ?? false,
            progress.Player?.Completed ?? false, rows.Sum(r => r.Stars), rows, progress.Player?.FingerHistory?.Observations ?? 0, progress.Player?.StoryMatches ?? 0,
            progress.Player?.UpdatedAt);
    }

    /// <summary>
    /// Wipes a player's story progress (clan, levels, finger history). Rewards already paid stay paid and are not paid again (the ledger
    /// keys remain), and unlocked items stay in the inventory. Clan board scores already earned are kept.
    /// </summary>
    public void ResetPlayer(string playerId, string? reason, string actor)
    {
        if (string.IsNullOrWhiteSpace(reason))
        {
            throw new ApiException("REASON_REQUIRED", "Resets need a reason for the audit log.");
        }

        _ = _store.Players.GetValueOrDefault(playerId) ?? throw ApiException.NotFound("Player");
        _db.Tx(ctx =>
        {
            _db.LockPlayer(playerId);
            ctx.StoryProgress.Where(x => x.PlayerId == playerId).ExecuteDelete();
            ctx.StoryPlayers.Where(x => x.PlayerId == playerId).ExecuteDelete();
            ctx.AdminAudit.Add(new AdminAuditEntry(_clock.UtcNow, actor, "story.player.reset", playerId, Truncate(reason)));
        });
        _members = null;
    }

    private static string Truncate(string s) => s.Length > 2000 ? s[..2000] : s;
}
