using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace AfterRound1.Api.Auth;

/// <summary>Claim names carried in the access token (kept short and unmapped).</summary>
public static class AuthClaims
{
    public const string Subject = "sub";
    public const string Email = "email";
    public const string Username = "username";
    public const string Role = "role";
    public const string Name = "name";

    public static string? PlayerId(ClaimsPrincipal user) => user.FindFirstValue(Subject) ?? user.FindFirstValue(ClaimTypes.NameIdentifier);
}

/// <summary>SignalR user id = the token subject, so <c>Clients.User(playerId)</c> reaches every connection of that player.</summary>
public sealed class SubjectUserIdProvider : IUserIdProvider
{
    public string? GetUserId(HubConnectionContext connection) => AuthClaims.PlayerId(connection.User);
}

public sealed record TokenPair(string AccessToken, DateTimeOffset AccessTokenExpiresAt, string RefreshToken, DateTimeOffset RefreshTokenExpiresAt);

/// <summary>
/// Short-lived HS256 access tokens plus rotating refresh tokens. Refresh tokens are 256-bit random values; only their SHA-256 is stored.
/// Each refresh marks the presented token used and issues a new one in the same family. Presenting a used or revoked token again is
/// treated as theft: the whole family is revoked, so whoever holds the newest token is signed out too.
/// </summary>
public sealed class TokenService
{
    private readonly AuthOptions _options;
    private readonly ISystemClock _clock;
    private readonly Db _db;
    private readonly InMemoryStore _store;
    private readonly ILogger<TokenService> _log;

    public TokenService(IOptions<AuthOptions> options, ISystemClock clock, Db db, InMemoryStore store, ILogger<TokenService> log)
    {
        _options = options.Value;
        _clock = clock;
        _db = db;
        _store = store;
        _log = log;
    }

    public static SymmetricSecurityKey SigningKey(string secret) => new(Encoding.UTF8.GetBytes(secret));

    public (string Token, DateTimeOffset ExpiresAt) IssueAccessToken(Player player)
    {
        var now = _clock.UtcNow;
        var expires = now.AddMinutes(Math.Clamp(_options.AccessTokenMinutes, 1, 24 * 60));
        var claims = new Dictionary<string, object>
        {
            [AuthClaims.Subject] = player.Id,
            [AuthClaims.Role] = Roles.Of(player),
            [AuthClaims.Name] = player.DisplayName,
        };
        if (player.Email is { } email)
        {
            claims[AuthClaims.Email] = email;
        }

        if (player.Username is { } username)
        {
            claims[AuthClaims.Username] = username;
        }

        var token = new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Issuer = _options.Issuer,
            Audience = _options.Audience,
            Claims = claims,
            IssuedAt = now.UtcDateTime,
            NotBefore = now.UtcDateTime.AddSeconds(-30),
            Expires = expires.UtcDateTime,
            SigningCredentials = new SigningCredentials(SigningKey(_options.Secret), SecurityAlgorithms.HmacSha256),
        });
        return (token, expires);
    }

    /// <summary>Signs a player in: a new access token and the first refresh token of a new family.</summary>
    public TokenPair IssuePair(Player player, string? userAgent) => _db.Tx(ctx =>
    {
        var (refresh, refreshExpires) = NewRefreshToken(ctx, player.Id, Ids.New("fam"), userAgent);
        var (access, accessExpires) = IssueAccessToken(player);
        return new TokenPair(access, accessExpires, refresh, refreshExpires);
    });

    /// <summary>How long after a rotation the old refresh token may be retried (a lost reply) before a replay counts as theft.</summary>
    private static readonly TimeSpan RetryGrace = TimeSpan.FromSeconds(45);

    /// <summary>Exchanges a refresh token for a new pair (rotation). Throws 401 for unknown, expired, revoked or reused tokens.</summary>
    public (Player Player, TokenPair Tokens) Refresh(string? refreshToken, string? userAgent)
    {
        if (string.IsNullOrWhiteSpace(refreshToken))
        {
            throw Invalid();
        }

        var hash = Hash(refreshToken);
        string? reusedFamily = null;
        Player? suspended = null;
        var result = _db.Tx(ctx =>
        {
            var row = ctx.RefreshTokens.FromSql($"SELECT * FROM refresh_tokens WHERE token_hash = {hash} FOR UPDATE").AsNoTracking().AsEnumerable().SingleOrDefault();
            if (row is null)
            {
                return ((Player, TokenPair)?)null;
            }

            var now = _clock.UtcNow;
            if (_store.Players.TryGetValue(row.PlayerId, out var owner) && owner.IsSuspendedAt(now))
            {
                // Suspended: say so (with the end date) instead of a generic "session expired".
                suspended = owner;
                return null;
            }

            if (row.UsedAt is not null)
            {
                // Exchanged moments ago and its successor never used: the reply to that refresh was most likely lost on a flaky
                // connection, and the app is retrying with the token it still has. Rotate again from the successor (which the app never
                // received) instead of signing everyone out; a guest would otherwise lose the account for good.
                if (now - row.UsedAt.Value <= RetryGrace && row.ReplacedById is { } nextId && row.RevokedAt is null
                    && ctx.RefreshTokens.FromSql($"SELECT * FROM refresh_tokens WHERE id = {nextId} FOR UPDATE").AsNoTracking().AsEnumerable().SingleOrDefault() is
                    { UsedAt: null, RevokedAt: null } next && next.ExpiresAt > now
                    && _store.Players.TryGetValue(next.PlayerId, out var retrying) && !retrying.IsBot)
                {
                    var (again, againExpires) = NewRefreshToken(ctx, retrying.Id, next.FamilyId, userAgent, out var againId);
                    next.UsedAt = now;
                    next.ReplacedById = againId;
                    ctx.RefreshTokens.Update(next);
                    var (retryAccess, retryAccessExpires) = IssueAccessToken(retrying);
                    return (retrying, new TokenPair(retryAccess, retryAccessExpires, again, againExpires));
                }

                // Already exchanged once: someone is replaying it. Treat as theft.
                reusedFamily = row.FamilyId;
                return null;
            }

            if (row.RevokedAt is not null)
            {
                // Signed out (logout, role change, or an earlier reuse revoked the family).
                return null;
            }

            if (row.ExpiresAt <= now || !_store.Players.TryGetValue(row.PlayerId, out var player) || player.IsBot)
            {
                return null;
            }

            var (refresh, refreshExpires) = NewRefreshToken(ctx, player.Id, row.FamilyId, userAgent, out var newId);
            row.UsedAt = now;
            row.ReplacedById = newId;
            ctx.RefreshTokens.Update(row);
            var (access, accessExpires) = IssueAccessToken(player);
            return (player, new TokenPair(access, accessExpires, refresh, refreshExpires));
        });

        if (suspended is not null)
        {
            throw AfterRound1.Api.Moderation.ModerationService.Suspended(suspended);
        }

        if (reusedFamily is not null)
        {
            var revoked = RevokeFamily(reusedFamily, "reuse_detected");
            _log.LogWarning("Refresh token reuse detected in family {FamilyId}; revoked {Count} tokens", reusedFamily, revoked);
            throw new ApiException("REFRESH_TOKEN_REUSED", "This session was signed out for your safety. Please sign in again.", 401);
        }

        return result ?? throw Invalid();
    }

    /// <summary>
    /// Signs out the session the refresh token belongs to (its whole family). With <paramref name="playerId"/> (a signed-in caller),
    /// tokens of other players are ignored; without, the token itself is the proof.
    /// </summary>
    public void Logout(string? refreshToken, string? playerId)
    {
        if (string.IsNullOrWhiteSpace(refreshToken))
        {
            return;
        }

        var hash = Hash(refreshToken);
        var family = _db.Read(ctx => ctx.RefreshTokens.AsNoTracking().Where(t => t.TokenHash == hash && (playerId == null || t.PlayerId == playerId)).Select(t => t.FamilyId).FirstOrDefault());
        if (family is not null)
        {
            RevokeFamily(family, "logout");
        }
    }

    public int RevokeFamily(string familyId, string reason)
    {
        var now = _clock.UtcNow;
        return _db.Tx(ctx => ctx.RefreshTokens.Where(t => t.FamilyId == familyId && t.RevokedAt == null)
            .ExecuteUpdate(s => s.SetProperty(t => t.RevokedAt, now).SetProperty(t => t.RevokedReason, reason)));
    }

    /// <summary>
    /// Signs the account out everywhere (password reset, suspension, "sign out of all devices"). Its phones stop getting its pushes too:
    /// a phone signed out this way never gets to unregister itself, and would otherwise keep showing that account's challenges.
    /// Each phone registers again the next time the account signs in on it.
    /// </summary>
    public int RevokeAllFor(string playerId, string reason)
    {
        var now = _clock.UtcNow;
        return _db.Tx(ctx =>
        {
            ctx.PushDevices.Where(d => d.PlayerId == playerId).ExecuteDelete();
            return ctx.RefreshTokens.Where(t => t.PlayerId == playerId && t.RevokedAt == null)
                .ExecuteUpdate(s => s.SetProperty(t => t.RevokedAt, now).SetProperty(t => t.RevokedReason, reason));
        });
    }

    public static string Hash(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token))).ToLowerInvariant();

    private (string Token, DateTimeOffset ExpiresAt) NewRefreshToken(GameDbContext ctx, string playerId, string familyId, string? userAgent) =>
        NewRefreshToken(ctx, playerId, familyId, userAgent, out _);

    private (string Token, DateTimeOffset ExpiresAt) NewRefreshToken(GameDbContext ctx, string playerId, string familyId, string? userAgent, out string id)
    {
        var token = Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32));
        var now = _clock.UtcNow;
        var expires = now.AddDays(Math.Clamp(_options.RefreshTokenDays, 1, 365));
        id = Ids.New("rt");
        ctx.RefreshTokens.Add(new RefreshToken
        {
            Id = id,
            PlayerId = playerId,
            FamilyId = familyId,
            TokenHash = Hash(token),
            CreatedAt = now,
            ExpiresAt = expires,
            // Not for Lagos Life players: Vatar allows no record of their browsers (Persistence/VatarRules.cs).
            UserAgent = _store.Players.TryGetValue(playerId, out var p) && p.IsVatar ? null : userAgent is { Length: > 256 } ua ? ua[..256] : userAgent,
        });
        return (token, expires);
    }

    private static ApiException Invalid() => new("REFRESH_TOKEN_INVALID", "Your session has expired. Please sign in again.", 401);
}
