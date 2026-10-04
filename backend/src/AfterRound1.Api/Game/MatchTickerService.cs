using AfterRound1.Api.Infrastructure;

namespace AfterRound1.Api.Game;

/// <summary>Drives every server-side deadline (lobby countdown, lock deadlines, reveal timing, bot turns, reconnect grace) from server time.</summary>
public sealed class MatchTickerService : BackgroundService
{
    private readonly MatchOrchestrator _orchestrator;
    private readonly ISystemClock _clock;
    private readonly ILogger<MatchTickerService> _log;

    public MatchTickerService(MatchOrchestrator orchestrator, ISystemClock clock, ILogger<MatchTickerService> log)
    {
        _orchestrator = orchestrator;
        _clock = clock;
        _log = log;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(250));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await _orchestrator.TickAsync(_clock.UtcNow);
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "Match ticker failed");
            }
        }
    }
}
