using System.Globalization;
using System.Text.Json;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Game;

/// <summary>Gbedu Hour defaults (GbeduHour__*), until an admin saves their own from the admin page. Lagos Life players only.</summary>
public sealed class GbeduOptions
{
    public const string Section = "GbeduHour";

    public bool Enabled { get; set; } = true;

    /// <summary>When it starts every day, Lagos time (UTC+1): an hour before the daily tournament, so people are online for it.</summary>
    public string StartLagos { get; set; } = "19:00";

    public int Minutes { get; set; } = 60;

    /// <summary>Round Points from games against people are worth this many times their usual amount.</summary>
    public int Multiplier { get; set; } = 2;
}

public sealed record GbeduSettings(bool Enabled, string StartLagos, int Minutes, int Multiplier);

/// <summary>Today's (or the next) Gbedu Hour, for the home page countdown and the "it's on" alert.</summary>
public sealed record GbeduView(bool Enabled, bool Active, DateTimeOffset StartsAt, DateTimeOffset EndsAt, int Multiplier, DateTimeOffset ServerTime);

/// <summary>
/// Gbedu Hour: a daily happy hour for Lagos Life. For one hour every evening, Round Points from games against people (rooms, quick
/// matches, challenges; not the computer, not tournaments) pay double, as an extra "Gbedu Hour" line on the result. The point is to
/// bring people online together, so they meet each other instead of bots.
/// </summary>
public sealed class GbeduService
{
    public const string SettingsKey = "gbedu:settings";
    public const string Reason = "reward_gbedu";
    private static readonly TimeSpan Lagos = TimeSpan.FromHours(1);
    private static readonly TimeSpan CacheFor = TimeSpan.FromSeconds(30);

    private readonly SettingsRepository _settings;
    private readonly GbeduOptions _o;
    private readonly ISystemClock _clock;
    private readonly object _lock = new();
    private (GbeduSettings Value, DateTimeOffset At)? _cached;

    public GbeduService(SettingsRepository settings, IOptions<GbeduOptions> options, ISystemClock clock)
    {
        _settings = settings;
        _o = options.Value;
        _clock = clock;
    }

    /// <summary>The saved settings (read at most every 30 seconds: every reward asks), or the defaults.</summary>
    public GbeduSettings Settings()
    {
        var now = _clock.UtcNow;
        lock (_lock)
        {
            if (_cached is { } c && now - c.At < CacheFor)
            {
                return c.Value;
            }
        }

        var fallback = new GbeduSettings(_o.Enabled, _o.StartLagos, _o.Minutes, _o.Multiplier);
        GbeduSettings value;
        try
        {
            value = _settings.Get(SettingsKey) is { Length: > 0 } raw ? JsonSerializer.Deserialize<GbeduSettings>(raw) ?? fallback : fallback;
        }
        catch (JsonException)
        {
            value = fallback;
        }

        lock (_lock)
        {
            _cached = (value, now);
        }

        return value;
    }

    public GbeduSettings Set(GbeduSettings s)
    {
        if (!TimeSpan.TryParseExact(s.StartLagos, @"hh\:mm", CultureInfo.InvariantCulture, out var at) || at >= TimeSpan.FromDays(1))
        {
            throw new ApiException("BAD_START_TIME", "Start time is HH:mm, Lagos time (for example 19:00).");
        }

        var saved = s with { Minutes = Math.Clamp(s.Minutes, 15, 180), Multiplier = Math.Clamp(s.Multiplier, 2, 3) };
        _settings.Set(SettingsKey, JsonSerializer.Serialize(saved));
        lock (_lock)
        {
            _cached = (saved, _clock.UtcNow);
        }

        return saved;
    }

    /// <summary>The window that is on at <paramref name="at"/>, else the next one to start.</summary>
    public (DateTimeOffset Start, DateTimeOffset End) Window(DateTimeOffset at, GbeduSettings? settings = null)
    {
        var s = settings ?? Settings();
        var start = TimeSpan.TryParseExact(s.StartLagos, @"hh\:mm", CultureInfo.InvariantCulture, out var t) ? t : TimeSpan.FromHours(19);
        var length = TimeSpan.FromMinutes(Math.Clamp(s.Minutes, 15, 180));
        var lagosMidnight = new DateTimeOffset((at + Lagos).UtcDateTime.Date, TimeSpan.Zero) - Lagos;
        // Yesterday's can still be on just after midnight (a late start), so look from yesterday on.
        for (var day = -1; day <= 1; day++)
        {
            var begin = lagosMidnight.AddDays(day) + start;
            if (at < begin + length)
            {
                return (begin, begin + length);
            }
        }

        var next = lagosMidnight.AddDays(2) + start;
        return (next, next + length);
    }

    public bool ActiveAt(DateTimeOffset at)
    {
        var s = Settings();
        if (!s.Enabled)
        {
            return false;
        }

        var (start, end) = Window(at, s);
        return at >= start && at < end;
    }

    public GbeduView View()
    {
        var now = _clock.UtcNow;
        var s = Settings();
        var (start, end) = Window(now, s);
        return new GbeduView(s.Enabled, s.Enabled && now >= start && now < end, start, end, s.Multiplier, now);
    }

    /// <summary>
    /// How many times its usual Round Points a match against people pays now (1 outside Gbedu Hour): a match that started inside the
    /// hour keeps the bonus to its end, so nobody loses it for finishing a minute late.
    /// </summary>
    public int MultiplierFor(MatchState s)
    {
        if (s.VsComputer || s.TournamentId is not null)
        {
            return 1;
        }

        var on = ActiveAt(_clock.UtcNow) || (s.StartedAt is { } started && ActiveAt(started));
        return on ? Settings().Multiplier : 1;
    }
}
