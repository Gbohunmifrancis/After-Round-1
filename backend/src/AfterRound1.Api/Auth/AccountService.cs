using System.Text.RegularExpressions;
using AfterRound1.Api.Content;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;

namespace AfterRound1.Api.Auth;

public sealed record RegisterRequest(string? DisplayName, string? Username, string? Password, string? Email, string? AvatarId, bool AcceptTerms);
public sealed record LoginRequest(string? Username, string? Password);

/// <summary>
/// Username + password accounts. A signed-in guest who registers keeps their id, so wins, coins and cosmetics carry over.
/// </summary>
public sealed partial class AccountService
{
    public const int MinPasswordLength = 8;
    private readonly InMemoryStore _store;
    private readonly PlayerService _players;
    private readonly ISystemClock _clock;
    private readonly UsernameService _usernames;

    public AccountService(InMemoryStore store, PlayerService players, ISystemClock clock, UsernameService usernames)
    {
        _store = store;
        _players = players;
        _clock = clock;
        _usernames = usernames;
    }

    [GeneratedRegex(@"^[^@\s]+@[^@\s]+\.[^@\s]+$")]
    private static partial Regex EmailPattern();

    public static string NormalizeUsername(string? raw) => (raw ?? string.Empty).Trim().TrimStart('@').ToLowerInvariant();

    public bool IsAvailable(string? username) => _usernames.Check(username).Available;

    public UsernameCheck CheckUsername(string? username, string? forPlayerId = null) => _usernames.Check(username, forPlayerId);

    public Player Register(RegisterRequest req, string? currentPlayerId)
    {
        var username = NormalizeUsername(req.Username);
        var check = _usernames.Check(username, currentPlayerId);
        if (!check.Available)
        {
            throw new ApiException(check.Code ?? "USERNAME_UNAVAILABLE", check.Message, check.Code is "USERNAME_TAKEN" ? 409 : check.Code is "USERNAME_PREMIUM" ? 402 : 400);
        }

        if (string.IsNullOrEmpty(req.Password) || req.Password.Length < MinPasswordLength)
        {
            throw new ApiException("WEAK_PASSWORD", $"Use at least {MinPasswordLength} characters for your password.");
        }

        var email = string.IsNullOrWhiteSpace(req.Email) ? null : req.Email.Trim();
        if (email is not null && !EmailPattern().IsMatch(email))
        {
            throw new ApiException("INVALID_EMAIL", "That email address doesn't look right.");
        }

        if (!req.AcceptTerms)
        {
            throw new ApiException("TERMS_REQUIRED", "Please accept the Terms and Privacy Policy to continue.");
        }

        var displayName = string.IsNullOrWhiteSpace(req.DisplayName) ? username : req.DisplayName.Trim();
        if (displayName.Length > 24)
        {
            displayName = displayName[..24];
        }

        // Reuse the caller's guest identity so their progress carries over.
        Player? player = null;
        if (currentPlayerId is not null && _store.Players.TryGetValue(currentPlayerId, out var current) && current.IsGuest && !current.IsBot)
        {
            player = current;
        }

        player ??= _players.CreateGuest(displayName, req.AvatarId);

        _usernames.Claim(player, username);
        player.PasswordHash = PasswordHasher.Hash(req.Password);
        player.Email = email;
        player.DisplayName = displayName;
        if (!string.IsNullOrWhiteSpace(req.AvatarId))
        {
            player.AvatarId = req.AvatarId;
        }

        player.IsGuest = false;
        player.TermsAcceptedAt = _clock.UtcNow;
        player.LastSeenAt = _clock.UtcNow;
        return player;
    }

    public Player Login(LoginRequest req)
    {
        var username = NormalizeUsername(req.Username);
        if (_store.PlayerIdByUsername.TryGetValue(username, out var id) && _store.Players.TryGetValue(id, out var player)
            && player.PasswordHash is not null && PasswordHasher.Verify(req.Password ?? string.Empty, player.PasswordHash))
        {
            player.LastSeenAt = _clock.UtcNow;
            return player;
        }

        // Same message for unknown user and wrong password.
        throw new ApiException("INVALID_CREDENTIALS", "Username or password is not correct.", 401);
    }
}
