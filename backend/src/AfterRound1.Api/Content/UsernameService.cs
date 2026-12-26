using AfterRound1.Api.Auth;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Content;

public sealed record UsernameCheck(string Username, bool Available, string? Code, string Message, string? Class, long? PriceGameCoins);

/// <summary>
/// One place that decides whether a username can be taken: format, uniqueness (also against look-alikes such as
/// "j0hn" for "john"), and the reserved list. Premium names are sold for Game Coins to registered players.
/// Uniqueness is enforced by the database too (unique indexes on the username and its skeleton), so two sign-ups racing for one name
/// can never both win.
/// </summary>
public sealed class UsernameService
{
    private readonly InMemoryStore _store;
    private readonly EconomyService _economy;
    private readonly ISystemClock _clock;
    private readonly Db _db;
    private readonly PlayerRepository _players;

    private readonly AfterRound1.Api.Payments.CoinClawback? _clawback;

    public UsernameService(InMemoryStore store, EconomyService economy, ISystemClock clock, Db db, PlayerRepository players, AfterRound1.Api.Payments.CoinClawback? clawback = null)
    {
        _clawback = clawback;
        _store = store;
        _economy = economy;
        _clock = clock;
        _db = db;
        _players = players;
    }

    public UsernameCheck Check(string? raw, string? forPlayerId = null)
    {
        var username = UsernamePolicy.Clean((raw ?? string.Empty).TrimStart('@'));
        try
        {
            UsernamePolicy.ValidateFormat(username);
        }
        catch (ApiException ex)
        {
            return new UsernameCheck(username, false, ex.Code, ex.Message, null, null);
        }

        if (UsernamePolicy.PosesAsWorld(username))
        {
            return new UsernameCheck(username, false, "USERNAME_RESERVED", "That name is reserved.", UsernameClass.System.ToString(), null);
        }

        var reserved = UsernamePolicy.FindReserved(_store, username);
        if (reserved is not null && (reserved.OwnerPlayerId is null || reserved.OwnerPlayerId != forPlayerId))
        {
            if (reserved.OwnerPlayerId is not null)
            {
                return new UsernameCheck(username, false, "USERNAME_TAKEN", "That username is taken. Try another one.", reserved.Class.ToString(), null);
            }

            if (!OnSaleTo(reserved, forPlayerId))
            {
                return new UsernameCheck(username, false, "USERNAME_RESERVED", "That name is reserved.", reserved.Class.ToString(), null);
            }

            return new UsernameCheck(username, false, "USERNAME_PREMIUM",
                $"\"{reserved.Name}\" is a premium username. Buy it for {reserved.PriceGameCoins:N0} Game Coins once you have an account.",
                reserved.Class.ToString(), reserved.PriceGameCoins);
        }

        return CheckTaken(username, forPlayerId) ?? new UsernameCheck(username, true, null, "Available", reserved?.Class.ToString(), null);
    }

    /// <summary>
    /// Whether a reserved name is for sale to this player (null: someone not signed in). The names of famous people are never sold to
    /// players of a Vatar world: a game there may not pass for anybody (its Developer Agreement, section 4).
    /// </summary>
    public bool OnSaleTo(ReservedUsername name, string? playerId) =>
        name.Class != UsernameClass.System && name.ForSale
        && !(name.Class == UsernameClass.Celebrity && playerId is not null && _store.Players.TryGetValue(playerId, out var p) && p.IsVatar);

    private UsernameCheck? CheckTaken(string username, string? forPlayerId)
    {
        if (_store.PlayerIdByUsername.TryGetValue(username, out var owner) && owner != forPlayerId)
        {
            return new UsernameCheck(username, false, "USERNAME_TAKEN", "That username is taken. Try another one.", null, null);
        }

        if (_store.PlayerIdByUsernameSkeleton.TryGetValue(UsernamePolicy.Normalize(username), out var lookalike) && lookalike != forPlayerId)
        {
            return new UsernameCheck(username, false, "USERNAME_TAKEN", "That username is too close to one that is taken.", null, null);
        }

        return null;
    }

    /// <summary>Sets the username of a player that is about to be inserted (the insert writes and indexes it).</summary>
    public void AssignNew(Player player, string raw, bool allowReserved = false)
    {
        var username = UsernamePolicy.Clean(raw.TrimStart('@'));
        UsernamePolicy.ValidateFormat(username);
        var check = allowReserved ? CheckTaken(username, player.Id) : Check(username, player.Id) is { Available: false } c ? c : null;
        if (check is { Available: false })
        {
            throw new ApiException(check.Code ?? "USERNAME_UNAVAILABLE", check.Message, check.Code == "USERNAME_PREMIUM" ? 402 : 409);
        }

        player.Username = username;
        player.UsernameSkeleton = UsernamePolicy.Normalize(username);
    }

    /// <summary>A username for the bootstrap admin: the preferred one if no player has it, else the first free numbered variant.</summary>
    public string FreeAdminUsername(string preferred)
    {
        preferred = string.IsNullOrWhiteSpace(preferred) ? "admin" : UsernamePolicy.Clean(preferred);
        for (var i = 0; i < 1000; i++)
        {
            var candidate = i == 0 ? preferred : $"{preferred}{i}";
            if (candidate.Length <= 20 && CheckTaken(candidate, null) is null)
            {
                return candidate;
            }
        }

        throw new InvalidOperationException("No free admin username.");
    }

    /// <summary>Claims a free username for an existing player. Throws with the same codes as <see cref="Check"/>.</summary>
    public void Claim(Player player, string raw)
    {
        player.RequireAccount("pick a username");
        var check = Check(raw, player.Id);
        if (!check.Available)
        {
            throw new ApiException(check.Code ?? "USERNAME_UNAVAILABLE", check.Message, check.Code == "USERNAME_PREMIUM" ? 402 : 409);
        }

        Assign(player, check.Username);
    }

    /// <summary>Buys a premium (reserved, for-sale) username with Game Coins and makes it the player's username.</summary>
    public UsernameCheck BuyPremium(Player player, string raw)
    {
        if (player.IsBot)
        {
            throw new ApiException("ACCOUNT_REQUIRED", "Bots can't buy usernames.", 403);
        }

        player.RequireAccount("buy a premium username");

        var username = UsernamePolicy.Clean(raw.TrimStart('@'));
        UsernamePolicy.ValidateFormat(username);
        var key = UsernamePolicy.Normalize(username);
        if (!_store.ReservedUsernames.TryGetValue(key, out var reserved) || !OnSaleTo(reserved, player.Id))
        {
            throw new ApiException("NOT_PREMIUM", "That name is not for sale.", 400);
        }

        if (CheckTaken(username, player.Id) is { } taken)
        {
            throw new ApiException(taken.Code!, taken.Message, 409);
        }

        _clawback?.RequireNoDebt(player); // coins owed from a refunded purchase are collected first
        _db.Tx(ctx =>
        {
            _db.LockPlayer(player.Id);
            // The reserved row is the sale record: lock it so two buyers can't both get the name.
            var row = ctx.ReservedUsernames.FromSqlInterpolated($"SELECT * FROM reserved_usernames WHERE key = {key} FOR UPDATE").AsEnumerable().SingleOrDefault();
            if (row is null || row.OwnerPlayerId is not null || row.Class == UsernameClass.System || !row.ForSale)
            {
                throw new ApiException("USERNAME_TAKEN", "Someone already owns that username.", 409);
            }

            _economy.Post(player.Id, Currency.GameCoins, -row.PriceGameCoins, "premium_username", "username", key, $"premium-username:{key}:{player.Id}:{Guid.NewGuid():N}", player.Id);
            row.OwnerPlayerId = player.Id;
            row.SoldAt = _clock.UtcNow;
            ctx.ReservedUsernames.Update(row);
            ctx.SaveChanges();
            var before = _store.ReservedUsernames.GetValueOrDefault(key);
            _store.ReservedUsernames[key] = row.ToDomain();
            _db.OnRollback(() =>
            {
                if (before is not null)
                {
                    _store.ReservedUsernames[key] = before;
                }
            });
            Assign(player, username);
        });

        return new UsernameCheck(username, true, null, $"@{username} is yours.", reserved.Class.ToString(), reserved.PriceGameCoins);
    }

    /// <summary>Admin: reserve a name or change its class, price or sale status.</summary>
    public ReservedUsername Reserve(string name, UsernameClass cls, long? price, bool? forSale, out bool created)
    {
        var key = UsernamePolicy.Normalize(name);
        var existing = _store.ReservedUsernames.GetValueOrDefault(key);
        created = existing is null;
        var p = price ?? existing?.PriceGameCoins ?? (cls == UsernameClass.Celebrity ? UsernamePolicy.CelebrityPrice : UsernamePolicy.GamePrice);
        var entry = new ReservedUsername(name, cls, cls == UsernameClass.System ? 0 : Math.Max(0, p), cls != UsernameClass.System && (forSale ?? existing?.ForSale ?? true),
            existing?.OwnerPlayerId, existing?.SoldAt);
        _db.Tx(ctx =>
        {
            var row = ReservedUsernameRow.From(key, entry);
            if (existing is null)
            {
                ctx.ReservedUsernames.Add(row);
            }
            else
            {
                ctx.ReservedUsernames.Update(row);
            }
        });
        _store.ReservedUsernames[key] = entry;
        return entry;
    }

    /// <summary>Admin: release a reserved name (not once someone bought it).</summary>
    public void Release(string name)
    {
        var key = UsernamePolicy.Normalize(name);
        if (_store.ReservedUsernames.TryGetValue(key, out var r) && r.OwnerPlayerId is not null)
        {
            throw new ApiException("USERNAME_OWNED", "Someone bought this name; it can't be released.", 409);
        }

        _db.Tx(ctx => ctx.ReservedUsernames.Where(x => x.Key == key && x.OwnerPlayerId == null).ExecuteDelete());
        _store.ReservedUsernames.TryRemove(key, out _);
    }

    private void Assign(Player player, string username)
    {
        var skeleton = UsernamePolicy.Normalize(username);
        var old = player.Username;
        var oldSkeleton = player.UsernameSkeleton;
        try
        {
            _players.Update(player, p =>
            {
                p.Username = username;
                p.UsernameSkeleton = skeleton;
            });
        }
        catch (Exception ex) when (Db.IsUniqueViolation(ex) && !_db.InTransaction)
        {
            throw new ApiException("USERNAME_TAKEN", "That username is taken. Try another one.", 409);
        }

        lock (_store.PlayerIdByUsername)
        {
            if (old is not null && old != username)
            {
                _store.PlayerIdByUsername.TryRemove(new KeyValuePair<string, string>(old, player.Id));
            }

            if (oldSkeleton is not null && oldSkeleton != skeleton)
            {
                _store.PlayerIdByUsernameSkeleton.TryRemove(new KeyValuePair<string, string>(oldSkeleton, player.Id));
            }

            _store.PlayerIdByUsername[username] = player.Id;
            _store.PlayerIdByUsernameSkeleton[skeleton] = player.Id;
        }

        _db.OnRollback(() =>
        {
            lock (_store.PlayerIdByUsername)
            {
                _store.PlayerIdByUsername.TryRemove(new KeyValuePair<string, string>(username, player.Id));
                _store.PlayerIdByUsernameSkeleton.TryRemove(new KeyValuePair<string, string>(skeleton, player.Id));
                if (old is not null)
                {
                    _store.PlayerIdByUsername[old] = player.Id;
                }

                if (oldSkeleton is not null)
                {
                    _store.PlayerIdByUsernameSkeleton[oldSkeleton] = player.Id;
                }
            }
        });
    }
}
