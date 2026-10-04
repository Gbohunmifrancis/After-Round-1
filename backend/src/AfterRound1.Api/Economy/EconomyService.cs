using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Rules;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Economy;

/// <summary>
/// The only writer of balances. Every change is an immutable ledger entry with an idempotency key; the client never holds an authoritative balance.
/// Lock order (never reversed): match lock -> player lock.
/// </summary>
public sealed class EconomyService
{
    private readonly InMemoryStore _store;
    private readonly ISystemClock _clock;
    private readonly RewardOptions _rewards;

    public EconomyService(InMemoryStore store, ISystemClock clock, IOptions<RewardOptions> rewards)
    {
        _store = store;
        _clock = clock;
        _rewards = rewards.Value;
    }

    public Balance GetBalance(string playerId)
    {
        var b = _store.Balances.GetOrAdd(playerId, _ => new Balance());
        lock (_store.LockFor(playerId))
        {
            return new Balance { RoundPoints = b.RoundPoints, GameCoinsAvailable = b.GameCoinsAvailable, GameCoinsHeld = b.GameCoinsHeld };
        }
    }

    public IReadOnlyList<LedgerEntry> GetLedger(string playerId, int take = 50) =>
        _store.Ledger.Where(e => e.PlayerId == playerId).Reverse().Take(take).ToList();

    /// <summary>Credit or debit. Returns the existing entry when the idempotency key was already applied.</summary>
    public LedgerEntry Post(string playerId, Currency currency, long amount, string reasonCode, string referenceType, string referenceId, string idempotencyKey, string actor = "system")
    {
        if (amount == 0)
        {
            throw new ApiException("INVALID_AMOUNT", "Amount must be non-zero.");
        }

        lock (_store.LockFor(playerId))
        {
            if (_store.LedgerByIdempotencyKey.TryGetValue(idempotencyKey, out var existing))
            {
                return existing;
            }

            var balance = _store.Balances.GetOrAdd(playerId, _ => new Balance());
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

            var entry = new LedgerEntry(Ids.New("led"), playerId, currency, Math.Abs(amount), amount > 0 ? LedgerDirection.Credit : LedgerDirection.Debit,
                reasonCode, referenceType, referenceId, idempotencyKey, before, after, balance.GameCoinsHeld, actor, _rewards.EconomyVersion, _clock.UtcNow);
            Append(entry);
            return entry;
        }
    }

    public CreditHold Hold(string playerId, long amount, string referenceId, string idempotencyKey, string actor = "auction")
    {
        if (amount <= 0)
        {
            throw new ApiException("INVALID_AMOUNT", "Hold amount must be positive.");
        }

        lock (_store.LockFor(playerId))
        {
            if (_store.LedgerByIdempotencyKey.TryGetValue(idempotencyKey, out var existing))
            {
                return _store.Holds[existing.ReferenceId];
            }

            var balance = _store.Balances.GetOrAdd(playerId, _ => new Balance());
            if (balance.GameCoinsAvailable < amount)
            {
                throw new ApiException(RuleErrorCodes.InsufficientCredits, $"You need {amount} credits for this bid.", 402);
            }

            var hold = new CreditHold { Id = Ids.New("hold"), PlayerId = playerId, Amount = amount, ReferenceId = referenceId, CreatedAt = _clock.UtcNow };
            var before = balance.GameCoinsAvailable;
            balance.GameCoinsAvailable -= amount;
            balance.GameCoinsHeld += amount;
            _store.Holds[hold.Id] = hold;
            Append(new LedgerEntry(Ids.New("led"), playerId, Currency.GameCoins, amount, LedgerDirection.Hold, "auction_hold", "hold", hold.Id,
                idempotencyKey, before, balance.GameCoinsAvailable, balance.GameCoinsHeld, actor, _rewards.EconomyVersion, _clock.UtcNow));
            return hold;
        }
    }

    public void ReleaseHold(string holdId, string reasonCode, string actor = "auction")
    {
        if (!_store.Holds.TryGetValue(holdId, out var hold))
        {
            return;
        }

        lock (_store.LockFor(hold.PlayerId))
        {
            if (hold.Status != HoldStatus.Active)
            {
                return;
            }

            var balance = _store.Balances.GetOrAdd(hold.PlayerId, _ => new Balance());
            var before = balance.GameCoinsAvailable;
            balance.GameCoinsAvailable += hold.Amount;
            balance.GameCoinsHeld -= hold.Amount;
            hold.Status = HoldStatus.Released;
            Append(new LedgerEntry(Ids.New("led"), hold.PlayerId, Currency.GameCoins, hold.Amount, LedgerDirection.Release, reasonCode, "hold", hold.Id,
                $"release:{hold.Id}", before, balance.GameCoinsAvailable, balance.GameCoinsHeld, actor, _rewards.EconomyVersion, _clock.UtcNow));
        }
    }

    public void CaptureHold(string holdId, string reasonCode, string referenceType, string referenceId, string actor = "auction")
    {
        if (!_store.Holds.TryGetValue(holdId, out var hold))
        {
            return;
        }

        lock (_store.LockFor(hold.PlayerId))
        {
            if (hold.Status != HoldStatus.Active)
            {
                return;
            }

            var balance = _store.Balances.GetOrAdd(hold.PlayerId, _ => new Balance());
            balance.GameCoinsHeld -= hold.Amount;
            hold.Status = HoldStatus.Captured;
            Append(new LedgerEntry(Ids.New("led"), hold.PlayerId, Currency.GameCoins, hold.Amount, LedgerDirection.Capture, reasonCode, referenceType, referenceId,
                $"capture:{hold.Id}", balance.GameCoinsAvailable, balance.GameCoinsAvailable, balance.GameCoinsHeld, actor, _rewards.EconomyVersion, _clock.UtcNow));
        }
    }

    private void Append(LedgerEntry entry)
    {
        _store.Ledger.Enqueue(entry);
        _store.LedgerByIdempotencyKey[entry.IdempotencyKey] = entry;
    }
}
