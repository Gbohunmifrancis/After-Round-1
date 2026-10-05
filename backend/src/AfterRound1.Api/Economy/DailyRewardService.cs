using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;

namespace AfterRound1.Api.Economy;

public sealed record DailyRewardDay(int Day, long Coins, bool Claimed, bool Today);
public sealed record DailyRewardStatus(bool CanClaim, int Streak, int TodayIndex, IReadOnlyList<DailyRewardDay> Track, DateTimeOffset NextResetAt);
public sealed record DailyClaimResult(long Coins, int Streak, DailyRewardStatus Status, Balance Balance);

/// <summary>Daily check-in: one Game Coin grant per UTC day, growing over a 7-day streak and resetting if a day is missed.</summary>
public sealed class DailyRewardService
{
    public static readonly long[] Track = { 20, 30, 40, 50, 60, 80, 150 };
    private readonly InMemoryStore _store;
    private readonly EconomyService _economy;
    private readonly ISystemClock _clock;
    private readonly Db _db;
    private readonly PlayerRepository _players;

    public DailyRewardService(InMemoryStore store, EconomyService economy, ISystemClock clock, Db db, PlayerRepository players)
    {
        _store = store;
        _economy = economy;
        _clock = clock;
        _db = db;
        _players = players;
    }

    private DateOnly Today => DateOnly.FromDateTime(_clock.UtcNow.UtcDateTime);

    public DailyRewardStatus Status(Player p)
    {
        lock (_store.LockFor(p.Id))
        {
            return BuildStatus(p);
        }
    }

    public DailyClaimResult Claim(Player p)
    {
        var today = Today;
        // Streak and coins in one transaction.
        var coins = _db.Tx(_ =>
        {
            _db.LockPlayer(p.Id);
            if (p.LastDailyClaim == today)
            {
                throw new ApiException("ALREADY_CLAIMED", "You already collected today's reward. Come back tomorrow!", 409);
            }

            var granted = _players.Update(p, x =>
            {
                x.DailyStreak = x.LastDailyClaim == today.AddDays(-1) ? x.DailyStreak + 1 : 1;
                x.LastDailyClaim = today;
                return Track[(x.DailyStreak - 1) % Track.Length];
            });
            _economy.Post(p.Id, Currency.GameCoins, granted, "daily_reward", "daily", today.ToString("yyyy-MM-dd"), $"daily:{p.Id}:{today:yyyy-MM-dd}");
            return granted;
        });

        return new DailyClaimResult(coins, p.DailyStreak, Status(p), _economy.GetBalance(p.Id));
    }

    private DailyRewardStatus BuildStatus(Player p)
    {
        var today = Today;
        var claimedToday = p.LastDailyClaim == today;
        var alive = claimedToday || p.LastDailyClaim == today.AddDays(-1);
        var streak = alive ? p.DailyStreak : 0;
        // Index of the slot that today's claim fills (or filled).
        var todayIndex = claimedToday ? (streak - 1) % Track.Length : streak % Track.Length;
        var claimedInCycle = claimedToday ? todayIndex + 1 : todayIndex;
        var track = Track.Select((c, i) => new DailyRewardDay(i + 1, c, i < claimedInCycle, i == todayIndex)).ToList();
        var reset = new DateTimeOffset(today.AddDays(1).ToDateTime(TimeOnly.MinValue), TimeSpan.Zero);
        return new DailyRewardStatus(!claimedToday, streak, todayIndex, track, reset);
    }
}
