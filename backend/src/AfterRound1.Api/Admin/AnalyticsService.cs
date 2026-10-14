using AfterRound1.Api.Domain;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Rules;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Admin;

public sealed class AnalyticsService
{
    private readonly InMemoryStore _store;
    private readonly MatchOrchestrator _orchestrator;
    private readonly FeatureFlags _flags;
    private readonly ISystemClock _clock;
    private readonly Db _db;
    private readonly MatchHistoryService _history;

    public AnalyticsService(InMemoryStore store, MatchOrchestrator orchestrator, FeatureFlags flags, ISystemClock clock, Db db, MatchHistoryService history)
    {
        _db = db;
        _history = history;
        _store = store;
        _orchestrator = orchestrator;
        _flags = flags;
        _clock = clock;
    }

    public object Overview()
    {
        var now = _clock.UtcNow;
        var matches = _orchestrator.All().ToList();
        var completed = matches.Where(m => m.Phase is MatchPhase.Completed or MatchPhase.Abandoned).ToList();
        // Ledger totals are aggregated in PostgreSQL (the ledger is not held in memory).
        var totals = _db.Read(ctx => ctx.Ledger.AsNoTracking().GroupBy(e => new { e.Currency, e.Direction, e.ReasonCode })
            .Select(g => new { g.Key.Currency, g.Key.Direction, g.Key.ReasonCode, Amount = g.Sum(e => e.Amount), Count = g.Count() }).ToList());
        var webhooks = _db.Read(ctx => new
        {
            processed = ctx.ProcessedWebhooks.Count(),
            duplicates = ctx.ProcessedWebhooks.Count(w => w.Deliveries > 1),
        });
        var recorded = _history.Count();
        long Sum(Currency c, LedgerDirection d, Func<string, bool>? f = null) => totals.Where(e => e.Currency == c && e.Direction == d && (f is null || f(e.ReasonCode))).Sum(e => e.Amount);
        var auctions = matches.SelectMany(m => m.Rounds.SelectMany(r => r.Auctions.Values)).ToList();

        return new
        {
            generatedAt = now,
            featureFlags = _flags.Snapshot(),
            players = new
            {
                total = _store.Players.Values.Count(p => !p.IsBot),
                bots = _store.Players.Values.Count(p => p.IsBot),
                onlineLast5Min = _store.Players.Values.Count(p => !p.IsBot && (now - p.LastSeenAt).TotalMinutes < 5),
            },
            matches = new
            {
                total = matches.Count,
                active = matches.Count(m => m.IsActive),
                completed = completed.Count(m => m.Phase == MatchPhase.Completed),
                abandoned = completed.Count(m => m.Phase == MatchPhase.Abandoned),
                completionRate = matches.Count == 0 ? 0 : Math.Round((double)completed.Count(m => m.Phase == MatchPhase.Completed) / matches.Count, 3),
                recordedInHistory = recorded,
                humanOnly = matches.Count(m => m.Players.All(p => !p.IsBot)),
                withBots = matches.Count(m => m.Players.Any(p => p.IsBot)),
                byMode = matches.GroupBy(m => m.Ruleset.Mode.ToString()).ToDictionary(g => g.Key, g => g.Count()),
                ranked = matches.Count(m => m.Ruleset.Ranked),
                auctionEnabled = matches.Count(m => m.AuctionEnabled),
                roundsPlayed = matches.Sum(m => m.Rounds.Count(r => r.Result is not null)),
                autoSelections = matches.Sum(m => m.Rounds.Sum(r => r.AutoTarget.Count + r.AutoFinger.Count)),
                noRepeatExceptions = matches.Sum(m => m.Rounds.Count(r => r.Result?.Exceptions.Any(e => e.StartsWith("no_repeat_exception")) == true)),
            },
            economy = new
            {
                roundPointsIssued = Sum(Currency.RoundPoints, LedgerDirection.Credit),
                roundPointsBySource = totals.Where(e => e.Currency == Currency.RoundPoints && e.Direction == LedgerDirection.Credit).GroupBy(e => e.ReasonCode).ToDictionary(g => g.Key, g => g.Sum(e => e.Amount)),
                gameCoinsIssued = Sum(Currency.GameCoins, LedgerDirection.Credit),
                gameCoinsPurchased = Sum(Currency.GameCoins, LedgerDirection.Credit, r => r == "coin_purchase"),
                gameCoinsSpent = Sum(Currency.GameCoins, LedgerDirection.Debit) + Sum(Currency.GameCoins, LedgerDirection.Capture),
                gameCoinsOutstanding = _store.Balances.Values.Sum(b => b.GameCoinsAvailable + b.GameCoinsHeld),
                gameCoinsHeld = _store.Balances.Values.Sum(b => b.GameCoinsHeld),
                ledgerEntries = totals.Sum(e => e.Count),
            },
            auctions = new
            {
                opened = auctions.Count,
                withBids = auctions.Count(a => a.Bids.Count > 0),
                settled = auctions.Count(a => a.Status == "Settled"),
                averageWinningBid = auctions.Where(a => a.Status == "Settled").Select(a => (double)a.WinningAmount).DefaultIfEmpty(0).Average(),
                byTarget = auctions.Where(a => a.Bids.Count > 0).GroupBy(a => a.Target).OrderBy(g => g.Key).ToDictionary(g => g.Key.ToString(), g => new { bids = g.Sum(a => a.Bids.Count), highest = g.Max(a => a.WinningAmount) }),
            },
            payments = new
            {
                orders = _store.Orders.Count,
                byStatus = _store.Orders.Values.GroupBy(o => o.Status.ToString()).ToDictionary(g => g.Key, g => g.Count()),
                webhooksProcessed = webhooks.processed,
                duplicateWebhooks = webhooks.duplicates,
                checkoutToSuccessRate = _store.Orders.Count == 0 ? 0 : Math.Round((double)_store.Orders.Values.Count(o => o.Status == OrderStatus.Fulfilled) / _store.Orders.Count, 3),
            },
            rooms = new
            {
                open = _store.Rooms.Values.Count(r => r.Status == RoomStatus.Open),
                inMatch = _store.Rooms.Values.Count(r => r.Status == RoomStatus.InMatch),
                stale = _store.Rooms.Values.Count(r => r.Status != RoomStatus.Closed && r.ExpiresAt < now),
            },
        };
    }

    public object? Replay(string matchId)
    {
        var m = _orchestrator.Find(matchId);
        if (m is null)
        {
            // Not live in this process (finished before a restart, or on another instance): the durable record.
            return _history.Find(matchId);
        }

        lock (m.Lock)
        {
            return new
            {
                matchId = m.MatchId,
                seed = m.Seed,
                ruleset = m.Ruleset,
                phase = m.Phase.ToString(),
                players = m.Players.Select(p => new { p.PlayerId, p.DisplayName, p.IsBot, difficulty = p.Difficulty?.ToString(), p.Active }).ToList(),
                score = m.Score,
                abandonedBy = m.AbandonedBy,
                rounds = m.Rounds.Select(r => new
                {
                    r.Index,
                    r.StartedAt,
                    r.LockClosedAt,
                    r.RevealedAt,
                    inputs = r.Inputs.ToList(),
                    result = r.Result,
                    reserved = r.Reserved,
                    autoTarget = r.AutoTarget,
                    autoFinger = r.AutoFinger,
                    auctions = r.Auctions.Values.Select(a => new { a.AuctionId, a.Target, a.OpeningPrice, a.ReasonCode, a.FormulaVersion, a.Probability, a.Status, a.WinnerPlayerId, a.WinningAmount, bids = a.Bids.ToList() }).ToList(),
                }).ToList(),
                events = m.EventLog.Where(e => e.Type != "StateChanged").Select(e => new { e.Sequence, e.Type, e.At, e.Payload }).ToList(),
                rewards = m.Rewards,
            };
        }
    }

    public object Auctions(int take = 100) =>
        _orchestrator.All().SelectMany(m => m.Rounds.SelectMany(r => r.Auctions.Values.Where(a => a.Bids.Count > 0).Select(a => new
        {
            matchId = m.MatchId,
            roundIndex = r.Index,
            a.AuctionId,
            a.Target,
            a.OpeningPrice,
            a.ReasonCode,
            a.FormulaVersion,
            a.Status,
            a.WinnerPlayerId,
            a.WinningAmount,
            rulesetVersion = $"{m.Ruleset.RulesetId}@{m.Ruleset.Version}",
            bidders = a.Bids.Select(b => new { b.PlayerId, b.Amount, b.PlacedAt }),
            holds = a.HoldsByPlayer,
        }))).OrderByDescending(x => x.roundIndex).Take(take).ToList();

    public object Rules() => new
    {
        featureFlags = _flags.Snapshot(),
        rulesets = new[] { Rulesets.OneVsOne(), Rulesets.OneVsOne(ranked: true), Rulesets.Group() },
        feasibilityTables = Enumerable.Range(1, 8).Select(n =>
        {
            var roster = Enumerable.Range(0, n).Select(i => new PlayerRoundState($"p{i}", null)).ToList();
            return new
            {
                players = n,
                lastDigitTargets = RulesEngine.GetFeasibleTargets(roster, Rulesets.OneVsOne() with { MaxPlayers = 8 }),
                rawTotals = RulesEngine.GetReachableRawTotals(roster, Rulesets.OneVsOne() with { MaxPlayers = 8 }),
                rawTotalsNoZero = RulesEngine.GetReachableRawTotals(roster, Rulesets.OneVsOne() with { MaxPlayers = 8, ZeroAllowed = false }),
                targetDistribution = TargetDistribution.Targets(roster, Rulesets.OneVsOne() with { MaxPlayers = 8 }).OrderBy(kv => kv.Key).ToDictionary(kv => kv.Key.ToString(), kv => Math.Round(kv.Value, 4)),
            };
        }),
    };
}
