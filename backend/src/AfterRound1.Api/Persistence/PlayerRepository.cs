using System.Collections.Concurrent;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Persistence;

/// <summary>
/// Durable writes for players. The cached <see cref="Player"/> objects are shared by the whole app, so changes are made in place under the
/// player lock, written in the open transaction, and undone in the cache if that transaction rolls back.
/// </summary>
public sealed class PlayerRepository
{
    private static readonly TimeSpan SeenFlushInterval = TimeSpan.FromSeconds(60);
    private readonly Db _db;
    private readonly InMemoryStore _store;
    private readonly ISystemClock _clock;
    private readonly ILogger<PlayerRepository> _log;
    private readonly AfterRound1.Api.Analytics.ActivityTracker? _activity;
    private readonly ConcurrentDictionary<string, DateTimeOffset> _seenFlushed = new();
    private readonly ConcurrentDictionary<string, byte> _seenPending = new();

    public PlayerRepository(Db db, InMemoryStore store, ISystemClock clock, ILogger<PlayerRepository> log, AfterRound1.Api.Analytics.ActivityTracker? activity = null)
    {
        _activity = activity;
        _db = db;
        _store = store;
        _clock = clock;
        _log = log;
    }

    /// <summary>Inserts a new player and adds it to the cache once the row is written.</summary>
    public void Insert(Player player) => _db.Tx(ctx =>
    {
        _db.LockPlayer(player.Id);
        ctx.Players.Add(player);
        ctx.SaveChanges();
        // Analytics (same transaction): how this person arrived, and today counts as an active day.
        _activity?.PlayerCreated(ctx, player);
        _store.IndexPlayer(player);
        _db.OnRollback(() => Unindex(player));
    });

    /// <summary>Applies <paramref name="change"/> to the cached player and writes it (joining the open transaction, if any).</summary>
    public void Update(Player player, Action<Player> change) => _db.Tx(ctx =>
    {
        _db.LockPlayer(player.Id);
        var before = EntityCopy.Snapshot(player);
        _db.OnRollback(() => EntityCopy.CopyInto(before, player));
        change(player);
        ctx.Players.Update(player);
        ctx.SaveChanges();
    });

    /// <summary>
    /// Like <see cref="Update(Player, Action{Player})"/> for changes to the username or email (a guest signing up): the new values are
    /// indexed once written, and unindexed again if the transaction rolls back.
    /// </summary>
    public void UpdateIdentity(Player player, Action<Player> change) => _db.Tx(ctx =>
    {
        var wasGuest = player.IsGuest;
        Update(player, change);
        if (wasGuest && !player.IsGuest)
        {
            // Analytics (same transaction): the guest signed up and keeps their id, so they stay one person.
            _activity?.SignedUp(ctx, player, _clock.UtcNow);
        }

        var added = new Player { Id = player.Id, DisplayName = player.DisplayName, Username = player.Username, UsernameSkeleton = player.UsernameSkeleton, EmailNormalized = player.EmailNormalized };
        _store.IndexPlayer(player);
        _db.OnRollback(() => UnindexKeys(added));
    });

    /// <summary>Drops a deleted player from the cache and its indexes (GuestSweeper, after the delete commits).</summary>
    public void Forget(Player player)
    {
        Unindex(player);
        _seenFlushed.TryRemove(player.Id, out _);
        _seenPending.TryRemove(player.Id, out _);
    }

    public T Update<T>(Player player, Func<Player, T> change)
    {
        T result = default!;
        Update(player, p => { result = change(p); });
        return result;
    }

    /// <summary>
    /// Marks a player as seen. The cached timestamp updates every time; the database is written at most once a minute per player, in
    /// batches (<see cref="FlushLastSeen"/>, every few seconds: one statement for everyone seen meanwhile), so presence pings never wait
    /// on the database and 10k players do not mean 10k single-row updates.
    /// </summary>
    public void Touch(Player player)
    {
        var now = _clock.UtcNow;
        player.LastSeenAt = now;
        _activity?.Seen(player);
        if (player.IsBot || (_seenFlushed.TryGetValue(player.Id, out var last) && now - last < SeenFlushInterval))
        {
            return;
        }

        _seenFlushed[player.Id] = now;
        _seenPending[player.Id] = 0;
    }

    /// <summary>Writes the pending last-seen times (the cached value at flush time) in one statement per 1,000 players.</summary>
    public int FlushLastSeen()
    {
        if (_seenPending.IsEmpty)
        {
            return 0;
        }

        var batch = new List<(string Id, DateTime Seen)>();
        foreach (var id in _seenPending.Keys)
        {
            if (_seenPending.TryRemove(id, out _) && _store.Players.TryGetValue(id, out var p))
            {
                batch.Add((id, p.LastSeenAt.UtcDateTime));
            }
        }

        foreach (var chunk in batch.Chunk(1000))
        {
            try
            {
                using var ctx = _db.CreateContext();
                var ids = chunk.Select(x => x.Id).ToArray();
                var seen = chunk.Select(x => x.Seen).ToArray();
                ctx.Database.ExecuteSql(
                    $"UPDATE players AS p SET last_seen_at = v.seen FROM unnest({ids}, {seen}) AS v(id, seen) WHERE p.id = v.id AND p.last_seen_at < v.seen");
            }
            catch (Exception ex)
            {
                _log.LogWarning(ex, "Could not record last-seen for {Count} players", chunk.Length);
            }
        }

        return batch.Count;
    }

    private void Unindex(Player p)
    {
        _store.Players.TryRemove(p.Id, out _);
        UnindexKeys(p);
    }

    /// <summary>Removes the player's username, skeleton and email index entries (only where they still point at this player).</summary>
    private void UnindexKeys(Player p)
    {
        if (p.Username is { } u)
        {
            _store.PlayerIdByUsername.TryRemove(new KeyValuePair<string, string>(u, p.Id));
        }

        if (p.UsernameSkeleton is { } s)
        {
            _store.PlayerIdByUsernameSkeleton.TryRemove(new KeyValuePair<string, string>(s, p.Id));
        }

        if (p.EmailNormalized is { } e)
        {
            _store.PlayerIdByEmail.TryRemove(new KeyValuePair<string, string>(e, p.Id));
        }

        if (p.VatarId is { } v)
        {
            _store.PlayerIdByVatarId.TryRemove(new KeyValuePair<string, string>(v, p.Id));
        }

        if (p.PlaygamaId is { } pg)
        {
            _store.PlayerIdByPlaygamaId.TryRemove(new KeyValuePair<string, string>(pg, p.Id));
        }

        if (p.GoogleSub is { } g)
        {
            _store.PlayerIdByGoogleSub.TryRemove(new KeyValuePair<string, string>(g, p.Id));
        }
    }
}

/// <summary>Writes batched last-seen times every few seconds, and once more at shutdown.</summary>
public sealed class LastSeenFlusher(PlayerRepository players, ILogger<LastSeenFlusher> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(5));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                await Task.Run(players.FlushLastSeen, CancellationToken.None);
            }
        }
        catch (OperationCanceledException)
        {
        }
        finally
        {
            try
            {
                players.FlushLastSeen();
            }
            catch (Exception ex)
            {
                log.LogWarning(ex, "Final last-seen flush failed");
            }
        }
    }
}
