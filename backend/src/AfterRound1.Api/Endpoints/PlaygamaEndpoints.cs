using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Payments;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Endpoints;

public sealed record PlaygamaIntentRequest(string? ProductId);
public sealed record PlaygamaClaimRequest(string? ProductId, string? Jwt);

/// <summary>After Round 1 on Playgama (Payments/Playgama.cs): sign-in with no screen of ours, and coin packs bought through the Bridge.</summary>
public static class PlaygamaEndpoints
{
    public static void MapPlaygama(this WebApplication app)
    {
        var api = app.MapGroup("/api/v1");

        // The player's Playgama identity: Playgama vouches for a signed-in player (player.extra); everyone else brings the random device
        // key the game keeps in the Bridge's storage. Either way the first open makes a full account and later opens find it.
        api.MapPost("/auth/playgama", async (PlaygamaSignInRequest req, HttpContext http, IOptions<PlaygamaOptions> options, IPlaygamaClient playgama,
            AccountService accounts, PlayerService players, TokenService tokens, EconomyService economy) =>
        {
            if (!options.Value.Enabled)
            {
                throw new ApiException("PLAYGAMA_DISABLED", "After Round 1 isn't open on Playgama yet.", 503);
            }

            string? key = null;
            var vouched = false;
            if (req.Authorization is { ValueKind: JsonValueKind.Object } extra && extra.EnumerateObject().Any()
                && await playgama.VerifyPlayerAsync(extra, http.RequestAborted) is { } playerId)
            {
                key = $"pg:{playerId}";
                vouched = true;
            }
            else if (req.DeviceKey is { Length: >= 32 and <= 200 } device)
            {
                // Only a hash is kept: the key itself works like a password.
                key = $"pgdev:{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(device)))[..48].ToLowerInvariant()}";
            }

            if (key is null)
            {
                throw new ApiException("PLAYGAMA_SIGN_IN", "Couldn't start your game. Open After Round 1 again.", 401);
            }

            var player = accounts.PlaygamaSignIn(key, req.Name, vouched, ClientInfo.From(http));
            return Results.Ok(ApiEndpoints.Session(http, player, tokens.IssuePair(player, ApiEndpoints.UserAgent(http)), players, economy));
        }).AllowAnonymous().RequireRateLimiting("auth");

        // The coin packs (Playgama's catalog has the prices; this has what each one gives).
        api.MapGet("/playgama/products", () => Results.Ok(PlaygamaPayments.Products)).RequireAuthorization();

        // Before bridge.payments.purchase: the externalId that ties the purchase to this player and pack.
        api.MapPost("/playgama/purchases/intent", (PlaygamaIntentRequest req, ClaimsPrincipal user, PlayerService players, PlaygamaPayments payments) =>
            Results.Ok(new { externalId = payments.ExternalIdFor(players.Require(user.PlayerId()), req.ProductId ?? "") })).RequireAuthorization();

        // After it (and for paid-but-unprocessed purchases at startup): the purchase's JWT; coins are credited once per order.
        api.MapPost("/playgama/purchases/claim", async (PlaygamaClaimRequest req, HttpContext http, ClaimsPrincipal user, PlayerService players, PlaygamaPayments payments) =>
            Results.Ok(await payments.ClaimAsync(players.Require(user.PlayerId()), req.ProductId, req.Jwt, http.RequestAborted))).RequireAuthorization();
    }
}
