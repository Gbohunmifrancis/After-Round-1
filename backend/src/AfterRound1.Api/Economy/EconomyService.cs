using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Leaderboards;
using AfterRound1.Api.Persistence;
using AfterRound1.Rules;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Economy;

/// <summary>
/// The only writer of balances. Every change is an immutable ledger row with a globally unique idempotency key, written in the same
/// PostgreSQL transaction as the balance it changes (the balance row is locked FOR UPDATE first, so concurrent writers, even on other API
/// instances, queue up instead of racing). A duplicate key returns the existing entry and never posts twice. The client never holds an
/// authoritative balance; the in-memory balance is a snapshot refreshed after each write.
/// Lock order (never reversed): match lock -> player lock(s) in id order.
/// </summary>
public sealed class EconomyService
{
    private const string IdempotencyIndex = "ix_ledger_entries_idempotency_key";
    private readonly InMemoryStore _store;
    private readonly Db _db;
    private readonly ISystemClock _clock;
    private readonly RewardOptions _rewards;
    private readonly LeaderboardStore _boards;
    private readonly LagosLifeEconomy? _lagos;
    private readonly LeagueService? _leagues;

    public EconomyService(InMemoryStore store, Db db, ISystemClock clock, IOptions<RewardOptions> rewards, LeaderboardStore boards, LagosLifeEconomy? lagos = null,
        LeagueService? leagues = null)
    {
        _leagues = leagues;
        _store = store;
        _db = db;
        _clock = clock;
        _rewards = rewards.Value;
        _boards = boards;
        _lagos = lagos;
    }

    /// <summary>The Lagos Life economy (Economy/LagosLife.cs), when configured.</summary>
    public LagosLifeEconomy? Lagos => _lagos;

    /// <summary>What a free-coin faucet pays this player: the full amount, or the Lagos Life share for Lagos Life players.</summary>
    public long FaucetCoins(string playerId, LagosFaucet faucet, long amount) => _lagos?.Coins(playerId, faucet, amount) ?? amount;

    public Balance GetBalance(string playerId)
    {
        var b = _store.Balances.GetValueOrDefault(playerId);
        return b is null ? new Balance() : new Balance { RoundPoints = b.RoundPoints, GameCoinsAvailable = b.GameCoinsAvailable, GameCoinsHeld = b.GameCoinsHeld };
    }

    /// <summary>Newest first.</summary>
    public IReadOnlyList<LedgerEntry> GetLedger(string playerId, int take = 50) =>
        _db.Read(ctx => ctx.Ledger.AsNoTracking().Where(e => e.PlayerId == playerId).OrderByDescending(e => EF.Property<long>(e, "Seq")).Take(Math.Clamp(take, 1, 500)).ToList());

    public IReadOnlyList<LedgerEntry> RecentLedger(int take) =>
        _db.Read(ctx => ctx.Ledger.AsNoTracking().OrderByDescending(e => EF.Property<long>(e, "Seq")).Take(Math.Clamp(take, 1, 2000)).ToList());

    /// <summary>Total credited to a player in a currency since a time, for reason codes starting with a prefix (daily caps).</summary>
    public long CreditedSince(string playerId, Currency currency, string reasonPrefix, DateTimeOffset since) =>
        _db.Read(ctx => ctx.Ledger.AsNoTracking()
            .Where(e => e.PlayerId == playerId && e.Currency == currency && e.Direction == LedgerDirection.Credit && e.Timestamp >= since && e.ReasonCode.StartsWith(reasonPrefix))
            .Sum(e => (long?)e.Amount) ?? 0);

    public LedgerEntry? FindByIdempotencyKey(string key) => _db.Read(ctx => ctx.Ledger.AsNoTracking().FirstOrDefault(e => e.IdempotencyKey == key));

    /// <summary>Credit or debit. Returns the existing entry when the idempotency key was already applied.</summary>
    public LedgerEntry Post(string playerId, Currency currency, long amount, string reasonCode, string referenceType, string referenceId, string idempotencyKey, string actor = "system")
    {
        if (amount == 0)
        {
            throw new ApiException("INVALID_AMOUNT", "Amount must be non-zero.");
        }

        return Idempotent(idempotencyKey, () => _db.Tx(ctx =>
        {
            _db.LockPlayer(playerId);
            var balance = LockBalance(ctx, playerId);
            // Checked after the balance row lock: a concurrent duplicate has either committed (found here) or not started.
            if (ctx.Ledger.AsNoTracking().FirstOrDefault(e => e.IdempotencyKey == idempotencyKey) is { } existing)
            {
                return SameWrite(existing, playerId, currency, Direction(amount), reasonCode, referenceType, referenceId);
            }

            return Apply(ctx, balance, currency, amount, reasonCode, referenceType, referenceId, idempotencyKey, actor);
        }), existing => SameWrite(existing, playerId, currency, Direction(amount), reasonCode, referenceType, referenceId));
    }

    /// <summary>
    /// Moves Game Coins from one player to another atomically (one transaction, both balance rows locked in id order). Each leg has its own
    /// idempotency key; replaying returns the original entries.
    /// </summary>
    public (LedgerEntry Debit, LedgerEntry Credit) Transfer(string fromId, string toId, long amount, string debitReason, string creditReason, string referenceType, string referenceId,
        string debitKey, string creditKey, string actor)
    {
        if (amount <= 0)
        {
            throw new ApiException("INVALID_AMOUNT", "Transfer amount must be positive.");
        }

        return _db.Tx(ctx =>
        {
            _db.LockPlayers(fromId, toId);
            var ids = new[] { fromId, toId }.Distinct(StringComparer.Ordinal).OrderBy(i => i, StringComparer.Ordinal);
            var rows = ids.ToDictionary(id => id, id => LockBalance(ctx, id));
            var debit = ctx.Ledger.AsNoTracking().FirstOrDefault(e => e.IdempotencyKey == debitKey) is { } d
                ? SameWrite(d, fromId, Currency.GameCoins, LedgerDirection.Debit, debitReason, referenceType, referenceId)
                : Apply(ctx, rows[fromId], Currency.GameCoins, -amount, debitReason, referenceType, referenceId, debitKey, actor);
            var credit = ctx.Ledger.AsNoTracking().FirstOrDefault(e => e.IdempotencyKey == creditKey) is { } c
                ? SameWrite(c, toId, Currency.GameCoins, LedgerDirection.Credit, creditReason, referenceType, referenceId)
                : Apply(ctx, rows[toId], Currency.GameCoins, amount, creditReason, referenceType, referenceId, creditKey, actor);
            return (debit, credit);
        });
    }

    public CreditHold Hold(string playerId, long amount, string referenceId, string idempotencyKey, string actor = "auction")
    {
        if (amount <= 0)
        {
            throw new ApiException("INVALID_AMOUNT", "Hold amount must be positive.");
        }

        return Idempotent(idempotencyKey, () => _db.Tx(ctx =>
        {
            _db.LockPlayer(playerId);
            var balance = LockBalance(ctx, playerId);
            if (ctx.Ledger.AsNoTracking().FirstOrDefault(e => e.IdempotencyKey == idempotencyKey) is { } existing)
            {
                return SameHold(ctx.Holds.AsNoTracking().FirstOrDefault(h => h.Id == existing.ReferenceId), existing, playerId, referenceId);
            }

            if (balance.GameCoinsAvailable < amount)
            {
                throw new ApiException(RuleErrorCodes.InsufficientCredits, $"You need {amount} credits for this bid.", 402);
            }

            var now = _clock.UtcNow;
            var hold = new CreditHold { Id = Ids.New("hold"), PlayerId = playerId, Amount = amount, ReferenceId = referenceId, CreatedAt = now };
            var before = balance.GameCoinsAvailable;
            balance.GameCoinsAvailable -= amount;
            balance.GameCoinsHeld += amount;
            ctx.Holds.Add(hold);
            Write(ctx, balance, new LedgerEntry(Ids.New("led"), playerId, Currency.GameCoins, amount, LedgerDirection.Hold, "auction_hold", "hold", hold.Id,
                idempotencyKey, before, balance.GameCoinsAvailable, balance.GameCoinsHeld, actor, _rewards.EconomyVersion, now));
            return hold;
        }), existing => SameHold(_db.Read(ctx => ctx.Holds.AsNoTracking().FirstOrDefault(h => h.Id == existing.ReferenceId)), existing, playerId, referenceId));
    }

    public void ReleaseHold(string holdId, string reasonCode, string actor = "auction") => Settle(holdId, release: true, reasonCode, "hold", holdId, actor);

    public void CaptureHold(string holdId, string reasonCode, string referenceType, string referenceId, string actor = "auction") =>
        Settle(holdId, release: false, reasonCode, referenceType, referenceId, actor);

    /// <summary>Holds still active that were placed before <paramref name="before"/>.</summary>
    public IReadOnlyList<CreditHold> ActiveHolds(DateTimeOffset before) =>
        _db.Read(ctx => ctx.Holds.AsNoTracking().Where(h => h.Status == HoldStatus.Active && h.CreatedAt < before).ToList());

    private void Settle(string holdId, bool release, string reasonCode, string referenceType, string referenceId, string actor)
    {
        var playerId = _db.Read(ctx => ctx.Holds.AsNoTracking().Where(h => h.Id == holdId).Select(h => h.PlayerId).FirstOrDefault());
        if (playerId is null)
        {
            return;
        }

        var key = release ? $"release:{holdId}" : $"capture:{holdId}";
        Idempotent(key, () => _db.Tx(ctx =>
        {
            _db.LockPlayer(playerId);
            var balance = LockBalance(ctx, playerId);
            var hold = ctx.Holds.FromSql($"SELECT * FROM credit_holds WHERE id = {holdId} FOR UPDATE").AsNoTracking().AsEnumerable().Single();
            if (hold.Status != HoldStatus.Active)
            {
                return null;
            }

            var now = _clock.UtcNow;
            var before = balance.GameCoinsAvailable;
            if (release)
            {
                balance.GameCoinsAvailable += hold.Amount;
            }

            balance.GameCoinsHeld -= hold.Amount;
            hold.Status = release ? HoldStatus.Released : HoldStatus.Captured;
            ctx.Holds.Update(hold);
            return Write(ctx, balance, new LedgerEntry(Ids.New("led"), playerId, Currency.GameCoins, hold.Amount, release ? LedgerDirection.Release : LedgerDirection.Capture,
                reasonCode, referenceType, referenceId, key, before, balance.GameCoinsAvailable, balance.GameCoinsHeld, actor, _rewards.EconomyVersion, now));
        }));
    }

    private static LedgerDirection Direction(long amount) => amount > 0 ? LedgerDirection.Credit : LedgerDirection.Debit;

    /// <summary>
    /// A replayed key only counts as "already done" when it is the same write: same player, currency, direction, reason and reference.
    /// Keys are one namespace across all players, so anything else is a key reused for a different write (never return someone else's
    /// entry as if this one had been applied: the caller would then hand out what it was paying for).
    /// </summary>
    private static LedgerEntry SameWrite(LedgerEntry existing, string playerId, Currency currency, LedgerDirection direction, string reasonCode, string referenceType,
        string referenceId)
    {
        if (existing.PlayerId != playerId || existing.Currency != currency || existing.Direction != direction || existing.ReasonCode != reasonCode
            || existing.ReferenceType != referenceType || existing.ReferenceId != referenceId)
        {
            throw KeyReused();
        }

        return existing;
    }

    private static CreditHold SameHold(CreditHold? hold, LedgerEntry existing, string playerId, string referenceId)
    {
        if (hold is null || existing.Direction != LedgerDirection.Hold || hold.PlayerId != playerId || hold.ReferenceId != referenceId)
        {
            throw KeyReused();
        }

        return hold;
    }

    private static ApiException KeyReused() =>
        new("IDEMPOTENCY_KEY_REUSED", "That request key was already used for something else. Try again.", 409);

    private LedgerEntry Apply(GameDbContext ctx, BalanceRow balance, Currency currency, long amount, string reasonCode, string referenceType, string referenceId, string idempotencyKey, string actor)
    {
        var before = currency == Currency.RoundPoints ? balance.RoundPoints : balance.GameCoinsAvailable;
        if (amount < 0 && before + amount < 0)
        {
            throw new ApiException(RuleErrorCodes.InsufficientCredits, "Not enough credits.", 402);
        }

        var after = before + amount;
        if (currency == Currency.RoundPoints)
        {
            balance.RoundPoints = after;
        }
        else
        {
            balance.GameCoinsAvailable = after;
        }

        var now = _clock.UtcNow;
        var entry = new LedgerEntry(Ids.New("led"), balance.PlayerId, currency, Math.Abs(amount), amount > 0 ? LedgerDirection.Credit : LedgerDirection.Debit,
            reasonCode, referenceType, referenceId, idempotencyKey, before, after, balance.GameCoinsHeld, actor, _rewards.EconomyVersion, now);
        Write(ctx, balance, entry);
        var owner = _store.Players.GetValueOrDefault(balance.PlayerId);
        if (currency == Currency.RoundPoints && amount > 0 && owner is not { IsGuest: true })
        {
            // Round Points drive the leaderboards: same transaction, Redis after commit. Guests stay off the public boards until they
            // sign up (AccountService then credits what they earned).
            _boards.AddScore(LeaderboardStore.Players, balance.PlayerId, amount, now);
            // Lagos Life's own weekly board: match rewards against people only.
            if (owner is { IsVatar: true } && LagosLifeEconomy.CountsOnBoard(reasonCode))
            {
                _boards.AddScore(LagosLifeEconomy.Board, balance.PlayerId, amount, now);
            }

            // Weekly leagues, for every account: matches against people, and Lagos Life's daily missions (Economy/Leagues.cs).
            if (owner is { IsBot: false } && (LagosLifeEconomy.CountsOnBoard(reasonCode) || reasonCode == MissionService.RewardReason))
            {
                _leagues?.AddPoints(balance.PlayerId, amount, now);
            }
        }

        return entry;
    }

    private LedgerEntry Write(GameDbContext ctx, BalanceRow balance, LedgerEntry entry)
    {
        balance.UpdatedAt = entry.Timestamp;
        ctx.Balances.Update(balance);
        ctx.Ledger.Add(entry);
        ctx.SaveChanges();
        ctx.ChangeTracker.Clear();
        // The row is written in this transaction; publish the snapshot now and put the committed one back if the transaction rolls back.
        var playerId = balance.PlayerId;
        _store.Balances[playerId] = balance.ToBalance();
        _db.OnRollback(() => ReloadBalance(playerId));
        return entry;
    }

    /// <summary>Ensures the player's balance row exists and locks it for the rest of the transaction.</summary>
    private static BalanceRow LockBalance(GameDbContext ctx, string playerId)
    {
        ctx.Database.ExecuteSql($"INSERT INTO balances (player_id, round_points, game_coins_available, game_coins_held, updated_at) VALUES ({playerId}, 0, 0, 0, now()) ON CONFLICT (player_id) DO NOTHING");
        return ctx.Balances.FromSql($"SELECT * FROM balances WHERE player_id = {playerId} FOR UPDATE").AsNoTracking().AsEnumerable().Single();
    }

    public void ReloadBalance(string playerId)
    {
        using var ctx = _db.CreateContext();
        var row = ctx.Balances.AsNoTracking().FirstOrDefault(b => b.PlayerId == playerId);
        if (row is null)
        {
            _store.Balances.TryRemove(playerId, out _);
        }
        else
        {
            _store.Balances[playerId] = row.ToBalance();
        }
    }

    /// <summary>
    /// Runs a keyed write. If another writer committed the same key first (only possible across instances or for keys shared by two players),
    /// the unique index rejects ours and the existing entry is returned. Inside a larger transaction the violation propagates (the whole unit
    /// rolls back and the caller retries), because PostgreSQL aborts the transaction on any error.
    /// </summary>
    private T Idempotent<T>(string key, Func<T> write, Func<LedgerEntry, T>? fromExisting = null) where T : class?
    {
        try
        {
            return write();
        }
        catch (Exception ex) when (!_db.InTransaction && Db.IsUniqueViolation(ex, IdempotencyIndex))
        {
            var existing = FindByIdempotencyKey(key) ?? throw new InvalidOperationException($"Ledger key {key} conflicted but no entry exists.", ex);
            return fromExisting is not null ? fromExisting(existing) : existing as T ?? throw new InvalidOperationException("Unexpected idempotent result type.", ex);
        }
    }
}
