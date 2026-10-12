using AfterRound1.Api.Content;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;

namespace AfterRound1.Api.Economy;

public sealed record DailyRewardDay(int Day, long Coins, bool Claimed, bool Today);

/// <summary>
/// <paramref name="Reward"/>: the character the 7-day streak unlocks and the progress toward it ("Day 4 of 7"). <paramref name="TimeZone"/>:
/// the calendar the days are counted in.
/// </summary>
public sealed record DailyRewardStatus(bool CanClaim, int Streak, int TodayIndex, IReadOnlyList<DailyRewardDay> Track, DateTimeOffset NextResetAt,
    StreakRewardView? Reward = null, string? TimeZone = null, int BonusPercent = 0, string? BonusFrom = null, bool StreakShield = false);

/// <summary><paramref name="Unlocked"/>: set when this claim completed the 7-day streak and unlocked the streak character.</summary>
public sealed record DailyClaimResult(long Coins, int Streak, DailyRewardStatus Status, Balance Balance, CatalogItemView? Unlocked = null);

/// <summary>
/// Daily check-in: one per calendar day (in <c>Calendar:TimeZone</c>, default Africa/Lagos). It pays Game Coins growing over a 7-day streak
/// only when Rewards:DailyChestCoins is on (off by default: too many free coins); the streak and its unlock work either way.
/// The streak counts consecutive calendar days with a claim: claiming the day after the last claim adds one, missing a day starts again at
/// 1. Reaching 7 unlocks the streak character once (<see cref="StreakRewards"/>).
/// </summary>
public sealed class DailyRewardService
{
    public static readonly long[] Track = { 20, 30, 40, 50, 60, 80, 150 };
    private readonly InMemoryStore _store;
    private readonly EconomyService _economy;
    private readonly GameCalendar _calendar;
    private readonly Db _db;
    private readonly PlayerRepository _players;
    private readonly StreakRewards _streak;
    private readonly RewardOptions _rewards;

    public DailyRewardService(InMemoryStore store, EconomyService economy, GameCalendar calendar, Db db, PlayerRepository players, StreakRewards streak,
        Microsoft.Extensions.Options.IOptions<RewardOptions> rewards)
    {
        _rewards = rewards.Value;
        _store = store;
        _economy = economy;
        _calendar = calendar;
        _db = db;
        _players = players;
        _streak = streak;
    }

    private DateOnly Today => _calendar.Today;

    /// <summary>The chest's coins for a track slot: the track when chest coins are on (Rewards:DailyChestCoins), otherwise none.</summary>
    private long CoinsAt(int index) => _rewards.DailyChestCoins ? Track[index] : 0;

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
        // Streak, coins and the streak unlock in one transaction.
        var (coins, unlocked) = _db.Tx(_ =>
        {
            _db.LockPlayer(p.Id);
            if (p.LastDailyClaim == today)
            {
                throw new ApiException("ALREADY_CLAIMED", "You already collected today's reward. Come back tomorrow!", 409);
            }

            var shielded = Shielded(p);
            var granted = _players.Update(p, x =>
            {
                x.DailyStreak = x.LastDailyClaim == today.AddDays(-1) || shielded ? x.DailyStreak + 1 : 1;
                x.LastDailyClaim = today;
                return CoinsAt((x.DailyStreak - 1) % Track.Length);
            });
            // Lagos Life players get their share of the chest (Economy/LagosLife.cs).
            granted = Math.Max(0, _economy.FaucetCoins(p.Id, LagosFaucet.DailyReward, granted));
            if (granted > 0)
            {
                _economy.Post(p.Id, Currency.GameCoins, granted, "daily_reward", "daily", today.ToString("yyyy-MM-dd"), $"daily:{p.Id}:{today:yyyy-MM-dd}");
            }

            // The equipped character's Fat Chest: a separate ledger line, so the bonus is visible and idempotent.
            if (granted > 0 && CharacterKits.Perk(_store.Catalog, p.EquippedCharacter, PerkKind.ChestBoost) is > 0 and var boost)
            {
                var bonus = Math.Max(1, granted * boost / 100);
                _economy.Post(p.Id, Currency.GameCoins, bonus, "daily_reward_perk", "daily", today.ToString("yyyy-MM-dd"), $"daily:{p.Id}:{today:yyyy-MM-dd}:perk");
                granted += bonus;
            }

            return (granted, _streak.TryUnlock(p, p.DailyStreak));
        });

        return new DailyClaimResult(coins, p.DailyStreak, Status(p), _economy.GetBalance(p.Id), unlocked is null ? null : ContentService.View(unlocked));
    }

    /// <summary>Streak Shield: the last claim was the day before yesterday (one missed day) and the equipped character carries the shield.</summary>
    private bool Shielded(Player p) =>
        p.LastDailyClaim == Today.AddDays(-2) && p.DailyStreak > 0 && CharacterKits.Perk(_store.Catalog, p.EquippedCharacter, PerkKind.StreakShield) > 0;

    private DailyRewardStatus BuildStatus(Player p)
    {
        var today = Today;
        var claimedToday = p.LastDailyClaim == today;
        var alive = claimedToday || p.LastDailyClaim == today.AddDays(-1) || Shielded(p);
        var streak = alive ? p.DailyStreak : 0;
        // Index of the slot that today's claim fills (or filled).
        var todayIndex = claimedToday ? (streak - 1) % Track.Length : streak % Track.Length;
        var claimedInCycle = claimedToday ? todayIndex + 1 : todayIndex;
        var track = Track.Select((_, i) => new DailyRewardDay(i + 1, CoinsAt(i), i < claimedInCycle, i == todayIndex)).ToList();
        var bonus = _rewards.DailyChestCoins ? CharacterKits.Perk(_store.Catalog, p.EquippedCharacter, PerkKind.ChestBoost) : 0;
        var from = p.EquippedCharacter is { } c && _store.Catalog.TryGetValue(c, out var item) ? item.Name : null;
        return new DailyRewardStatus(!claimedToday, streak, todayIndex, track, _calendar.StartOf(today.AddDays(1)), _streak.View(p, streak), _calendar.ZoneId,
            bonus, bonus > 0 ? from : null, CharacterKits.Perk(_store.Catalog, p.EquippedCharacter, PerkKind.StreakShield) > 0);
    }
}
