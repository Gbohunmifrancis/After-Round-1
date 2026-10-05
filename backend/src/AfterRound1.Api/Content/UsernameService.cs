using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;

namespace AfterRound1.Api.Content;

public sealed record UsernameCheck(string Username, bool Available, string? Code, string Message, string? Class, long? PriceGameCoins);

/// <summary>
/// One place that decides whether a username can be taken: format, uniqueness (also against look-alikes such as
/// "j0hn" for "john"), and the reserved list. Premium names are sold for Game Coins to registered players.
/// </summary>
public sealed class UsernameService
{
    private readonly InMemoryStore _store;
    private readonly EconomyService _economy;
    private readonly ISystemClock _clock;

    public UsernameService(InMemoryStore store, EconomyService economy, ISystemClock clock)
    {
        _store = store;
        _economy = economy;
        _clock = clock;
        UsernamePolicy.Seed(store);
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

        var reserved = UsernamePolicy.FindReserved(_store, username);
        if (reserved is not null && (reserved.OwnerPlayerId is null || reserved.OwnerPlayerId != forPlayerId))
        {
            if (reserved.OwnerPlayerId is not null)
            {
                return new UsernameCheck(username, false, "USERNAME_TAKEN", "That username is taken. Try another one.", reserved.Class.ToString(), null);
            }

            if (reserved.Class == UsernameClass.System || !reserved.ForSale)
            {
                return new UsernameCheck(username, false, "USERNAME_RESERVED", "That name is reserved.", reserved.Class.ToString(), null);
            }

            return new UsernameCheck(username, false, "USERNAME_PREMIUM",
                $"\"{reserved.Name}\" is a premium username. Buy it for {reserved.PriceGameCoins:N0} Game Coins once you have an account.",
                reserved.Class.ToString(), reserved.PriceGameCoins);
        }

        if (_store.PlayerIdByUsername.TryGetValue(username, out var owner) && owner != forPlayerId)
        {
            return new UsernameCheck(username, false, "USERNAME_TAKEN", "That username is taken. Try another one.", null, null);
        }

        if (_store.PlayerIdByUsernameSkeleton.TryGetValue(UsernamePolicy.Normalize(username), out var lookalike) && lookalike != forPlayerId)
        {
            return new UsernameCheck(username, false, "USERNAME_TAKEN", "That username is too close to one that is taken.", null, null);
        }

        return new UsernameCheck(username, true, null, "Available", reserved?.Class.ToString(), null);
    }

    /// <summary>Claims a free username for a player (atomically). Throws with the same codes as <see cref="Check"/>.</summary>
    public void Claim(Player player, string raw)
    {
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
        if (player.IsGuest || player.IsBot)
        {
            throw new ApiException("ACCOUNT_REQUIRED", "Create an account first, then you can buy a premium username.", 403);
        }

        var username = UsernamePolicy.Clean(raw.TrimStart('@'));
        UsernamePolicy.ValidateFormat(username);
        var key = UsernamePolicy.Normalize(username);
        if (!_store.ReservedUsernames.TryGetValue(key, out var reserved) || reserved.Class == UsernameClass.System || !reserved.ForSale)
        {
            throw new ApiException("NOT_PREMIUM", "That name is not for sale.", 400);
        }

        lock (_store.ReservedUsernames)
        {
            if (!_store.ReservedUsernames.TryGetValue(key, out reserved) || reserved.OwnerPlayerId is not null)
            {
                throw new ApiException("USERNAME_TAKEN", "Someone already owns that username.", 409);
            }

            _economy.Post(player.Id, Currency.GameCoins, -reserved.PriceGameCoins, "premium_username", "username", key, $"premium-username:{key}", player.Id);
            _store.ReservedUsernames[key] = reserved with { OwnerPlayerId = player.Id, SoldAt = _clock.UtcNow };
        }

        Assign(player, username);
        return new UsernameCheck(username, true, null, $"@{username} is yours.", reserved.Class.ToString(), reserved.PriceGameCoins);
    }

    private void Assign(Player player, string username)
    {
        var skeleton = UsernamePolicy.Normalize(username);
        lock (_store.PlayerIdByUsername)
        {
            if (_store.PlayerIdByUsername.TryGetValue(username, out var other) && other != player.Id)
            {
                throw new ApiException("USERNAME_TAKEN", "That username is taken. Try another one.", 409);
            }

            if (player.Username is { } old && old != username)
            {
                _store.PlayerIdByUsername.TryRemove(old, out _);
                _store.PlayerIdByUsernameSkeleton.TryRemove(UsernamePolicy.Normalize(old), out _);
            }

            _store.PlayerIdByUsername[username] = player.Id;
            _store.PlayerIdByUsernameSkeleton[skeleton] = player.Id;
            player.Username = username;
        }
    }
}
