using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Moderation;
using AfterRound1.Api.Payments;
using AfterRound1.Api.Persistence;

namespace AfterRound1.Api.Auth;

/// <summary>The page's session token from <c>Vatar.init()</c> / <c>Vatar.session()</c> inside Lagos Life.</summary>
public sealed record VatarSignInRequest(string? Session);

public sealed partial class AccountService
{
    /// <summary>
    /// Opening the game inside Lagos Life signs the player in with no screen of ours (Vatar forbids our own sign-in forms in its frame):
    /// the first time makes a full account (not a guest, so it stays and ranks) tied to their Vatar player, named after their Lagos Life
    /// name, with a free username and Lagos Life's starter coins; afterwards the same account. No email or password: Lagos Life is the
    /// only way in. Vatar handles sign-up for its players, so the per-device and per-network sign-up limits don't apply here.
    /// </summary>
    public Player VatarSignIn(VatarPlayer vatar, ClientInfo? client = null)
    {
        client ??= ClientInfo.None;
        var key = VatarMode.Key(vatar.Mode, vatar.PlayerId);
        var now = _clock.UtcNow;
        if (_store.PlayerByVatarId(key) is { } linked)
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

        var displayName = new string(vatar.Name.Where(c => !char.IsControl(c)).ToArray()).Trim();
        if (displayName.Length == 0 || Content.UsernamePolicy.IsStaffLike(displayName))
        {
            displayName = "Lagos Player";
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
            Tagline = "Came through from Lagos Life.",
            VatarId = key,
            Role = Roles.Player,
        };

        var username = SuggestUsername(displayName);
        try
        {
            _db.Tx(_ =>
            {
                _usernames.AssignNew(player, username.Length > 0 ? username : $"lagos{Random.Shared.Next(10_000, 99_999)}");
                _players.Insert(player);
                // Lagos Life's own (smaller) starter purse: coins come mostly from packs there (Economy/LagosLife.cs).
                var starter = _economy.Lagos?.Options.StarterGameCoins ?? _game.StarterGameCoins;
                if (starter > 0)
                {
                    _economy.Post(player.Id, Currency.GameCoins, starter, "starter_grant", "player", player.Id, $"starter:{player.Id}");
                }

                _guard.Record(player.Id, client, AccountGuard.Signup);
            });
        }
        catch (Exception ex) when (Db.IsUniqueViolation(ex, "ix_players_vatar_id"))
        {
            // Two first opens at once (two tabs): the other one made the account.
            return _store.PlayerByVatarId(key) ?? throw new ApiException("VATAR_RETRY", "Open the game again.", 409);
        }
        catch (Exception ex) when (Db.IsUniqueViolation(ex, "ix_players_username") || Db.IsUniqueViolation(ex, "ix_players_username_skeleton"))
        {
            throw new ApiException("VATAR_RETRY", "Something clashed while setting up your account. Open the game again.", 409);
        }

        _log.LogInformation("New Lagos Life ({Mode}) account {PlayerId}", vatar.Mode, player.Id);
        return player;
    }
}
