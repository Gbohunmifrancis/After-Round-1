using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Leaderboards;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Economy;

public sealed record LeaderboardRow(int Rank, string PlayerId, string DisplayName, string AvatarId, long RoundPoints, int Wins, int WinStreak,
    bool IsBot = false, string? Username = null, int Losses = 0, int MatchesPlayed = 0, long SlapsLanded = 0, long SlapCoinsWon = 0);
public sealed record LeaderboardView(string Scope, string Period, IReadOnlyList<LeaderboardRow> Rows, LeaderboardRow? Me);

/// <summary>
/// The player leaderboards (weekly / season / all-time), ranked by Round Points earned (Game Coins never count). Everyone is ranked, bots
/// included. Scores live in Redis sorted sets maintained by EconomyService as Round Points are credited (LeaderboardStore); names and
/// stats are filled from the player cache. When a set is missing it is rebuilt from the Postgres ledger.
/// </summary>
public sealed class LeaderboardService
{
    private readonly InMemoryStore _store;
    private readonly LeaderboardStore _boards;

    public LeaderboardService(InMemoryStore store, LeaderboardStore boards)
    {
        _store = store;
        _boards = boards;
        // The player board's source of truth is the ledger itself: Round Point credits in the period.
        _boards.RegisterSource(LeaderboardStore.Players, FromLedger);
    }

    public LeaderboardView Get(string scope, string? forPlayerId, int take = 50)
    {
        var page = _boards.Read(LeaderboardStore.Players, scope, take, forPlayerId);
        var rows = page.Top.Select(Row).OfType<LeaderboardRow>().ToList();
        var me = page.Member is null ? null : Row(page.Member);
        var period = page.Period.Scope == LeaderboardPeriods.AllTime ? "all-time" : page.Period.Label;
        return new LeaderboardView(page.Period.Scope, period, rows, me);
    }

    private LeaderboardRow? Row(LeaderboardEntry e) => _store.Players.TryGetValue(e.Member, out var p)
        ? new LeaderboardRow(e.Rank, p.Id, p.DisplayName, p.AvatarId, e.Score, p.Wins, p.WinStreak, p.IsBot, p.Username, p.Losses, p.MatchesPlayed, p.SlapsLanded, p.SlapCoinsWon)
        : null;

    private static IReadOnlyList<(string Member, long Score)> FromLedger(GameDbContext ctx, LeaderboardPeriod period)
    {
        var q = ctx.Ledger.AsNoTracking().Where(e => e.Currency == Currency.RoundPoints && e.Direction == LedgerDirection.Credit);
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
