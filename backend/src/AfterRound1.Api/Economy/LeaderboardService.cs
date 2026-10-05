using System.Globalization;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;

namespace AfterRound1.Api.Economy;

public sealed record LeaderboardRow(int Rank, string PlayerId, string DisplayName, string AvatarId, long RoundPoints, int Wins, int WinStreak,
    bool IsBot = false, string? Username = null, int Losses = 0, int MatchesPlayed = 0, long SlapsLanded = 0, long SlapCoinsWon = 0);
public sealed record LeaderboardView(string Scope, string Period, IReadOnlyList<LeaderboardRow> Rows, LeaderboardRow? Me);

/// <summary>
/// Leaderboards are built from Round Points ledger credits only (Game Coins never count toward rank). Everyone is ranked,
/// bots included, and the board is pushed live after every match (see LeaderboardPublisher).
/// </summary>
public sealed class LeaderboardService
{
    private readonly InMemoryStore _store;
    private readonly ISystemClock _clock;

    public LeaderboardService(InMemoryStore store, ISystemClock clock)
    {
        _store = store;
        _clock = clock;
    }

    public LeaderboardView Get(string scope, string? forPlayerId, int take = 50)
    {
        var now = _clock.UtcNow;
        var week = ISOWeek.GetWeekOfYear(now.UtcDateTime);
        var year = ISOWeek.GetYear(now.UtcDateTime);
        var weekStart = ISOWeek.ToDateTime(year, week, DayOfWeek.Monday);

        IEnumerable<LedgerEntry> entries = _store.Ledger.Where(e => e.Currency == Currency.RoundPoints && e.Direction == LedgerDirection.Credit);
        var period = scope switch
        {
            "weekly" => $"{year}-W{week:00}",
            "season" => $"{now:yyyy}-S{(now.Month - 1) / 3 + 1}",
            _ => "all-time",
        };
        entries = scope switch
        {
            "weekly" => entries.Where(e => e.Timestamp.UtcDateTime >= weekStart),
            "season" => entries.Where(e => e.Timestamp.Year == now.Year && (e.Timestamp.Month - 1) / 3 == (now.Month - 1) / 3),
            _ => entries,
        };

        var totals = entries.GroupBy(e => e.PlayerId).Select(g => (PlayerId: g.Key, Points: g.Sum(e => e.Amount)))
            .Where(x => _store.Players.ContainsKey(x.PlayerId))
            .OrderByDescending(x => x.Points).ThenBy(x => x.PlayerId, StringComparer.Ordinal).ToList();

        var rows = totals.Select((x, i) =>
        {
            var p = _store.Players[x.PlayerId];
            return new LeaderboardRow(i + 1, p.Id, p.DisplayName, p.AvatarId, x.Points, p.Wins, p.WinStreak, p.IsBot, p.Username, p.Losses, p.MatchesPlayed, p.SlapsLanded, p.SlapCoinsWon);
        }).ToList();

        var me = forPlayerId is null ? null : rows.FirstOrDefault(r => r.PlayerId == forPlayerId);
        return new LeaderboardView(scope, period, rows.Take(take).ToList(), me);
    }
}
