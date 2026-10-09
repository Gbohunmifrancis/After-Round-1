using System.Collections.Concurrent;
using System.Globalization;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;
using StackExchange.Redis;

namespace AfterRound1.Api.Leaderboards;

/// <summary>One period of a board: weekly (ISO week), season (calendar quarter) or all-time.</summary>
public sealed record LeaderboardPeriod(string Scope, string Label, DateTimeOffset? Start, DateTimeOffset? End)
{
    /// <summary>Stored period id, e.g. <c>weekly:2026-W41</c>, <c>season:2026-S4</c>, <c>all-time:all</c>.</summary>
    public string Id => $"{Scope}:{Label}";

    /// <summary>Redis expiry: a finished week or season stays readable for a while, then Redis drops it (PostgreSQL keeps the scores).</summary>
    public DateTimeOffset? ExpiresAt => End is { } end ? end + (Scope == LeaderboardPeriods.Weekly ? TimeSpan.FromDays(14) : TimeSpan.FromDays(60)) : null;
}

public static class LeaderboardPeriods
{
    public const string Weekly = "weekly";
    public const string Season = "season";
    public const string AllTime = "all-time";
    public static readonly string[] Scopes = { Weekly, Season, AllTime };

    public static LeaderboardPeriod For(string scope, DateTimeOffset at)
    {
        var utc = at.UtcDateTime;
        switch (scope)
        {
            case Weekly:
            {
                var year = ISOWeek.GetYear(utc);
                var week = ISOWeek.GetWeekOfYear(utc);
                var start = new DateTimeOffset(ISOWeek.ToDateTime(year, week, DayOfWeek.Monday), TimeSpan.Zero);
                return new LeaderboardPeriod(Weekly, $"{year}-W{week:00}", start, start.AddDays(7));
            }
            case Season:
            {
                var quarter = (utc.Month - 1) / 3;
                var start = new DateTimeOffset(utc.Year, quarter * 3 + 1, 1, 0, 0, 0, TimeSpan.Zero);
                return new LeaderboardPeriod(Season, $"{utc.Year}-S{quarter + 1}", start, start.AddMonths(3));
            }
            default:
                return new LeaderboardPeriod(AllTime, "all", null, null);
        }
    }

    public static IReadOnlyList<LeaderboardPeriod> All(DateTimeOffset at) => Scopes.Select(s => For(s, at)).ToList();

    public static string Normalize(string? scope) => scope switch
    {
        Weekly or Season => scope,
        _ => AllTime,
    };
}

public sealed record LeaderboardEntry(int Rank, string Member, long Score);

public sealed record LeaderboardPage(string Board, LeaderboardPeriod Period, IReadOnlyList<LeaderboardEntry> Top, LeaderboardEntry? Member);

/// <summary>
/// Generic real-time leaderboards: a Redis sorted set per board and period (<c>{prefix}lb:{board}:{scope}:{label}</c>) over durable scores
/// in PostgreSQL (<c>leaderboard_scores</c>).
///
/// <para><see cref="AddScore"/> runs inside the caller's transaction: it bumps the PostgreSQL rows and, once the transaction commits,
/// writes the new absolute totals to Redis with <c>ZADD GT</c>. Scores only grow, so late or repeated writes and rebuilds can never lower or
/// double-count a score.</para>
///
/// <para>A missing set (Redis flushed, new period, first start) is rebuilt from PostgreSQL the first time it is read, and at startup.
/// Boards rebuild from <c>leaderboard_scores</c> unless they register their own source (the player board recomputes from the ledger).
/// Without Redis, reads are served from PostgreSQL directly.</para>
///
/// <para>To add a board (e.g. clans): pick a name, call <c>AddScore("clans", clanId, points, at)</c> wherever points are earned (inside
/// the same <c>Db.Tx</c> as the change that earns them), and read it with <c>Read("clans", scope, take, clanId)</c>. That is all; see
/// docs/persistence.md.</para>
/// </summary>
public sealed class LeaderboardStore
{
    /// <summary>The player board, ranked by Round Points (bots included).</summary>
    public const string Players = "players";

    private readonly Db _db;
    private readonly RedisConnection _redis;
    private readonly ISystemClock _clock;
    private readonly ILogger<LeaderboardStore> _log;
    private readonly ConcurrentDictionary<string, Func<GameDbContext, LeaderboardPeriod, IReadOnlyList<(string Member, long Score)>>> _sources = new();
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _rebuildGates = new();
    private readonly ConcurrentDictionary<string, bool> _stale = new();
    private DateTimeOffset _lastRedisWarning = DateTimeOffset.MinValue;

    public LeaderboardStore(Db db, RedisConnection redis, ISystemClock clock, ILogger<LeaderboardStore> log)
    {
        _db = db;
        _redis = redis;
        _clock = clock;
        _log = log;
    }

    /// <summary>Overrides where a board is rebuilt from (default: its <c>leaderboard_scores</c> rows).</summary>
    public void RegisterSource(string board, Func<GameDbContext, LeaderboardPeriod, IReadOnlyList<(string Member, long Score)>> source) => _sources[board] = source;

    public RedisKey KeyFor(string board, LeaderboardPeriod period) => _redis.Key($"lb:{board}:{period.Id}");

    private RedisKey ReadyKey(string board, LeaderboardPeriod period) => _redis.Key($"lb:{board}:{period.Id}:ready");

    /// <summary>
    /// Adds <paramref name="delta"/> (positive) to <paramref name="member"/> on every period of <paramref name="board"/> that contains
    /// <paramref name="at"/>. Joins the open transaction; Redis is updated after it commits.
    /// </summary>
    public void AddScore(string board, string member, long delta, DateTimeOffset at)
    {
        if (delta <= 0)
        {
            return;
        }

        var periods = LeaderboardPeriods.All(at);
        var totals = _db.Tx(ctx =>
        {
            var values = string.Join(", ", periods.Select((_, i) => $"(@board, @p{i}, @member, @delta, @now)"));
            var args = new List<(string, object?)> { ("board", board), ("member", member), ("delta", delta), ("now", _clock.UtcNow.UtcDateTime) };
            args.AddRange(periods.Select((p, i) => ($"p{i}", (object?)p.Id)));
            using var cmd = Db.Command(ctx,
                $"INSERT INTO leaderboard_scores (board, period, member, score, updated_at) VALUES {values} " +
                "ON CONFLICT (board, period, member) DO UPDATE SET score = leaderboard_scores.score + EXCLUDED.score, updated_at = EXCLUDED.updated_at " +
                "RETURNING period, score", args.ToArray());
            var result = new Dictionary<string, long>();
            using var reader = cmd.ExecuteReader();
            while (reader.Read())
            {
                result[reader.GetString(0)] = reader.GetInt64(1);
            }

            return result;
        });

        _db.AfterCommit(() =>
        {
            var redis = _redis.Database;
            if (redis is null)
            {
                // Redis is configured but down: the next read after it comes back recomputes this board.
                if (_redis.Enabled)
                {
                    _stale[board] = true;
                }

                return;
            }

            try
            {
                foreach (var p in periods)
                {
                    if (!totals.TryGetValue(p.Id, out var total))
                    {
                        continue;
                    }

                    var key = KeyFor(board, p);
                    redis.SortedSetAdd(key, member, total, SortedSetWhen.GreaterThan, CommandFlags.FireAndForget);
                    if (p.ExpiresAt is { } exp)
                    {
                        redis.KeyExpire(key, exp.UtcDateTime, CommandFlags.FireAndForget);
                    }
                }
            }
            catch (Exception ex)
            {
                _stale[board] = true;
                WarnRedis(ex);
            }
        });
    }

    /// <summary>Top <paramref name="take"/> of a board's current period, plus <paramref name="member"/>'s own rank when given.</summary>
    public LeaderboardPage Read(string board, string scope, int take, string? member = null, int skip = 0)
    {
        var period = LeaderboardPeriods.For(LeaderboardPeriods.Normalize(scope), _clock.UtcNow);
        take = Math.Clamp(take, 1, 500);
        skip = Math.Clamp(skip, 0, 100_000);
        var redis = _redis.Database;
        if (redis is not null)
        {
            try
            {
                if (_stale.TryRemove(board, out _))
                {
                    foreach (var p in LeaderboardPeriods.All(_clock.UtcNow))
                    {
                        Rebuild(board, p);
                    }
                }

                EnsureBuilt(board, period, redis);
                var key = KeyFor(board, period);
                var top = redis.SortedSetRangeByRankWithScores(key, skip, skip + take - 1, Order.Descending)
                    .Select((e, i) => new LeaderboardEntry(skip + i + 1, e.Element!, (long)e.Score)).ToList();
                LeaderboardEntry? mine = null;
                if (member is not null)
                {
                    var rank = redis.SortedSetRank(key, member, Order.Descending);
                    var score = redis.SortedSetScore(key, member);
                    if (rank is not null && score is not null)
                    {
                        mine = new LeaderboardEntry((int)rank.Value + 1, member, (long)score.Value);
                    }
                }

                return new LeaderboardPage(board, period, top, mine);
            }
            catch (Exception ex) when (ex is RedisException or TimeoutException)
            {
                _stale[board] = true;
                WarnRedis(ex);
            }
        }

        return ReadFromDatabase(board, period, take, member, skip);
    }

    /// <summary>How many members of a board's current period score more than <paramref name="score"/> (where an unlisted score would rank).</summary>
    public long CountAbove(string board, string scope, long score)
    {
        var period = LeaderboardPeriods.For(LeaderboardPeriods.Normalize(scope), _clock.UtcNow);
        var redis = _redis.Database;
        if (redis is not null)
        {
            try
            {
                EnsureBuilt(board, period, redis);
                return redis.SortedSetLength(KeyFor(board, period), score, double.PositiveInfinity, Exclude.Start);
            }
            catch (Exception ex) when (ex is RedisException or TimeoutException)
            {
                _stale[board] = true;
                WarnRedis(ex);
            }
        }

        return _db.Read(ctx => ctx.LeaderboardScores.AsNoTracking().LongCount(s => s.Board == board && s.Period == period.Id && s.Score > score));
    }

    /// <summary>Removes a member from every stored period of a board (PostgreSQL rows and the Redis sets still alive).</summary>
    public void RemoveMember(string board, string member)
    {
        var periods = _db.Tx(ctx =>
        {
            var ids = ctx.LeaderboardScores.AsNoTracking().Where(s => s.Board == board && s.Member == member).Select(s => s.Period).ToList();
            ctx.LeaderboardScores.Where(s => s.Board == board && s.Member == member).ExecuteDelete();
            return ids;
        });
        _db.AfterCommit(() =>
        {
            var redis = _redis.Database;
            if (redis is null)
            {
                return;
            }

            try
            {
                foreach (var id in periods.Concat(LeaderboardPeriods.All(_clock.UtcNow).Select(p => p.Id)).Distinct())
                {
                    redis.SortedSetRemove(_redis.Key($"lb:{board}:{id}"), member, CommandFlags.FireAndForget);
                }
            }
            catch (Exception ex)
            {
                WarnRedis(ex);
            }
        });
    }

    /// <summary>Rebuilds every current period of every known board whose Redis set is missing (startup).</summary>
    public void EnsureAllBuilt(IEnumerable<string> boards)
    {
        var redis = _redis.Database;
        if (redis is null)
        {
            if (_redis.Enabled)
            {
                _log.LogWarning("Redis is configured but not connected; leaderboards are served from PostgreSQL until it is.");
            }

            return;
        }

        foreach (var board in boards.Concat(_sources.Keys).Distinct())
        {
            foreach (var period in LeaderboardPeriods.All(_clock.UtcNow))
            {
                EnsureBuilt(board, period, redis);
            }
        }
    }

    /// <summary>Recomputes a board period from PostgreSQL into Redis (ZADD GT, so concurrent updates are never lost).</summary>
    public int Rebuild(string board, LeaderboardPeriod period)
    {
        var redis = _redis.Database ?? throw new InvalidOperationException("Redis is not connected.");
        var scores = _db.Read(ctx => _sources.TryGetValue(board, out var source)
            ? source(ctx, period)
            : ctx.LeaderboardScores.AsNoTracking().Where(s => s.Board == board && s.Period == period.Id).Select(s => new { s.Member, s.Score }).AsEnumerable().Select(s => (s.Member, s.Score)).ToList());
        var key = KeyFor(board, period);
        foreach (var chunk in scores.Where(s => s.Score > 0).Chunk(500))
        {
            redis.SortedSetAdd(key, chunk.Select(s => new SortedSetEntry(s.Member, s.Score)).ToArray(), SortedSetWhen.GreaterThan);
        }

        if (period.ExpiresAt is { } exp)
        {
            redis.KeyExpire(key, exp.UtcDateTime);
        }

        redis.StringSet(ReadyKey(board, period), _clock.UtcNow.ToString("O"), period.ExpiresAt is { } e ? e - _clock.UtcNow : null);
        _log.LogInformation("Leaderboard {Board} {Period} rebuilt from PostgreSQL ({Count} members)", board, period.Id, scores.Count);
        return scores.Count;
    }

    private void EnsureBuilt(string board, LeaderboardPeriod period, IDatabase redis)
    {
        var ready = ReadyKey(board, period);
        if (redis.KeyExists(ready))
        {
            return;
        }

        var gate = _rebuildGates.GetOrAdd($"{board}|{period.Id}", _ => new SemaphoreSlim(1, 1));
        gate.Wait();
        try
        {
            if (!redis.KeyExists(ready))
            {
                Rebuild(board, period);
            }
        }
        finally
        {
            gate.Release();
        }
    }

    private LeaderboardPage ReadFromDatabase(string board, LeaderboardPeriod period, int take, string? member, int skip = 0) => _db.Read(ctx =>
    {
        // Same order as Redis ZREVRANGE: score descending, then member descending.
        var rows = ctx.LeaderboardScores.AsNoTracking().Where(s => s.Board == board && s.Period == period.Id && s.Score > 0);
        var top = rows.OrderByDescending(s => s.Score).ThenByDescending(s => s.Member).Skip(skip).Take(take).Select(s => new { s.Member, s.Score }).ToList()
            .Select((s, i) => new LeaderboardEntry(skip + i + 1, s.Member, s.Score)).ToList();
        LeaderboardEntry? mine = null;
        if (member is not null && rows.Where(s => s.Member == member).Select(s => (long?)s.Score).FirstOrDefault() is { } score)
        {
            var ahead = rows.Count(s => s.Score > score || (s.Score == score && string.Compare(s.Member, member) > 0));
            mine = new LeaderboardEntry(ahead + 1, member, score);
        }

        return new LeaderboardPage(board, period, top, mine);
    });

    private void WarnRedis(Exception ex)
    {
        if (_clock.UtcNow - _lastRedisWarning > TimeSpan.FromMinutes(1))
        {
            _lastRedisWarning = _clock.UtcNow;
            _log.LogWarning(ex, "Redis leaderboard operation failed; serving from PostgreSQL. It is rebuilt when Redis is back.");
        }
    }
}
