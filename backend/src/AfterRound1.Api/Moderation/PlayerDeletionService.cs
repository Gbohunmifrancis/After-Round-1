using AfterRound1.Api.Domain;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Leaderboards;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Moderation;

public sealed record TestAccountView(string PlayerId, string DisplayName, string? Username, string? Email, string Role, DateTimeOffset CreatedAt, DateTimeOffset LastSeenAt, string Why);

public sealed record DeletionResult(string PlayerId, bool Deleted, string? Reason);

/// <summary>
/// Admin deletion of a player and everything that belongs to them (ledger, inventory, story, friends, notices, analytics, sessions,
/// device sightings, leaderboard scores, solo match records). Never admins or bots, never someone in a live match, and never an account
/// with payment orders or an owned premium username (those records must be kept). Used to clear test accounts.
/// </summary>
public sealed class PlayerDeletionService
{
    private readonly Db _db;
    private readonly InMemoryStore _store;
    private readonly PlayerRepository _players;
    private readonly LeaderboardStore _boards;
    private readonly MatchOrchestrator _matches;
    private readonly ILogger<PlayerDeletionService> _log;

    public PlayerDeletionService(Db db, InMemoryStore store, PlayerRepository players, LeaderboardStore boards, MatchOrchestrator matches, ILogger<PlayerDeletionService> log)
    {
        _db = db;
        _store = store;
        _players = players;
        _boards = boards;
        _matches = matches;
        _log = log;
    }

    private static readonly string[] TestEmailDomains = ["@resend.dev", "@test.local", "@example.com", "@example.org"];
    private static readonly string[] TestNames = ["QA Test", "Sec Test", "Smoke Test"];
    private static readonly string[] TestUsernamePrefixes = ["sectest", "smoketest"];

    /// <summary>Accounts that look like test accounts (test email domains, test names), for the admin to review before deleting.</summary>
    public IReadOnlyList<TestAccountView> TestAccounts() =>
        _store.Players.Values
            .Where(p => !p.IsBot && !p.IsAdmin)
            .Select(p => (p, why: Why(p)))
            .Where(x => x.why is not null)
            .OrderByDescending(x => x.p.CreatedAt)
            .Select(x => new TestAccountView(x.p.Id, x.p.DisplayName, x.p.Username, x.p.Email, Roles.Of(x.p), x.p.CreatedAt, x.p.LastSeenAt, x.why!))
            .ToList();

    private static string? Why(Player p)
    {
        if (p.Email is { } e && TestEmailDomains.FirstOrDefault(d => e.EndsWith(d, StringComparison.OrdinalIgnoreCase)) is { } domain)
        {
            return $"test email ({domain})";
        }

        if (TestNames.Contains(p.DisplayName, StringComparer.OrdinalIgnoreCase))
        {
            return $"test name ({p.DisplayName})";
        }

        if (p.Username is { } u && TestUsernamePrefixes.Any(x => u.StartsWith(x, StringComparison.OrdinalIgnoreCase)))
        {
            return "test username";
        }

        return null;
    }

    public DeletionResult Delete(string playerId)
    {
        if (!_store.Players.TryGetValue(playerId, out var p))
        {
            return new(playerId, false, "Player not found.");
        }

        if (p.IsAdmin || p.IsBot)
        {
            return new(playerId, false, p.IsAdmin ? "Admins can't be deleted. Remove the admin role first." : "Bots can't be deleted.");
        }

        if (_matches.ActiveMatchFor(playerId) is not null)
        {
            return new(playerId, false, "They're in a live match. Try again when it ends.");
        }

        var deleted = _db.Tx(ctx =>
        {
            _db.LockPlayer(playerId);
            if (ctx.Orders.AsNoTracking().Any(o => o.PlayerId == playerId))
            {
                return "They have payment orders, which must be kept. Suspend the account instead.";
            }

            if (ctx.ReservedUsernames.AsNoTracking().Any(r => r.OwnerPlayerId == playerId))
            {
                return "They own a premium username. Release it first.";
            }

            var soloMatches = ctx.MatchParticipants.AsNoTracking()
                .Where(m => m.PlayerId == playerId && !ctx.MatchParticipants.Any(o => o.MatchId == m.MatchId && o.PlayerId != playerId && !o.IsBot))
                .Select(m => m.MatchId).ToList();
            ctx.Matches.Where(m => soloMatches.Contains(m.Id)).ExecuteDelete();
            ctx.MatchParticipants.Where(m => m.PlayerId == playerId).ExecuteDelete();
            ctx.RefreshTokens.Where(t => t.PlayerId == playerId).ExecuteDelete();
            ctx.Holds.Where(h => h.PlayerId == playerId).ExecuteDelete();
            ctx.Ledger.Where(e => e.PlayerId == playerId).ExecuteDelete();
            ctx.Balances.Where(b => b.PlayerId == playerId).ExecuteDelete();
            ctx.Inventory.Where(i => i.PlayerId == playerId).ExecuteDelete();
            ctx.ItemGrants.Where(g => g.PlayerId == playerId).ExecuteDelete();
            ctx.Notices.Where(n => n.PlayerId == playerId).ExecuteDelete();
            ctx.StoryProgress.Where(x => x.PlayerId == playerId).ExecuteDelete();
            ctx.StoryPlayers.Where(x => x.PlayerId == playerId).ExecuteDelete();
            ctx.DeviceSightings.Where(s => s.PlayerId == playerId).ExecuteDelete();
            ctx.OneTimeCodes.Where(c => c.PlayerId == playerId).ExecuteDelete();
            ctx.EmailOutbox.Where(e => e.PlayerId == playerId).ExecuteDelete();
            ctx.ActivityDays.Where(a => a.PlayerId == playerId).ExecuteDelete();
            ctx.AnalyticsPlayers.Where(a => a.PlayerId == playerId).ExecuteDelete();
            ctx.Sessions.Where(x => x.PlayerId == playerId).ExecuteDelete();
            ctx.LeaderboardScores.Where(x => x.Member == playerId).ExecuteDelete();
            ctx.Friendships.Where(f => f.RequesterId == playerId || f.AddresseeId == playerId).ExecuteDelete();
            ctx.PuzzleDays.Where(x => x.PlayerId == playerId).ExecuteDelete();
            ctx.MissionDays.Where(x => x.PlayerId == playerId).ExecuteDelete();
            ctx.LeagueMembers.Where(x => x.PlayerId == playerId).ExecuteDelete();
            ctx.Feedback.Where(x => x.PlayerId == playerId).ExecuteDelete();
            ctx.OfflineMatches.Where(x => x.PlayerId == playerId).ExecuteDelete();
            ctx.Players.Where(x => x.Id == playerId).ExecuteDelete();
            _db.AfterCommit(() => Forget(playerId));
            return null;
        });

        if (deleted is not null)
        {
            return new(playerId, false, deleted);
        }

        _boards.RemoveMember(LeaderboardStore.Players, playerId);
        _log.LogWarning("Deleted player {PlayerId} (@{Username}, {Email})", playerId, p.Username, p.Email);
        return new(playerId, true, null);
    }

    private void Forget(string id)
    {
        if (_store.Players.TryGetValue(id, out var p))
        {
            _players.Forget(p);
        }

        _store.Balances.TryRemove(id, out _);
        foreach (var key in _store.Inventory.Keys.Where(k => k.StartsWith(id + ":", StringComparison.Ordinal)).ToList())
        {
            _store.Inventory.TryRemove(key, out _);
        }

        _store.PlayerLocks.TryRemove(id, out _);
    }
}
