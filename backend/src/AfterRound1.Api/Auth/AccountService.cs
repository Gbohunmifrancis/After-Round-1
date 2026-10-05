using System.Net.Mail;
using System.Text.RegularExpressions;
using AfterRound1.Api.Content;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Auth;

public sealed record RegisterRequest(string? Email, string? Password, string? Username, string? DisplayName, string? AvatarId, bool AcceptTerms);
public sealed record LoginRequest(string? Email, string? Password);

/// <summary>
/// Email + password accounts for everyone, admins included. Emails are unique case-insensitively; usernames follow UsernameService;
/// passwords are PBKDF2-hashed (rehashed on sign-in when the parameters change). Five failed sign-ins in a row lock the account for 15 minutes.
/// </summary>
public sealed partial class AccountService
{
    public const int MinPasswordLength = 8;
    public const int MaxPasswordLength = 128;

    // Verified against when the email is unknown, so a miss costs the same time as a wrong password.
    private static readonly string DummyHash = PasswordHasher.Hash(Guid.NewGuid().ToString("N"));

    private readonly InMemoryStore _store;
    private readonly PlayerRepository _players;
    private readonly ISystemClock _clock;
    private readonly UsernameService _usernames;
    private readonly EconomyService _economy;
    private readonly Db _db;
    private readonly AuthOptions _auth;
    private readonly AdminOptions _admin;
    private readonly GameOptions _game;
    private readonly ILogger<AccountService> _log;

    public AccountService(InMemoryStore store, PlayerRepository players, ISystemClock clock, UsernameService usernames, EconomyService economy, Db db,
        IOptions<AuthOptions> auth, IOptions<AdminOptions> admin, IOptions<GameOptions> game, ILogger<AccountService> log)
    {
        _store = store;
        _players = players;
        _clock = clock;
        _usernames = usernames;
        _economy = economy;
        _db = db;
        _auth = auth.Value;
        _admin = admin.Value;
        _game = game.Value;
        _log = log;
    }

    [GeneratedRegex(@"^[^@\s]+@[^@\s]+\.[^@\s.]{2,}$")]
    private static partial Regex EmailPattern();

    public static string NormalizeUsername(string? raw) => (raw ?? string.Empty).Trim().TrimStart('@').ToLowerInvariant();

    public static string NormalizeEmail(string? raw) => (raw ?? string.Empty).Trim().ToLowerInvariant();

    public bool IsAvailable(string? username) => _usernames.Check(username).Available;

    public static void ValidateEmail(string email)
    {
        if (email.Length is 0 or > 254 || !EmailPattern().IsMatch(email) || !MailAddress.TryCreate(email, out var parsed) || !string.Equals(parsed.Address, email, StringComparison.OrdinalIgnoreCase))
        {
            throw new ApiException("INVALID_EMAIL", "That email address doesn't look right.");
        }
    }

    public static void ValidatePassword(string? password, params string?[] personal)
    {
        if (string.IsNullOrEmpty(password) || password.Length < MinPasswordLength)
        {
            throw new ApiException("WEAK_PASSWORD", $"Use at least {MinPasswordLength} characters for your password.");
        }

        if (password.Length > MaxPasswordLength)
        {
            throw new ApiException("WEAK_PASSWORD", $"Passwords can be at most {MaxPasswordLength} characters.");
        }

        if (CommonPasswords.Contains(password) || personal.Any(p => !string.IsNullOrWhiteSpace(p) && string.Equals(p, password, StringComparison.OrdinalIgnoreCase)))
        {
            throw new ApiException("PASSWORD_TOO_COMMON", "That password is too easy to guess. Try a longer phrase only you would know.");
        }
    }

    public Player Register(RegisterRequest req)
    {
        var email = NormalizeEmail(req.Email);
        ValidateEmail(email);
        var username = NormalizeUsername(req.Username);
        var check = _usernames.Check(username);
        if (!check.Available)
        {
            throw new ApiException(check.Code ?? "USERNAME_UNAVAILABLE", check.Message, check.Code is "USERNAME_TAKEN" ? 409 : check.Code is "USERNAME_PREMIUM" ? 402 : 400);
        }

        ValidatePassword(req.Password, email, username, email.Split('@')[0]);
        if (!req.AcceptTerms)
        {
            throw new ApiException("TERMS_REQUIRED", "Please accept the Terms and Privacy Policy to continue.");
        }

        if (_store.PlayerIdByEmail.ContainsKey(email))
        {
            throw EmailTaken();
        }

        var displayName = string.IsNullOrWhiteSpace(req.DisplayName) ? username : req.DisplayName.Trim();
        if (displayName.Length > 24)
        {
            displayName = displayName[..24];
        }

        var now = _clock.UtcNow;
        var player = new Player
        {
            Id = Ids.New("plr"),
            DisplayName = displayName,
            AvatarId = string.IsNullOrWhiteSpace(req.AvatarId) ? $"avatar-{Random.Shared.Next(1, 13)}" : req.AvatarId.Trim(),
            CreatedAt = now,
            LastSeenAt = now,
            LastLoginAt = now,
            City = "Lagos",
            Tagline = "Quick hands. Big brain.",
            Email = req.Email!.Trim(),
            EmailNormalized = email,
            PasswordHash = PasswordHasher.Hash(req.Password!),
            TermsAcceptedAt = now,
            Role = _admin.IsAdminEmail(email) ? Roles.Admin : Roles.Player,
        };

        try
        {
            _db.Tx(_ =>
            {
                _usernames.AssignNew(player, check.Username);
                _players.Insert(player);
                if (_game.StarterGameCoins > 0)
                {
                    _economy.Post(player.Id, Currency.GameCoins, _game.StarterGameCoins, "starter_grant", "player", player.Id, $"starter:{player.Id}");
                }
            });
        }
        catch (Exception ex) when (Db.IsUniqueViolation(ex, "ix_players_email_normalized"))
        {
            throw EmailTaken();
        }
        catch (Exception ex) when (Db.IsUniqueViolation(ex, "ix_players_username") || Db.IsUniqueViolation(ex, "ix_players_username_skeleton"))
        {
            throw new ApiException("USERNAME_TAKEN", "That username is taken. Try another one.", 409);
        }

        if (player.IsAdmin)
        {
            _log.LogWarning("Account {Email} signed up and was made an admin (ADMIN_EMAILS)", email);
        }

        return player;
    }

    public Player Login(LoginRequest req)
    {
        var email = NormalizeEmail(req.Email);
        var password = req.Password ?? string.Empty;
        if (!_store.PlayerIdByEmail.TryGetValue(email, out var id) || !_store.Players.TryGetValue(id, out var player) || player.PasswordHash is null || player.IsBot)
        {
            PasswordHasher.Verify(password, DummyHash);
            throw InvalidCredentials();
        }

        var now = _clock.UtcNow;
        if (player.LockedUntil is { } until && until > now)
        {
            throw Locked(until - now);
        }

        if (!PasswordHasher.Verify(password, player.PasswordHash))
        {
            var lockedNow = _players.Update(player, p =>
            {
                p.FailedLoginCount++;
                if (p.FailedLoginCount < Math.Max(1, _auth.MaxFailedLogins))
                {
                    return false;
                }

                p.FailedLoginCount = 0;
                p.LockedUntil = now.AddMinutes(_auth.LockoutMinutes);
                return true;
            });
            if (lockedNow)
            {
                _log.LogWarning("Account {PlayerId} locked for {Minutes} minutes after {Count} failed sign-ins", player.Id, _auth.LockoutMinutes, _auth.MaxFailedLogins);
                throw Locked(TimeSpan.FromMinutes(_auth.LockoutMinutes));
            }

            throw InvalidCredentials();
        }

        _players.Update(player, p =>
        {
            p.FailedLoginCount = 0;
            p.LockedUntil = null;
            p.LastLoginAt = now;
            p.LastSeenAt = now;
            if (PasswordHasher.NeedsRehash(p.PasswordHash!))
            {
                p.PasswordHash = PasswordHasher.Hash(password);
            }
        });
        return player;
    }

    /// <summary>Changes a player's role (admin dashboard). Audited by the caller.</summary>
    public Player SetRole(Player actor, string playerId, string? role)
    {
        if (!Roles.IsValid(role))
        {
            throw new ApiException("INVALID_ROLE", "Role must be \"player\" or \"admin\".");
        }

        var target = _store.Players.GetValueOrDefault(playerId) ?? throw ApiException.NotFound("Player");
        if (target.IsBot)
        {
            throw new ApiException("BOT_ROLE", "Bots can't be admins.", 409);
        }

        if (target.Id == actor.Id && role != Roles.Admin)
        {
            throw new ApiException("CANNOT_DEMOTE_SELF", "You can't remove your own admin role. Ask another admin.", 409);
        }

        _players.Update(target, p => p.Role = role!);
        return target;
    }

    /// <summary>
    /// Startup: ADMIN_EMAIL + ADMIN_PASSWORD create that admin if it doesn't exist (an existing account is promoted and keeps its password);
    /// accounts listed in ADMIN_EMAILS are promoted.
    /// </summary>
    public void BootstrapAdmins()
    {
        foreach (var email in _admin.Emails.Select(NormalizeEmail).Where(e => e.Length > 0))
        {
            if (_store.PlayerIdByEmail.TryGetValue(email, out var id) && _store.Players.TryGetValue(id, out var p) && !p.IsAdmin)
            {
                _players.Update(p, x => x.Role = Roles.Admin);
                _log.LogWarning("Promoted {Email} to admin (ADMIN_EMAILS)", email);
            }
        }

        var bootEmail = NormalizeEmail(_admin.Email);
        if (bootEmail.Length == 0)
        {
            return;
        }

        if (_store.PlayerIdByEmail.TryGetValue(bootEmail, out var existingId) && _store.Players.TryGetValue(existingId, out var existing))
        {
            if (!existing.IsAdmin)
            {
                _players.Update(existing, x => x.Role = Roles.Admin);
                _log.LogWarning("Promoted bootstrap admin {Email}", bootEmail);
            }

            return;
        }

        if (string.IsNullOrEmpty(_admin.Password))
        {
            _log.LogWarning("ADMIN_EMAIL is set but ADMIN_PASSWORD is not, and no account exists for {Email}; no admin was created.", bootEmail);
            return;
        }

        ValidateEmail(bootEmail);
        if (_admin.Password.Length < MinPasswordLength)
        {
            throw new InvalidOperationException($"ADMIN_PASSWORD must be at least {MinPasswordLength} characters.");
        }

        var username = _usernames.FreeAdminUsername(NormalizeUsername(_admin.Username));
        var now = _clock.UtcNow;
        var admin = new Player
        {
            Id = Ids.New("plr"),
            DisplayName = "Admin",
            AvatarId = "avatar-1",
            CreatedAt = now,
            LastSeenAt = now,
            Email = _admin.Email!.Trim(),
            EmailNormalized = bootEmail,
            PasswordHash = PasswordHasher.Hash(_admin.Password),
            TermsAcceptedAt = now,
            Role = Roles.Admin,
            Tagline = "Keeps the table fair.",
        };
        _db.Tx(_ =>
        {
            _usernames.AssignNew(admin, username, allowReserved: true);
            _players.Insert(admin);
        });
        _log.LogWarning("Created bootstrap admin {Email} (@{Username})", bootEmail, username);
    }

    private static ApiException InvalidCredentials() => new("INVALID_CREDENTIALS", "Email or password is not correct.", 401);

    private static ApiException EmailTaken() => new("EMAIL_TAKEN", "An account with that email already exists. Try signing in.", 409);

    private static ApiException Locked(TimeSpan left) =>
        new("ACCOUNT_LOCKED", $"Too many wrong passwords. Try again in {Math.Max(1, (int)Math.Ceiling(left.TotalMinutes))} minute(s).", 423);

    /// <summary>The most common passwords of 8+ characters (shorter ones are already refused). Compared case-insensitively.</summary>
    private static readonly HashSet<string> CommonPasswords = new(StringComparer.OrdinalIgnoreCase)
    {
        "password", "password1", "password12", "password123", "password1234", "passw0rd", "p@ssw0rd", "p@ssword", "pa$$word", "password!",
        "12345678", "123456789", "1234567890", "0123456789", "123123123", "11111111", "111111111", "00000000", "12341234", "87654321",
        "123456789a", "1q2w3e4r", "1q2w3e4r5t", "1qaz2wsx", "qwertyui", "qwerty123", "qwerty12", "qwertyuiop", "qwerty1234", "q1w2e3r4",
        "asdfghjk", "asdfghjkl", "zxcvbnm1", "abcd1234", "abc12345", "abcdefgh", "aa123456", "a1234567", "iloveyou", "iloveyou1",
        "sunshine", "sunshine1", "princess", "princess1", "football", "football1", "baseball", "basketball", "welcome1", "welcome123",
        "letmein1", "letmein123", "admin123", "admin1234", "administrator", "superman", "batman123", "trustno1", "starwars", "whatever",
        "michelle", "jennifer", "computer", "internet", "corvette", "mercedes", "chocolate", "butterfly", "liverpool", "chelsea1",
        "arsenal1", "manchester", "barcelona", "december", "november", "september", "1qazxsw2", "zaq12wsx", "changeme", "changeme1",
        "default1", "secret123", "monkey123", "dragon123", "master123", "shadow123", "freedom1", "jesus123", "blessing", "blessing1",
        "godisgood", "godisgood1", "lagos123", "nigeria1", "nigeria123", "naija123", "afterround1", "afterround", "11223344", "98765432",
        "1234qwer", "qwer1234", "iloveu123", "lovely123", "loveyou1", "myspace1", "pokemon1", "minecraft", "fortnite", "samsung1",
    };
}
