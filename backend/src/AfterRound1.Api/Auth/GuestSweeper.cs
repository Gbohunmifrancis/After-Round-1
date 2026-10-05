using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Leaderboards;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Auth;

/// <summary>
/// Removes guests nobody has used for <c>Auth:GuestRetentionDays</c> (default 30): the player row and everything that belongs only to
/// them — balance, ledger, credit holds, inventory, story progress, refresh tokens, leaderboard rows, their seats in match history, and
/// match records nobody else (but bots) played in. This is what the "your coins will be lost unless you sign up" disclaimer warns about.
///
/// <para>Money safety: guests can't pay, so they never have payment orders; a guest that somehow has an order, owns a reserved username or
/// has an active credit hold is skipped and logged, never deleted. Each guest is deleted in its own transaction under the player lock,
/// after re-reading the row, so a guest who signs up (or comes back) at the same moment is left alone.</para>
/// </summary>
public sealed class GuestSweeper : BackgroundService
{
    private const int Batch = 200;
    private readonly Db _db;
    private readonly InMemoryStore _store;
    private readonly PlayerRepository _players;
    private readonly LeaderboardStore _boards;
    private readonly ISystemClock _clock;
    private readonly AuthOptions _options;
    private readonly ILogger<GuestSweeper> _log;

    public GuestSweeper(Db db, InMemoryStore store, PlayerRepository players, LeaderboardStore boards, ISystemClock clock, IOptions<AuthOptions> options, ILogger<GuestSweeper> log)
    {
        _db = db;
        _store = store;
        _players = players;
        _boards = boards;
        _clock = clock;
        _options = options.Value;
        _log = log;
    }

    public TimeSpan Retention => TimeSpan.FromDays(Math.Max(1, _options.GuestRetentionDays));

    /// <summary>Deletes every guest inactive since before now − retention. Returns how many were deleted.</summary>
    public int Sweep()
    {
        var cutoff = _clock.UtcNow - Retention;
        var deleted = 0;
        string? after = null;
        while (true)
        {
            var batch = _db.Read(ctx => ctx.Players.AsNoTracking()
                .Where(p => p.Role == Domain.Roles.Guest && !p.IsBot && p.LastSeenAt < cutoff && (after == null || string.Compare(p.Id, after) > 0))
                .OrderBy(p => p.Id).Select(p => p.Id).Take(Batch).ToList());
            if (batch.Count == 0)
            {
                break;
            }

            foreach (var id in batch)
            {
                try
                {
                    if (TryDelete(id, cutoff))
                    {
                        deleted++;
                    }
                }
                catch (Exception ex)
                {
                    _log.LogError(ex, "Could not remove inactive guest {PlayerId}", id);
                }
            }

            after = batch[^1];
        }

        if (deleted > 0)
        {
            _log.LogInformation("Removed {Count} guest(s) inactive for more than {Days} days", deleted, Retention.TotalDays);
        }

        return deleted;
    }

    private bool TryDelete(string id, DateTimeOffset cutoff)
    {
        // The cache sees activity first (last-seen is written to the database at most once a minute).
        if (_store.Players.TryGetValue(id, out var cached) && (!cached.IsGuest || cached.LastSeenAt >= cutoff))
        {
            return false;
        }

        return _db.Tx(ctx =>
        {
            _db.LockPlayer(id);
            var row = ctx.Players.FromSql($"SELECT * FROM players WHERE id = {id} FOR UPDATE").AsNoTracking().AsEnumerable().SingleOrDefault();
            if (row is null || row.Role != Domain.Roles.Guest || row.IsBot || row.LastSeenAt >= cutoff || (cached is not null && (!cached.IsGuest || cached.LastSeenAt >= cutoff)))
            {
                return false;
            }

            var orders = ctx.Orders.AsNoTracking().Count(o => o.PlayerId == id);
            var names = ctx.ReservedUsernames.AsNoTracking().Count(r => r.OwnerPlayerId == id);
            var holds = ctx.Holds.AsNoTracking().Count(h => h.PlayerId == id && h.Status == Domain.HoldStatus.Active);
            if (orders > 0 || names > 0 || holds > 0)
            {
                _log.LogWarning("Inactive guest {PlayerId} kept: {Orders} payment order(s), {Names} owned username(s), {Holds} active hold(s)", id, orders, names, holds);
                return false;
            }

            // Match records only this guest and bots played in go too (participants cascade); shared matches keep their record.
            var soloMatches = ctx.MatchParticipants.AsNoTracking()
                .Where(m => m.PlayerId == id && !ctx.MatchParticipants.Any(o => o.MatchId == m.MatchId && o.PlayerId != id && !o.IsBot))
                .Select(m => m.MatchId).ToList();
            ctx.Matches.Where(m => soloMatches.Contains(m.Id)).ExecuteDelete();
            ctx.MatchParticipants.Where(m => m.PlayerId == id).ExecuteDelete();
            ctx.RefreshTokens.Where(t => t.PlayerId == id).ExecuteDelete();
            ctx.Holds.Where(h => h.PlayerId == id).ExecuteDelete();
            ctx.Ledger.Where(e => e.PlayerId == id).ExecuteDelete();
            ctx.Balances.Where(b => b.PlayerId == id).ExecuteDelete();
            ctx.Inventory.Where(i => i.PlayerId == id).ExecuteDelete();
            ctx.StoryProgress.Where(p => p.PlayerId == id).ExecuteDelete();
            ctx.StoryPlayers.Where(p => p.PlayerId == id).ExecuteDelete();
            ctx.DeviceSightings.Where(s => s.PlayerId == id).ExecuteDelete();
            ctx.OneTimeCodes.Where(c => c.PlayerId == id).ExecuteDelete();
            _boards.RemoveMember(LeaderboardStore.Players, id);
            ctx.Players.Where(p => p.Id == id).ExecuteDelete();

            _db.AfterCommit(() => ForgetCached(id));
            return true;
        });
    }

    private void ForgetCached(string id)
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

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var period = TimeSpan.FromMinutes(Math.Max(1, _options.GuestSweepMinutes));
        try
        {
            // First sweep shortly after startup, then on the period.
            await Task.Delay(TimeSpan.FromSeconds(30), stoppingToken);
        }
        catch (OperationCanceledException)
        {
            return;
        }

        using var timer = new PeriodicTimer(period);
        do
        {
            try
            {
                Sweep();
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "Guest sweep failed");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
