using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Analytics;

/// <summary>The apps a player used in the window (any of web, android, ios, lagoslife) and the one they used most recently.</summary>
public sealed record PlayerPlatforms(IReadOnlyList<string> Platforms, string Last)
{
    public bool Web => Platforms.Contains(ClientPlatform.Web);
    public bool Mobile => Platforms.Contains(ClientPlatform.Android) || Platforms.Contains(ClientPlatform.Ios);
    public bool LagosLife => Platforms.Contains(ClientPlatform.LagosLife);
}

/// <summary>
/// Which apps each player used in the last <see cref="WindowDays"/> days, for the admin Players list (badges and the Web / Mobile / Both
/// filter). Read from <c>player_platform_days</c> (written by <see cref="ActivityTracker"/>) and kept in memory for up to
/// <see cref="MaxAge"/>, so the dashboard's 15-second polling costs one grouped query a minute at most.
/// </summary>
public sealed class PlatformIndex
{
    public const int WindowDays = 30;
    private static readonly TimeSpan MaxAge = TimeSpan.FromSeconds(60);

    private readonly Db _db;
    private readonly GameCalendar _calendar;
    private readonly ISystemClock _clock;
    private readonly InMemoryStore? _store;
    private readonly object _gate = new();
    private (DateTimeOffset BuiltAt, IReadOnlyDictionary<string, PlayerPlatforms> Map)? _cache;

    public PlatformIndex(Db db, GameCalendar calendar, ISystemClock clock, InMemoryStore? store = null)
    {
        _db = db;
        _calendar = calendar;
        _clock = clock;
        _store = store;
    }

    /// <summary>Lagos Life accounts only ever play inside Lagos Life (days recorded before it was its own platform say "web").</summary>
    private string PlatformOf(string playerId, string platform) =>
        _store is not null && _store.Players.TryGetValue(playerId, out var p) && p.IsVatar ? ClientPlatform.LagosLife : platform;

    /// <summary>Drops the cached index so the next read rebuilds it (tests; the dashboard just waits up to a minute).</summary>
    public void Invalidate()
    {
        lock (_gate)
        {
            _cache = null;
        }
    }

    public IReadOnlyDictionary<string, PlayerPlatforms> Current()
    {
        var now = _clock.UtcNow;
        lock (_gate)
        {
            if (_cache is { } c && now - c.BuiltAt < MaxAge)
            {
                return c.Map;
            }
        }

        var since = _calendar.DayOf(now).AddDays(-WindowDays);
        var rows = _db.Read(ctx => ctx.PlatformDays.AsNoTracking()
            .Where(d => d.Day >= since)
            .GroupBy(d => new { d.PlayerId, d.Platform })
            .Select(g => new { g.Key.PlayerId, g.Key.Platform, Last = g.Max(x => x.FirstSeenAt) })
            .ToList());
        var map = rows.GroupBy(r => r.PlayerId).ToDictionary(
            g => g.Key,
            g => new PlayerPlatforms(g.Select(r => PlatformOf(r.PlayerId, r.Platform)).Distinct().OrderBy(p => p, StringComparer.Ordinal).ToList(),
                PlatformOf(g.Key, g.MaxBy(r => r.Last)!.Platform)));
        lock (_gate)
        {
            _cache = (now, map);
        }

        return map;
    }

    /// <summary>Whether a player matches the admin filter: web, mobile, both, android, ios or lagoslife (anything else matches everyone).</summary>
    public static bool Matches(PlayerPlatforms? p, string? filter) => (filter?.Trim().ToLowerInvariant()) switch
    {
        null or "" or "all" => true,
        "web" => p?.Web == true,
        "mobile" => p?.Mobile == true,
        "both" => p is { Web: true, Mobile: true },
        "lagoslife" => p?.LagosLife == true,
        "android" or "ios" => p?.Platforms.Contains(filter.Trim().ToLowerInvariant()) == true,
        _ => true,
    };
}
