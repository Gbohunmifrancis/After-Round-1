using AfterRound1.Api.Domain;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Rules;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Economy;

/// <summary>Daily missions (section "Missions"): the Round Points per difficulty and the coins for finishing all three.</summary>
public sealed class MissionOptions
{
    public const string Section = "Missions";

    public long EasyRoundPoints { get; set; } = 50;
    public long MediumRoundPoints { get; set; } = 100;
    public long HardRoundPoints { get; set; } = 200;

    /// <summary>Kept small on purpose: buying coins still matters.</summary>
    public long AllDoneCoins { get; set; } = 30;
}

public enum MissionKind
{
    PlayPeople,
    WinPeople,
    ExactTotal,
    GreatSlap,
    PerfectSlap,
    Dodge,
    WinStaked,
    Story,
    HuntCowrie,
    HuntCode,
}

public sealed record MissionDef(string Id, MissionKind Kind, int Difficulty, int Target, string Title)
{
    /// <summary>Not about matches against people (story, the daily hunt): at most one of these a day.</summary>
    public bool Solo => Kind is MissionKind.Story or MissionKind.HuntCowrie or MissionKind.HuntCode;
}

public sealed record MissionView(string Id, string Kind, string Difficulty, string Title, int Target, int Progress, bool Done, long RoundPoints);

public sealed record MissionsView(string Day, DateTimeOffset ResetsAt, IReadOnlyList<MissionView> Missions, bool AllDone, long AllDoneCoins, bool BonusPaid);

/// <summary>A mission finished just now (shown on the match result and as a toast).</summary>
public sealed record MissionDone(string Id, string Title, long RoundPoints, bool AllDone, long BonusCoins);

/// <summary>
/// Daily missions for Lagos Life players: three a day (easy, medium, hard), picked for each player and fixed for the day, refreshed at
/// midnight Lagos time. Mostly about matches against people (play, win, call the exact total, land Great or Perfect slaps, dodge slaps,
/// win a staked match); a story level and the daily cowrie hunt are in the pool too, at most one of them a day. Each pays Round Points
/// (which count in the weekly league); all three pay a few coins. Progress and rewards are written together, keyed per player, day and
/// mission in the ledger, so nothing is paid twice.
/// </summary>
public sealed class MissionService
{
    public const string RewardReason = "mission_reward";
    public const string BonusReason = "mission_bonus";
    private static readonly string[] DifficultyNames = ["easy", "medium", "hard"];

    public static readonly IReadOnlyList<MissionDef> Pool =
    [
        new("e_play2", MissionKind.PlayPeople, 0, 2, "Play 2 matches against people"),
        new("e_hit2", MissionKind.ExactTotal, 0, 2, "Call the exact total 2 times"),
        new("e_great1", MissionKind.GreatSlap, 0, 1, "Land a Great or Perfect slap"),
        new("e_dodge1", MissionKind.Dodge, 0, 1, "Dodge a slap"),
        new("e_hunt2", MissionKind.HuntCowrie, 0, 2, "Find 2 cowries in the daily hunt"),

        new("m_win1", MissionKind.WinPeople, 1, 1, "Win a match against people"),
        new("m_play4", MissionKind.PlayPeople, 1, 4, "Play 4 matches against people"),
        new("m_hit5", MissionKind.ExactTotal, 1, 5, "Call the exact total 5 times"),
        new("m_great3", MissionKind.GreatSlap, 1, 3, "Land 3 Great or Perfect slaps"),
        new("m_dodge2", MissionKind.Dodge, 1, 2, "Dodge 2 slaps"),
        new("m_staked1", MissionKind.WinStaked, 1, 1, "Win a staked match"),
        new("m_story1", MissionKind.Story, 1, 1, "Clear a story level"),

        new("h_win3", MissionKind.WinPeople, 2, 3, "Win 3 matches against people"),
        new("h_staked2", MissionKind.WinStaked, 2, 2, "Win 2 staked matches"),
        new("h_hit10", MissionKind.ExactTotal, 2, 10, "Call the exact total 10 times"),
        new("h_perfect1", MissionKind.PerfectSlap, 2, 1, "Land a Perfect slap"),
        new("h_dodge4", MissionKind.Dodge, 2, 4, "Dodge 4 slaps"),
        new("h_code1", MissionKind.HuntCode, 2, 1, "Crack the daily hunt's code"),
    ];

    private static readonly Dictionary<string, MissionDef> ById = Pool.ToDictionary(m => m.Id);

    private readonly Db _db;
    private readonly InMemoryStore _store;
    private readonly GameCalendar _calendar;
    private readonly ISystemClock _clock;
    private readonly EconomyService _economy;
    private readonly NoticeService _notices;
    private readonly MissionOptions _o;
    private readonly ILogger<MissionService> _log;

    public MissionService(Db db, InMemoryStore store, GameCalendar calendar, ISystemClock clock, EconomyService economy, NoticeService notices,
        IOptions<MissionOptions> options, ILogger<MissionService> log)
    {
        _db = db;
        _store = store;
        _calendar = calendar;
        _clock = clock;
        _economy = economy;
        _notices = notices;
        _o = options.Value;
        _log = log;
    }

    public long RoundPointsFor(int difficulty) => difficulty switch
    {
        0 => _o.EasyRoundPoints,
        1 => _o.MediumRoundPoints,
        _ => _o.HardRoundPoints,
    };

    /// <summary>Lagos Life players only (people, not bots).</summary>
    public bool Eligible(string playerId) => _store.Players.TryGetValue(playerId, out var p) && p.IsVatar && !p.IsBot;

    /// <summary>
    /// The day's three for a player: one per difficulty, a different kind each, at most one that isn't a match against people. The same
    /// player and day always get the same three.
    /// </summary>
    public static IReadOnlyList<MissionDef> Pick(string playerId, DateOnly day)
    {
        var picks = new List<MissionDef>(3);
        for (var difficulty = 0; difficulty < 3; difficulty++)
        {
            var soloTaken = picks.Any(p => p.Solo);
            var options = Pool.Where(m => m.Difficulty == difficulty && picks.All(p => p.Kind != m.Kind) && !(soloTaken && m.Solo)).ToList();
            // Matches against people count twice in the draw, so most days are about them.
            var weighted = options.SelectMany(m => m.Solo ? new[] { m } : new[] { m, m }).ToList();
            picks.Add(weighted[(int)(StableHash($"{playerId}:{day.DayNumber}:{difficulty}") % (ulong)weighted.Count)]);
        }

        return picks;
    }

    private static ulong StableHash(string s)
    {
        var h = 14695981039346656037UL;
        foreach (var ch in s)
        {
            h = (h ^ ch) * 1099511628211UL;
        }

        return h ^ (h >> 29);
    }

    private static IReadOnlyList<MissionDef> Parse(string picks) =>
        picks.Split(',').Select(id => ById.GetValueOrDefault(id)).OfType<MissionDef>().ToList();

    public MissionsView View(string playerId)
    {
        var day = _calendar.Today;
        var row = _db.Read(ctx => ctx.MissionDays.AsNoTracking().FirstOrDefault(r => r.PlayerId == playerId && r.Day == day));
        var defs = row is null ? Pick(playerId, day) : Parse(row.Picks);
        var progress = row is null ? new[] { 0, 0, 0 } : new[] { row.Progress0, row.Progress1, row.Progress2 };
        var missions = defs.Select((d, i) => new MissionView(d.Id, d.Kind.ToString(), DifficultyNames[d.Difficulty], d.Title, d.Target,
            Math.Min(progress[i], d.Target), progress[i] >= d.Target, RoundPointsFor(d.Difficulty))).ToList();
        return new MissionsView(day.ToString("yyyy-MM-dd"), _calendar.NextReset, missions, missions.All(m => m.Done), _o.AllDoneCoins, row?.BonusPaid ?? false);
    }

    /// <summary>
    /// Adds progress for the player's missions today and pays any that this finishes (and the all-three bonus). Returns what was finished
    /// just now. Never throws: a mission that can't be recorded must not break the match or the hunt that triggered it.
    /// </summary>
    public IReadOnlyList<MissionDone> Record(string playerId, IReadOnlyDictionary<MissionKind, int> counts)
    {
        if (!Eligible(playerId) || counts.Count == 0 || counts.Values.All(v => v <= 0))
        {
            return [];
        }

        var day = _calendar.Today;
        var picks = Pick(playerId, day);
        if (!picks.Any(p => counts.GetValueOrDefault(p.Kind) > 0))
        {
            return [];
        }

        try
        {
            return _db.Tx(ctx =>
            {
                _db.LockPlayer(playerId);
                var row = ctx.MissionDays.AsNoTracking().FirstOrDefault(r => r.PlayerId == playerId && r.Day == day);
                var isNew = row is null;
                row ??= new MissionDayRow { PlayerId = playerId, Day = day, Picks = string.Join(',', picks.Select(p => p.Id)), UpdatedAt = _clock.UtcNow };

                var defs = Parse(row.Picks);
                var progress = new[] { row.Progress0, row.Progress1, row.Progress2 };
                var finished = new List<MissionDef>();
                for (var i = 0; i < defs.Count && i < 3; i++)
                {
                    var add = counts.GetValueOrDefault(defs[i].Kind);
                    if (add <= 0 || progress[i] >= defs[i].Target)
                    {
                        continue;
                    }

                    progress[i] = Math.Min(defs[i].Target, progress[i] + add);
                    if (progress[i] >= defs[i].Target)
                    {
                        finished.Add(defs[i]);
                    }
                }

                (row.Progress0, row.Progress1, row.Progress2) = (progress[0], progress[1], progress[2]);
                row.UpdatedAt = _clock.UtcNow;
                var allDone = defs.Select((d, i) => progress[i] >= d.Target).All(x => x);
                var payBonus = allDone && !row.BonusPaid;
                if (payBonus)
                {
                    row.BonusPaid = true;
                }

                if (isNew)
                {
                    ctx.MissionDays.Add(row);
                }
                else
                {
                    ctx.MissionDays.Update(row);
                }

                ctx.SaveChanges();
                ctx.ChangeTracker.Clear();

                var stamp = day.ToString("yyyyMMdd");
                var done = new List<MissionDone>();
                foreach (var d in finished)
                {
                    var rp = RoundPointsFor(d.Difficulty);
                    if (rp > 0)
                    {
                        _economy.Post(playerId, Currency.RoundPoints, rp, RewardReason, "mission", d.Id, $"mission:{playerId}:{stamp}:{d.Id}", "missions");
                    }

                    done.Add(new MissionDone(d.Id, d.Title, rp, false, 0));
                }

                if (payBonus && _o.AllDoneCoins > 0)
                {
                    _economy.Post(playerId, Currency.GameCoins, _o.AllDoneCoins, BonusReason, "mission", stamp, $"mission:{playerId}:{stamp}:all", "missions");
                    _notices.Add(playerId, "missions", "All 3 daily missions done!", $"{_o.AllDoneCoins} Game Coins are yours. New missions at midnight.", coins: _o.AllDoneCoins);
                }

                if (payBonus && done.Count > 0)
                {
                    done[^1] = done[^1] with { AllDone = true, BonusCoins = _o.AllDoneCoins };
                }

                return (IReadOnlyList<MissionDone>)done;
            });
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "Mission progress for {PlayerId} could not be recorded", playerId);
            return [];
        }
    }

    public IReadOnlyList<MissionDone> Record(string playerId, MissionKind kind, int count = 1) =>
        Record(playerId, new Dictionary<MissionKind, int> { [kind] = count });

    /// <summary>
    /// A finished match: progress for each Lagos Life player in it. Only matches against people count (never the computer or a story level,
    /// whose clear is recorded by the story itself); a player who left early gets their hits and slaps but not the match.
    /// </summary>
    public IReadOnlyDictionary<string, IReadOnlyList<MissionDone>> OnMatchFinished(MatchState s, bool stakes)
    {
        var result = new Dictionary<string, IReadOnlyList<MissionDone>>();
        if (s.VsComputer || s.Story is not null || s.CancelReason is not null || s.Players.Count(p => !p.IsBot) < 2)
        {
            return result;
        }

        foreach (var p in s.Players.Where(p => !p.IsBot && Eligible(p.PlayerId)))
        {
            var counts = new Dictionary<MissionKind, int>();
            void Add(MissionKind k, int n = 1)
            {
                if (n > 0)
                {
                    counts[k] = counts.GetValueOrDefault(k) + n;
                }
            }

            var played = s.Rounds.Any(r => r.Result is not null);
            if (played && !p.Abandoned)
            {
                Add(MissionKind.PlayPeople);
                if (s.Score.Outcome == MatchOutcome.Won && s.Score.Winners.Contains(p.PlayerId))
                {
                    Add(MissionKind.WinPeople);
                    if (stakes)
                    {
                        Add(MissionKind.WinStaked);
                    }
                }
            }

            Add(MissionKind.ExactTotal, s.Rounds.Count(r => r.Result is { } res && res.Winners.Contains(p.PlayerId)));
            foreach (var d in s.Duels.Where(d => d.Result is not null))
            {
                var r = d.Result!;
                var landed = r.Outcome is DuelOutcome.Hit or DuelOutcome.Glancing;
                if (d.SlapperId == p.PlayerId && landed && r.Slapper.Rating is PressRating.Great or PressRating.Perfect)
                {
                    Add(MissionKind.GreatSlap);
                    if (r.Slapper.Rating == PressRating.Perfect)
                    {
                        Add(MissionKind.PerfectSlap);
                    }
                }

                if (d.DefenderId == p.PlayerId && r.Outcome == DuelOutcome.Dodged)
                {
                    Add(MissionKind.Dodge);
                }
            }

            var done = Record(p.PlayerId, counts);
            if (done.Count > 0)
            {
                result[p.PlayerId] = done;
            }
        }

        return result;
    }
}
