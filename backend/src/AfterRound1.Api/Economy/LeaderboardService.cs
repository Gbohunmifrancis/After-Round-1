using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Leaderboards;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Economy;

public sealed record LeaderboardRow(int Rank, string PlayerId, string DisplayName, string AvatarId, long RoundPoints, int Wins, int WinStreak,
    bool IsBot = false, string? Username = null, int Losses = 0, int MatchesPlayed = 0, long SlapsLanded = 0, long SlapCoinsWon = 0, bool IsGuest = false);
public sealed record LeaderboardView(string Scope, string Period, IReadOnlyList<LeaderboardRow> Rows, LeaderboardRow? Me, bool HasMore = false);

/// <summary>
/// The player leaderboards (weekly / season / all-time), ranked by Round Points earned (Game Coins never count). Accounts and bots are
/// ranked; guests are not on the boards (their own "me" row says where they would rank, so they can see it before signing up). Scores live in Redis sorted sets maintained by EconomyService as Round Points are credited (LeaderboardStore); names and
/// stats are filled from the player cache. When a set is missing it is rebuilt from the Postgres ledger.
/// </summary>
public sealed class LeaderboardService
{
    private readonly InMemoryStore _store;
    private readonly LeaderboardStore _boards;
    private readonly Db _db;
    private readonly ISystemClock _clock;

    public LeaderboardService(InMemoryStore store, LeaderboardStore boards, Db db, ISystemClock clock)
    {
        _store = store;
        _boards = boards;
        _db = db;
        _clock = clock;
        // The player board's source of truth is the ledger itself: Round Point credits in the period.
        _boards.RegisterSource(LeaderboardStore.Players, FromLedger);
        // Lagos Life's weekly board: Lagos Life players' Round Points from matches against people (Economy/LagosLife.cs).
        _boards.RegisterSource(LagosLifeEconomy.Board, LagosLifeEconomy.FromLedger);
    }

    /// <param name="board"><see cref="LeaderboardStore.Players"/> (everyone) or <see cref="LagosLifeEconomy.Board"/> (Lagos Life players).</param>
    public LeaderboardView Get(string scope, string? forPlayerId, int take = 50, int skip = 0, string board = LeaderboardStore.Players)
    {
        if (board == LagosLifeEconomy.Board)
        {
            var lagos = _boards.Read(board, scope, take, forPlayerId is not null && _store.Players.TryGetValue(forPlayerId, out var viewer) && viewer.IsVatar ? forPlayerId : null, skip);
            var at = _clock.UtcNow;
            var top = lagos.Top.Select(Row).OfType<LeaderboardRow>().Where(r => !(_store.Players.TryGetValue(r.PlayerId, out var p) && p.IsSuspendedAt(at))).ToList();
            return new LeaderboardView(lagos.Period.Scope, lagos.Period.Scope == LeaderboardPeriods.AllTime ? "all-time" : lagos.Period.Label, top,
                lagos.Member is null ? null : Row(lagos.Member), lagos.Top.Count == Math.Clamp(take, 1, 500));
        }

        var guest = forPlayerId is not null && _store.Players.TryGetValue(forPlayerId, out var asker) && asker.IsGuest ? asker : null;
        var page = _boards.Read(LeaderboardStore.Players, scope, take, guest is null ? forPlayerId : null, skip);
        // Guests never get onto a board; the filter only matters for a guest that signed up and was deleted mid-flight.
        var now = _clock.UtcNow;
        // Suspended players are hidden from the boards while suspended (their scores stay; they reappear when reinstated).
        var rows = page.Top.Select(Row).OfType<LeaderboardRow>().Where(r => !r.IsGuest && !(_store.Players.TryGetValue(r.PlayerId, out var p) && p.IsSuspendedAt(now))).ToList();
        var me = guest is not null ? GuestRow(guest, page.Period) : page.Member is null ? null : Row(page.Member);
        var period = page.Period.Scope == LeaderboardPeriods.AllTime ? "all-time" : page.Period.Label;
        return new LeaderboardView(page.Period.Scope, period, rows, me, page.Top.Count == Math.Clamp(take, 1, 500));
    }

    private LeaderboardRow? Row(LeaderboardEntry e) => _store.Players.TryGetValue(e.Member, out var p)
        ? new LeaderboardRow(e.Rank, p.Id, p.DisplayName, p.AvatarId, e.Score, p.Wins, p.WinStreak, p.IsBot, p.Username, p.Losses, p.MatchesPlayed, p.SlapsLanded, p.SlapCoinsWon, p.IsGuest)
        : null;

    /// <summary>A guest's own row: their Round Points this period and the rank they would have (IsGuest = not on the board).</summary>
    private LeaderboardRow? GuestRow(Player p, LeaderboardPeriod period)
    {
        var score = _db.Read(ctx => FromLedger(ctx, period, p.Id)).Select(x => x.Score).FirstOrDefault();
        if (score <= 0)
        {
            return null;
        }

        var rank = (int)Math.Min(int.MaxValue - 1, _boards.CountAbove(LeaderboardStore.Players, period.Scope, score)) + 1;
        return new LeaderboardRow(rank, p.Id, p.DisplayName, p.AvatarId, score, p.Wins, p.WinStreak, false, null, p.Losses, p.MatchesPlayed, p.SlapsLanded, p.SlapCoinsWon, true);
    }

    /// <summary>Round Point credits per player in the period (guests excluded), or just <paramref name="onlyPlayerId"/>'s.</summary>
    private static IReadOnlyList<(string Member, long Score)> FromLedger(GameDbContext ctx, LeaderboardPeriod period) => FromLedger(ctx, period, null);

    private static IReadOnlyList<(string Member, long Score)> FromLedger(GameDbContext ctx, LeaderboardPeriod period, string? onlyPlayerId)
    {
        var q = ctx.Ledger.AsNoTracking().Where(e => e.Currency == Currency.RoundPoints && e.Direction == LedgerDirection.Credit);
        q = onlyPlayerId is not null
            ? q.Where(e => e.PlayerId == onlyPlayerId)
            : q.Where(e => !ctx.Players.Any(p => p.Id == e.PlayerId && p.Role == Roles.Guest));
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
