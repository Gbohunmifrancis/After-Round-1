using System.Data.Common;
using AfterRound1.Api.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;

namespace AfterRound1.Api.Persistence;

/// <summary>
/// Unit of work over <see cref="GameDbContext"/>. Services are singletons that keep hot data in <see cref="InMemoryStore"/>; every durable
/// change goes through <see cref="Tx{T}"/>, which writes PostgreSQL first and commits before the change counts.
///
/// <para><b>Nesting.</b> A <c>Tx</c> started while another is open on the same thread joins it (same connection, same transaction), so a
/// webhook that updates an order, posts ledger entries and grants inventory commits or rolls back as one. Inner work is flushed with
/// <c>SaveChanges</c> as it goes so later statements see it.</para>
///
/// <para><b>Caches.</b> Code that updates a cache after writing its row registers <see cref="OnRollback"/> (usually "reload from the
/// database") so a rolled-back transaction never leaves the cache ahead of the database, and <see cref="AfterCommit"/> for side effects
/// that must only happen once the data is durable (Redis leaderboard updates, pushes).</para>
///
/// <para><b>Player locks.</b> <see cref="LockPlayer"/> takes the in-process player lock and, inside a transaction, keeps it until the
/// transaction ends. Holding it for the whole transaction is what makes nested work safe: no other thread can block on that player's rows
/// while holding the lock this transaction needs. Multi-player work takes its locks up front, in id order (<see cref="LockPlayers"/>).</para>
/// </summary>
public sealed class Db
{
    private readonly IDbContextFactory<GameDbContext> _factory;
    private readonly InMemoryStore _store;
    private readonly ILogger<Db> _log;
    private readonly AsyncLocal<Scope?> _current = new();

    public Db(IDbContextFactory<GameDbContext> factory, InMemoryStore store, ILogger<Db> log)
    {
        _factory = factory;
        _store = store;
        _log = log;
    }

    /// <summary>True while a transaction is open on this thread.</summary>
    public bool InTransaction => Active() is not null;

    public GameDbContext CreateContext() => _factory.CreateDbContext();

    public void Tx(Action<GameDbContext> work) => Tx(ctx =>
    {
        work(ctx);
        return 0;
    });

    /// <summary>Runs <paramref name="work"/> in a transaction (or joins the open one) and saves its changes.</summary>
    public T Tx<T>(Func<GameDbContext, T> work)
    {
        if (Active() is { } outer)
        {
            // Flush what the caller staged so the inner work starts from a clean tracker and sees it.
            outer.Context.SaveChanges();
            outer.Context.ChangeTracker.Clear();
            try
            {
                var inner = work(outer.Context);
                outer.Context.SaveChanges();
                return inner;
            }
            finally
            {
                // Whatever the inner work staged is either saved or abandoned; never let it leak into the caller's next save.
                outer.Context.ChangeTracker.Clear();
            }
        }

        using var ctx = _factory.CreateDbContext();
        var scope = new Scope(ctx, Environment.CurrentManagedThreadId);
        _current.Value = scope;
        T result;
        try
        {
            using var tx = ctx.Database.BeginTransaction();
            result = work(ctx);
            ctx.SaveChanges();
            tx.Commit();
        }
        catch
        {
            End(scope);
            foreach (var undo in scope.Rollback)
            {
                try
                {
                    undo();
                }
                catch (Exception ex)
                {
                    _log.LogError(ex, "Cache restore after a rolled-back transaction failed");
                }
            }

            throw;
        }

        End(scope);
        foreach (var after in scope.Committed)
        {
            try
            {
                after();
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "Post-commit action failed");
            }
        }

        return result;
    }

    /// <summary>Read-only query: uses the open transaction's context if there is one (so it sees uncommitted work), else a fresh one.</summary>
    public T Read<T>(Func<GameDbContext, T> query)
    {
        if (Active() is { } s)
        {
            return query(s.Context);
        }

        using var ctx = _factory.CreateDbContext();
        return query(ctx);
    }

    /// <summary>Runs once the outermost transaction commits (immediately when there is none).</summary>
    public void AfterCommit(Action action)
    {
        if (Active() is { } s)
        {
            s.Committed.Add(action);
        }
        else
        {
            action();
        }
    }

    /// <summary>Runs if the outermost transaction rolls back (to restore caches updated inside it).</summary>
    public void OnRollback(Action action) => Active()?.Rollback.Add(action);

    /// <summary>
    /// Takes the in-process lock for a player. Inside a transaction it is held until the transaction ends; outside, dispose the result.
    /// </summary>
    public IDisposable LockPlayer(string playerId) => LockPlayers(playerId);

    /// <summary>Takes several player locks in a stable order (by id) so two transactions can never wait on each other.</summary>
    public IDisposable LockPlayers(params string[] playerIds)
    {
        var ids = playerIds.Distinct(StringComparer.Ordinal).OrderBy(i => i, StringComparer.Ordinal).ToArray();
        var scope = Active();
        var taken = new List<object>();
        foreach (var id in ids)
        {
            var gate = _store.LockFor(id);
            if (scope is not null && scope.Held.Contains(gate))
            {
                continue;
            }

            Monitor.Enter(gate);
            if (scope is not null)
            {
                scope.Held.Add(gate);
            }
            else
            {
                taken.Add(gate);
            }
        }

        return new Release(taken);
    }

    public static bool IsUniqueViolation(Exception ex, string? constraint = null)
    {
        for (var e = ex; e is not null; e = e.InnerException)
        {
            if (e is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } pg)
            {
                return constraint is null || string.Equals(pg.ConstraintName, constraint, StringComparison.Ordinal);
            }
        }

        return false;
    }

    /// <summary>Raw command on the context's connection, enlisted in its transaction (for statements EF cannot express, e.g. RETURNING).</summary>
    public static DbCommand Command(GameDbContext ctx, string sql, params (string Name, object? Value)[] args)
    {
        var conn = ctx.Database.GetDbConnection();
        if (conn.State != System.Data.ConnectionState.Open)
        {
            ctx.Database.OpenConnection();
        }

        var cmd = conn.CreateCommand();
        cmd.CommandText = sql;
        cmd.Transaction = ctx.Database.CurrentTransaction?.GetDbTransaction();
        foreach (var (name, value) in args)
        {
            var p = cmd.CreateParameter();
            p.ParameterName = name;
            p.Value = value ?? DBNull.Value;
            cmd.Parameters.Add(p);
        }

        return cmd;
    }

    private Scope? Active()
    {
        var s = _current.Value;
        // A scope captured by a task started inside the transaction (Task.Run copies the execution context) is not joined: the context
        // is not thread-safe and the transaction is not that task's.
        return s is { Done: false } && s.ThreadId == Environment.CurrentManagedThreadId ? s : null;
    }

    private void End(Scope scope)
    {
        scope.Done = true;
        _current.Value = null;
        foreach (var gate in scope.Held)
        {
            Monitor.Exit(gate);
        }

        scope.Held.Clear();
    }

    private sealed class Scope(GameDbContext context, int threadId)
    {
        public GameDbContext Context { get; } = context;
        public int ThreadId { get; } = threadId;
        public bool Done { get; set; }
        public List<Action> Committed { get; } = new();
        public List<Action> Rollback { get; } = new();
        public HashSet<object> Held { get; } = new(ReferenceEqualityComparer.Instance);
    }

    private sealed class Release(List<object> gates) : IDisposable
    {
        public void Dispose()
        {
            for (var i = gates.Count - 1; i >= 0; i--)
            {
                Monitor.Exit(gates[i]);
            }

            gates.Clear();
        }
    }
}
