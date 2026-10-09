using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Analytics;

/// <summary>
/// Writes the batched activity days and session changes every <c>Analytics:FlushIntervalSeconds</c>, and once a minute samples how
/// many people are online (lobby-connected humans, admins excluded) and in a match into <c>online_samples</c>. The sample walks the
/// connected players once a minute: O(online), never per request.
/// </summary>
public sealed class AnalyticsWorker : BackgroundService
{
    private readonly ActivityTracker _tracker;
    private readonly PresenceService _presence;
    private readonly MatchOrchestrator _matches;
    private readonly InMemoryStore _store;
    private readonly ISystemClock _clock;
    private readonly AnalyticsOptions _options;
    private readonly ILogger<AnalyticsWorker> _log;
    private long _lastSampleMinute;

    public AnalyticsWorker(ActivityTracker tracker, PresenceService presence, MatchOrchestrator matches, InMemoryStore store, ISystemClock clock,
        IOptions<AnalyticsOptions> options, ILogger<AnalyticsWorker> log)
    {
        _tracker = tracker;
        _presence = presence;
        _matches = matches;
        _store = store;
        _clock = clock;
        _options = options.Value;
        _log = log;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(Math.Max(1, _options.FlushIntervalSeconds)));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                await Task.Run(Tick, CancellationToken.None);
            }
        }
        catch (OperationCanceledException)
        {
        }
        finally
        {
            try
            {
                _tracker.EndAllSessions();
                _tracker.FlushDays();
                _tracker.FlushSessions();
                _tracker.FlushPlatforms();
            }
            catch (Exception ex)
            {
                _log.LogWarning(ex, "Final analytics flush failed");
            }
        }
    }

    /// <summary>One pass (also called by tests): the per-minute work when a new minute has started, then the flush.</summary>
    public void Tick()
    {
        try
        {
            var now = _clock.UtcNow;
            var minute = now.ToUnixTimeSeconds() / 60;
            if (minute != Interlocked.Exchange(ref _lastSampleMinute, minute))
            {
                SampleNow(now);
                _tracker.TickSessions();
            }

            _tracker.FlushDays();
            _tracker.FlushSessions();
            _tracker.FlushPlatforms();
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "Analytics flush failed");
        }
    }

    /// <summary>Counts the people online right now (bots and admins excluded) and how many of them are seated in a live match.</summary>
    public (int Online, int InMatch) CountOnline()
    {
        int online = 0, inMatch = 0;
        foreach (var id in _presence.ConnectedIds)
        {
            if (!_store.Players.TryGetValue(id, out var p) || p.IsBot || p.IsAdmin)
            {
                continue;
            }

            online++;
            if (_matches.ActiveMatchFor(id) is not null)
            {
                inMatch++;
            }
        }

        return (online, inMatch);
    }

    public void SampleNow(DateTimeOffset now)
    {
        var (online, inMatch) = CountOnline();
        _tracker.Sample(now, online, inMatch);
    }
}
