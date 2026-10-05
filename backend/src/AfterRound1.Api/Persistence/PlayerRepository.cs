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
    private readonly ConcurrentDictionary<string, DateTimeOffset> _seenFlushed = new();

    public PlayerRepository(Db db, InMemoryStore store, ISystemClock clock, ILogger<PlayerRepository> log)
    {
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
    public void UpdateIdentity(Player player, Action<Player> change) => _db.Tx(_ =>
    {
        Update(player, change);
        var added = new Player { Id = player.Id, DisplayName = player.DisplayName, Username = player.Username, UsernameSkeleton = player.UsernameSkeleton, EmailNormalized = player.EmailNormalized };
        _store.IndexPlayer(player);
        _db.OnRollback(() => UnindexKeys(added));
    });

    /// <summary>Drops a deleted player from the cache and its indexes (GuestSweeper, after the delete commits).</summary>
    public void Forget(Player player)
    {
        Unindex(player);
        _seenFlushed.TryRemove(player.Id, out _);
    }

    public T Update<T>(Player player, Func<Player, T> change)
    {
        T result = default!;
        Update(player, p => { result = change(p); });
        return result;
    }

    /// <summary>
    /// Marks a player as seen. The cached timestamp updates every time; the database is written at most once a minute per player, off the
    /// request path, so presence pings never wait on the database.
    /// </summary>
    public void Touch(Player player)
    {
        var now = _clock.UtcNow;
        player.LastSeenAt = now;
        if (player.IsBot || (_seenFlushed.TryGetValue(player.Id, out var last) && now - last < SeenFlushInterval))
        {
            return;
        }

        _seenFlushed[player.Id] = now;
        var id = player.Id;
        _ = Task.Run(() =>
        {
            try
            {
                using var ctx = _db.CreateContext();
                ctx.Players.Where(p => p.Id == id && p.LastSeenAt < now).ExecuteUpdate(s => s.SetProperty(p => p.LastSeenAt, now));
            }
            catch (Exception ex)
            {
                _log.LogDebug(ex, "Could not record last-seen for {PlayerId}", id);
            }
        });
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
    }
}
