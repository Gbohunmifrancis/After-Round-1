using System.Net.Mail;
using System.Text.RegularExpressions;
using AfterRound1.Api.Content;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Email;
using AfterRound1.Api.Leaderboards;
using AfterRound1.Api.Moderation;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Auth;

public sealed record RegisterRequest(string? Email, string? Password, string? Username, string? DisplayName, string? AvatarId, bool AcceptTerms);
public sealed record LoginRequest(string? Email, string? Password);
public sealed record GuestRequest(string? DisplayName, string? AvatarId);

/// <summary>
/// Email + password accounts for everyone, admins included. Emails are unique case-insensitively; usernames follow UsernameService;
/// passwords are PBKDF2-hashed (rehashed on sign-in when the parameters change). Wrong passwords slow sign-in down progressively
/// (LoginBackoff); suspended accounts can't sign in (ModerationService). Sign-up sends the welcome email with a verification code
/// (AccountSecurity) and is limited per device and network (AccountGuard).
/// Guests (GuestPolicy) play without an account; signing up from a guest session turns that same player into an account.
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
    private readonly LeaderboardStore _boards;
    private readonly AdminOptions _admin;
    private readonly GameOptions _game;
    private readonly ILogger<AccountService> _log;
    private readonly AuthRateLimits _limits;
    private readonly AccountSecurity _security;
    private readonly AccountGuard _guard;
    private readonly LoginBackoff _backoff;
    private readonly EmailService _email;

    public AccountService(InMemoryStore store, PlayerRepository players, ISystemClock clock, UsernameService usernames, EconomyService economy, Db db,
        LeaderboardStore boards, IOptions<AuthOptions> auth, IOptions<AdminOptions> admin, IOptions<GameOptions> game, ILogger<AccountService> log,
        AuthRateLimits limits, AccountSecurity security, AccountGuard guard, LoginBackoff backoff, EmailService email, FraudService? fraud = null)
    {
        _fraud = fraud;
        _limits = limits;
        _security = security;
        _guard = guard;
        _backoff = backoff;
        _email = email;
        _boards = boards;
        _store = store;
        _players = players;
        _clock = clock;
        _usernames = usernames;
        _economy = economy;
        _db = db;
        _admin = admin.Value;
        _game = game.Value;
        _log = log;
    }

    private readonly FraudService? _fraud;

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

    /// <summary>
    /// A new guest: generated name ("Guest 4821") unless one is given, no email, username or password, and the normal starter coins.
    /// </summary>
    public Player CreateGuest(GuestRequest? req, ClientInfo? client = null)
    {
        client ??= ClientInfo.None;
        _guard.EnsureCanCreate(client, guest: true);
        var displayName = string.IsNullOrWhiteSpace(req?.DisplayName) ? GuestPolicy.NewName() : req.DisplayName.Trim();
        if (displayName.Length > 24)
        {
            displayName = displayName[..24];
        }

        var now = _clock.UtcNow;
        var player = new Player
        {
            Id = Ids.New("plr"),
            DisplayName = displayName,
            // Only the free starter faces: characters' pictures come with the character (Content/AvatarService).
            AvatarId = AfterRound1.Api.Content.AvatarService.StarterOr(req?.AvatarId),
            CreatedAt = now,
            LastSeenAt = now,
            LastLoginAt = now,
            City = "Lagos",
            Tagline = "Just passing through.",
            Role = Roles.Guest,
        };

        _db.Tx(_ =>
        {
            _players.Insert(player);
            if (_game.StarterGameCoins > 0)
            {
                _economy.Post(player.Id, Currency.GameCoins, _game.StarterGameCoins, "starter_grant", "player", player.Id, $"starter:{player.Id}");
            }

            _guard.Record(player.Id, client, AccountGuard.Guest);
        });
        return player;
    }

    /// <summary>
    /// Sign-up. When <paramref name="currentPlayerId"/> is a guest (the request carried a valid guest access token), that same player
    /// becomes the account: id, coins, ledger, inventory, story progress and stats all stay; the caller rotates the tokens.
    /// </summary>
    public Player Register(RegisterRequest req, string? currentPlayerId = null, ClientInfo? client = null)
    {
        client ??= ClientInfo.None;
        var guest = currentPlayerId is not null && _store.Players.TryGetValue(currentPlayerId, out var current) && current.IsGuest ? current : null;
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

        if (guest is not null)
        {
            // Upgrading your own guest is not a new account: no device or network limit.
            return UpgradeGuest(guest, req, email, check.Username, client);
        }

        _guard.EnsureCanCreate(client);
        return CreateAccount(req, email, check.Username, client);
    }

    /// <summary>A new account (not a guest upgrade). With <paramref name="googleSub"/> it signs in with Google: no password, email already verified.</summary>
    private Player CreateAccount(RegisterRequest req, string email, string username, ClientInfo client, string? googleSub = null)
    {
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
            AvatarId = AfterRound1.Api.Content.AvatarService.StarterOr(req.AvatarId),
            CreatedAt = now,
            LastSeenAt = now,
            LastLoginAt = now,
            City = "Lagos",
            Tagline = "Quick hands. Big brain.",
            Email = req.Email!.Trim(),
            EmailNormalized = email,
            PasswordHash = googleSub is null ? PasswordHasher.Hash(req.Password!) : null,
            GoogleSub = googleSub,
            EmailVerifiedAt = googleSub is null ? null : now,
            TermsAcceptedAt = now,
            // Never admin at sign-up, even for an address in ADMIN_EMAILS: AccountSecurity.PromoteIfListedAdmin, once it's proved.
            Role = Roles.Player,
        };

        try
        {
            _db.Tx(_ =>
            {
                _usernames.AssignNew(player, username);
                _players.Insert(player);
                if (_game.StarterGameCoins > 0)
                {
                    _economy.Post(player.Id, Currency.GameCoins, _game.StarterGameCoins, "starter_grant", "player", player.Id, $"starter:{player.Id}");
                }

                _guard.Record(player.Id, client, AccountGuard.Signup);
                _security.SendWelcome(player);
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

    private Player UpgradeGuest(Player guest, RegisterRequest req, string email, string username, ClientInfo client, string? googleSub = null)
    {
        var now = _clock.UtcNow;
        var role = Roles.Player; // admin only once the address is proved (AccountSecurity.PromoteIfListedAdmin)
        try
        {
            _db.Tx(ctx =>
            {
                _db.LockPlayer(guest.Id);
                if (!guest.IsGuest)
                {
                    throw new ApiException("ALREADY_SIGNED_UP", "This guest already signed up. Sign in instead.", 409);
                }

                var check = _usernames.Check(username, guest.Id);
                if (!check.Available)
                {
                    throw new ApiException(check.Code ?? "USERNAME_UNAVAILABLE", check.Message, check.Code is "USERNAME_TAKEN" ? 409 : check.Code is "USERNAME_PREMIUM" ? 402 : 400);
                }

                _players.UpdateIdentity(guest, p =>
                {
                    p.Username = check.Username;
                    p.UsernameSkeleton = UsernamePolicy.Normalize(check.Username);
                    p.Email = req.Email!.Trim();
                    p.EmailNormalized = email;
                    p.PasswordHash = googleSub is null ? PasswordHasher.Hash(req.Password!) : null;
                    p.GoogleSub = googleSub;
                    p.EmailVerifiedAt = googleSub is null ? null : now;
                    p.TermsAcceptedAt = now;
                    p.Role = role;
                    p.LastLoginAt = now;
                    p.LastSeenAt = now;
                    if (!string.IsNullOrWhiteSpace(req.DisplayName))
                    {
                        p.DisplayName = req.DisplayName.Trim()[..Math.Min(24, req.DisplayName.Trim().Length)];
                    }
                    else if (GuestPolicy.IsGeneratedName(p.DisplayName))
                    {
                        p.DisplayName = check.Username;
                    }

                    if (AfterRound1.Api.Content.AvatarService.IsStarter(req.AvatarId?.Trim()))
                    {
                        p.AvatarId = req.AvatarId!.Trim();
                        p.AvatarCharacterId = null;
                    }
                });

                CreditBoardsForUpgrade(ctx, guest.Id);
                _guard.Record(guest.Id, client, AccountGuard.Upgrade);
                _security.SendWelcome(guest);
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

        _log.LogInformation("Guest {PlayerId} signed up as @{Username}", guest.Id, guest.Username);
        if (guest.IsAdmin)
        {
            _log.LogWarning("Account {Email} signed up and was made an admin (ADMIN_EMAILS)", email);
        }

        return guest;
    }

    /// <summary>
    /// Guests stay off the public boards, so a guest who signs up brings their points onto them: Round Points credited per period (from
    /// the ledger, grouped by the periods each credit fell in) and the story stars they earned for their clan.
    /// </summary>
    private void CreditBoardsForUpgrade(GameDbContext ctx, string playerId)
    {
        var credits = ctx.Ledger.AsNoTracking()
            .Where(e => e.PlayerId == playerId && e.Currency == Currency.RoundPoints && e.Direction == LedgerDirection.Credit)
            .Select(e => new { e.Amount, e.Timestamp }).ToList();
        foreach (var group in credits.GroupBy(c => string.Join("|", LeaderboardPeriods.All(c.Timestamp).Select(p => p.Id))))
        {
            _boards.AddScore(LeaderboardStore.Players, playerId, group.Sum(c => c.Amount), group.First().Timestamp);
        }

        var clan = ctx.StoryPlayers.AsNoTracking().Where(x => x.PlayerId == playerId).Select(x => x.ClanId).FirstOrDefault();
        if (clan is not null)
        {
            var stars = ctx.StoryProgress.AsNoTracking().Where(x => x.PlayerId == playerId).Sum(x => x.Stars);
            _boards.AddScore(AfterRound1.Api.Story.StoryService.ClanBoard, clan, stars, _clock.UtcNow);
        }
    }

    /// <param name="identityCheck">False only for the identity-check endpoint, which answers the check itself after the password.</param>
    public Player Login(LoginRequest req, ClientInfo? client = null, bool identityCheck = true)
    {
        client ??= ClientInfo.None;
        var email = NormalizeEmail(req.Email);
        var password = req.Password ?? string.Empty;
        // Per-account budget first (known or not, so the response doesn't reveal which emails exist), then the progressive delay.
        _limits.LoginAttempt(email);
        _backoff.Check(email, client.IpKey);
        if (!_store.PlayerIdByEmail.TryGetValue(email, out var id) || !_store.Players.TryGetValue(id, out var player) || player.PasswordHash is null || player.IsBot)
        {
            PasswordHasher.Verify(password, DummyHash);
            throw InvalidCredentials(_backoff.Failed(email, client.IpKey).RetryAfter);
        }

        var now = _clock.UtcNow;
        if (!PasswordHasher.Verify(password, player.PasswordHash))
        {
            var (wait, failures) = _backoff.Failed(email, client.IpKey);
            // Mirrored on the account for the admin Players view.
            _players.Update(player, p =>
            {
                p.FailedLoginCount = failures;
                p.LockedUntil = wait > 0 ? now.AddSeconds(wait) : null;
            });
            if (wait >= 60)
            {
                _log.LogWarning("Sign-in to {PlayerId} slowed down: {Failures} failures, next try in {Seconds}s", player.Id, failures, wait);
            }

            throw InvalidCredentials(wait);
        }

        _backoff.Succeeded(email, client.IpKey);
        if (player.IsSuspendedAt(now))
        {
            // Only someone who knows the password learns the account is suspended.
            throw ModerationService.Suspended(player);
        }

        if (identityCheck)
        {
            // Unusual activity: the right password isn't enough, the owner answers their secret question first (FraudService).
            _fraud?.RequireCheckPassed(player);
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

        if (_guard.RecordLogin(player, client))
        {
            _email.Send(player, EmailTemplates.NewDevice, new Dictionary<string, string>
            {
                ["device"] = client.Describe(),
                ["ip"] = client.IpPrefix ?? client.Ip ?? "unknown",
                ["when"] = EmailService.When(now),
            }, $"newdevice:{player.Id}:{client.DeviceId}");
        }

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

        if (target.IsGuest)
        {
            throw new ApiException("GUEST_ROLE", "Guests have no account yet. They get a role by signing up.", 409);
        }

        if (role == Roles.Admin && !target.EmailVerified)
        {
            throw new ApiException("EMAIL_NOT_VERIFIED", "That account hasn't verified its email yet. Admins must have a proven address.", 409);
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
                if (!p.EmailVerified)
                {
                    // Anyone could have signed up with that address: it becomes admin when its owner verifies it.
                    _log.LogWarning("An ADMIN_EMAILS address has an unverified account; it is promoted once the email is verified");
                    continue;
                }

                _players.Update(p, x => x.Role = Roles.Admin);
                _log.LogWarning("Promoted an ADMIN_EMAILS account to admin");
            }
        }

        var bootEmail = NormalizeEmail(_admin.Email);
        if (bootEmail.Length == 0)
        {
            return;
        }

        if (_store.PlayerIdByEmail.TryGetValue(bootEmail, out var existingId) && _store.Players.TryGetValue(existingId, out var existing))
        {
            if (!existing.EmailVerified)
            {
                // Someone signed up with the bootstrap address but never proved it. Only the server's own ADMIN_PASSWORD can claim it:
                // the stranger's password is replaced and their sessions end. Without ADMIN_PASSWORD it stays an ordinary account.
                if (string.IsNullOrEmpty(_admin.Password) || _admin.Password.Length < MinPasswordLength)
                {
                    _log.LogWarning("ADMIN_EMAIL has an unverified account and ADMIN_PASSWORD is not set; it was not made admin.");
                    return;
                }

                var hash = PasswordHasher.Hash(_admin.Password);
                _players.Update(existing, x =>
                {
                    x.PasswordHash = hash;
                    x.EmailVerifiedAt = _clock.UtcNow;
                });
                _security.EndAllSessions(existing.Id, "bootstrap_admin_claimed");
            }

            if (!existing.IsAdmin)
            {
                _players.Update(existing, x => x.Role = Roles.Admin);
                _log.LogWarning("Promoted the bootstrap admin (ADMIN_EMAIL)");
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
            EmailVerifiedAt = now,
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

    private static ApiException InvalidCredentials(int retryAfterSeconds = 0)
    {
        var ex = new ApiException("INVALID_CREDENTIALS", "Email or password is not correct.", 401);
        return retryAfterSeconds > 0 ? ex.With("retryAfterSeconds", retryAfterSeconds) : ex;
    }

    private static ApiException EmailTaken() => new("EMAIL_TAKEN", "An account with that email already exists. Try signing in.", 409);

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
