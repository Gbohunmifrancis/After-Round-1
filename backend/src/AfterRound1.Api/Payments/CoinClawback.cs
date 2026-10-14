using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Persistence
{
    /// <summary>One purchase taken back after a refund or chargeback (Payments/CoinClawback): what was debited now and what became debt.</summary>
    public sealed class CoinReversalRow
    {
        public required string Key { get; init; }
        public required string PlayerId { get; init; }

        /// <summary>"google_play", "lagos_life" or "bachs".</summary>
        public required string Source { get; init; }
        public required string Reference { get; init; }
        public long Coins { get; init; }
        public long Debited { get; init; }
        public long Debt { get; init; }
        public DateTimeOffset CreatedAt { get; init; }
    }
}

namespace AfterRound1.Api.Payments
{
    /// <summary>
    /// Takes back the coins of a purchase that was refunded or charged back (Google Play voided purchases, Lagos Life refunds). What
    /// the player still has is debited now; what they already spent becomes <see cref="Player.CoinDebt"/>, collected from the balance
    /// before they can spend coins again (<see cref="RequireNoDebt"/>). Each purchase is taken back once.
    /// </summary>
    public sealed class CoinClawback
    {
        private readonly Db _db;
        private readonly InMemoryStore _store;
        private readonly EconomyService _economy;
        private readonly PlayerRepository _players;
        private readonly ISystemClock _clock;
        private readonly ILogger<CoinClawback> _log;

        public CoinClawback(Db db, InMemoryStore store, EconomyService economy, PlayerRepository players, ISystemClock clock, ILogger<CoinClawback> log)
        {
            _db = db;
            _store = store;
            _economy = economy;
            _players = players;
            _clock = clock;
            _log = log;
        }

        /// <returns>False when this purchase was already taken back (or the player is gone).</returns>
        public bool Reverse(string playerId, long coins, string source, string reference, string key)
        {
            if (coins <= 0 || !_store.Players.TryGetValue(playerId, out var player))
            {
                return false;
            }

            return _db.Tx(ctx =>
            {
                _db.LockPlayer(playerId);
                if (ctx.CoinReversals.AsNoTracking().Any(r => r.Key == key))
                {
                    return false;
                }

                var available = _economy.GetBalance(playerId).GameCoinsAvailable;
                var debit = Math.Min(coins, Math.Max(0, available));
                if (debit > 0)
                {
                    _economy.Post(playerId, Currency.GameCoins, -debit, "coin_purchase_reversed", source, reference, key, "refund");
                }

                var debt = coins - debit;
                if (debt > 0)
                {
                    _players.Update(player, p => p.CoinDebt += debt);
                    _log.LogWarning("Refunded {Source} purchase {Reference}: {Debt} of {Coins} coins were already spent by {PlayerId}; recorded as debt", source, reference, debt,
                        coins, playerId);
                }

                ctx.CoinReversals.Add(new CoinReversalRow
                {
                    Key = key,
                    PlayerId = playerId,
                    Source = source,
                    Reference = reference.Length > 128 ? reference[..128] : reference,
                    Coins = coins,
                    Debited = debit,
                    Debt = debt,
                    CreatedAt = _clock.UtcNow,
                });
                ctx.SaveChanges();
                return true;
            });
        }

        /// <summary>
        /// Before spending coins: collects any debt from the balance first, and refuses while some is still owed (so coins from a refunded
        /// purchase can't be kept by spending them first).
        /// </summary>
        public void RequireNoDebt(Player player)
        {
            if (player.CoinDebt <= 0)
            {
                return;
            }

            _db.Tx(_ =>
            {
                _db.LockPlayer(player.Id);
                var owed = player.CoinDebt;
                var take = Math.Min(owed, Math.Max(0, _economy.GetBalance(player.Id).GameCoinsAvailable));
                if (take > 0)
                {
                    _economy.Post(player.Id, Currency.GameCoins, -take, "coin_debt_repaid", "player", player.Id, $"debt:{player.Id}:{Guid.NewGuid():N}", "refund");
                    _players.Update(player, p => p.CoinDebt -= take);
                }
            });

            if (player.CoinDebt > 0)
            {
                throw new ApiException("COIN_DEBT", $"A coin purchase on your account was refunded after its coins were spent. {player.CoinDebt:N0} coins are owed first: they come out of the coins you earn.", 402)
                    .With("owed", player.CoinDebt);
            }
        }
    }
}
