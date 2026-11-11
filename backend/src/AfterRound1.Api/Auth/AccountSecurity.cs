using AfterRound1.Api.Domain;
using AfterRound1.Api.Email;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Auth;

public sealed record CodeSent(bool Sent, string? Email, int ResendAfterSeconds, int ExpiresInMinutes);

/// <summary>
/// Email verification, forgot / reset password and email preferences.
///
/// <para><b>Verification.</b> Sign-up (and a guest signing up) sends one email: the welcome, with the verification code in it. One
/// email instead of two means the code isn't buried under a welcome, and the first thing a new player reads is friendly. Unverified
/// accounts play everything, but need a verified email to buy coins and premium usernames and to get feature updates.</para>
///
/// <para><b>Reset.</b> Asking for a reset answers the same way whether or not the email has an account (and takes the same minimum
/// time); the code is checked like any one-time code; a reset revokes every session, clears sign-in backoff, sends the "password
/// changed" email and signs the player in fresh. Using a reset code also proves the email, so it verifies it.</para>
/// </summary>
public sealed class AccountSecurity
{
    private static readonly string DummyHash = PasswordHasher.Hash(Guid.NewGuid().ToString("N"));

    private readonly InMemoryStore _store;
    private readonly PlayerRepository _players;
    private readonly Db _db;
    private readonly ISystemClock _clock;
    private readonly OtpService _otp;
    private readonly EmailService _email;
    private readonly LoginBackoff _backoff;
    private readonly TokenService _tokens;
    private readonly AccountOptions _o;
    private readonly AdminOptions _admin;

    public AccountSecurity(InMemoryStore store, PlayerRepository players, Db db, ISystemClock clock, OtpService otp, EmailService email, LoginBackoff backoff,
        TokenService tokens, IOptions<AccountOptions> options, IOptions<AdminOptions> admin)
    {
        _admin = admin.Value;
        _store = store;
        _players = players;
        _db = db;
        _clock = clock;
        _otp = otp;
        _email = email;
        _backoff = backoff;
        _tokens = tokens;
        _o = options.Value;
    }

    public int MinResponseMs => Math.Max(0, _o.MinResponseMs);

    /// <summary>The welcome email with the first verification code (joins the sign-up transaction).</summary>
    public void SendWelcome(Player p)
    {
        if (p.EmailNormalized is null || p.EmailVerified)
        {
            return;
        }

        var code = _otp.Create(p, OtpService.VerifyEmail);
        _otp.CountSend(OtpService.VerifyEmail, p.EmailNormalized);
        _email.Send(p, EmailTemplates.Welcome, new Dictionary<string, string> { ["code"] = code, ["minutes"] = _otp.CodeMinutes.ToString() }, $"welcome:{p.Id}", sensitive: true);
    }

    /// <summary>A fresh verification code (resend), within the cooldown.</summary>
    public CodeSent SendVerification(Player p, ClientInfo client)
    {
        p.RequireAccount("verify an email");
        if (p.EmailVerified)
        {
            throw new ApiException("ALREADY_VERIFIED", "Your email is already verified.", 409);
        }

        var next = _otp.TakeSend(OtpService.VerifyEmail, p.EmailNormalized!, client.IpKey);
        _db.Tx(_ =>
        {
            var code = _otp.Create(p, OtpService.VerifyEmail);
            _email.Send(p, EmailTemplates.VerifyEmail, new Dictionary<string, string> { ["code"] = code, ["minutes"] = _otp.CodeMinutes.ToString() },
                $"verify:{p.Id}:{Guid.NewGuid():N}", sensitive: true);
        });
        return new CodeSent(true, EmailOutbox.MaskEmail(p.Email!), next, _otp.CodeMinutes);
    }

    public Player VerifyEmail(Player p, string? code)
    {
        p.RequireAccount("verify an email");
        if (p.EmailVerified)
        {
            return p;
        }

        _otp.Consume(p.Id, OtpService.VerifyEmail, code);
        _players.Update(p, x => x.EmailVerifiedAt = _clock.UtcNow);
        PromoteIfListedAdmin(p);
        return p;
    }

    private Player? AccountFor(string normalizedEmail) =>
        _store.PlayerIdByEmail.TryGetValue(normalizedEmail, out var id) && _store.Players.TryGetValue(id, out var p) && !p.IsBot && p.PasswordHash is not null ? p : null;

    /// <summary>Forgot password: the same answer for every well-formed email; a code is emailed only when an account exists.</summary>
    public CodeSent Forgot(string? rawEmail, ClientInfo client)
    {
        var email = AccountService.NormalizeEmail(rawEmail);
        AccountService.ValidateEmail(email);
        var next = _otp.TakeSend(OtpService.ResetPassword, email, client.IpKey);
        var p = AccountFor(email);
        if (p is null)
        {
            // Roughly the work a real request does (a code and its hash), so timing says little; MinResponseMs pads the rest.
            _ = OtpService.NewCode();
            PasswordHasher.Verify(Guid.NewGuid().ToString("N"), DummyHash);
        }
        else if (ResetCodesToday(p.Id) >= MaxResetCodesPerDay)
        {
            // Enough codes for one day: guessing six digits online stays out of reach (the answer is the same, so it says nothing).
            PasswordHasher.Verify(Guid.NewGuid().ToString("N"), DummyHash);
        }
        else
        {
            _db.Tx(_ =>
            {
                var code = _otp.Create(p, OtpService.ResetPassword);
                _email.Send(p, EmailTemplates.PasswordReset, new Dictionary<string, string> { ["code"] = code, ["minutes"] = _otp.CodeMinutes.ToString() },
                    $"reset:{p.Id}:{Guid.NewGuid():N}", sensitive: true);
            });
            PasswordHasher.Verify(Guid.NewGuid().ToString("N"), DummyHash);
        }

        return new CodeSent(true, null, next, _otp.CodeMinutes);
    }

    /// <summary>Reset codes sent to one account per 24 hours (each allows a few tries), so a code can't be worn down by guessing.</summary>
    private const int MaxResetCodesPerDay = 8;

    private int ResetCodesToday(string playerId)
    {
        var since = _clock.UtcNow.AddDays(-1);
        return _db.Read(ctx => ctx.OneTimeCodes.Count(c => c.PlayerId == playerId && c.Purpose == OtpService.ResetPassword && c.CreatedAt >= since));
    }

    /// <summary>Checks the reset code, sets the new password and signs every session out. The caller issues the new session.</summary>
    public Player Reset(string? rawEmail, string? code, string? newPassword)
    {
        var email = AccountService.NormalizeEmail(rawEmail);
        AccountService.ValidateEmail(email);
        var p = AccountFor(email);
        AccountService.ValidatePassword(newPassword, email, p?.Username, email.Split('@')[0]);
        if (p is null)
        {
            PasswordHasher.Verify(Guid.NewGuid().ToString("N"), DummyHash);
        }

        _otp.Consume(p?.Id, OtpService.ResetPassword, code, uniform: true);
        var now = _clock.UtcNow;
        var hash = PasswordHasher.Hash(newPassword!);
        _db.Tx(_ =>
        {
            _players.Update(p!, x =>
            {
                x.PasswordHash = hash;
                x.FailedLoginCount = 0;
                x.LockedUntil = null;
                x.EmailVerifiedAt ??= now;
            });
            _email.Send(p!, EmailTemplates.PasswordChanged, new Dictionary<string, string> { ["when"] = EmailService.When(now) }, $"pwchanged:{p!.Id}:{now.ToUnixTimeMilliseconds()}");
        });
        _tokens.RevokeAllFor(p!.Id, "password_reset");
        _backoff.Reset(email);
        PromoteIfListedAdmin(p);
        return p;
    }

    /// <summary>Ends every signed-in session of the account (all refresh tokens); access tokens run out on their own.</summary>
    public void EndAllSessions(string playerId, string reason) => _tokens.RevokeAllFor(playerId, reason);

    /// <summary>
    /// An address listed in ADMIN_EMAILS / ADMIN_EMAIL becomes admin only once its owner has proved it (a verify or reset code, so the
    /// email reached them). Signing up with the address alone is never enough: anyone can type it.
    /// </summary>
    public void PromoteIfListedAdmin(Player p)
    {
        if (!p.IsAdmin && !p.IsGuest && !p.IsBot && p.EmailVerified && p.EmailNormalized is { Length: > 0 } email && _admin.IsAdminEmail(email))
        {
            _players.Update(p, x => x.Role = Roles.Admin);
        }
    }

    /// <summary>
    /// Throws 403 <c>EMAIL_NOT_VERIFIED</c> (guests: <c>ACCOUNT_REQUIRED</c>) unless the account's email is verified. Lagos Life players
    /// have no email with us (Lagos Life vouches for who they are), so they are never asked: the check stopped them buying at all.
    /// </summary>
    public Player RequireVerified(Player p, string toDoWhat)
    {
        p.RequireAccount(toDoWhat);
        if (_o.RequireVerifiedForPurchases && !p.EmailVerified && !p.IsAdmin && !p.IsVatar && !p.IsPlaygama)
        {
            throw new ApiException("EMAIL_NOT_VERIFIED", $"Verify your email to {toDoWhat}. We sent a 6-digit code to {EmailOutbox.MaskEmail(p.Email ?? "")}.", 403);
        }

        return p;
    }

    public Player SetFeatureUpdates(Player p, bool on)
    {
        p.RequireAccount("choose your emails");
        _players.Update(p, x => x.EmailFeatureUpdates = on);
        return p;
    }

    /// <summary>One-click unsubscribe (and its undo) from a signed link. Returns the player, or null for a bad token.</summary>
    public Player? FromUnsubscribeToken(string? token) =>
        _email.PlayerFromToken(token) is { } id && _store.Players.TryGetValue(id, out var p) ? p : null;
}
