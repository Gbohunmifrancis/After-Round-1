using System.Text.Json;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Leaderboards;
using AfterRound1.Api.Persistence;
using AfterRound1.Rules;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Economy;

/// <summary>
/// The economy for players who came in from Lagos Life (Player.IsVatar): coins mostly come from buying packs and from beating real
/// people in slap duels. A small trickle of free coins (starter, matches against people, the daily chest, story, the daily hunt), nothing
/// from the computer (matches or duels). A weekly Lagos Life board (Round Points from matches against people) crowns a winner, who unlocks
/// the Lagos Life exclusive Mythic (<see cref="CrownItemId"/>, sold only to Lagos Life players, at a very high price).
/// Percentages are of what a web or app player gets for the same thing. Every value is a setting (LagosLife__*).
/// </summary>
public sealed class LagosLifeOptions
{
    public const string Section = "LagosLife";

    public int StarterGameCoins { get; set; } = 100;

    /// <summary>Coin rewards in matches against people (entry, round hits, wins, places, coin perks).</summary>
    public int HumanMatchCoinPercent { get; set; } = 50;

    /// <summary>Matches against the computer (online, offline, story levels): no coins.</summary>
    public int ComputerMatchCoinPercent { get; set; } = 0;

    public int DailyRewardCoinPercent { get; set; } = 50;

    public int StoryCoinPercent { get; set; } = 50;

    public int PuzzleCoinPercent { get; set; } = 50;

    /// <summary>The fewest Round Points that can win the week (a near-empty week crowns nobody).</summary>
    public long CrownMinWeeklyScore { get; set; } = 1_000;

    /// <summary>A winner who already owns the crown character gets these coins instead.</summary>
    public long CrownRepeatWinnerCoins { get; set; } = 10_000;

    /// <summary>Consolation for the week's 2nd and 3rd on the crown board (same rules as the winner: at least the minimum score).</summary>
    public long CrownSecondCoins { get; set; } = 5_000;

    public long CrownThirdCoins { get; set; } = 2_500;

    /// <summary>
    /// Welcome games: a new Lagos Life player's first matches against the computer are against an easy bot (Chill) that calls its
    /// number after the player has called theirs, with the Oracle's Whisper on. So a first match is winnable, not a lesson in losing.
    /// </summary>
    public int WelcomeGames { get; set; } = 3;

    /// <summary>A Lagos Life player's first match win (against anyone), paid once ever; the coins are paid even against the computer.</summary>
    public long FirstWinGameCoins { get; set; } = 50;

    public long FirstWinRoundPoints { get; set; } = 100;

    /// <summary>"Good game": losing a 1v1 by a single point in one of the welcome games.</summary>
    public long GoodGameGameCoins { get; set; } = 10;

    public long GoodGameRoundPoints { get; set; } = 25;
}

public enum LagosFaucet
{
    HumanMatch,
    ComputerMatch,
    DailyReward,
    Story,
    Puzzle,
}

public sealed class LagosLifeEconomy
{
    /// <summary>The Lagos Life weekly leaderboard (Round Points from matches against people, Lagos Life players only).</summary>
    public const string Board = "lagos";

    /// <summary>The Lagos Life exclusive Mythic: sold only to Lagos Life players; the weekly #1 unlocks it free.</summary>
    public const string CrownItemId = "char-ade-eko";

    private readonly InMemoryStore _store;
    private readonly LagosLifeOptions _o;

    public LagosLifeEconomy(InMemoryStore store, IOptions<LagosLifeOptions> options)
    {
        _store = store;
        _o = options.Value;
    }

    public LagosLifeOptions Options => _o;

    public bool IsLagos(string playerId) => _store.Players.TryGetValue(playerId, out var p) && p.IsVatar;

    /// <summary>
    /// The Game Coins a faucet pays this player: unchanged for web and app players; the Lagos Life share for Lagos Life players (0 means
    /// pay nothing; anything else pays at least 1).
    /// </summary>
    public long Coins(string playerId, LagosFaucet faucet, long amount)
    {
        if (amount <= 0 || !IsLagos(playerId))
        {
            return amount;
        }

        var pct = faucet switch
        {
            LagosFaucet.HumanMatch => _o.HumanMatchCoinPercent,
            LagosFaucet.ComputerMatch => _o.ComputerMatchCoinPercent,
            LagosFaucet.DailyReward => _o.DailyRewardCoinPercent,
            LagosFaucet.Story => _o.StoryCoinPercent,
            _ => _o.PuzzleCoinPercent,
        };
        return pct <= 0 ? 0 : Math.Max(1, amount * Math.Min(pct, 100) / 100);
    }

    /// <summary>Round Points that count on the Lagos Life board: match rewards against people (not the computer's reward_cpu_*, not story).</summary>
    public static bool CountsOnBoard(string reasonCode) =>
        reasonCode.StartsWith("reward_", StringComparison.Ordinal) && !reasonCode.StartsWith("reward_cpu_", StringComparison.Ordinal);

    /// <summary>The crown character is for Lagos Life players only: hidden from everyone else's shop and never sold to them.</summary>
    public static bool VisibleTo(CatalogItem item, Player? viewer) => item.Id != CrownItemId || viewer is { IsVatar: true };

    /// <summary>The board's source of truth: qualifying Round Point credits of Lagos Life players in the period.</summary>
    public static IReadOnlyList<(string Member, long Score)> FromLedger(GameDbContext ctx, LeaderboardPeriod period)
    {
        var q = ctx.Ledger.AsNoTracking().Where(e => e.Currency == Currency.RoundPoints && e.Direction == LedgerDirection.Credit
            && e.ReasonCode.StartsWith("reward_") && !e.ReasonCode.StartsWith("reward_cpu_")
            && ctx.Players.Any(p => p.Id == e.PlayerId && p.VatarId != null));
        if (period.Start is { } start)
        {
            q = q.Where(e => e.Timestamp >= start);
        }

        if (period.End is { } end)
        {
            q = q.Where(e => e.Timestamp < end);
        }

        return q.GroupBy(e => e.PlayerId).Select(g => new { g.Key, Score = g.Sum(e => e.Amount) }).AsEnumerable().Select(x => (x.Key, x.Score)).ToList();
    }
}

/// <summary>A past week's crown: who won it, with what, and what they got ("character" or "coins").</summary>
public sealed record LagosCrownWinner(string Week, string PlayerId, string DisplayName, string AvatarId, long Score, string Prize, DateTimeOffset At);

/// <summary>
/// Crowns each finished week's Lagos Life #1 (from the ledger, not the Redis set, so it is exact): the crown character goes into their
/// inventory with a notice, or <see cref="LagosLifeOptions.CrownRepeatWinnerCoins"/> coins if they already own it. Once per week (an
/// app setting per week, and the ledger/grant idempotency keys), so restarts and late runs never crown twice. Suspended players and
/// scores under <see cref="LagosLifeOptions.CrownMinWeeklyScore"/> are passed over (the next one down wins). Ties go to whoever got
/// there first.
/// </summary>
public sealed class LagosCrownService : BackgroundService
{
    public const string HistoryKey = "lagos.crown.winners";
    private static string WeekKey(string week) => $"lagos.crown.week:{week}";
    /// <summary>2nd and 3rd paid for that week (separate from the crown, so a week crowned before they had prizes still pays them).</summary>
    private static string PlacesKey(string week) => $"lagos.crown.places:{week}";

    private readonly InMemoryStore _store;
    private readonly Db _db;
    private readonly SettingsRepository _settings;
    private readonly ShopService _shop;
    private readonly EconomyService _economy;
    private readonly NoticeService _notices;
    private readonly LagosLifeEconomy _lagos;
    private readonly ISystemClock _clock;
    private readonly ILogger<LagosCrownService> _log;

    public LagosCrownService(InMemoryStore store, Db db, SettingsRepository settings, ShopService shop, EconomyService economy, NoticeService notices,
        LagosLifeEconomy lagos, ISystemClock clock, ILogger<LagosCrownService> log)
    {
        _store = store;
        _db = db;
        _settings = settings;
        _shop = shop;
        _economy = economy;
        _notices = notices;
        _lagos = lagos;
        _clock = clock;
        _log = log;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(5));
        do
        {
            try
            {
                CrownLastWeek();
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "Lagos Life crown run failed; retrying in 5 minutes");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    /// <summary>Crowns the week before the current one, if not done yet. Returns the winner (null: already done, or nobody qualified).</summary>
    public LagosCrownWinner? CrownLastWeek()
    {
        var week = LeaderboardPeriods.For(LeaderboardPeriods.Weekly, _clock.UtcNow.AddDays(-7));
        var winner = Crown(week);
        // Also for a week crowned before 2nd and 3rd had prizes (the week of 19 October 2026): they're paid on the next run.
        PayPlaces(week);
        return winner;
    }

    public LagosCrownWinner? Crown(LeaderboardPeriod week)
    {
        if (week.End is not { } end || _clock.UtcNow < end || _settings.Get(WeekKey(week.Label)) is not null)
        {
            return null;
        }

        var now = _clock.UtcNow;
        var podium = Podium(week, end, now);
        var winner = podium.FirstOrDefault();

        // The week is marked done before anything is paid: if the award fails half-way it is logged (and can be granted by an admin),
        // never paid twice by the next run (a crown grant followed by the repeat-winner coins).
        _settings.Set(WeekKey(week.Label), winner.Player?.Id ?? "-");
        LagosCrownWinner? result = null;
        if (winner.Player is { } player && _store.Catalog.TryGetValue(LagosLifeEconomy.CrownItemId, out var crown))
        {
            var prize = Award(player, crown, week.Label);
            result = new LagosCrownWinner(week.Label, player.Id, player.DisplayName, player.AvatarId, winner.Score, prize, now);
            var history = History().Prepend(result).Take(26).ToList();
            _settings.Set(HistoryKey, JsonSerializer.Serialize(history));
            _log.LogInformation("Lagos Life crown {Week}: {PlayerId} with {Score} Round Points ({Prize})", week.Label, player.Id, winner.Score, prize);
        }
        else
        {
            _log.LogInformation("Lagos Life crown {Week}: nobody reached {Min} Round Points", week.Label, _lagos.Options.CrownMinWeeklyScore);
        }

        PayPlaces(week);
        return result;
    }

    /// <summary>The week's top three who can win (live Lagos Life players, not suspended, at least the minimum score), best first.</summary>
    private List<(long Score, Player Player)> Podium(LeaderboardPeriod week, DateTimeOffset end, DateTimeOffset now)
    {
        var ranked = _db.Read(ctx =>
        {
            var q = ctx.Ledger.AsNoTracking().Where(e => e.Currency == Currency.RoundPoints && e.Direction == LedgerDirection.Credit
                && e.ReasonCode.StartsWith("reward_") && !e.ReasonCode.StartsWith("reward_cpu_")
                && e.Timestamp >= week.Start && e.Timestamp < end
                && ctx.Players.Any(p => p.Id == e.PlayerId && p.VatarId != null));
            return q.GroupBy(e => e.PlayerId)
                .Select(g => new { PlayerId = g.Key, Score = g.Sum(e => e.Amount), Last = g.Max(e => e.Timestamp) })
                .OrderByDescending(x => x.Score).ThenBy(x => x.Last)
                .Take(50)
                .ToList();
        });

        return ranked
            .Where(r => r.Score >= _lagos.Options.CrownMinWeeklyScore)
            .Select(r => (r.Score, Player: _store.Players.TryGetValue(r.PlayerId, out var p) ? p : null))
            .Where(x => x.Player is { IsBot: false, IsVatarLive: true } p && !p.IsSuspendedAt(now))
            .Take(3)
            .Select(x => (x.Score, x.Player!))
            .ToList();
    }

    /// <summary>
    /// The week's 2nd and 3rd: consolation coins, once (a setting per week, marked before paying, and the ledger keys), with a notice.
    /// Only after the week has been crowned; the crowned player is never paid a place too.
    /// </summary>
    public void PayPlaces(LeaderboardPeriod week)
    {
        var now = _clock.UtcNow;
        if (week.End is not { } end || now < end || _settings.Get(WeekKey(week.Label)) is not { } crowned || _settings.Get(PlacesKey(week.Label)) is not null)
        {
            return;
        }

        _settings.Set(PlacesKey(week.Label), now.ToString("O"));
        var runners = Podium(week, end, now).Where(x => x.Player.Id != crowned).ToList();
        if (crowned == "-")
        {
            return; // nobody reached the minimum, so nobody is 2nd either
        }

        foreach (var (entry, place) in runners.Take(2).Select((x, i) => (x, i + 2)))
        {
            var coins = place == 2 ? _lagos.Options.CrownSecondCoins : _lagos.Options.CrownThirdCoins;
            var runner = entry.Player;
            if (coins <= 0)
            {
                continue;
            }

            try
            {
                _economy.Post(runner.Id, Currency.GameCoins, coins, "lagos_crown_place", "lagos_crown", week.Label, $"lagos-crown:{week.Label}:place{place}:{runner.Id}");
                var name = _store.Catalog.GetValueOrDefault(LagosLifeEconomy.CrownItemId)?.Name ?? "the crown";
                _notices.Add(runner.Id, "lagos_crown", place == 2 ? "2nd on the weekly board!" : "3rd on the weekly board!",
                    $"Number {place} on the board for {week.Label}, so close to {name}! {coins:N0} Game Coins are yours. Go again!", LagosLifeEconomy.CrownItemId);
                _log.LogInformation("Lagos Life crown {Week}: {Place} place {PlayerId} with {Score} Round Points ({Coins} coins)", week.Label, place, runner.Id, entry.Score, coins);
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "Lagos Life crown {Week}: paying place {Place} to {PlayerId} failed", week.Label, place, runner.Id);
            }
        }
    }

    private string Award(Player player, CatalogItem crown, string week)
    {
        var key = $"lagos-crown:{week}:{player.Id}";
        if (_shop.Owns(player.Id, crown))
        {
            var coins = _lagos.Options.CrownRepeatWinnerCoins;
            if (coins > 0)
            {
                _economy.Post(player.Id, Currency.GameCoins, coins, "lagos_crown_prize", "lagos_crown", week, key);
            }

            _notices.Add(player.Id, "lagos_crown", "You won the Crown of Lagos again!",
                $"Number one on the board for {week}. You already have {crown.Name}, so {coins:N0} Game Coins are yours instead.", crown.Id);
            return "coins";
        }

        _db.Tx(ctx =>
        {
            if (ctx.ItemGrants.AsNoTracking().Any(g => g.IdempotencyKey == key))
            {
                return;
            }

            _shop.AddToInventory(new InventoryItem(player.Id, crown.Id, _clock.UtcNow, "lagos_crown"));
            ctx.ItemGrants.Add(new ItemGrant
            {
                PlayerId = player.Id,
                ItemId = crown.Id,
                Action = "grant",
                Source = "lagos_crown",
                Reason = $"Crown of Lagos, weekly #1 ({week})",
                Actor = "system",
                IdempotencyKey = key,
                At = _clock.UtcNow,
            });
            ctx.SaveChanges();
        });
        _notices.Add(player.Id, "lagos_crown", $"You won {crown.Name}!",
            $"Number one on the board for {week}. {crown.Name}, the Crown of Lagos, is yours: equip them from the shop's Characters tab.", crown.Id);
        return "character";
    }

    /// <summary>Takes a player who is being deleted off the list of winners.</summary>
    public void Forget(string playerId)
    {
        var history = History();
        if (history.Any(w => w.PlayerId == playerId))
        {
            _settings.Set(HistoryKey, JsonSerializer.Serialize(history.Where(w => w.PlayerId != playerId)));
        }
    }

    public IReadOnlyList<LagosCrownWinner> History()
    {
        var raw = _settings.Get(HistoryKey);
        if (string.IsNullOrEmpty(raw))
        {
            return [];
        }

        try
        {
            return JsonSerializer.Deserialize<List<LagosCrownWinner>>(raw) ?? [];
        }
        catch (JsonException)
        {
            return [];
        }
    }
}
