using System.Security.Claims;
using AfterRound1.Api.Admin;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Payments;
using AfterRound1.Api.Persistence;
using AfterRound1.Rules.Bots;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Endpoints;

public sealed record RefreshRequest(string? RefreshToken);
public sealed record UpdateProfileRequest(string? DisplayName, string? AvatarId, string? City, string? Tagline);
public sealed record QueueRequest(int? ScoreTarget, bool? Ranked);
public sealed record IdentityCheckRequest(string? Email, string? Password, string? Answer);
public sealed record SecretQuestionRequest(string? Question, string? Answer, string? Password);
/// <param name="CharacterId">Play this bot character (at the difficulty asked for); none: any bot, dealt at random.</param>
public sealed record ComputerMatchRequest(string? Difficulty, int? ScoreTarget, bool? Auction, string? CharacterId = null);
public sealed record AddBotRequest(string? Difficulty, string? CharacterId = null);
public sealed record TargetRequest(int Target, string? ClientActionId);
public sealed record FingerRequest(int Value, string? ClientActionId);
public sealed record PauseRequest(bool Paused);
public sealed record LockRequest(string? ClientActionId);
public sealed record BidRequest(long Amount, string? ClientActionId);
public sealed record PurchaseRequest(string ItemId, string? IdempotencyKey);
public sealed record EquipRequest(string ItemId);
public sealed record OrderRequest(string ProductId, string? IdempotencyKey);
public sealed record SimulateWebhookRequest(string OrderId, string? Type);
public sealed record RefundOrderRequest(string? Reason);
public sealed record FeatureFlagRequest(bool? AuctionEnabled, bool? BotsEnabled, bool? OneVsOneEnabled, bool? PaymentsEnabled, string Reason);

public static class ApiEndpoints
{
    public static string PlayerId(this ClaimsPrincipal user) => AuthClaims.PlayerId(user) ?? throw new ApiException("UNAUTHENTICATED", "Sign in first.", 401);

    /// <summary>Private account details (only ever sent to the account owner and admins).</summary>
    public static object Account(Player p) => new
    {
        email = p.Email,
        role = Roles.Of(p),
        isAdmin = p.IsAdmin,
        isGuest = p.IsGuest,
        createdAt = p.CreatedAt,
        lastLoginAt = p.LastLoginAt,
        emailVerified = p.EmailVerified,
        featureUpdates = p.EmailFeatureUpdates,
        hasSecretQuestion = p.SecretAnswerHash is not null,
        secretQuestion = p.SecretQuestion,
        // Signed in through Lagos Life (no email or password; the page hides account screens).
        lagosLife = p.IsVatar,
        // "test:t_…" / "live:p_…": the page reuses this session when Lagos Life hands it the same player (lib/vatar.ts).
        lagosLifeId = p.IsVatar ? p.VatarId : null,
        // Signed in through Playgama (same: no email or password, and coin packs only through Playgama).
        playgama = p.IsPlaygama,
    };

    internal static object Session(HttpContext http, Player p, TokenPair t, PlayerService players, EconomyService economy) => new
    {
        tokenType = "Bearer",
        accessToken = t.AccessToken,
        accessTokenExpiresAt = t.AccessTokenExpiresAt,
        // The web app may keep it in an HttpOnly cookie instead (Auth/RefreshCookie.cs).
        refreshToken = RefreshCookie.Issue(http, t.RefreshToken, t.RefreshTokenExpiresAt),
        refreshTokenExpiresAt = t.RefreshTokenExpiresAt,
        player = players.View(p),
        balance = economy.GetBalance(p.Id),
        account = Account(p),
    };

    internal static string? UserAgent(HttpContext http) => http.Request.Headers.UserAgent.ToString() is { Length: > 0 } ua ? ua : null;

    private static (string MatchId, int RoundIndex) ParseRoundId(string roundId)
    {
        var idx = roundId.LastIndexOf(':');
        if (idx < 0 || !int.TryParse(roundId[(idx + 1)..], out var round))
        {
            throw new ApiException("BAD_ROUND_ID", "Round id must look like {matchId}:{roundIndex}.");
        }

        return (roundId[..idx], round);
    }

    private static BotDifficulty ParseDifficulty(string? value) => Enum.TryParse<BotDifficulty>(value, true, out var d) ? d : BotDifficulty.Sharp;

    private static IResult ActionResult(Contracts.ActionOutcome outcome) =>
        outcome.Ok ? Results.Ok(outcome) : Results.Json(outcome, statusCode: outcome.Code switch
        {
            Rules.RuleErrorCodes.InsufficientCredits => 402,
            GuestPolicy.AccountRequiredCode => 403,
            _ => 409,
        });

    public static void MapApi(this WebApplication app)
    {
        var api = app.MapGroup("/api/v1");

        // ---- Auth & profile -------------------------------------------------
        // Players and admins sign up and sign in with email + password; guests play without an account until they sign up (GuestPolicy).
        // Access tokens are short-lived JWTs; refresh tokens rotate on every use (see TokenService).
        api.MapPost("/auth/guest", (GuestRequest? req, HttpContext http, AccountService accounts, PlayerService players, TokenService tokens, EconomyService economy) =>
        {
            var player = accounts.CreateGuest(req, ClientInfo.From(http));
            return Results.Ok(Session(http, player, tokens.IssuePair(player, UserAgent(http)), players, economy));
        }).AllowAnonymous().RequireRateLimiting("auth");

        // Sent with a guest's access token, sign-up upgrades that guest in place (same player id, coins, ledger, inventory, story) and
        // signs the guest session out; the response is the new account session.
        api.MapPost("/auth/register", (RegisterRequest req, HttpContext http, ClaimsPrincipal user, AccountService accounts, PlayerService players, TokenService tokens, EconomyService economy) =>
        {
            if (user.Identity?.IsAuthenticated != true && http.Request.Headers.Authorization.Count > 0)
            {
                // An expired guest token: refresh and retry, so the guest's progress isn't left behind on a fresh account.
                return Results.Json(new { code = "UNAUTHENTICATED", detail = "Your session expired. Refresh it and try again." }, statusCode: 401);
            }

            var currentId = user.Identity?.IsAuthenticated == true ? AuthClaims.PlayerId(user) : null;
            var wasGuest = currentId is not null && players.Find(currentId) is { IsGuest: true };
            var player = accounts.Register(req, currentId, ClientInfo.From(http));
            if (wasGuest && player.Id == currentId)
            {
                tokens.RevokeAllFor(player.Id, "signed_up");
            }

            return Results.Ok(Session(http, player, tokens.IssuePair(player, UserAgent(http)), players, economy));
        }).AllowAnonymous().RequireRateLimiting("auth");

        api.MapPost("/auth/login", (LoginRequest req, HttpContext http, AccountService accounts, PlayerService players, TokenService tokens, EconomyService economy) =>
        {
            var player = accounts.Login(req, ClientInfo.From(http));
            return Results.Ok(Session(http, player, tokens.IssuePair(player, UserAgent(http)), players, economy));
        }).AllowAnonymous().RequireRateLimiting("auth");

        // Sign in with Google (web button and Android app): a Google ID token; a new Google account also sends a username and the terms.
        api.MapPost("/auth/google", async (GoogleSignInRequest req, HttpContext http, ClaimsPrincipal user, IGoogleTokenValidator google, AccountService accounts,
            PlayerService players, TokenService tokens, EconomyService economy) =>
        {
            if (google.ClientIds.Count == 0)
            {
                throw new ApiException("GOOGLE_DISABLED", "Google sign-in isn't available right now.", 503);
            }

            var identity = await google.ValidateAsync(req.Credential ?? "", http.RequestAborted)
                ?? throw new ApiException("GOOGLE_TOKEN_INVALID", "Google sign-in didn't go through. Try again.", 401);
            var currentId = user.Identity?.IsAuthenticated == true ? AuthClaims.PlayerId(user) : null;
            var wasGuest = currentId is not null && players.Find(currentId) is { IsGuest: true };
            var player = accounts.GoogleSignIn(identity, req, currentId, ClientInfo.From(http));
            if (wasGuest && player.Id == currentId)
            {
                tokens.RevokeAllFor(player.Id, "signed_up");
            }

            return Results.Ok(Session(http, player, tokens.IssuePair(player, UserAgent(http)), players, economy));
        }).AllowAnonymous().RequireRateLimiting("auth");

        // Inside Lagos Life's Games app: the session token from the Vatar SDK, checked with Vatar, signs in (or first creates) the player's
        // account. See Auth/VatarSignIn.cs and Payments/Vatar.cs.
        api.MapPost("/auth/vatar", async (VatarSignInRequest req, HttpContext http, AfterRound1.Api.Payments.IVatarClient vatar, AccountService accounts,
            PlayerService players, TokenService tokens, EconomyService economy) =>
        {
            if (!vatar.Enabled)
            {
                throw new ApiException("VATAR_DISABLED", "After Round 1 isn't connected here yet.", 503);
            }

            var identity = await vatar.VerifySessionAsync(req.Session ?? "", http.RequestAborted);
            var player = accounts.VatarSignIn(identity);
            return Results.Ok(Session(http, player, tokens.IssuePair(player, UserAgent(http)), players, economy));
        }).AllowAnonymous().RequireRateLimiting("vatar");

        // Which sign-in methods are on, for the login screens (the web client id is public by design).
        api.MapGet("/auth/providers", (IGoogleTokenValidator google) =>
            Results.Ok(new { google = google.ClientIds.Count > 0 ? new { webClientId = google.ClientIds[0] } : null })).AllowAnonymous();

        // The identity check after unusual activity: email + password again, plus the answer to the secret question.
        api.MapPost("/auth/identity-check", (IdentityCheckRequest req, HttpContext http, AccountService accounts, AfterRound1.Api.Moderation.FraudService fraud,
            PlayerService players, TokenService tokens, EconomyService economy) =>
        {
            var player = accounts.Login(new LoginRequest(req.Email, req.Password), ClientInfo.From(http), identityCheck: false);
            fraud.Answer(player, req.Answer);
            return Results.Ok(Session(http, player, tokens.IssuePair(player, UserAgent(http)), players, economy));
        }).AllowAnonymous().RequireRateLimiting("auth");

        // Set or change the secret question (the current password is required on accounts that have one).
        api.MapPut("/me/secret-question", (SecretQuestionRequest req, ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Moderation.FraudService fraud) =>
        {
            var p = players.Require(user.PlayerId());
            fraud.SetSecretQuestion(p, req.Question, req.Answer, req.Password);
            return Results.Ok(new { account = Account(p) });
        }).RequireAuthorization().RequireRateLimiting("auth");

        api.MapPost("/auth/refresh", (RefreshRequest? req, HttpContext http, PlayerService players, TokenService tokens, EconomyService economy) =>
        {
            var (player, pair) = tokens.Refresh(RefreshCookie.Resolve(http, req?.RefreshToken), UserAgent(http));
            // Coming back counts as activity (the guest sweeper removes guests nobody has used for a while).
            players.Touch(player.Id);
            return Results.Ok(Session(http, player, pair, players, economy));
        }).AllowAnonymous().RequireRateLimiting("auth");

        // Signing out works with the refresh token alone (holding it is proof enough), so a session whose access token has run out
        // can still be ended; with a valid access token only that player's own sessions can be ended.
        api.MapPost("/auth/logout", (RefreshRequest? req, HttpContext http, ClaimsPrincipal user, TokenService tokens) =>
        {
            tokens.Logout(RefreshCookie.Resolve(http, req?.RefreshToken), user.Identity?.IsAuthenticated == true ? user.PlayerId() : null);
            RefreshCookie.Clear(http);
            return Results.NoContent();
        }).AllowAnonymous().RequireRateLimiting("auth");

        // The web app's check, right after signing in, that its browser kept the refresh cookie (Auth/RefreshCookie.cs). Says nothing
        // about any token but the one sent, and only to the game's own origins (the opt-in header needs a CORS preflight).
        api.MapPost("/auth/cookie-check", (RefreshRequest? req, HttpContext http) =>
            Results.Ok(new { ok = RefreshCookie.Holds(http, req?.RefreshToken) })).AllowAnonymous().RequireRateLimiting("auth");

        api.MapGet("/auth/username-available", (string? username, AccountService accounts) =>
            Results.Ok(new { username = AccountService.NormalizeUsername(username), available = accounts.IsAvailable(username) })).AllowAnonymous();

        api.MapGet("/rewards/daily", (ClaimsPrincipal user, PlayerService players, DailyRewardService daily) =>
            Results.Ok(daily.Status(players.Require(user.PlayerId())))).RequireAuthorization();
        api.MapPost("/rewards/daily/claim", (ClaimsPrincipal user, PlayerService players, DailyRewardService daily) =>
            Results.Ok(daily.Claim(players.Require(user.PlayerId())))).RequireAuthorization();

        api.MapGet("/me", (ClaimsPrincipal user, PlayerService players, EconomyService economy, AfterRound1.Api.Game.MatchChat chat) =>
        {
            var p = players.Require(user.PlayerId());
            players.Touch(p.Id);
            // Features this server has switched on, so the apps only show (and announce) what will work.
            string[] features = chat.Options.Enabled ? ["match-chat"] : [];
            return Results.Ok(new { player = players.View(p), balance = economy.GetBalance(p.Id), account = Account(p), features });
        }).RequireAuthorization();

        api.MapPut("/me", (UpdateProfileRequest req, ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Content.AvatarService avatars) =>
        {
            var p = players.Require(user.PlayerId());
            // A starter face, or "char:{id}" for a character the player owns (checked); the picture never changes powers.
            if (!string.IsNullOrWhiteSpace(req.AvatarId)) avatars.Choose(p, req.AvatarId);
            if (!p.IsAdmin && AfterRound1.Api.Content.UsernamePolicy.IsStaffLike(req.DisplayName)) throw AfterRound1.Api.Content.UsernamePolicy.StaffLikeName();
            players.Update(p, x =>
            {
                if (!string.IsNullOrWhiteSpace(req.DisplayName)) x.DisplayName = req.DisplayName.Trim()[..Math.Min(24, req.DisplayName.Trim().Length)];
                if (req.City is not null) x.City = req.City[..Math.Min(48, req.City.Length)];
                if (req.Tagline is not null) x.Tagline = req.Tagline[..Math.Min(60, req.Tagline.Length)];
            });
            return Results.Ok(players.View(p));
        }).RequireAuthorization();

        // Sign-up teaser (no sign-in needed): a few characters with powers from the live catalog, so renames and new art show at once.
        api.MapGet("/characters/featured", (InMemoryStore store) => Results.Ok(store.Catalog.Values
            .Where(c => c.Category == CatalogCategory.Character && c.Enabled && !c.StoryOnly && c.Unlock is null && c.PriceGameCoins > 0 && AfterRound1.Api.Content.AvatarService.ArtOf(c) is not null)
            .GroupBy(c => c.Tier).OrderBy(g => g.Key).Select(g => g.OrderBy(c => c.SortOrder).ThenBy(c => c.PriceGameCoins).First())
            .Take(4)
            .Select(c => new { characterId = c.Id, c.Name, src = AfterRound1.Api.Content.AvatarService.ArtOf(c), priceGameCoins = c.PriceGameCoins, tier = c.Tier.ToString() }))).AllowAnonymous();

        // The profile-picture chooser: starter faces, and every character's picture (owned ones usable, the rest shown locked).
        api.MapGet("/me/avatars", (ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Content.AvatarService avatars) =>
            Results.Ok(avatars.Options(players.Require(user.PlayerId())))).RequireAuthorization();

        api.MapGet("/players/online", (ClaimsPrincipal user, PlayerService players) => Results.Ok(players.Online(user.PlayerId()))).RequireAuthorization();
        api.MapGet("/players/{playerId}", (string playerId, PlayerService players) => Results.Ok(players.View(players.Require(playerId)))).RequireAuthorization();
        api.MapGet("/players/{playerId}/balances", (string playerId, ClaimsPrincipal user, EconomyService economy) =>
            playerId != user.PlayerId() ? Results.Forbid() : Results.Ok(economy.GetBalance(playerId))).RequireAuthorization();
        api.MapGet("/me/ledger", (ClaimsPrincipal user, EconomyService economy) => Results.Ok(economy.GetLedger(user.PlayerId()))).RequireAuthorization();
        // Durable match history (survives restarts).
        api.MapGet("/me/matches", (int? take, ClaimsPrincipal user, MatchHistoryService history) => Results.Ok(history.ForPlayer(user.PlayerId(), take ?? 20))).RequireAuthorization();
        api.MapGet("/players/{playerId}/matches", (string playerId, int? take, PlayerService players, MatchHistoryService history) =>
        {
            players.Require(playerId);
            return Results.Ok(history.ForPlayer(playerId, take ?? 20));
        }).RequireAuthorization();
        api.MapGet("/matches/{matchId}/record", (string matchId, MatchHistoryService history) => history.Find(matchId) is { } r ? Results.Ok(r) : Results.NotFound()).RequireAuthorization();

        // ---- Rooms ----------------------------------------------------------
        api.MapGet("/rooms", (RoomService rooms) => Results.Ok(rooms.PublicRooms())).RequireAuthorization();
        api.MapPost("/rooms", (CreateRoomRequest? req, HttpContext http, ClaimsPrincipal user, PlayerService players, RoomService rooms) =>
            Results.Ok(rooms.View(rooms.Create(players.Require(user.PlayerId()), req ?? new CreateRoomRequest(null, null, null, null, null, null, null, null), MatchPace.FromRequest(http))))).RequireAuthorization().RequireRateLimiting("create");
        api.MapGet("/rooms/{code}", (string code, ClaimsPrincipal user, RoomService rooms) => Results.Ok(rooms.View(rooms.Look(code, user.PlayerId())))).RequireAuthorization();
        api.MapPost("/rooms/{code}/join", (string code, ClaimsPrincipal user, PlayerService players, RoomService rooms) =>
            Results.Ok(rooms.View(rooms.Join(players.Require(user.PlayerId()), code)))).RequireAuthorization();
        api.MapPost("/rooms/{code}/invites/decline", (string code, ClaimsPrincipal user, PlayerService players, RoomService rooms) =>
        {
            rooms.DeclineInvite(players.Require(user.PlayerId()), code);
            return Results.NoContent();
        }).RequireAuthorization();
        api.MapPost("/rooms/{code}/leave", (string code, ClaimsPrincipal user, PlayerService players, RoomService rooms) =>
            Results.Ok(rooms.View(rooms.Leave(players.Require(user.PlayerId()), code)))).RequireAuthorization();
        api.MapPost("/rooms/{code}/bots", (string code, AddBotRequest? req, ClaimsPrincipal user, PlayerService players, RoomService rooms) =>
            Results.Ok(rooms.View(rooms.AddBot(players.Require(user.PlayerId()), code, ParseDifficulty(req?.Difficulty), req?.CharacterId)))).RequireAuthorization().RequireRateLimiting("create");
        api.MapPost("/rooms/{code}/start", async (string code, ClaimsPrincipal user, PlayerService players, RoomService rooms, MatchOrchestrator orchestrator) =>
        {
            var match = await rooms.StartAsync(players.Require(user.PlayerId()), code);
            return Results.Ok(orchestrator.GetEnvelope(match.MatchId, user.PlayerId()));
        }).RequireAuthorization();

        // ---- Matchmaking, computer matches, challenges -----------------------
        api.MapPost("/matchmaking/queue", async (QueueRequest? req, HttpContext http, ClaimsPrincipal user, PlayerService players, MatchmakingService mm) =>
            Results.Ok(await mm.EnqueueAsync(players.Require(user.PlayerId()), req?.ScoreTarget ?? 5, req?.Ranked ?? false, MatchPace.FromRequest(http)))).RequireAuthorization().RequireRateLimiting("create");
        api.MapGet("/matchmaking/status", (ClaimsPrincipal user, MatchmakingService mm, PlayerService players) =>
        {
            players.Touch(user.PlayerId());
            return Results.Ok(mm.Status(user.PlayerId()));
        }).RequireAuthorization();
        api.MapDelete("/matchmaking/queue", (ClaimsPrincipal user, MatchmakingService mm) =>
        {
            mm.Leave(user.PlayerId());
            return Results.NoContent();
        }).RequireAuthorization();
        api.MapPost("/matches/computer", async (ComputerMatchRequest? req, HttpContext http, ClaimsPrincipal user, PlayerService players, MatchmakingService mm, MatchOrchestrator orchestrator) =>
        {
            var match = await mm.StartComputerMatchAsync(players.Require(user.PlayerId()), ParseDifficulty(req?.Difficulty), req?.ScoreTarget ?? 5, req?.Auction ?? true, speed: MatchPace.FromRequest(http), characterId: req?.CharacterId);
            return Results.Ok(orchestrator.GetEnvelope(match.MatchId, user.PlayerId()));
        }).RequireAuthorization().RequireRateLimiting("create");

        api.MapPost("/challenges", async (CreateChallengeRequest? req, HttpContext http, ClaimsPrincipal user, PlayerService players, ChallengeService challenges) =>
        {
            var c = await challenges.CreateAsync(players.Require(user.PlayerId()), req ?? new CreateChallengeRequest(null, null, null, null), MatchPace.FromRequest(http));
            return Results.Ok(challenges.View(c, includeToken: true));
        }).RequireAuthorization().RequireRateLimiting("create");
        api.MapGet("/challenges/incoming", (ClaimsPrincipal user, ChallengeService challenges) => Results.Ok(challenges.Incoming(user.PlayerId()))).RequireAuthorization();
        api.MapGet("/challenges/by-token/{token}", (string token, ChallengeService challenges) => Results.Ok(challenges.View(challenges.RequireByToken(token), false))).RequireAuthorization();
        api.MapGet("/challenges/{id}", (string id, ClaimsPrincipal user, ChallengeService challenges) =>
        {
            // Only its two players see a challenge by id (a link challenge is opened with its token).
            var c = challenges.Require(id);
            return ChallengeService.IsParty(c, user.PlayerId())
                ? Results.Ok(challenges.View(c, includeToken: c.ChallengerId == user.PlayerId()))
                : throw ApiException.NotFound("Challenge");
        }).RequireAuthorization();
        api.MapPost("/challenges/{id}/accept", async (string id, HttpContext http, ClaimsPrincipal user, PlayerService players, ChallengeService challenges, MatchOrchestrator orchestrator) =>
        {
            var c = challenges.Require(id);
            if (c.ChallengedId is null)
            {
                throw ApiException.NotFound("Challenge"); // a link challenge is accepted with its token, not its id
            }

            var match = await challenges.AcceptAsync(players.Require(user.PlayerId()), c, MatchPace.FromRequest(http));
            return Results.Ok(orchestrator.GetEnvelope(match.MatchId, user.PlayerId()));
        }).RequireAuthorization();
        api.MapPost("/challenges/by-token/{token}/accept", async (string token, HttpContext http, ClaimsPrincipal user, PlayerService players, ChallengeService challenges, MatchOrchestrator orchestrator) =>
        {
            var match = await challenges.AcceptAsync(players.Require(user.PlayerId()), challenges.RequireByToken(token), MatchPace.FromRequest(http));
            return Results.Ok(orchestrator.GetEnvelope(match.MatchId, user.PlayerId()));
        }).RequireAuthorization();
        api.MapPost("/challenges/{id}/decline", async (string id, ClaimsPrincipal user, PlayerService players, ChallengeService challenges) =>
        {
            await challenges.DeclineAsync(players.Require(user.PlayerId()), challenges.Require(id));
            return Results.NoContent();
        }).RequireAuthorization();

        // ---- Matches (REST mirror of the MatchHub) ---------------------------
        api.MapGet("/matches/{matchId}", (string matchId, ClaimsPrincipal user, MatchOrchestrator orchestrator) => Results.Ok(orchestrator.GetEnvelope(matchId, user.PlayerId()))).RequireAuthorization();
        api.MapGet("/matches/{matchId}/rules", (string matchId, MatchOrchestrator orchestrator) =>
        {
            var m = orchestrator.Require(matchId);
            return Results.Ok(new { ruleset = m.Ruleset, snapshot = orchestrator.GetSnapshot(matchId) });
        }).RequireAuthorization();
        api.MapPost("/matches/{matchId}/ready", (string matchId, ClaimsPrincipal user, MatchOrchestrator orchestrator) => Results.Ok(orchestrator.GetEnvelope(matchId, user.PlayerId()))).RequireAuthorization();
        api.MapPost("/rounds/{roundId}/target", async (string roundId, TargetRequest req, ClaimsPrincipal user, MatchOrchestrator orchestrator) =>
        {
            var (matchId, round) = ParseRoundId(roundId);
            return ActionResult(await orchestrator.SelectTargetAsync(matchId, user.PlayerId(), round, req.Target, req.ClientActionId));
        }).RequireAuthorization();
        api.MapPost("/rounds/{roundId}/finger", async (string roundId, FingerRequest req, ClaimsPrincipal user, MatchOrchestrator orchestrator) =>
        {
            var (matchId, round) = ParseRoundId(roundId);
            return ActionResult(await orchestrator.SelectFingerAsync(matchId, user.PlayerId(), round, req.Value, req.ClientActionId));
        }).RequireAuthorization();
        api.MapPost("/rounds/{roundId}/lock", async (string roundId, LockRequest? req, ClaimsPrincipal user, MatchOrchestrator orchestrator) =>
        {
            var (matchId, round) = ParseRoundId(roundId);
            return ActionResult(await orchestrator.LockAsync(matchId, user.PlayerId(), round, req?.ClientActionId));
        }).RequireAuthorization();
        api.MapPost("/auctions/{auctionId}/bids", async (string auctionId, BidRequest req, ClaimsPrincipal user, MatchOrchestrator orchestrator) =>
        {
            var matchId = auctionId.Split(':')[0];
            return ActionResult(await orchestrator.PlaceBidAsync(matchId, user.PlayerId(), auctionId, req.Amount, req.ClientActionId));
        }).RequireAuthorization();
        api.MapPost("/matches/{matchId}/rematch", async (string matchId, ClaimsPrincipal user, MatchOrchestrator orchestrator) =>
        {
            var r = await orchestrator.RequestRematchAsync(matchId, user.PlayerId());
            return r.Ok ? Results.Ok(new { r.NewMatchId }) : Results.Json(new { r.Code, r.Message }, statusCode: 409);
        }).RequireAuthorization();
        api.MapPost("/matches/{matchId}/leave", async (string matchId, ClaimsPrincipal user, MatchOrchestrator orchestrator) =>
        {
            await orchestrator.LeaveAsync(matchId, user.PlayerId());
            return Results.NoContent();
        }).RequireAuthorization();
        // The world around the game paused it or lets it go on (docs/vatar.md); the answer says whether this match stands still.
        api.MapPost("/matches/{matchId}/pause", async (string matchId, PauseRequest req, ClaimsPrincipal user, MatchOrchestrator orchestrator) =>
            Results.Ok(new { paused = await orchestrator.PauseAsync(matchId, user.PlayerId(), req.Paused) })).RequireAuthorization();

        // ---- Shop, leaderboards ---------------------------------------------
        api.MapGet("/shop/catalog", (ClaimsPrincipal user, PlayerService players, ShopService shop) => Results.Ok(shop.Catalog(players.Require(user.PlayerId())))).RequireAuthorization();
        api.MapPost("/shop/purchase", (PurchaseRequest req, ClaimsPrincipal user, PlayerService players, ShopService shop, EconomyService economy) =>
        {
            var p = players.Require(user.PlayerId()).RequireAccount("buy from the shop");
            var item = shop.Purchase(p, req.ItemId, ShopService.PurchaseKey(p.Id, req.ItemId, req.IdempotencyKey));
            return Results.Ok(new { item, balance = economy.GetBalance(p.Id) });
        }).RequireAuthorization();
        api.MapPost("/shop/equip", (EquipRequest req, ClaimsPrincipal user, PlayerService players, ShopService shop) =>
            Results.Ok(shop.Equip(players.Require(user.PlayerId()), req.ItemId))).RequireAuthorization();
        // Offline matches against the computer from the mobile app, replayed and rewarded when the phone is back online.
        api.MapPost("/me/offline-matches", (AfterRound1.Api.Game.OfflineSyncRequest req, ClaimsPrincipal user, PlayerService players, EconomyService economy,
            AfterRound1.Api.Game.OfflineMatchService offline) =>
        {
            var p = players.Require(user.PlayerId());
            var results = offline.Sync(p, req);
            return Results.Ok(new { results, balance = economy.GetBalance(p.Id), player = players.View(p) });
        }).RequireAuthorization().RequireRateLimiting("create");

        // Push notifications (mobile app): register this phone's Expo push token and which kinds it wants; forget it on sign-out.
        api.MapPost("/me/push-devices", (AfterRound1.Api.Social.PushDeviceRequest req, ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Social.PushService push) =>
        {
            push.Register(players.Require(user.PlayerId()), req);
            return Results.NoContent();
        }).RequireAuthorization().RequireRateLimiting("create");
        // The token comes in the X-Push-Token header (kept out of URLs, so out of proxy logs); ?token= still works for older app builds.
        api.MapDelete("/me/push-devices", (string? token, HttpRequest request, ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Social.PushService push) =>
        {
            var value = request.Headers["X-Push-Token"].ToString() is { Length: > 0 } header ? header : token;
            if (!string.IsNullOrWhiteSpace(value))
            {
                push.Unregister(players.Require(user.PlayerId()), value);
            }

            return Results.NoContent();
        }).RequireAuthorization();

        // Google Play Billing (Android app): the coin packs as Play products, and redeeming a purchase token for the coins.
        api.MapGet("/purchases/google/products", (ClaimsPrincipal user, AfterRound1.Api.Payments.IGooglePlayVerifier google) =>
            Results.Ok(new
            {
                enabled = google.Enabled,
                accountTag = AfterRound1.Api.Payments.GooglePlayBilling.AccountTag(user.PlayerId()),
                products = AfterRound1.Api.Payments.GooglePlayBilling.Products
                    .Select(p => new { productId = p.ProductId, catalogId = p.ProductId, name = p.Name, coins = p.Coins, description = $"{p.Coins:N0} Game Coins" }),
            })).RequireAuthorization();

        api.MapPost("/purchases/google", async (AfterRound1.Api.Payments.GooglePurchaseRequest req, ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Payments.GooglePlayBilling billing, HttpContext http) =>
            Results.Ok(await billing.RedeemAsync(players.Require(user.PlayerId()), req, http.RequestAborted))).RequireAuthorization().RequireRateLimiting("create");

        // The coin packs sold inside Lagos Life (their own list and prices; see VatarBilling.Products).
        api.MapGet("/vatar/products", () => Results.Ok(AfterRound1.Api.Payments.VatarBilling.Products
            .Select(p => new { productId = p.ProductId, name = p.Name, coins = p.Coins, priceNaira = p.PriceNaira }))).RequireAuthorization();

        // Lagos Life staked matches (Payments/LagosStakedMatches.cs): whether they're on for this player, and the game of ours that plays
        // a Vatar match once Vatar says it's playing (every seated player's game asks; all get the same one).
        // 0 is a friendly: Vatar allows a game's matches first and their stakes later.
        api.MapGet("/vatar/stakes", (ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Payments.LagosStakedMatches staked) =>
            Results.Ok(new { enabled = staked.EnabledFor(players.Require(user.PlayerId())), stakes = new[] { 0, 100, 500, 1_000, 5_000 }, seats = new[] { 2, 3, 4 } })).RequireAuthorization();
        api.MapPost("/vatar/matches/{vatarMatchId}/play", async (string vatarMatchId, ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Payments.LagosStakedMatches staked, HttpContext http) =>
            Results.Ok(await staked.PlayAsync(players.Require(user.PlayerId()), vatarMatchId, http.RequestAborted))).RequireAuthorization().RequireRateLimiting("create");

        // A coin pack paid through Lagos Life's pay sheet (Vatar.purchase / onPurchase / purchases() recovery): checked with Vatar, credited once.
        api.MapPost("/vatar/purchases/{purchaseId}/claim", async (string purchaseId, ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Payments.VatarBilling billing, HttpContext http) =>
            Results.Ok(await billing.ClaimAsync(players.Require(user.PlayerId()), purchaseId, http.RequestAborted))).RequireAuthorization().RequireRateLimiting("create");

        api.MapGet("/leaderboards", (string? scope, string? board, int? skip, int? take, ClaimsPrincipal user, LeaderboardService leaderboards) =>
            Results.Ok(leaderboards.Get(scope ?? "weekly", user.PlayerId(), Math.Clamp(take ?? 50, 1, 100), Math.Max(skip ?? 0, 0),
                board == AfterRound1.Api.Economy.LagosLifeEconomy.Board ? board : AfterRound1.Api.Leaderboards.LeaderboardStore.Players))).RequireAuthorization();

        // The Lagos Life weekly crown: the prize character, this week's race (top 10 and you), when it ends, the qualifying score and
        // past winners. Economy/LagosLife.cs.
        api.MapGet("/lagos/crown", (ClaimsPrincipal user, PlayerService players, LeaderboardService leaderboards, ShopService shop, InMemoryStore store,
            AfterRound1.Api.Economy.LagosCrownService crowns, AfterRound1.Api.Economy.LagosLifeEconomy lagos, ISystemClock clock) =>
        {
            var me = players.Require(user.PlayerId());
            var week = AfterRound1.Api.Leaderboards.LeaderboardPeriods.For(AfterRound1.Api.Leaderboards.LeaderboardPeriods.Weekly, clock.UtcNow);
            var crown = store.Catalog.TryGetValue(AfterRound1.Api.Economy.LagosLifeEconomy.CrownItemId, out var c) ? c : null;
            var race = leaderboards.Get("weekly", me.Id, 10, 0, AfterRound1.Api.Economy.LagosLifeEconomy.Board);
            return Results.Ok(new
            {
                week = week.Label,
                endsAt = week.End,
                minScore = lagos.Options.CrownMinWeeklyScore,
                repeatWinnerCoins = lagos.Options.CrownRepeatWinnerCoins,
                secondCoins = lagos.Options.CrownSecondCoins,
                thirdCoins = lagos.Options.CrownThirdCoins,
                prize = crown is null ? null : new
                {
                    itemId = crown.Id,
                    name = crown.Name,
                    description = crown.Description,
                    tier = crown.Tier.ToString(),
                    priceGameCoins = crown.PriceGameCoins,
                    art = AfterRound1.Api.Content.AvatarService.ArtOf(crown),
                    powers = crown.Powers.Select(p => new { kind = p.Kind.ToString(), name = AfterRound1.Rules.Powers.DisplayName(p.Kind), usesPerMatch = p.UsesPerMatch }),
                    owned = shop.Owns(me.Id, crown),
                },
                top = race.Rows,
                me = race.Me,
                winners = crowns.History().Take(8),
            });
        }).RequireAuthorization();

        // Lagos Life daily missions (three a day, Lagos midnight; Lagos Life players only, Economy/Missions.cs) and the weekly leagues
        // (groups of 30, Bronze to Crown; Economy/Leagues.cs).
        api.MapGet("/lagos/missions", (ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Economy.MissionService missions) =>
        {
            var me = players.Require(user.PlayerId());
            return me.IsVatar ? Results.Ok(missions.View(me.Id)) : Results.NotFound();
        }).RequireAuthorization();
        // Weekly leagues are for everyone with an account (web, app, Lagos Life); the coins go to Lagos Life players only.
        api.MapGet("/leagues", (ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Economy.LeagueService leagues) =>
            Results.Ok(leagues.View(players.Require(user.PlayerId()).Id))).RequireAuthorization();
        api.MapGet("/lagos/league", (ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Economy.LeagueService leagues) =>
            Results.Ok(leagues.View(players.Require(user.PlayerId()).Id))).RequireAuthorization();

        // The menu's Feedback: an idea, a bug or anything else, straight to the developer (read in the admin dashboard).
        api.MapPost("/feedback", (AfterRound1.Api.Social.FeedbackRequest req, ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Social.FeedbackService feedback, HttpContext http) =>
            Results.Ok(feedback.Send(players.Require(user.PlayerId()), req, http.Request.Headers.UserAgent.ToString()))).RequireAuthorization().RequireRateLimiting("create");

        // ---- Payments -------------------------------------------------------
        api.MapPost("/orders", async (OrderRequest req, ClaimsPrincipal user, PlayerService players, PaymentService payments, AccountSecurity security, CancellationToken ct) =>
        {
            var buyer = players.Require(user.PlayerId());
            if (buyer.IsPlaygama)
            {
                // Playgama's rules: payments inside the game go through Playgama only (Payments/Playgama.cs).
                throw new ApiException("PLAYGAMA_ONLY", "Buy coin packs from the shop in the game.", 403);
            }

            var order = await payments.CreateOrderAsync(security.RequireVerified(buyer, "buy coins"), req.ProductId, req.IdempotencyKey ?? Guid.NewGuid().ToString("N"), ct);
            return Results.Ok(payments.View(order));
        }).RequireAuthorization();
        api.MapGet("/orders", (ClaimsPrincipal user, PaymentService payments) => Results.Ok(payments.ForPlayer(user.PlayerId()))).RequireAuthorization();
        api.MapGet("/orders/{orderId}", async (string orderId, bool? refresh, ClaimsPrincipal user, PaymentService payments, CancellationToken ct) =>
        {
            var order = payments.Require(orderId);
            if (order.PlayerId != user.PlayerId())
            {
                return Results.Forbid();
            }

            if (refresh == true)
            {
                await payments.ReconcileAsync(order, force: false, ct);
            }

            return Results.Ok(payments.View(order));
        }).RequireAuthorization();

        // Return page: Bachs redirects to SuccessUrl?checkout_id=... . Refreshes from GET checkout-session (throttled) but never fulfils;
        // the order stays "processing" until the verified webhook does.
        api.MapGet("/orders/by-checkout/{checkoutId}", async (string checkoutId, ClaimsPrincipal user, PaymentService payments, CancellationToken ct) =>
        {
            var order = payments.RequireByCheckoutId(checkoutId);
            if (order.PlayerId != user.PlayerId())
            {
                return Results.Forbid();
            }

            await payments.ReconcileAsync(order, force: false, ct);
            return Results.Ok(payments.View(order));
        }).RequireAuthorization();

        // Register this URL in the Bachs developer portal: https://<api-host>/api/v1/webhooks/bachs
        api.MapPost("/webhooks/bachs", async (HttpRequest request, BachsWebhookVerifier verifier, PaymentService payments, ILoggerFactory lf) =>
        {
            const int maxBytes = 1024 * 1024;
            if (request.ContentLength > maxBytes)
            {
                return Results.Json(new { code = "WEBHOOK_TOO_LARGE" }, statusCode: 413);
            }

            LimitBody(request, maxBytes); // also without a Content-Length: the server stops reading past the limit

            // Verify against the exact bytes received, before any JSON parsing.
            using var buffer = new MemoryStream();
            await request.Body.CopyToAsync(buffer);
            if (buffer.Length > maxBytes)
            {
                return Results.Json(new { code = "WEBHOOK_TOO_LARGE" }, statusCode: 413);
            }

            var raw = buffer.ToArray();
            if (!verifier.Verify(request.Headers, raw, out var reason))
            {
                lf.CreateLogger("Bachs").LogWarning("Rejected Bachs webhook: {Reason}", reason);
                return Results.Json(new { code = "WEBHOOK_SIGNATURE_INVALID", reason }, statusCode: 401);
            }

            var outcome = payments.ProcessWebhook(System.Text.Encoding.UTF8.GetString(raw));
            return Results.Ok(outcome);
        }).AllowAnonymous().DisableAntiforgery();

        // Register this URL in the Vatar developer dashboard: https://<api-host>/api/v1/webhooks/vatar (purchase.paid credits coins even when
        // the game closed right after paying; other events are acknowledged). Vatar retries anything but a 2xx within 5 seconds.
        api.MapPost("/webhooks/vatar", async (HttpRequest request, AfterRound1.Api.Payments.VatarWebhookVerifier verifier, AfterRound1.Api.Payments.VatarBilling billing,
            ILoggerFactory lf, CancellationToken ct) =>
        {
            const int maxBytes = 256 * 1024;
            if (request.ContentLength > maxBytes)
            {
                return Results.Json(new { code = "WEBHOOK_TOO_LARGE" }, statusCode: 413);
            }

            LimitBody(request, maxBytes);
            using var buffer = new MemoryStream();
            await request.Body.CopyToAsync(buffer, ct);
            if (buffer.Length > maxBytes)
            {
                return Results.Json(new { code = "WEBHOOK_TOO_LARGE" }, statusCode: 413);
            }

            var raw = buffer.ToArray();
            if (verifier.Verify(request.Headers["X-Vatar-Signature"].ToString(), raw) is not { } mode)
            {
                lf.CreateLogger("Vatar").LogWarning("Rejected Vatar webhook {Delivery}: bad signature", request.Headers["X-Vatar-Delivery"].ToString());
                return Results.Json(new { code = "WEBHOOK_SIGNATURE_INVALID" }, statusCode: 401);
            }

            try
            {
                return Results.Ok(new { outcome = await billing.ProcessWebhookAsync(mode, System.Text.Encoding.UTF8.GetString(raw), ct) });
            }
            catch (System.Text.Json.JsonException)
            {
                return Results.Json(new { code = "WEBHOOK_BODY_INVALID" }, statusCode: 400);
            }
        }).AllowAnonymous().DisableAntiforgery();

        // Development helper: signs and delivers a webhook for an order so the full fulfilment path runs without Bachs.
        api.MapPost("/dev/bachs/simulate", async (SimulateWebhookRequest req, ClaimsPrincipal user, PaymentService payments, IOptions<BachsOptions> bachs, IHttpClientFactory http, HttpContext ctx) =>
        {
            if (!bachs.Value.IsFake || !bachs.Value.FakeAllowed)
            {
                return Results.Json(new { code = "NOT_AVAILABLE", message = "Simulation is only available with the fake Bachs client in development." }, statusCode: 404);
            }

            var order = payments.Require(req.OrderId);
            if (order.PlayerId != user.PlayerId())
            {
                return Results.Forbid();
            }

            var eventId = "evt_sim_" + Guid.NewGuid().ToString("N")[..12];
            var type = req.Type ?? "collection.succeeded";
            var chargeId = order.ChargeId ?? "ch_sim_" + Guid.NewGuid().ToString("N")[..10];
            object data = type switch
            {
                "collection.succeeded" => new { charge_id = chargeId, checkout_id = order.CheckoutId, reference = order.Id, status = "SUCCEEDED", amount = order.Amount, currency = order.Currency },
                "collection.failed" => new { charge_id = chargeId, checkout_id = order.CheckoutId, reference = order.Id, status = "FAILED", amount = order.Amount, currency = order.Currency, reason = "Simulated decline" },
                "checkout.expired" or "checkout.completed" => new { checkout_id = order.CheckoutId, reference = order.Id, status = type == "checkout.expired" ? "expired" : "completed", payment_status = type == "checkout.expired" ? null : "paid", amount = order.Amount, currency = order.Currency },
                _ when type.StartsWith("refund.", StringComparison.Ordinal) => new { refund_id = order.RefundId ?? "rfnd_sim", charge_id = chargeId, reference = order.RefundReference ?? $"refund_{order.Id}", status = type == "refund.paid" ? "paid" : type == "refund.failed" ? "failed" : "processing", requested_amount = order.Amount },
                _ => new { charge_id = chargeId, checkout_id = order.CheckoutId, reference = order.Id, amount = order.Amount, currency = order.Currency },
            };
            var body = System.Text.Json.JsonSerializer.Serialize(new { id = eventId, type, created_at = DateTimeOffset.UtcNow, organization_id = "acct_sim", data });
            var ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString();
            var client = http.CreateClient("self");
            var url = $"{ctx.Request.Scheme}://{ctx.Request.Host}/api/v1/webhooks/bachs";
            using var msg = new HttpRequestMessage(HttpMethod.Post, url) { Content = new StringContent(body, System.Text.Encoding.UTF8, "application/json") };
            msg.Headers.Add(BachsWebhookVerifier.HeaderV2, BachsWebhookVerifier.SignatureV2(ts, body, bachs.Value.WebhookSecret));
            using var resp = await client.SendAsync(msg);
            var text = await resp.Content.ReadAsStringAsync();
            return Results.Content(text, "application/json", statusCode: (int)resp.StatusCode);
        }).RequireAuthorization();

        // ---- Admin ----------------------------------------------------------
        // Admins sign in like everyone else; the group requires an access token with role=admin (GameContentEndpoints.AdminFilter).
        var admin = api.MapGroup("/admin").AddEndpointFilter(GameContentEndpoints.AdminFilter);
        admin.MapGet("/analytics/overview", (AnalyticsService analytics) => Results.Ok(analytics.Overview()));
        admin.MapGet("/matches/{matchId}/replay", (string matchId, AnalyticsService analytics) => analytics.Replay(matchId) is { } r ? Results.Ok(r) : Results.NotFound());
        admin.MapGet("/auctions", (AnalyticsService analytics) => Results.Ok(analytics.Auctions()));
        admin.MapGet("/rules", (AnalyticsService analytics) => Results.Ok(analytics.Rules()));
        admin.MapGet("/orders", (string? status, bool? flagged, int? take, PaymentService payments) => Results.Ok(payments.AdminOrders(status, flagged, take ?? 100)));
        admin.MapGet("/orders/{orderId}", (string orderId, PaymentService payments) =>
            Results.Ok(new { order = payments.AdminView(payments.Require(orderId)), webhooks = payments.WebhookLog(orderId, 100) }));
        admin.MapPost("/orders/{orderId}/reconcile", async (string orderId, HttpContext http, PaymentService payments, AfterRound1.Api.Content.ContentService content, CancellationToken ct) =>
        {
            var order = await payments.ReconcileAsync(payments.Require(orderId), force: true, ct);
            content.Audit(GameContentEndpoints.AdminActor(http)!, "order.reconcile", orderId, order.Status.ToString());
            return Results.Ok(payments.AdminView(order));
        });
        admin.MapPost("/orders/{orderId}/refund", async (string orderId, RefundOrderRequest? req, HttpContext http, PaymentService payments, AfterRound1.Api.Content.ContentService content, ILoggerFactory lf, CancellationToken ct) =>
        {
            var order = await payments.RequestRefundAsync(orderId, req?.Reason, ct);
            content.Audit(GameContentEndpoints.AdminActor(http)!, "order.refund", orderId, req?.Reason);
            lf.CreateLogger("Admin").LogWarning("Refund requested for order {OrderId}. Reason: {Reason}", orderId, req?.Reason);
            return Results.Ok(payments.AdminView(order));
        });
        admin.MapGet("/payments/webhooks", (string? orderId, int? take, PaymentService payments) => Results.Ok(payments.WebhookLog(orderId, take ?? 200)));
        admin.MapGet("/ledger", (EconomyService economy, int? take) => Results.Ok(economy.RecentLedger(take ?? 200)));
        admin.MapPut("/feature-flags", (FeatureFlagRequest req, HttpContext http, FeatureFlags flags, SettingsRepository settings, AfterRound1.Api.Content.ContentService content, ILoggerFactory lf) =>
        {
            if (string.IsNullOrWhiteSpace(req.Reason)) throw new ApiException("REASON_REQUIRED", "Flag changes need a reason for the audit log.");
            if (req.AuctionEnabled is { } a) flags.AuctionEnabled = a;
            if (req.BotsEnabled is { } b) flags.BotsEnabled = b;
            if (req.OneVsOneEnabled is { } o) flags.OneVsOneEnabled = o;
            if (req.PaymentsEnabled is { } p) flags.PaymentsEnabled = p;
            settings.SaveFlags(flags);
            lf.CreateLogger("Admin").LogWarning("Feature flags changed: {@Flags}. Reason: {Reason}", flags.Snapshot(), req.Reason);
            content.Audit(GameContentEndpoints.AdminActor(http)!, "flags.update", "feature-flags",
                $"auction={req.AuctionEnabled?.ToString() ?? "-"} bots={req.BotsEnabled?.ToString() ?? "-"} 1v1={req.OneVsOneEnabled?.ToString() ?? "-"} payments={req.PaymentsEnabled?.ToString() ?? "-"}; {req.Reason}");
            return Results.Ok(flags.Snapshot());
        });
    }

    /// <summary>Caps how much of an unauthenticated request body the server will read (webhooks are read whole before their signature is checked).</summary>
    private static void LimitBody(HttpRequest request, long maxBytes)
    {
        if (request.HttpContext.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
        {
            limit.MaxRequestBodySize = maxBytes;
        }
    }
}
