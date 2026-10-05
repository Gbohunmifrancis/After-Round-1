using AfterRound1.Api.Infrastructure;

namespace AfterRound1.Api.Economy;

/// <summary>
/// Auction holds belong to live matches, which live in memory and do not survive a restart. A hold still active long after any auction
/// could have closed (default 10 minutes; an auction lasts one target phase) is released so the coins go back to the player. Runs at
/// startup and every few minutes; safe with several API instances because live auctions are far younger than the threshold.
/// </summary>
public sealed class StaleHoldSweeper : BackgroundService
{
    private readonly EconomyService _economy;
    private readonly ISystemClock _clock;
    private readonly ILogger<StaleHoldSweeper> _log;
    private readonly TimeSpan _maxAge;

    public StaleHoldSweeper(EconomyService economy, ISystemClock clock, IConfiguration config, ILogger<StaleHoldSweeper> log)
    {
        _economy = economy;
        _clock = clock;
        _log = log;
        _maxAge = TimeSpan.FromMinutes(Math.Max(1, config.GetValue("Economy:StaleHoldMinutes", 10)));
    }

    public int Sweep()
    {
        var stale = _economy.ActiveHolds(_clock.UtcNow - _maxAge);
        foreach (var hold in stale)
        {
            _economy.ReleaseHold(hold.Id, "auction_refund_stale", "system");
        }

        if (stale.Count > 0)
        {
            _log.LogWarning("Released {Count} stale auction hold(s) (matches that ended with a previous process)", stale.Count);
        }

        return stale.Count;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(5));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                Sweep();
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "Stale hold sweep failed");
            }
        }
    }
}
