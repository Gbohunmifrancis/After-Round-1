using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Infrastructure;

/// <summary>The game's calendar day (section "Calendar"): daily rewards, the 7-day streak and analytics days all use it.</summary>
public sealed class CalendarOptions
{
    public const string Section = "Calendar";

    /// <summary>IANA time zone whose midnight starts a new day (default Africa/Lagos, UTC+1 all year).</summary>
    public string TimeZone { get; set; } = "Africa/Lagos";
}

/// <summary>
/// Calendar days in the configured time zone (<c>Calendar:TimeZone</c>, default <c>Africa/Lagos</c>). A "day" for the daily chest, the
/// 7-day streak and DAU/WAU/MAU is a calendar date in that zone, from local midnight to local midnight.
/// </summary>
public sealed class GameCalendar
{
    private readonly ISystemClock _clock;

    public GameCalendar(IOptions<CalendarOptions> options, ISystemClock clock)
    {
        _clock = clock;
        ZoneId = string.IsNullOrWhiteSpace(options.Value.TimeZone) ? "Africa/Lagos" : options.Value.TimeZone.Trim();
        Zone = Resolve(ZoneId);
    }

    /// <summary>The IANA id, also handed to PostgreSQL (<c>AT TIME ZONE</c>) so SQL buckets days exactly like the app.</summary>
    public string ZoneId { get; }

    public TimeZoneInfo Zone { get; }

    public DateOnly Today => DayOf(_clock.UtcNow);

    public DateOnly DayOf(DateTimeOffset instant) => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(instant, Zone).DateTime);

    /// <summary>The instant (UTC) at which <paramref name="day"/> starts in the configured zone.</summary>
    public DateTimeOffset StartOf(DateOnly day)
    {
        var local = day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);
        // A midnight skipped by a DST jump starts at the first valid local time after it.
        while (Zone.IsInvalidTime(local))
        {
            local = local.AddMinutes(15);
        }

        return new DateTimeOffset(local, Zone.GetUtcOffset(local)).ToUniversalTime();
    }

    /// <summary>Local midnight that ends today (when the daily chest resets).</summary>
    public DateTimeOffset NextReset => StartOf(Today.AddDays(1));

    private static TimeZoneInfo Resolve(string id)
    {
        try
        {
            return TimeZoneInfo.FindSystemTimeZoneById(id);
        }
        catch (Exception) when (id == "Africa/Lagos")
        {
            // Images without tzdata: West Africa Time has been UTC+1 with no daylight saving since 1919.
            return TimeZoneInfo.CreateCustomTimeZone(id, TimeSpan.FromHours(1), "West Africa Time", "West Africa Time");
        }
        catch (Exception ex)
        {
            throw new InvalidOperationException($"Calendar:TimeZone '{id}' is not a known IANA time zone.", ex);
        }
    }
}
