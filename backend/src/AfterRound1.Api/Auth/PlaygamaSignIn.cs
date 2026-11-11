using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Moderation;
using AfterRound1.Api.Persistence;

namespace AfterRound1.Api.Auth;

/// <summary>
/// Opening the game on Playgama (Payments/Playgama.cs): <see cref="Authorization"/> is the Bridge's <c>player.extra</c> when the player
/// is signed in to Playgama (Playgama vouches for them), <see cref="DeviceKey"/> a random key the game keeps in the Bridge's storage for
/// everyone else. <see cref="Name"/> is the Playgama name, if any.
/// </summary>
public sealed record PlaygamaSignInRequest(System.Text.Json.JsonElement? Authorization, string? DeviceKey, string? Name);

public sealed partial class AccountService
{
    /// <summary>
    /// Playgama's rules forbid sign-in screens at launch: the first open makes a full account (not a guest, so it ranks, buys and stays)
    /// tied to the Playgama identity <paramref name="key"/>, afterwards the same account. No email or password: Playgama is the only way
    /// in. A device key isn't vouched for by anyone, so it goes through the normal sign-up limits; a player Playgama vouches for does not.
    /// </summary>
    public Player PlaygamaSignIn(string key, string? name, bool vouched, ClientInfo? client = null)
    {
        client ??= ClientInfo.None;
        var now = _clock.UtcNow;
        if (_store.PlayerByPlaygamaId(key) is { } linked)
        {
            if (linked.IsSuspendedAt(now))
            {
                throw ModerationService.Suspended(linked);
            }

            _fraud?.RequireCheckPassed(linked);
            _players.Update(linked, p =>
            {
                p.LastLoginAt = now;
                p.LastSeenAt = now;
            });
            _guard.RecordLogin(linked, client);
            return linked;
        }

        if (!vouched)
        {
            _guard.EnsureCanCreate(client, guest: false);
        }

        var displayName = new string((name ?? "").Where(c => !char.IsControl(c)).ToArray()).Trim();
        if (displayName.Length == 0 || Content.UsernamePolicy.IsStaffLike(displayName))
        {
            displayName = GuestPolicy.NewName();
        }

        if (displayName.Length > 24)
        {
            displayName = displayName[..24].TrimEnd();
        }

        var player = new Player
        {
            Id = Ids.New("plr"),
            DisplayName = displayName,
            AvatarId = AfterRound1.Api.Content.AvatarService.StarterOr(null),
            CreatedAt = now,
            LastSeenAt = now,
            LastLoginAt = now,
            City = "Lagos",
            Tagline = "Came through from Playgama.",
            PlaygamaId = key,
            Role = Roles.Player,
        };

        var username = SuggestUsername(displayName);
        try
        {
            _db.Tx(_ =>
            {
                _usernames.AssignNew(player, username.Length > 0 ? username : $"player{Random.Shared.Next(10_000, 99_999)}");
                _players.Insert(player);
                if (_game.StarterGameCoins > 0)
                {
                    _economy.Post(player.Id, Currency.GameCoins, _game.StarterGameCoins, "starter_grant", "player", player.Id, $"starter:{player.Id}");
                }

                _guard.Record(player.Id, client, AccountGuard.Signup);
            });
        }
        catch (Exception ex) when (Db.IsUniqueViolation(ex, "ix_players_playgama_id"))
        {
            // Two first opens at once (two tabs): the other one made the account.
            return _store.PlayerByPlaygamaId(key) ?? throw new ApiException("PLAYGAMA_RETRY", "Open the game again.", 409);
        }
        catch (Exception ex) when (Db.IsUniqueViolation(ex, "ix_players_username") || Db.IsUniqueViolation(ex, "ix_players_username_skeleton"))
        {
            throw new ApiException("PLAYGAMA_RETRY", "Something clashed while setting up your account. Open the game again.", 409);
        }

        _log.LogInformation("New Playgama account {PlayerId} ({Kind})", player.Id, vouched ? "Playgama player" : "device");
        return player;
    }
}
