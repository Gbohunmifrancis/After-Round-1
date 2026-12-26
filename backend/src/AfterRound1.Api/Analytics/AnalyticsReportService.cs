using System.Collections.Concurrent;
using System.Diagnostics;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Api.Story;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Npgsql;
using NpgsqlTypes;

namespace AfterRound1.Api.Analytics;

public sealed record AnalyticsKpis(
    long ActiveUsers, double AvgDau, long Dau, long Wau, long Mau, double Stickiness,
    long NewGuests, long NewAccounts, long Conversions, long GuestsCreatedInRangeConverted, double ConversionRate,
    int OnlineNow, int InMatchNow, int PeakOnline, DateTimeOffset? PeakOnlineAt,
    long Matches, long Sessions, double AvgSessionSeconds,
    long CoinsEarned, long CoinsSpent, long CoinsBought, long CoinsGifted, long CoinsTakenBack,
    long Duels, long DuelCoinsMoved, long? DistinctDevices,
    long NewLagosLife = 0, long ActiveLagosLife = 0);

public sealed record ActiveDay(DateOnly Day, long Dau, long Wau, long Mau, double Stickiness);
/// <summary><paramref name="LagosLife"/>: of <paramref name="Accounts"/>, those made by opening the game inside Lagos Life.</summary>
public sealed record SignupDay(DateOnly Day, long Guests, long Accounts, long Conversions, long LagosLife = 0);
public sealed record CohortRow(DateOnly Day, long Size, long? D1, long? D7, long? D30);
public sealed record OnlineDay(DateOnly Day, int Peak, int PeakInMatch, int Samples);
public sealed record MatchDay(DateOnly Day, string Mode, long Matches);
public sealed record SessionDay(DateOnly Day, long Sessions, long Players, double AvgSeconds, double MedianSeconds);
public sealed record StoryFunnelRow(int Number, string LevelId, string Opponent, long Reached, long Cleared, long ClearedInRange);
public sealed record EconomyDay(DateOnly Day, long Earned, long Spent, long Bought, long Gifted, long TakenBack, long DuelWon, long DuelLost, long Reversed, long Other);
public sealed record LedgerReasonRow(DateOnly Day, string Reason, string Direction, string Category, long Coins, long Entries);
/// <summary>Money in per day, currency and source: "web" (coin-pack checkout orders) or "google_play" (Android in-app purchases, at Google's listed price before its fee).</summary>
public sealed record RevenueDay(DateOnly Day, string Currency, long Orders, decimal Amount, long Refunds, decimal Refunded, string Source = "web");
public sealed record DuelDay(DateOnly Day, long Duels, long CoinsWon, long CoinsLost);
/// <summary>One app on one day: people who used it, people who played a match on it, and the matches they played there.</summary>
public sealed record PlatformDay(DateOnly Day, string Platform, long Active, long Played, long Matches);
public sealed record PlatformTotal(string Platform, long Active, long Played, long Matches);

/// <summary>
/// Web vs mobile vs Lagos Life over the range (docs/analytics.md, "Platforms"). Mobile is the Android and iOS apps together; Lagos Life
/// players (accounts made inside Lagos Life) are their own platform, never counted as web.
/// </summary>
public sealed record PlatformSplit(IReadOnlyList<PlatformTotal> Totals, long WebOnly, long MobileOnly, long Both, IReadOnlyList<PlatformDay> Days, long LagosLife = 0);

public sealed record TopPlayerRow(string PlayerId, string DisplayName, string? Username, string Role, long Matches, long Wins, long RoundPoints, long Coins, long ActiveDays, bool LagosLife = false);

public sealed record AnalyticsReport(
    string TimeZone, DateOnly From, DateOnly To, DateOnly Today, bool IncludeAdmins, DateTimeOffset GeneratedAt, long QueryMs,
    AnalyticsKpis Kpis,
    IReadOnlyList<ActiveDay> Active,
    IReadOnlyList<SignupDay> Signups,
    IReadOnlyList<CohortRow> Retention,
    IReadOnlyList<OnlineDay> Online,
    IReadOnlyList<MatchDay> Matches,
    IReadOnlyList<SessionDay> Sessions,
    IReadOnlyList<StoryFunnelRow> StoryFunnel,
    IReadOnlyList<EconomyDay> Economy,
    IReadOnlyList<LedgerReasonRow> EconomyByReason,
    IReadOnlyList<RevenueDay> Revenue,
    IReadOnlyList<DuelDay> Duels,
    IReadOnlyList<TopPlayerRow> TopPlayers,
    PlatformSplit Platforms);

/// <summary>
/// The admin Analytics page. PostgreSQL is the source of truth and every figure is an exact count over durable rows (definitions in
/// docs/analytics.md): people are counted by player id (a guest who signs up keeps their id, so stays one person), bots never count and
/// admins are left out unless asked for. Days are calendar days in <c>Calendar:TimeZone</c>, bucketed by PostgreSQL with the same zone.
/// Each query is a range scan on an index; the whole report is cached for <c>Analytics:ReportCacheSeconds</c> per (range, admins) key.
/// </summary>
public sealed class AnalyticsReportService
{
    /// <summary>A row of player <c>p</c> (LEFT JOINed on the row's player id) that counts: a person (not a bot), and not an admin unless included.
    /// A player id with no <c>players</c> row is a guest the sweeper removed: still a person who was here.</summary>
    private const string Human = "(p.id IS NULL OR (NOT p.is_bot AND (@admins OR p.role <> 'admin')))";

    /// <summary>
    /// The days each Lagos Life player finished a match on: all that is known of when they play (<see cref="ActivityTracker"/> skips them).
    /// From the 30-day window before the range to the last retention day after it.
    /// </summary>
    private const string LagosDays = """
        (SELECT mp.player_id, (mp.ended_at AT TIME ZONE @tz)::date AS day, mp.match_id
         FROM match_participants mp JOIN players v ON v.id = mp.player_id AND v.vatar_id IS NOT NULL
         WHERE NOT mp.is_bot AND mp.ended_at >= (@lo::timestamp AT TIME ZONE @tz) AND mp.ended_at < ((@to::date + 31)::timestamp AT TIME ZONE @tz))
        """;

    /// <summary>Who used the game on which day: recorded for everyone on our own site and apps, from their matches for Lagos Life players.</summary>
    private const string ActivityDays = $"(SELECT player_id, day FROM player_activity_days UNION SELECT player_id, day FROM {LagosDays} l)";

    private readonly Db _db;
    private readonly GameCalendar _calendar;
    private readonly ISystemClock _clock;
    private readonly AnalyticsWorker _worker;
    private readonly AnalyticsOptions _options;
    private readonly ConcurrentDictionary<string, (long At, AnalyticsReport Report)> _cache = new();

    public AnalyticsReportService(Db db, GameCalendar calendar, ISystemClock clock, AnalyticsWorker worker, IOptions<AnalyticsOptions> options)
    {
        _db = db;
        _calendar = calendar;
        _clock = clock;
        _worker = worker;
        _options = options.Value;
    }

    public AnalyticsReport Report(DateOnly? from, DateOnly? to, bool includeAdmins = false, bool fresh = false)
    {
        var today = _calendar.Today;
        var end = to ?? today;
        var start = from ?? end.AddDays(-29);
        if (start > end)
        {
            (start, end) = (end, start);
        }

        if (end.DayNumber - start.DayNumber + 1 > _options.MaxRangeDays)
        {
            throw new ApiException("RANGE_TOO_LONG", $"Pick at most {_options.MaxRangeDays} days.");
        }

        var key = $"{start:yyyy-MM-dd}|{end:yyyy-MM-dd}|{includeAdmins}";
        var ttl = TimeSpan.FromSeconds(Math.Max(0, _options.ReportCacheSeconds));
        if (!fresh && _cache.TryGetValue(key, out var hit) && Stopwatch.GetElapsedTime(hit.At) < ttl)
        {
            return hit.Report;
        }

        var report = Build(start, end, today, includeAdmins);
        _cache[key] = (Stopwatch.GetTimestamp(), report);
        foreach (var (k, v) in _cache)
        {
            if (Stopwatch.GetElapsedTime(v.At) > ttl * 4)
            {
                _cache.TryRemove(k, out _);
            }
        }

        return report;
    }

    private AnalyticsReport Build(DateOnly from, DateOnly to, DateOnly today, bool admins)
    {
        var sw = Stopwatch.StartNew();
        var q = new Q(_db, new()
        {
            ["from"] = (from, NpgsqlDbType.Date),
            ["to"] = (to, NpgsqlDbType.Date),
            ["lo"] = (from.AddDays(-29), NpgsqlDbType.Date),
            ["tz"] = (_calendar.ZoneId, NpgsqlDbType.Text),
            ["from_utc"] = (_calendar.StartOf(from).UtcDateTime, NpgsqlDbType.TimestampTz),
            ["to_utc"] = (_calendar.StartOf(to.AddDays(1)).UtcDateTime, NpgsqlDbType.TimestampTz),
            ["admins"] = (admins, NpgsqlDbType.Boolean),
        });

        // ---- DAU / WAU / MAU. A row (player, day) keeps that player in the 7-day (30-day) window until day+7 (day+30) or their next active
        // day, whichever comes first; those intervals never overlap for one player, so a running sum of +1/-1 events over the days is the exact
        // distinct count, in one pass over the rows (instead of a COUNT(DISTINCT) per day and window).
        var active = q.Rows($"""
            WITH a AS (
              SELECT a.player_id, a.day, lead(a.day) OVER (PARTITION BY a.player_id ORDER BY a.day) AS nxt
              FROM {ActivityDays} a LEFT JOIN players p ON p.id = a.player_id
              WHERE a.day BETWEEN @lo AND @to AND {Human}),
            e AS (
              SELECT day AS d, 1 AS dau, 1 AS wau, 1 AS mau FROM a
              UNION ALL SELECT day + 1, -1, 0, 0 FROM a
              UNION ALL SELECT LEAST(day + 7, COALESCE(nxt, day + 7)), 0, -1, 0 FROM a
              UNION ALL SELECT LEAST(day + 30, COALESCE(nxt, day + 30)), 0, 0, -1 FROM a),
            g AS (SELECT d, sum(dau) AS dau, sum(wau) AS wau, sum(mau) AS mau FROM e GROUP BY d),
            s AS (SELECT gs::date AS d FROM generate_series(@lo::date, @to::date, interval '1 day') gs),
            c AS (SELECT s.d, sum(COALESCE(g.dau, 0)) OVER w AS dau, sum(COALESCE(g.wau, 0)) OVER w AS wau, sum(COALESCE(g.mau, 0)) OVER w AS mau
                  FROM s LEFT JOIN g ON g.d = s.d WINDOW w AS (ORDER BY s.d))
            SELECT d, dau::bigint, wau::bigint, mau::bigint FROM c WHERE d >= @from ORDER BY d
            """, r => new ActiveDay(r.Date(0), r.Long(1), r.Long(2), r.Long(3), r.Long(3) == 0 ? 0 : Math.Round(r.Long(1) / (double)r.Long(3), 4)));

        var activeUsers = q.Scalar($"""
            SELECT count(DISTINCT a.player_id) FROM {ActivityDays} a LEFT JOIN players p ON p.id = a.player_id
            WHERE a.day BETWEEN @from AND @to AND {Human}
            """);

        var activeLagos = q.Scalar($"""
            SELECT count(DISTINCT a.player_id) FROM {LagosDays} a JOIN players p ON p.id = a.player_id
            WHERE a.day BETWEEN @from AND @to AND {Human}
            """);

        // ---- New people: guests vs accounts, and guests who signed up (same id: one person, counted once as a guest and once as a conversion).
        var signupRows = q.Rows($"""
            WITH ap AS (SELECT ap.*, p.vatar_id IS NOT NULL AS lagos FROM analytics_players ap LEFT JOIN players p ON p.id = ap.player_id WHERE {Human}),
            created AS (
              SELECT (created_at AT TIME ZONE @tz)::date AS d, count(*) FILTER (WHERE started_as_guest) AS guests, count(*) FILTER (WHERE NOT started_as_guest) AS accounts,
                     count(*) FILTER (WHERE NOT started_as_guest AND lagos) AS lagos
              FROM ap WHERE created_at >= @from_utc AND created_at < @to_utc GROUP BY 1),
            conv AS (
              SELECT (signed_up_at AT TIME ZONE @tz)::date AS d, count(*) AS conversions
              FROM ap WHERE started_as_guest AND signed_up_at >= @from_utc AND signed_up_at < @to_utc GROUP BY 1)
            SELECT s::date, COALESCE(created.guests, 0), COALESCE(created.accounts, 0), COALESCE(conv.conversions, 0), COALESCE(created.lagos, 0)
            FROM generate_series(@from::date, @to::date, interval '1 day') s
            LEFT JOIN created ON created.d = s::date LEFT JOIN conv ON conv.d = s::date ORDER BY 1
            """, r => new SignupDay(r.Date(0), r.Long(1), r.Long(2), r.Long(3), r.Long(4)));

        // Of the guests created in the range, how many have signed up by now.
        var guestCohort = q.Row($"""
            SELECT count(*), count(ap.signed_up_at) FROM analytics_players ap LEFT JOIN players p ON p.id = ap.player_id
            WHERE ap.started_as_guest AND ap.created_at >= @from_utc AND ap.created_at < @to_utc AND {Human}
            """, r => (Created: r.Long(0), Converted: r.Long(1)));

        // ---- Retention: people who first arrived on day D (guest or account), active again exactly on D+1 / D+7 / D+30.
        var retention = q.Rows($"""
            WITH c AS (
              SELECT ap.player_id, (ap.created_at AT TIME ZONE @tz)::date AS d0
              FROM analytics_players ap LEFT JOIN players p ON p.id = ap.player_id
              WHERE ap.created_at >= @from_utc AND ap.created_at < @to_utc AND {Human})
            SELECT c.d0, count(*), count(a1.player_id), count(a7.player_id), count(a30.player_id)
            FROM c
            LEFT JOIN {ActivityDays} a1 ON a1.player_id = c.player_id AND a1.day = c.d0 + 1
            LEFT JOIN {ActivityDays} a7 ON a7.player_id = c.player_id AND a7.day = c.d0 + 7
            LEFT JOIN {ActivityDays} a30 ON a30.player_id = c.player_id AND a30.day = c.d0 + 30
            GROUP BY c.d0 ORDER BY c.d0
            """, r =>
        {
            var d = r.Date(0);
            return new CohortRow(d, r.Long(1), d.AddDays(1) <= today ? r.Long(2) : null, d.AddDays(7) <= today ? r.Long(3) : null, d.AddDays(30) <= today ? r.Long(4) : null);
        });

        // ---- Concurrent players: the per-minute samples, peak per day.
        var online = q.Rows("""
            SELECT (at AT TIME ZONE @tz)::date, max(online), max(in_match), count(*)
            FROM online_samples WHERE at >= @from_utc AND at < @to_utc GROUP BY 1 ORDER BY 1
            """, r => new OnlineDay(r.Date(0), r.Int(1), r.Int(2), r.Int(3)));
        var peak = q.Row("""
            SELECT online, at FROM online_samples WHERE at >= @from_utc AND at < @to_utc ORDER BY online DESC, at LIMIT 1
            """, r => (Online: r.Int(0), At: (DateTimeOffset?)r.Time(1)));

        // ---- Matches per day by mode (finished matches with at least one counted person at the table).
        var matches = q.Rows($"""
            SELECT (r.ended_at AT TIME ZONE @tz)::date,
                   CASE WHEN r.ruleset_id LIKE 'story%' THEN 'Story' WHEN r.ranked THEN 'Ranked' WHEN r.mode = 'Group' THEN 'Group'
                        WHEN r.vs_computer THEN 'Computer' ELSE 'OneVsOne' END,
                   count(*)
            FROM match_records r
            WHERE r.ended_at >= @from_utc AND r.ended_at < @to_utc
              AND EXISTS (SELECT 1 FROM match_participants mp LEFT JOIN players p ON p.id = mp.player_id
                          WHERE mp.match_id = r.id AND NOT mp.is_bot AND {Human})
            GROUP BY 1, 2 ORDER BY 1, 2
            """, r => new MatchDay(r.Date(0), r.Str(1), r.Long(2)));

        // ---- Sessions: length = last disconnect (or last heartbeat minute for one still open) minus first connect.
        var sessions = q.Rows($"""
            WITH s AS (
              SELECT (s.started_at AT TIME ZONE @tz)::date AS d, s.player_id, extract(epoch FROM COALESCE(s.ended_at, s.last_seen_at) - s.started_at) AS secs
              FROM player_sessions s LEFT JOIN players p ON p.id = s.player_id
              WHERE s.started_at >= @from_utc AND s.started_at < @to_utc AND {Human})
            SELECT d, count(*), count(DISTINCT player_id), avg(secs)::float8, percentile_cont(0.5) WITHIN GROUP (ORDER BY secs)::float8
            FROM s GROUP BY d ORDER BY d
            """, r => new SessionDay(r.Date(0), r.Long(1), r.Long(2), Math.Round(r.Double(3), 1), Math.Round(r.Double(4), 1)));
        var sessionTotals = q.Row($"""
            SELECT count(*), COALESCE(avg(extract(epoch FROM COALESCE(s.ended_at, s.last_seen_at) - s.started_at)), 0)::float8
            FROM player_sessions s LEFT JOIN players p ON p.id = s.player_id
            WHERE s.started_at >= @from_utc AND s.started_at < @to_utc AND {Human}
            """, r => (Count: r.Long(0), Avg: Math.Round(r.Double(1), 1)));

        // ---- Story funnel: how many people reached (played) and cleared each level, in story order.
        var story = q.Rows($"""
            SELECT sp.level_id, count(*), count(sp.first_cleared_at),
                   count(*) FILTER (WHERE sp.first_cleared_at >= @from_utc AND sp.first_cleared_at < @to_utc)
            FROM story_level_progress sp LEFT JOIN players p ON p.id = sp.player_id
            WHERE {Human} GROUP BY sp.level_id
            """, r => (Level: r.Str(0), Reached: r.Long(1), Cleared: r.Long(2), InRange: r.Long(3))).ToDictionary(x => x.Level, StringComparer.OrdinalIgnoreCase);
        var funnel = StoryContentService.Levels.Select((l, i) =>
        {
            story.TryGetValue(l.Id, out var x);
            var opponent = l.IsFinale ? "The Council (finale)" : StoryContentService.Character(l.Opponent)?.Name ?? l.Opponent;
            return new StoryFunnelRow(i + 1, l.Id, opponent, x.Reached, x.Cleared, x.InRange);
        }).ToList();

        // ---- Economy: Game Coin flows per day and reason, straight from the ledger (holds and releases are temporary and left out).
        var byReason = q.Rows($"""
            SELECT (l.timestamp AT TIME ZONE @tz)::date, l.reason_code, l.direction, sum(l.amount)::bigint, count(*)
            FROM ledger_entries l LEFT JOIN players p ON p.id = l.player_id
            WHERE l.timestamp >= @from_utc AND l.timestamp < @to_utc AND l.currency = 'GameCoins' AND l.direction IN ('Credit', 'Debit', 'Capture') AND {Human}
            GROUP BY 1, 2, 3 ORDER BY 1, 2, 3
            """, r => new LedgerReasonRow(r.Date(0), r.Str(1), r.Str(2), Category(r.Str(1), r.Str(2)), r.Long(3), r.Long(4)));
        var economy = Days(from, to).Select(d =>
        {
            var rows = byReason.Where(x => x.Day == d).ToList();
            long Sum(string c) => rows.Where(x => x.Category == c).Sum(x => x.Coins);
            return new EconomyDay(d, Sum("earned"), Sum("spent"), Sum("bought"), Sum("gifted"), Sum("taken_back"), Sum("duel_won"), Sum("duel_lost"), Sum("reversed"), Sum("other"));
        }).ToList();

        // ---- Revenue: fulfilled orders on the day they were fulfilled, refunds on the day they were refunded (amounts as charged).
        var revenue = q.Rows($"""
            WITH o AS (SELECT o.* FROM payment_orders o LEFT JOIN players p ON p.id = o.player_id WHERE {Human}),
            f AS (SELECT (fulfilled_at AT TIME ZONE @tz)::date AS d, currency, count(*) AS n, sum(amount::numeric) AS amt
                  FROM o WHERE fulfilled_at >= @from_utc AND fulfilled_at < @to_utc GROUP BY 1, 2),
            r AS (SELECT (refunded_at AT TIME ZONE @tz)::date AS d, currency, count(*) AS n, sum(amount::numeric) AS amt
                  FROM o WHERE refunded_at >= @from_utc AND refunded_at < @to_utc GROUP BY 1, 2)
            SELECT COALESCE(f.d, r.d), COALESCE(f.currency, r.currency), COALESCE(f.n, 0), COALESCE(f.amt, 0), COALESCE(r.n, 0), COALESCE(r.amt, 0)
            FROM f FULL JOIN r ON r.d = f.d AND r.currency = f.currency ORDER BY 1, 2
            """, r => new RevenueDay(r.Date(0), r.Str(1), r.Long(2), r.Dec(3), r.Long(4), r.Dec(5)));
        revenue.AddRange(q.Rows($"""
            SELECT (g.credited_at AT TIME ZONE @tz)::date, COALESCE(g.currency, '?'), count(*), COALESCE(sum(g.amount), 0)
            FROM google_play_purchases g LEFT JOIN players p ON p.id = g.player_id
            WHERE g.credited_at >= @from_utc AND g.credited_at < @to_utc AND {Human}
            GROUP BY 1, 2 ORDER BY 1, 2
            """, r => new RevenueDay(r.Date(0), r.Str(1), r.Long(2), r.Dec(3), 0, 0, "google_play")));
        // Lagos Life (Vatar) pay-sheet sales, gross as paid (Vatar keeps 30%); sandbox purchases are left out.
        revenue.AddRange(q.Rows($"""
            SELECT (v.credited_at AT TIME ZONE @tz)::date, v.currency, count(*), COALESCE(sum(v.amount), 0)
            FROM vatar_purchases v LEFT JOIN players p ON p.id = v.player_id
            WHERE v.mode = 'live' AND v.credited_at >= @from_utc AND v.credited_at < @to_utc AND {Human}
            GROUP BY 1, 2 ORDER BY 1, 2
            """, r => new RevenueDay(r.Date(0), r.Str(1), r.Long(2), r.Dec(3), 0, 0, "lagos_life")));

        // ---- Slap duels: duels played (from the match records) and the coins people won and lost in them (ledger transfers).
        var duelCounts = q.Rows($"""
            SELECT (r.ended_at AT TIME ZONE @tz)::date, sum(jsonb_array_length(r.duels))::bigint
            FROM match_records r
            WHERE r.ended_at >= @from_utc AND r.ended_at < @to_utc AND jsonb_typeof(r.duels) = 'array'
              AND EXISTS (SELECT 1 FROM match_participants mp LEFT JOIN players p ON p.id = mp.player_id WHERE mp.match_id = r.id AND NOT mp.is_bot AND {Human})
            GROUP BY 1
            """, r => (Day: r.Date(0), Duels: r.Long(1))).ToDictionary(x => x.Day, x => x.Duels);
        var duels = Days(from, to).Select(d => new DuelDay(d, duelCounts.GetValueOrDefault(d),
            byReason.Where(x => x.Day == d && x.Category == "duel_won").Sum(x => x.Coins), byReason.Where(x => x.Day == d && x.Category == "duel_lost").Sum(x => x.Coins))).ToList();

        // ---- Top players in the range.
        var top = q.Rows($"""
            WITH m AS (
              SELECT mp.player_id, count(*) AS matches, count(*) FILTER (WHERE mp.won) AS wins, sum(mp.round_points) AS rp, sum(mp.game_coins) AS coins
              FROM match_participants mp LEFT JOIN players p ON p.id = mp.player_id
              WHERE mp.ended_at >= @from_utc AND mp.ended_at < @to_utc AND NOT mp.is_bot AND {Human}
              GROUP BY mp.player_id ORDER BY matches DESC, wins DESC, mp.player_id LIMIT 25)
            SELECT m.player_id, COALESCE(p.display_name, '(removed guest)'), p.username, COALESCE(p.role, 'guest'), m.matches, m.wins, m.rp, m.coins,
                   (SELECT count(*) FROM {ActivityDays} a WHERE a.player_id = m.player_id AND a.day BETWEEN @from AND @to), p.vatar_id IS NOT NULL
            FROM m LEFT JOIN players p ON p.id = m.player_id ORDER BY m.matches DESC, m.wins DESC, m.player_id
            """, r => new TopPlayerRow(r.Str(0), r.Str(1), r.StrOrNull(2), r.Str(3), r.Long(4), r.Long(5), r.Long(6), r.Long(7), r.Long(8), r.Bool(9)));

        // ---- Web vs mobile: which app people used (player_platform_days) and played matches from (match_platforms, plus the phone's offline
        // matches against the computer, which only the Android app plays).
        const string played = $$"""
            mp AS (
              SELECT m.day AS d, m.platform, m.player_id, m.match_id
              FROM match_platforms m LEFT JOIN players p ON p.id = m.player_id WHERE m.day BETWEEN @from AND @to AND {{Human}}
              UNION ALL
              SELECT m.day, 'lagoslife', m.player_id, m.match_id
              FROM {{LagosDays}} m LEFT JOIN players p ON p.id = m.player_id WHERE m.day BETWEEN @from AND @to AND {{Human}}
              UNION ALL
              SELECT (o.ended_at AT TIME ZONE @tz)::date, 'android', o.player_id, 'offline:' || o.player_id || ':' || o.client_match_id
              FROM offline_matches o LEFT JOIN players p ON p.id = o.player_id WHERE o.ended_at >= @from_utc AND o.ended_at < @to_utc AND {{Human}}),
            pa AS (
              SELECT a.day AS d, a.platform, a.player_id
              FROM player_platform_days a LEFT JOIN players p ON p.id = a.player_id WHERE a.day BETWEEN @from AND @to AND {{Human}}
              UNION
              SELECT a.day, 'lagoslife', a.player_id
              FROM {{LagosDays}} a LEFT JOIN players p ON p.id = a.player_id WHERE a.day BETWEEN @from AND @to AND {{Human}})
            """;
        var platformDays = q.Rows($$"""
            WITH {{played}},
            act AS (SELECT d, platform, count(*) AS n FROM pa GROUP BY 1, 2),
            pl AS (SELECT d, platform, count(DISTINCT player_id) AS people, count(DISTINCT match_id) AS matches FROM mp GROUP BY 1, 2)
            SELECT COALESCE(act.d, pl.d), COALESCE(act.platform, pl.platform), COALESCE(act.n, 0), COALESCE(pl.people, 0), COALESCE(pl.matches, 0)
            FROM act FULL JOIN pl ON pl.d = act.d AND pl.platform = act.platform ORDER BY 1, 2
            """, r => new PlatformDay(r.Date(0), r.Str(1), r.Long(2), r.Long(3), r.Long(4)));
        var platformTotals = q.Rows($$"""
            WITH {{played}},
            act AS (SELECT platform, count(DISTINCT player_id) AS n FROM pa GROUP BY 1),
            pl AS (SELECT platform, count(DISTINCT player_id) AS people, count(DISTINCT match_id) AS matches FROM mp GROUP BY 1)
            SELECT COALESCE(act.platform, pl.platform), COALESCE(act.n, 0), COALESCE(pl.people, 0), COALESCE(pl.matches, 0)
            FROM act FULL JOIN pl ON pl.platform = act.platform ORDER BY 1
            """, r => new PlatformTotal(r.Str(0), r.Long(1), r.Long(2), r.Long(3)));
        var split = q.Row($$"""
            WITH {{played}},
            per AS (SELECT player_id, bool_or(platform = 'web') AS web, bool_or(platform IN ('android', 'ios')) AS mobile, bool_or(platform = 'lagoslife') AS lagos
                    FROM (SELECT player_id, platform FROM pa UNION ALL SELECT player_id, platform FROM mp) x GROUP BY player_id)
            SELECT count(*) FILTER (WHERE web AND NOT mobile), count(*) FILTER (WHERE mobile AND NOT web), count(*) FILTER (WHERE web AND mobile), count(*) FILTER (WHERE lagos) FROM per
            """, r => (WebOnly: r.Long(0), MobileOnly: r.Long(1), Both: r.Long(2), Lagos: r.Long(3)));
        var platforms = new PlatformSplit(platformTotals, split.WebOnly, split.MobileOnly, split.Both, platformDays, split.Lagos);

        var devices = DistinctDevices(q);
        var (onlineNow, inMatchNow) = _worker.CountOnline();
        var latest = active.LastOrDefault();
        var kpis = new AnalyticsKpis(
            activeUsers,
            active.Count == 0 ? 0 : Math.Round(active.Average(a => a.Dau), 2),
            latest?.Dau ?? 0, latest?.Wau ?? 0, latest?.Mau ?? 0,
            active.Count == 0 ? 0 : Math.Round(active.Average(a => a.Stickiness), 4),
            signupRows.Sum(s => s.Guests), signupRows.Sum(s => s.Accounts), signupRows.Sum(s => s.Conversions),
            guestCohort.Converted, guestCohort.Created == 0 ? 0 : Math.Round(guestCohort.Converted / (double)guestCohort.Created, 4),
            onlineNow, inMatchNow, peak.Online, peak.At,
            matches.Sum(m => m.Matches), sessionTotals.Count, sessionTotals.Avg,
            economy.Sum(e => e.Earned), economy.Sum(e => e.Spent), economy.Sum(e => e.Bought), economy.Sum(e => e.Gifted), economy.Sum(e => e.TakenBack),
            duels.Sum(d => d.Duels), duels.Sum(d => d.CoinsWon), devices,
            signupRows.Sum(s => s.LagosLife), activeLagos);

        return new AnalyticsReport(_calendar.ZoneId, from, to, today, admins, _clock.UtcNow, sw.ElapsedMilliseconds, kpis, active, signupRows, retention, online, matches,
            sessions, funnel, economy, byReason, revenue, duels, top, platforms);
    }

    /// <summary>
    /// Distinct devices that signed up or signed in during the range, from <c>device_sightings</c> when that table exists (it belongs to
    /// the account-security work; nothing here depends on it). Null when it doesn't.
    /// </summary>
    private static long? DistinctDevices(Q q)
    {
        try
        {
            if (q.Scalar("SELECT count(*) FROM information_schema.columns WHERE table_name = 'device_sightings' AND column_name IN ('device_id', 'player_id', 'at')") < 3)
            {
                return null;
            }

            return q.Scalar($"""
                SELECT count(DISTINCT d.device_id) FROM device_sightings d LEFT JOIN players p ON p.id = d.player_id
                WHERE d.device_id IS NOT NULL AND d.at >= @from_utc AND d.at < @to_utc AND {Human}
                """);
        }
        catch (PostgresException)
        {
            return null;
        }
    }

    private static IEnumerable<DateOnly> Days(DateOnly from, DateOnly to)
    {
        for (var d = from; d <= to; d = d.AddDays(1))
        {
            yield return d;
        }
    }

    /// <summary>What a ledger reason means for the coin economy (docs/analytics.md, "Economy").</summary>
    public static string Category(string reason, string direction) => (direction, reason) switch
    {
        ("Credit", "coin_purchase") => "bought",
        ("Credit", "admin_adjustment") => "gifted",
        ("Credit", "slap_win") => "duel_won",
        ("Credit", "dispute_unfreeze") => "reversed",
        ("Credit", _) when reason.StartsWith("reward_", StringComparison.Ordinal) || reason is "daily_reward" or "story_first_clear" or "starter_grant" => "earned",
        ("Debit", "admin_adjustment") => "taken_back",
        ("Debit", "slap_loss") => "duel_lost",
        ("Debit", "shop_purchase" or "premium_username") => "spent",
        ("Debit", _) when reason.StartsWith("coin_purchase_", StringComparison.Ordinal) || reason == "dispute_freeze" => "reversed",
        ("Capture", _) => "spent",
        _ => "other",
    };

    /// <summary>Raw SQL over one connection with the report's named parameters.</summary>
    private sealed class Q
    {
        private readonly Db _db;
        private readonly Dictionary<string, (object Value, NpgsqlDbType Type)> _params;

        public Q(Db db, Dictionary<string, (object Value, NpgsqlDbType Type)> parameters)
        {
            _db = db;
            _params = parameters;
        }

        public List<T> Rows<T>(string sql, Func<NpgsqlDataReader, T> map)
        {
            using var ctx = _db.CreateContext();
            var conn = (NpgsqlConnection)ctx.Database.GetDbConnection();
            conn.Open();
            using var cmd = new NpgsqlCommand(sql, conn);
            foreach (var (name, (value, type)) in _params)
            {
                if (sql.Contains("@" + name, StringComparison.Ordinal))
                {
                    cmd.Parameters.Add(new NpgsqlParameter(name, type) { Value = value });
                }
            }

            using var reader = cmd.ExecuteReader();
            var list = new List<T>();
            while (reader.Read())
            {
                list.Add(map(reader));
            }

            return list;
        }

        public T Row<T>(string sql, Func<NpgsqlDataReader, T> map) => Rows(sql, map).FirstOrDefault()!;

        public long Scalar(string sql) => Rows(sql, r => r.Long(0)).FirstOrDefault();
    }
}

internal static class ReaderExtensions
{
    public static long Long(this NpgsqlDataReader r, int i) => r.IsDBNull(i) ? 0 : Convert.ToInt64(r.GetValue(i));
    public static int Int(this NpgsqlDataReader r, int i) => r.IsDBNull(i) ? 0 : Convert.ToInt32(r.GetValue(i));
    public static double Double(this NpgsqlDataReader r, int i) => r.IsDBNull(i) ? 0 : Convert.ToDouble(r.GetValue(i));
    public static decimal Dec(this NpgsqlDataReader r, int i) => r.IsDBNull(i) ? 0 : Convert.ToDecimal(r.GetValue(i));
    public static bool Bool(this NpgsqlDataReader r, int i) => !r.IsDBNull(i) && r.GetBoolean(i);
    public static string Str(this NpgsqlDataReader r, int i) => r.IsDBNull(i) ? "" : r.GetString(i);
    public static string? StrOrNull(this NpgsqlDataReader r, int i) => r.IsDBNull(i) ? null : r.GetString(i);
    public static DateOnly Date(this NpgsqlDataReader r, int i) => r.GetFieldValue<DateOnly>(i);
    public static DateTimeOffset Time(this NpgsqlDataReader r, int i) => new(DateTime.SpecifyKind(r.GetDateTime(i), DateTimeKind.Utc));
}
