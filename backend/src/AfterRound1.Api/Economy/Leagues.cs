using System.Globalization;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Economy;

/// <summary>
/// Weekly leagues (section "Leagues"): Bronze, Silver, Gold, Diamond, Crown, for every player with an account (web, app and Lagos Life
/// together; not guests or bots). Everyone starts in Bronze. A player's first counted Round Points of the week (matches against people,
/// and Lagos Life's daily missions) put them in a group of <see cref="GroupSize"/> in their league, filled in the order people join. When
/// the Lagos week ends (Sunday midnight) the top <see cref="PromoteTop"/> of each group move up and the bottom <see cref="RelegateBottom"/>
/// drop down (a group that isn't full moves the same share of its size: 1 in 6). The top 3 places pay the league's coins, but only to Lagos
/// Life players: everyone else ranks and moves like anybody, and a top-3 finish tells them what they would have won playing from Lagos
/// Life. Skipping a week keeps your league.
/// </summary>
public sealed class LeagueOptions
{
    public const string Section = "Leagues";

    public int GroupSize { get; set; } = 30;
    public int PromoteTop { get; set; } = 5;
    public int RelegateBottom { get; set; } = 5;

    /// <summary>Coins for 1st, 2nd and 3rd in a group, per league.</summary>
    public long[] BronzePrizes { get; set; } = [50, 30, 20];
    public long[] SilverPrizes { get; set; } = [120, 80, 50];
    public long[] GoldPrizes { get; set; } = [300, 200, 120];
    public long[] DiamondPrizes { get; set; } = [700, 450, 250];
    public long[] CrownPrizes { get; set; } = [1_500, 1_000, 500];

    /// <summary>Where players outside Lagos Life are sent to play for the prizes.</summary>
    public string LagosLifeUrl { get; set; } = "https://lagoslife.app";

    public long[] PrizesFor(int tier) => tier switch
    {
        0 => BronzePrizes,
        1 => SilverPrizes,
        2 => GoldPrizes,
        3 => DiamondPrizes,
        _ => CrownPrizes,
    };
}

/// <summary>The leagues, lowest first.</summary>
public static class Leagues
{
    public static readonly string[] Names = ["Bronze", "Silver", "Gold", "Diamond", "Crown"];
    public const int Top = 4;

    public static string Name(int tier) => Names[Math.Clamp(tier, 0, Top)];

    /// <summary>How many of a group of <paramref name="size"/> move: <paramref name="full"/> of a full group, the same share (rounded up) of a smaller one.</summary>
    public static int Moving(int size, int groupSize, int full) =>
        size <= 0 || full <= 0 ? 0 : size >= groupSize ? full : Math.Max(1, (int)Math.Ceiling(size * (double)full / groupSize));

    /// <summary>Where finishing <paramref name="rank"/> of <paramref name="size"/> in <paramref name="tier"/> takes you: up, down or stay (and the new league).</summary>
    public static (string Outcome, int NewTier) Outcome(int rank, int size, int tier, LeagueOptions o)
    {
        var up = Moving(size, o.GroupSize, o.PromoteTop);
        var down = Moving(size, o.GroupSize, o.RelegateBottom);
        if (rank <= up)
        {
            return tier < Top ? ("up", tier + 1) : ("stay", tier);
        }

        return rank > size - down && tier > 0 ? ("down", tier - 1) : ("stay", tier);
    }

    public static long Prize(int rank, int tier, LeagueOptions o)
    {
        var prizes = o.PrizesFor(tier);
        return rank >= 1 && rank <= prizes.Length ? prizes[rank - 1] : 0;
    }
}

/// <summary>A Lagos week: Monday 00:00 to the next Monday 00:00, Lagos time, labelled by its ISO week (<c>2026-W42</c>).</summary>
public sealed record LeagueWeek(string Label, DateTimeOffset Start, DateTimeOffset End);

/// <summary><paramref name="LagosLife"/>: plays from Lagos Life, so a top-3 finish pays coins.</summary>
public sealed record LeagueRowView(int Rank, string PlayerId, string DisplayName, string AvatarId, long Points, bool IsMe, string? Zone, bool LagosLife = false);

public sealed record LeagueTierView(int Tier, string Name, IReadOnlyList<long> Prizes);

/// <summary><paramref name="MissedPrizeCoins"/>: what a top-3 finish would have paid from Lagos Life (players outside it win no coins).</summary>
public sealed record LeagueResultView(string Week, int Tier, string League, int Rank, int Size, string Outcome, int NewTier, string NewLeague, long PrizeCoins,
    long MissedPrizeCoins = 0);

public sealed record LeagueView(
    string Week,
    DateTimeOffset EndsAt,
    int Tier,
    string League,
    IReadOnlyList<LeagueTierView> Tiers,
    int GroupSize,
    int PromoteTop,
    int RelegateBottom,
    IReadOnlyList<LeagueRowView>? Group,
    LeagueRowView? Me,
    LeagueResultView? Last,
    bool PrizeEligible,
    bool CanJoin,
    string LagosLifeUrl);

/// <summary>
/// League membership and points. <see cref="AddPoints"/> runs inside the ledger transaction that credits the Round Points
/// (EconomyService), so a league never counts points the ledger doesn't have. A player's league for a week is worked out from their last
/// group (its final standing is fixed once its week is over), so nobody waits for the weekly settlement to start the new week.
/// </summary>
public sealed class LeagueService
{
    private readonly Db _db;
    private readonly InMemoryStore _store;
    private readonly GameCalendar _calendar;
    private readonly ISystemClock _clock;
    private readonly LeagueOptions _o;

    public LeagueService(Db db, InMemoryStore store, GameCalendar calendar, ISystemClock clock, IOptions<LeagueOptions> options)
    {
        _db = db;
        _store = store;
        _calendar = calendar;
        _clock = clock;
        _o = options.Value;
    }

    public LeagueOptions Options => _o;

    /// <summary>Plays in the leagues: any account (web, app or Lagos Life), never a guest or a bot.</summary>
    public bool CanPlay(Player? p) => p is { IsBot: false, IsGuest: false };

    /// <summary>Wins the league's coins for a top-3 finish: Lagos Life players only.</summary>
    /// <summary>League coins go to Lagos Life players from the live world (sandbox testers buy coins with test payments).</summary>
    public static bool PrizeEligible(Player? p) => p is { IsVatarLive: true, IsBot: false };

    public LeagueWeek WeekOf(DateTimeOffset at)
    {
        var day = _calendar.DayOf(at);
        var monday = day.AddDays(-(((int)day.DayOfWeek + 6) % 7));
        var date = monday.ToDateTime(TimeOnly.MinValue);
        return new LeagueWeek($"{ISOWeek.GetYear(date)}-W{ISOWeek.GetWeekOfYear(date):00}", _calendar.StartOf(monday), _calendar.StartOf(monday.AddDays(7)));
    }

    public LeagueWeek CurrentWeek => WeekOf(_clock.UtcNow);

    /// <summary>Adds counted Round Points to the player's group this week, joining a group first if this is their first this week.</summary>
    public void AddPoints(string playerId, long amount, DateTimeOffset at)
    {
        if (amount <= 0)
        {
            return;
        }

        var week = WeekOf(at);
        _db.Tx(ctx =>
        {
            // The context doesn't track queries: changes are explicit updates.
            if (ctx.LeagueMembers.Where(m => m.Week == week.Label && m.PlayerId == playerId)
                    .ExecuteUpdate(u => u.SetProperty(m => m.Points, m => m.Points + amount).SetProperty(m => m.LastPointAt, at)) > 0)
            {
                return;
            }

            var tier = TierFor(ctx, playerId, week.Label);
            // One joiner at a time per league and week, across API instances: groups fill up to their size, never past it.
            ctx.Database.ExecuteSql($"SELECT pg_advisory_xact_lock({GroupLockKey(week.Label, tier)})");
            var group = ctx.LeagueGroups.Where(g => g.Week == week.Label && g.Tier == tier && g.Members < _o.GroupSize).OrderBy(g => g.CreatedAt).FirstOrDefault();
            if (group is null)
            {
                group = new LeagueGroupRow { Id = Ids.New("lg"), Week = week.Label, Tier = tier, CreatedAt = at, Members = 1 };
                ctx.LeagueGroups.Add(group);
            }
            else
            {
                var id = group.Id;
                ctx.LeagueGroups.Where(g => g.Id == id).ExecuteUpdate(u => u.SetProperty(g => g.Members, g => g.Members + 1));
            }

            ctx.LeagueMembers.Add(new LeagueMemberRow
            {
                Week = week.Label,
                PlayerId = playerId,
                GroupId = group.Id,
                Tier = tier,
                Points = amount,
                JoinedAt = at,
                LastPointAt = at,
            });
            ctx.SaveChanges();
        });
    }

    private static long GroupLockKey(string week, int tier)
    {
        // A stable 64-bit key (FNV-1a) for "league:{week}:{tier}".
        var h = 14695981039346656037UL;
        foreach (var ch in $"league:{week}:{tier}")
        {
            h = (h ^ ch) * 1099511628211UL;
        }

        return unchecked((long)h);
    }

    /// <summary>The player's league for <paramref name="week"/>: from their last group before it (Bronze if they never played a league week).</summary>
    private int TierFor(GameDbContext ctx, string playerId, string week)
    {
        var last = ctx.LeagueMembers.AsNoTracking().Where(m => m.PlayerId == playerId && string.Compare(m.Week, week) < 0)
            .OrderByDescending(m => m.Week).FirstOrDefault();
        return last is null ? 0 : Result(ctx, last).NewTier;
    }

    /// <summary>How a finished week went: the stored result once settled, else worked out from the group's final standings.</summary>
    private LeagueResultView Result(GameDbContext ctx, LeagueMemberRow m)
    {
        int rank, size;
        if (m.FinalRank is { } settled && m.Outcome is not null)
        {
            rank = settled;
            size = ctx.LeagueMembers.Count(x => x.GroupId == m.GroupId);
        }
        else
        {
            var group = ctx.LeagueMembers.AsNoTracking().Where(x => x.GroupId == m.GroupId);
            size = group.Count();
            rank = 1 + group.Count(x => x.Points > m.Points || (x.Points == m.Points && x.LastPointAt < m.LastPointAt));
        }

        var (outcome, newTier) = m.Outcome is { } o ? (o, o == "up" ? Math.Min(m.Tier + 1, Leagues.Top) : o == "down" ? Math.Max(m.Tier - 1, 0) : m.Tier) : Leagues.Outcome(rank, size, m.Tier, _o);
        var placePrize = Leagues.Prize(rank, m.Tier, _o);
        var eligible = PrizeEligible(_store.Players.GetValueOrDefault(m.PlayerId));
        var prize = m.SettledAt is not null ? m.PrizeCoins : eligible ? placePrize : 0;
        return new LeagueResultView(m.Week, m.Tier, Leagues.Name(m.Tier), rank, size, outcome, newTier, Leagues.Name(newTier), prize, eligible ? 0 : placePrize);
    }

    /// <summary>The player's league page: this week's group (if they've joined one), their league, the prizes and last week's result.</summary>
    public LeagueView View(string playerId)
    {
        var week = CurrentWeek;
        return _db.Read(ctx =>
        {
            var mine = ctx.LeagueMembers.AsNoTracking().FirstOrDefault(m => m.Week == week.Label && m.PlayerId == playerId);
            var previous = ctx.LeagueMembers.AsNoTracking().Where(m => m.PlayerId == playerId && string.Compare(m.Week, week.Label) < 0)
                .OrderByDescending(m => m.Week).FirstOrDefault();
            var last = previous is null ? null : Result(ctx, previous);
            var tier = mine?.Tier ?? last?.NewTier ?? 0;

            List<LeagueRowView>? group = null;
            LeagueRowView? me = null;
            if (mine is not null)
            {
                var members = ctx.LeagueMembers.AsNoTracking().Where(m => m.GroupId == mine.GroupId)
                    .OrderByDescending(m => m.Points).ThenBy(m => m.LastPointAt).ThenBy(m => m.PlayerId).ToList();
                var up = Leagues.Moving(members.Count, _o.GroupSize, _o.PromoteTop);
                var down = Leagues.Moving(members.Count, _o.GroupSize, _o.RelegateBottom);
                group = members.Select((m, i) =>
                {
                    var rank = i + 1;
                    var zone = rank <= up && tier < Leagues.Top ? "up" : rank > members.Count - down && rank > up && tier > 0 ? "down" : null;
                    var p = _store.Players.GetValueOrDefault(m.PlayerId);
                    return new LeagueRowView(rank, m.PlayerId, p?.DisplayName ?? "Player", p?.AvatarId ?? "", m.Points, m.PlayerId == playerId, zone, PrizeEligible(p));
                }).ToList();
                me = group.FirstOrDefault(r => r.IsMe);
            }

            var tiers = Enumerable.Range(0, Leagues.Top + 1).Select(t => new LeagueTierView(t, Leagues.Name(t), _o.PrizesFor(t))).ToList();
            var viewer = _store.Players.GetValueOrDefault(playerId);
            return new LeagueView(week.Label, week.End, tier, Leagues.Name(tier), tiers, _o.GroupSize, _o.PromoteTop, _o.RelegateBottom, group, me,
                last is not null && previous!.Week == WeekOf(week.Start.AddDays(-1)).Label ? last : null, PrizeEligible(viewer), CanPlay(viewer), _o.LagosLifeUrl);
        });
    }

    /// <summary>Groups of finished weeks that haven't been settled yet (oldest first).</summary>
    public IReadOnlyList<string> UnsettledGroups()
    {
        var current = CurrentWeek.Label;
        return _db.Read(ctx => ctx.LeagueGroups.AsNoTracking().Where(g => g.SettledAt == null && string.Compare(g.Week, current) < 0)
            .OrderBy(g => g.Week).ThenBy(g => g.CreatedAt).Select(g => g.Id).Take(500).ToList());
    }
}

/// <summary>
/// Settles each finished league week (every 5 minutes, any groups still open from a past week): final ranks, up/down/stay, the top 3's
/// coins and a notice for everyone. One member at a time (row lock, a ledger key per prize), so a restart or a second API instance never
/// pays twice.
/// </summary>
public sealed class LeagueSettlementService : BackgroundService
{
    private readonly LeagueService _leagues;
    private readonly Db _db;
    private readonly InMemoryStore _store;
    private readonly EconomyService _economy;
    private readonly NoticeService _notices;
    private readonly ISystemClock _clock;
    private readonly ILogger<LeagueSettlementService> _log;

    public LeagueSettlementService(LeagueService leagues, Db db, InMemoryStore store, EconomyService economy, NoticeService notices, ISystemClock clock,
        ILogger<LeagueSettlementService> log)
    {
        _leagues = leagues;
        _db = db;
        _store = store;
        _economy = economy;
        _notices = notices;
        _clock = clock;
        _log = log;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(5));
        do
        {
            try
            {
                SettleFinishedWeeks();
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "League settlement failed; retrying in 5 minutes");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    /// <summary>Settles every open group of a finished week. Returns how many groups were settled.</summary>
    public int SettleFinishedWeeks()
    {
        var groups = _leagues.UnsettledGroups();
        foreach (var id in groups)
        {
            SettleGroup(id);
        }

        return groups.Count;
    }

    private void SettleGroup(string groupId)
    {
        var o = _leagues.Options;
        var members = _db.Read(ctx => ctx.LeagueMembers.AsNoTracking().Where(m => m.GroupId == groupId)
            .OrderByDescending(m => m.Points).ThenBy(m => m.LastPointAt).ThenBy(m => m.PlayerId).ToList());
        var now = _clock.UtcNow;
        for (var i = 0; i < members.Count; i++)
        {
            var m = members[i];
            var rank = i + 1;
            if (m.SettledAt is not null)
            {
                continue;
            }

            var (outcome, newTier) = Leagues.Outcome(rank, members.Count, m.Tier, o);
            var player = _store.Players.GetValueOrDefault(m.PlayerId);
            // Prizes are for Lagos Life players; suspended players keep their place but win nothing. A place's prize is never handed down.
            var placePrize = Leagues.Prize(rank, m.Tier, o);
            var prize = !LeagueService.PrizeEligible(player) || player!.IsSuspendedAt(now) ? 0 : placePrize;
            var missed = player is not null && !LeagueService.PrizeEligible(player) ? placePrize : 0;
            _db.Tx(ctx =>
            {
                _db.LockPlayer(m.PlayerId);
                var row = ctx.LeagueMembers.FromSql($"SELECT * FROM league_members WHERE week = {m.Week} AND player_id = {m.PlayerId} FOR UPDATE").AsEnumerable().FirstOrDefault();
                if (row is null || row.SettledAt is not null)
                {
                    return;
                }

                row.FinalRank = rank;
                row.Outcome = outcome;
                row.PrizeCoins = prize;
                row.SettledAt = now;
                ctx.LeagueMembers.Update(row);
                ctx.SaveChanges();
                ctx.ChangeTracker.Clear();
                if (prize > 0)
                {
                    _economy.Post(m.PlayerId, Currency.GameCoins, prize, "league_prize", "league", groupId, $"league:{m.Week}:{m.PlayerId}", "league");
                }

                if (player is not null)
                {
                    var (title, body) = Notice(m, rank, members.Count, outcome, newTier, prize, missed);
                    // A drop is news, not a celebration (the app shows "league_down" without confetti).
                    _notices.Add(m.PlayerId, outcome == "down" ? "league_down" : "league", title, body, coins: prize > 0 ? prize : null);
                }
            });
        }

        _db.Tx(ctx =>
        {
            ctx.LeagueGroups.Where(g => g.Id == groupId && g.SettledAt == null).ExecuteUpdate(u => u.SetProperty(g => g.SettledAt, now));
        });
        _log.LogInformation("League group {GroupId} settled ({Members} players)", groupId, members.Count);
    }

    private static (string Title, string Body) Notice(LeagueMemberRow m, int rank, int size, string outcome, int newTier, long prize, long missed)
    {
        var league = Leagues.Name(m.Tier);
        var placed = $"You finished #{rank} of {size} in your {league} League group for {m.Week}.";
        // Outside Lagos Life a top-3 finish pays nothing: say what it would have paid, and where to play for it (in the only words Vatar
        // allows us with the name in them: "available in Lagos Life").
        var coins = prize > 0 ? $" {prize:N0} Game Coins are yours." : missed > 0 ? $" After Round 1 is also available in Lagos Life: there, that finish wins {missed:N0} Game Coins." : "";
        return outcome switch
        {
            "up" => ($"Promoted to {Leagues.Name(newTier)} League!", $"{placed}{coins} The {Leagues.Name(newTier)} League pays bigger prizes."),
            "down" => ($"Down to {Leagues.Name(newTier)} League", $"{placed} Win your way back up this week."),
            _ => (prize > 0 ? $"#{rank} in {league} League!" : $"You stay in {league} League", $"{placed}{coins}"),
        };
    }
}
