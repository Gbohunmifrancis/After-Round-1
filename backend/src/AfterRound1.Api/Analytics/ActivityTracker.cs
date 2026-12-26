using System.Collections.Concurrent;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Npgsql;
using NpgsqlTypes;

namespace AfterRound1.Api.Analytics;

/// <summary>Analytics recording and reporting (section "Analytics"). See docs/analytics.md.</summary>
public sealed class AnalyticsOptions
{
    public const string Section = "Analytics";

    /// <summary>A reconnect within this many seconds of the last disconnect continues the same session (page reloads, flaky networks).</summary>
    public int SessionCoalesceSeconds { get; set; } = 300;

    /// <summary>Pending activity days and session changes are written in one batch this often.</summary>
    public int FlushIntervalSeconds { get; set; } = 5;

    /// <summary>Report results are reused this long (the admin page and its CSV exports ask for the same range several times).</summary>
    public int ReportCacheSeconds { get; set; } = 60;

    /// <summary>Longest date range a report covers.</summary>
    public int MaxRangeDays { get; set; } = 366;
}

/// <summary>
/// Records who used the app on which day, and their play sessions, with O(1) work per request: activity and session changes are kept in
/// memory and written in batches by <see cref="AnalyticsWorker"/> every few seconds (one statement per 1,000 rows). A player is
/// enqueued at most once per calendar day per process (the database's primary key makes repeats harmless anyway).
/// New players and sign-ups are written in the same transaction as the player row (see <see cref="PlayerRepository"/>).
/// Lagos Life players are left out: Vatar forbids tracking them, so the reports count them from the matches they finished instead.
/// </summary>
public sealed class ActivityTracker
{
    private readonly Db _db;
    private readonly GameCalendar _calendar;
    private readonly ISystemClock _clock;
    private readonly AnalyticsOptions _options;
    private readonly ILogger<ActivityTracker> _log;
    private readonly ConcurrentDictionary<string, DateOnly> _recorded = new();
    private readonly ConcurrentDictionary<(string PlayerId, DateOnly Day), DateTimeOffset> _pendingDays = new();
    private readonly ConcurrentDictionary<string, SessionState> _sessions = new();
    /// <summary>Session rows to write, by session id: the latest state of each (a session replaced before a flush is still written).</summary>
    private readonly ConcurrentDictionary<string, SessionRow> _pendingSessions = new();

    private readonly record struct SessionRow(string Id, string PlayerId, DateTime Started, DateTime? Ended, DateTime Seen);

    /// <summary>Queues the session's current state (call under the state's lock).</summary>
    private void Queue(string playerId, SessionState s)
    {
        if (s.Id is not null)
        {
            _pendingSessions[s.Id] = new SessionRow(s.Id, playerId, s.StartedAt.UtcDateTime, s.EndedAt?.UtcDateTime, s.LastSeenAt.UtcDateTime);
        }
    }

    public ActivityTracker(Db db, GameCalendar calendar, ISystemClock clock, IOptions<AnalyticsOptions> options, ILogger<ActivityTracker> log)
    {
        _db = db;
        _calendar = calendar;
        _clock = clock;
        _options = options.Value;
        _log = log;
    }

    private TimeSpan Coalesce => TimeSpan.FromSeconds(Math.Max(0, _options.SessionCoalesceSeconds));

    // ------------------------------------------------------------------ activity days

    /// <summary>The player used the app now. O(1); written by the next flush.</summary>
    public void Seen(Player p)
    {
        if (p.IsBot || p.IsVatar)
        {
            return;
        }

        var now = _clock.UtcNow;
        var day = _calendar.DayOf(now);
        if (_recorded.TryGetValue(p.Id, out var last) && last == day)
        {
            return;
        }

        _recorded[p.Id] = day;
        _pendingDays.TryAdd((p.Id, day), now);
    }

    /// <summary>
    /// A new player row (guest or account) in the open transaction: registers how they arrived and marks today active, so sign-up counts
    /// never depend on a later flush.
    /// </summary>
    public void PlayerCreated(GameDbContext ctx, Player p)
    {
        if (p.IsBot)
        {
            return;
        }

        var signedUp = p.IsGuest ? (DateTime?)null : p.CreatedAt.UtcDateTime;
        ctx.Database.ExecuteSql($"INSERT INTO analytics_players (player_id, created_at, started_as_guest, signed_up_at) VALUES ({p.Id}, {p.CreatedAt.UtcDateTime}, {p.IsGuest}, {signedUp}) ON CONFLICT (player_id) DO NOTHING");
        if (p.IsVatar)
        {
            return;
        }

        var day = _calendar.DayOf(p.CreatedAt);
        ctx.Database.ExecuteSql($"INSERT INTO player_activity_days (player_id, day, first_seen_at) VALUES ({p.Id}, {day}, {p.CreatedAt.UtcDateTime}) ON CONFLICT DO NOTHING");
        _recorded[p.Id] = day;
    }

    /// <summary>A guest became an account (same id), in the open transaction. The first sign-up time is kept.</summary>
    public void SignedUp(GameDbContext ctx, Player p, DateTimeOffset at)
    {
        if (p.IsBot || p.IsGuest)
        {
            return;
        }

        ctx.Database.ExecuteSql($"""
            INSERT INTO analytics_players (player_id, created_at, started_as_guest, signed_up_at) VALUES ({p.Id}, {p.CreatedAt.UtcDateTime}, TRUE, {at.UtcDateTime})
            ON CONFLICT (player_id) DO UPDATE SET signed_up_at = COALESCE(analytics_players.signed_up_at, EXCLUDED.signed_up_at)
            """);
        var day = _calendar.DayOf(at);
        ctx.Database.ExecuteSql($"INSERT INTO player_activity_days (player_id, day, first_seen_at) VALUES ({p.Id}, {day}, {at.UtcDateTime}) ON CONFLICT DO NOTHING");
    }

    /// <summary>Writes the pending activity days (one statement per 1,000). Returns how many were sent.</summary>
    public int FlushDays()
    {
        if (_pendingDays.IsEmpty)
        {
            return 0;
        }

        var batch = new List<((string PlayerId, DateOnly Day) Key, DateTimeOffset At)>();
        foreach (var key in _pendingDays.Keys)
        {
            if (_pendingDays.TryRemove(key, out var at))
            {
                batch.Add((key, at));
            }
        }

        foreach (var chunk in batch.Chunk(1000))
        {
            try
            {
                Execute("""
                    INSERT INTO player_activity_days (player_id, day, first_seen_at)
                    SELECT * FROM unnest(@ids, @days, @ats) ON CONFLICT DO NOTHING
                    """,
                    ("ids", chunk.Select(x => x.Key.PlayerId).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.Varchar),
                    ("days", chunk.Select(x => x.Key.Day).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.Date),
                    ("ats", chunk.Select(x => x.At.UtcDateTime).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.TimestampTz));
            }
            catch (Exception ex)
            {
                _log.LogWarning(ex, "Could not record activity for {Count} players; retrying next flush", chunk.Length);
                foreach (var (key, at) in chunk)
                {
                    _pendingDays.TryAdd(key, at);
                }
            }
        }

        return batch.Count;
    }

    // ------------------------------------------------------------------ platforms (web vs mobile)

    private readonly ConcurrentDictionary<(string PlayerId, string Platform), DateOnly> _platformRecorded = new();
    private readonly ConcurrentDictionary<(string PlayerId, DateOnly Day, string Platform), DateTimeOffset> _pendingPlatformDays = new();
    private readonly ConcurrentDictionary<(string MatchId, string PlayerId), (string Platform, DateOnly Day, DateTimeOffset At)> _pendingMatchPlatforms = new();

    /// <summary>The player used this app (<see cref="ClientPlatform"/>) now. O(1); written by the next flush.</summary>
    public void SeenOn(string playerId, string platform)
    {
        if (platform is ClientPlatform.Unknown or ClientPlatform.LagosLife)
        {
            return;
        }

        var now = _clock.UtcNow;
        var day = _calendar.DayOf(now);
        if (_platformRecorded.TryGetValue((playerId, platform), out var last) && last == day)
        {
            return;
        }

        _platformRecorded[(playerId, platform)] = day;
        _pendingPlatformDays.TryAdd((playerId, day, platform), now);
    }

    /// <summary>The player sat down at a live match from this app (first join wins).</summary>
    public void PlayedOn(string matchId, string playerId, string platform)
    {
        if (platform is ClientPlatform.Unknown or ClientPlatform.LagosLife)
        {
            return;
        }

        var now = _clock.UtcNow;
        if (_pendingMatchPlatforms.TryAdd((matchId, playerId), (platform, _calendar.DayOf(now), now)))
        {
            SeenOn(playerId, platform);
        }
    }

    /// <summary>Writes the pending platform days and match platforms (one statement per 1,000 rows each). Returns how many were sent.</summary>
    public int FlushPlatforms()
    {
        var days = Drain(_pendingPlatformDays);
        foreach (var chunk in days.Chunk(1000))
        {
            try
            {
                Execute("""
                    INSERT INTO player_platform_days (player_id, day, platform, first_seen_at)
                    SELECT * FROM unnest(@ids, @days, @platforms, @ats) ON CONFLICT DO NOTHING
                    """,
                    ("ids", chunk.Select(x => x.Key.PlayerId).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.Varchar),
                    ("days", chunk.Select(x => x.Key.Day).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.Date),
                    ("platforms", chunk.Select(x => x.Key.Platform).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.Varchar),
                    ("ats", chunk.Select(x => x.Value.UtcDateTime).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.TimestampTz));
            }
            catch (Exception ex)
            {
                _log.LogWarning(ex, "Could not record platforms for {Count} players; retrying next flush", chunk.Length);
                foreach (var (key, at) in chunk)
                {
                    _pendingPlatformDays.TryAdd(key, at);
                }
            }
        }

        var matches = Drain(_pendingMatchPlatforms);
        foreach (var chunk in matches.Chunk(1000))
        {
            try
            {
                Execute("""
                    INSERT INTO match_platforms (match_id, player_id, platform, day, joined_at)
                    SELECT * FROM unnest(@matches, @ids, @platforms, @days, @ats) ON CONFLICT DO NOTHING
                    """,
                    ("matches", chunk.Select(x => x.Key.MatchId).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.Varchar),
                    ("ids", chunk.Select(x => x.Key.PlayerId).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.Varchar),
                    ("platforms", chunk.Select(x => x.Value.Platform).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.Varchar),
                    ("days", chunk.Select(x => x.Value.Day).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.Date),
                    ("ats", chunk.Select(x => x.Value.At.UtcDateTime).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.TimestampTz));
            }
            catch (Exception ex)
            {
                _log.LogWarning(ex, "Could not record match platforms for {Count} players; retrying next flush", chunk.Length);
                foreach (var (key, v) in chunk)
                {
                    _pendingMatchPlatforms.TryAdd(key, v);
                }
            }
        }

        return days.Count + matches.Count;
    }

    private static List<KeyValuePair<TKey, TValue>> Drain<TKey, TValue>(ConcurrentDictionary<TKey, TValue> pending) where TKey : notnull
    {
        var batch = new List<KeyValuePair<TKey, TValue>>();
        foreach (var key in pending.Keys)
        {
            if (pending.TryRemove(key, out var value))
            {
                batch.Add(new(key, value));
            }
        }

        return batch;
    }

    // ------------------------------------------------------------------ sessions

    private sealed class SessionState
    {
        public string? Id;
        public DateTimeOffset StartedAt;
        public DateTimeOffset? EndedAt;
        public DateTimeOffset LastSeenAt;
    }

    /// <summary>The player's first lobby connection (any tab or device) opened: continue a session that ended moments ago, or start one.</summary>
    public void SessionStarted(Player p)
    {
        if (p.IsBot || p.IsVatar)
        {
            return;
        }

        var now = _clock.UtcNow;
        var s = _sessions.GetOrAdd(p.Id, _ => new SessionState());
        lock (s)
        {
            if (s.Id is not null && (s.EndedAt is null || now - s.EndedAt.Value <= Coalesce))
            {
                s.EndedAt = null;
            }
            else
            {
                s.Id = Ids.New("ses");
                s.StartedAt = now;
                s.EndedAt = null;
            }

            s.LastSeenAt = now;
            Queue(p.Id, s);
        }
    }

    /// <summary>The player's last lobby connection closed.</summary>
    public void SessionEnded(string playerId)
    {
        if (!_sessions.TryGetValue(playerId, out var s))
        {
            return;
        }

        var now = _clock.UtcNow;
        lock (s)
        {
            if (s.Id is null || s.EndedAt is not null)
            {
                return;
            }

            s.EndedAt = now;
            s.LastSeenAt = now;
            Queue(playerId, s);
        }
    }

    /// <summary>Once a minute: open sessions get a fresh last-seen (so a crash loses at most a minute), long-ended ones leave memory.</summary>
    public void TickSessions()
    {
        var now = _clock.UtcNow;
        foreach (var (id, s) in _sessions)
        {
            lock (s)
            {
                if (s.EndedAt is null && s.Id is not null)
                {
                    s.LastSeenAt = now;
                    Queue(id, s);
                }
                else if (s.EndedAt is { } ended && now - ended > Coalesce)
                {
                    _sessions.TryRemove(new KeyValuePair<string, SessionState>(id, s));
                }
            }
        }
    }

    /// <summary>Shutdown: every open session ends now.</summary>
    public void EndAllSessions()
    {
        foreach (var id in _sessions.Keys)
        {
            SessionEnded(id);
        }
    }

    public int FlushSessions()
    {
        if (_pendingSessions.IsEmpty)
        {
            return 0;
        }

        var rows = new List<SessionRow>();
        foreach (var id in _pendingSessions.Keys)
        {
            if (_pendingSessions.TryRemove(id, out var row))
            {
                rows.Add(row);
            }
        }

        foreach (var chunk in rows.Chunk(1000))
        {
            try
            {
                Execute("""
                    INSERT INTO player_sessions (id, player_id, started_at, ended_at, last_seen_at)
                    SELECT * FROM unnest(@ids, @players, @starts, @ends, @seen)
                    ON CONFLICT (id) DO UPDATE SET ended_at = EXCLUDED.ended_at, last_seen_at = GREATEST(player_sessions.last_seen_at, EXCLUDED.last_seen_at)
                    """,
                    ("ids", chunk.Select(x => x.Id).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.Varchar),
                    ("players", chunk.Select(x => x.PlayerId).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.Varchar),
                    ("starts", chunk.Select(x => x.Started).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.TimestampTz),
                    ("ends", chunk.Select(x => x.Ended).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.TimestampTz),
                    ("seen", chunk.Select(x => x.Seen).ToArray(), NpgsqlDbType.Array | NpgsqlDbType.TimestampTz));
            }
            catch (Exception ex)
            {
                _log.LogWarning(ex, "Could not record {Count} sessions; retrying next flush", chunk.Length);
                foreach (var r in chunk)
                {
                    _pendingSessions.TryAdd(r.Id, r);
                }
            }
        }

        return rows.Count;
    }

    /// <summary>
    /// Startup: sessions the previous process left open end at their last-seen time, and sessions that ended within the coalescing window
    /// are remembered, so a player reconnecting right after a deploy continues their session.
    /// </summary>
    public void Recover()
    {
        var cutoff = _clock.UtcNow - Coalesce;
        var recent = _db.Tx(ctx =>
        {
            ctx.Database.ExecuteSql($"UPDATE player_sessions SET ended_at = last_seen_at WHERE ended_at IS NULL");
            return ctx.Sessions.AsNoTracking().Where(s => s.EndedAt > cutoff).OrderBy(s => s.EndedAt).ToList();
        });
        foreach (var s in recent)
        {
            _sessions[s.PlayerId] = new SessionState { Id = s.Id, StartedAt = s.StartedAt, EndedAt = s.EndedAt, LastSeenAt = s.LastSeenAt };
        }
    }

    // ------------------------------------------------------------------ online samples

    /// <summary>Writes one per-minute sample of concurrent players (minute-aligned key; a second sample in the same minute is ignored).</summary>
    public void Sample(DateTimeOffset at, int online, int inMatch)
    {
        var minute = new DateTimeOffset(at.Year, at.Month, at.Day, at.Hour, at.Minute, 0, TimeSpan.Zero);
        try
        {
            using var ctx = _db.CreateContext();
            ctx.Database.ExecuteSql($"INSERT INTO online_samples (at, online, in_match) VALUES ({minute.UtcDateTime}, {online}, {inMatch}) ON CONFLICT (at) DO NOTHING");
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "Could not record the online sample");
        }
    }

    private void Execute(string sql, params (string Name, object Value, NpgsqlDbType Type)[] parameters)
    {
        using var ctx = _db.CreateContext();
        var conn = (NpgsqlConnection)ctx.Database.GetDbConnection();
        conn.Open();
        using var cmd = new NpgsqlCommand(sql, conn);
        foreach (var (name, value, type) in parameters)
        {
            cmd.Parameters.Add(new NpgsqlParameter(name, type) { Value = value });
        }

        cmd.ExecuteNonQuery();
    }
}
