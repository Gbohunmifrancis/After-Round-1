using System.IdentityModel.Tokens.Jwt;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Email;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Moderation;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;

namespace AfterRound1.Api.Auth;

/// <summary>
/// "Sign in with Google": the web button (Google Identity Services) and the Android app both hand over a Google ID token. The first
/// sign-in of a new Google account also carries the username and the terms (the API answers GOOGLE_DETAILS_REQUIRED until it does).
/// </summary>
public sealed record GoogleSignInRequest(string? Credential, string? Username, string? DisplayName, string? AvatarId, bool AcceptTerms);

/// <summary>The checked claims of a Google ID token.</summary>
public sealed record GoogleIdentity(string Sub, string Email, bool EmailVerified, string? Name);

public interface IGoogleTokenValidator
{
    /// <summary>The client ids the API accepts (web + Android). Empty = Google sign-in is off.</summary>
    IReadOnlyList<string> ClientIds { get; }

    /// <summary>Checks signature (Google's published keys), issuer, audience and expiry; null when the token is not valid.</summary>
    Task<GoogleIdentity?> ValidateAsync(string idToken, CancellationToken ct = default);
}

/// <summary>Validates Google ID tokens against Google's OpenID configuration (keys cached and refreshed by the ConfigurationManager).</summary>
public sealed class GoogleTokenValidator : IGoogleTokenValidator
{
    private static readonly string[] Issuers = ["https://accounts.google.com", "accounts.google.com"];
    private readonly ConfigurationManager<OpenIdConnectConfiguration> _config = new(
        "https://accounts.google.com/.well-known/openid-configuration", new OpenIdConnectConfigurationRetriever(), new HttpDocumentRetriever());
    private readonly ILogger<GoogleTokenValidator> _log;

    public GoogleTokenValidator(IOptions<AuthOptions> auth, ILogger<GoogleTokenValidator> log)
    {
        _log = log;
        ClientIds = auth.Value.GoogleClientIds;
    }

    public IReadOnlyList<string> ClientIds { get; }

    public async Task<GoogleIdentity?> ValidateAsync(string idToken, CancellationToken ct = default)
    {
        if (ClientIds.Count == 0 || string.IsNullOrWhiteSpace(idToken) || idToken.Length > 4096)
        {
            return null;
        }

        try
        {
            var oidc = await _config.GetConfigurationAsync(ct);
            var parameters = new TokenValidationParameters
            {
                ValidIssuers = Issuers,
                ValidAudiences = ClientIds,
                IssuerSigningKeys = oidc.SigningKeys,
                ValidateLifetime = true,
                ClockSkew = TimeSpan.FromMinutes(2),
            };
            var principal = new JwtSecurityTokenHandler { MapInboundClaims = false }.ValidateToken(idToken, parameters, out _);
            var sub = principal.FindFirst("sub")?.Value;
            var email = principal.FindFirst("email")?.Value;
            if (string.IsNullOrEmpty(sub) || string.IsNullOrEmpty(email))
            {
                return null;
            }

            var verified = string.Equals(principal.FindFirst("email_verified")?.Value, "true", StringComparison.OrdinalIgnoreCase);
            return new GoogleIdentity(sub, email, verified, principal.FindFirst("name")?.Value);
        }
        catch (SecurityTokenSignatureKeyNotFoundException)
        {
            // Google rotated its keys: fetch them again next time.
            _config.RequestRefresh();
            return null;
        }
        catch (SecurityTokenException ex)
        {
            _log.LogInformation("Rejected a Google ID token: {Reason}", ex.Message);
            return null;
        }
    }
}

public sealed partial class AccountService
{
    /// <summary>
    /// Google sign-in / sign-up. Matched by Google id, then by verified email (linking an existing email+password account, which keeps its
    /// password). A new Google account needs a username and the terms first (GOOGLE_DETAILS_REQUIRED carries the email and a suggested
    /// username). From a guest session, sign-up upgrades that guest in place, like <see cref="Register"/>. Admin accounts sign in with
    /// email and password only.
    /// </summary>
    public Player GoogleSignIn(GoogleIdentity google, GoogleSignInRequest req, string? currentPlayerId = null, ClientInfo? client = null)
    {
        client ??= ClientInfo.None;
        if (!google.EmailVerified)
        {
            throw new ApiException("GOOGLE_EMAIL_UNVERIFIED", "Your Google account's email isn't verified. Verify it with Google or sign up with email.", 400);
        }

        var email = NormalizeEmail(google.Email);
        var linked = _store.PlayerByGoogleSub(google.Sub);
        if (linked is null && _store.PlayerIdByEmail.TryGetValue(email, out var id) && _store.Players.TryGetValue(id, out var byEmail) && !byEmail.IsBot)
        {
            linked = byEmail;
            if (linked.IsAdmin)
            {
                throw new ApiException("ADMIN_PASSWORD_ONLY", "Admin accounts sign in with email and password.", 403);
            }

            if (linked.GoogleSub is not null && linked.GoogleSub != google.Sub)
            {
                throw EmailTaken();
            }
        }

        if (linked is not null)
        {
            return CompleteGoogleSignIn(linked, google, client);
        }

        var guest = currentPlayerId is not null && _store.Players.TryGetValue(currentPlayerId, out var current) && current.IsGuest ? current : null;
        if (string.IsNullOrWhiteSpace(req.Username) || !req.AcceptTerms)
        {
            throw new ApiException("GOOGLE_DETAILS_REQUIRED", "Pick a username and accept the terms to finish signing up.", 428)
                .With("email", google.Email)
                .With("name", google.Name)
                .With("suggestedUsername", SuggestUsername(google));
        }

        if (_admin.IsAdminEmail(email))
        {
            throw new ApiException("ADMIN_PASSWORD_ONLY", "Admin accounts sign up with email and password.", 403);
        }

        var check = _usernames.Check(NormalizeUsername(req.Username), guest?.Id);
        if (!check.Available)
        {
            throw new ApiException(check.Code ?? "USERNAME_UNAVAILABLE", check.Message, check.Code is "USERNAME_TAKEN" ? 409 : check.Code is "USERNAME_PREMIUM" ? 402 : 400);
        }

        var details = new RegisterRequest(google.Email, null, check.Username, string.IsNullOrWhiteSpace(req.DisplayName) ? google.Name : req.DisplayName, req.AvatarId, true);
        if (guest is not null)
        {
            return UpgradeGuest(guest, details, email, check.Username, client, google.Sub);
        }

        _guard.EnsureCanCreate(client);
        return CreateAccount(details, email, check.Username, client, google.Sub);
    }

    private Player CompleteGoogleSignIn(Player player, GoogleIdentity google, ClientInfo client)
    {
        var now = _clock.UtcNow;
        if (player.IsSuspendedAt(now))
        {
            throw ModerationService.Suspended(player);
        }

        _fraud?.RequireCheckPassed(player);
        // An email account nobody ever proved was theirs: Google has just proved the address belongs to this person, so whoever set
        // the password (possibly someone who signed up with their address first) loses it, and every session they hold ends. The
        // owner can set a password again with "Forgot password".
        var unproven = player.GoogleSub is null && !player.EmailVerified;
        if (unproven)
        {
            _security.EndAllSessions(player.Id, "google_claimed_unverified_email");
        }

        _players.Update(player, p =>
        {
            if (unproven)
            {
                p.PasswordHash = null;
            }

            p.GoogleSub = google.Sub;
            // Google has checked the address, so it counts as verified here too.
            p.EmailVerifiedAt ??= now;
            p.FailedLoginCount = 0;
            p.LockedUntil = null;
            p.LastLoginAt = now;
            p.LastSeenAt = now;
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

    /// <summary>A free username from the Google name or email ("ada.obi@…" → "adaobi", then "adaobi7", …).</summary>
    private string SuggestUsername(GoogleIdentity google) => SuggestUsername(google.Name ?? google.Email.Split('@')[0]);

    /// <summary>A free username from a name ("Ada Obi" → "adaobi", then "adaobi7", …); empty when none was found.</summary>
    private string SuggestUsername(string name)
    {
        var raw = new string(name.ToLowerInvariant().Where(char.IsAsciiLetterOrDigit).ToArray());
        var stem = raw.Length >= 3 ? raw[..Math.Min(raw.Length, 16)] : "player";
        if (_usernames.Check(stem).Available)
        {
            return stem;
        }

        for (var i = 0; i < 20; i++)
        {
            var candidate = $"{stem}{Random.Shared.Next(2, 9999)}";
            if (_usernames.Check(candidate).Available)
            {
                return candidate;
            }
        }

        return "";
    }
}
