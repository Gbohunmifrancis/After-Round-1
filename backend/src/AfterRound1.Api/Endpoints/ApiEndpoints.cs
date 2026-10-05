using System.Security.Claims;
using AfterRound1.Api.Admin;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Payments;
using AfterRound1.Rules.Bots;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Endpoints;

public sealed record GuestRequest(string? DisplayName, string? AvatarId);
public sealed record UpdateProfileRequest(string? DisplayName, string? AvatarId, string? City, string? Tagline);
public sealed record QueueRequest(int? ScoreTarget, bool? Ranked);
public sealed record ComputerMatchRequest(string? Difficulty, int? ScoreTarget, bool? Auction);
public sealed record AddBotRequest(string? Difficulty, string? CharacterId = null);
public sealed record TargetRequest(int Target, string? ClientActionId);
public sealed record FingerRequest(int Value, string? ClientActionId);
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
    public static string PlayerId(this ClaimsPrincipal user) => user.FindFirstValue(ClaimTypes.NameIdentifier) ?? throw new ApiException("UNAUTHENTICATED", "Sign in first.", 401);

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
        outcome.Ok ? Results.Ok(outcome) : Results.Json(outcome, statusCode: outcome.Code == Rules.RuleErrorCodes.InsufficientCredits ? 402 : 409);

    public static void MapApi(this WebApplication app)
    {
        var api = app.MapGroup("/api/v1");

        // ---- Auth & profile -------------------------------------------------
        api.MapPost("/auth/guest", (GuestRequest? req, PlayerService players, TokenService tokens, EconomyService economy) =>
        {
            var player = players.CreateGuest(req?.DisplayName, req?.AvatarId);
            return Results.Ok(new { token = tokens.Issue(player), player = players.View(player), balance = economy.GetBalance(player.Id) });
        }).AllowAnonymous();

        api.MapPost("/auth/register", (RegisterRequest req, ClaimsPrincipal user, AccountService accounts, PlayerService players, TokenService tokens, EconomyService economy) =>
        {
            var currentId = user.Identity?.IsAuthenticated == true ? user.PlayerId() : null;
            var player = accounts.Register(req, currentId);
            return Results.Ok(new { token = tokens.Issue(player), player = players.View(player), balance = economy.GetBalance(player.Id) });
        }).AllowAnonymous().RequireRateLimiting("auth");

        api.MapPost("/auth/login", (LoginRequest req, AccountService accounts, PlayerService players, TokenService tokens, EconomyService economy) =>
        {
            var player = accounts.Login(req);
            return Results.Ok(new { token = tokens.Issue(player), player = players.View(player), balance = economy.GetBalance(player.Id) });
        }).AllowAnonymous().RequireRateLimiting("auth");

        api.MapGet("/auth/username-available", (string? username, AccountService accounts) =>
            Results.Ok(new { username = AccountService.NormalizeUsername(username), available = accounts.IsAvailable(username) })).AllowAnonymous();

        api.MapGet("/rewards/daily", (ClaimsPrincipal user, PlayerService players, DailyRewardService daily) =>
            Results.Ok(daily.Status(players.Require(user.PlayerId())))).RequireAuthorization();
        api.MapPost("/rewards/daily/claim", (ClaimsPrincipal user, PlayerService players, DailyRewardService daily) =>
            Results.Ok(daily.Claim(players.Require(user.PlayerId())))).RequireAuthorization();

        api.MapGet("/me", (ClaimsPrincipal user, PlayerService players, EconomyService economy) =>
        {
            var p = players.Require(user.PlayerId());
            players.Touch(p.Id);
            return Results.Ok(new { player = players.View(p), balance = economy.GetBalance(p.Id) });
        }).RequireAuthorization();

        api.MapPut("/me", (UpdateProfileRequest req, ClaimsPrincipal user, PlayerService players) =>
        {
            var p = players.Require(user.PlayerId());
            if (!string.IsNullOrWhiteSpace(req.DisplayName)) p.DisplayName = req.DisplayName.Trim()[..Math.Min(24, req.DisplayName.Trim().Length)];
            if (!string.IsNullOrWhiteSpace(req.AvatarId)) p.AvatarId = req.AvatarId;
            if (req.City is not null) p.City = req.City;
            if (req.Tagline is not null) p.Tagline = req.Tagline[..Math.Min(60, req.Tagline.Length)];
            return Results.Ok(players.View(p));
        }).RequireAuthorization();

        api.MapGet("/players/online", (ClaimsPrincipal user, PlayerService players) => Results.Ok(players.Online(user.PlayerId()))).RequireAuthorization();
        api.MapGet("/players/{playerId}", (string playerId, PlayerService players) => Results.Ok(players.View(players.Require(playerId)))).RequireAuthorization();
        api.MapGet("/players/{playerId}/balances", (string playerId, ClaimsPrincipal user, EconomyService economy) =>
            playerId != user.PlayerId() ? Results.Forbid() : Results.Ok(economy.GetBalance(playerId))).RequireAuthorization();
        api.MapGet("/me/ledger", (ClaimsPrincipal user, EconomyService economy) => Results.Ok(economy.GetLedger(user.PlayerId()))).RequireAuthorization();

        // ---- Rooms ----------------------------------------------------------
        api.MapGet("/rooms", (RoomService rooms) => Results.Ok(rooms.PublicRooms())).RequireAuthorization();
        api.MapPost("/rooms", (CreateRoomRequest? req, ClaimsPrincipal user, PlayerService players, RoomService rooms) =>
            Results.Ok(rooms.View(rooms.Create(players.Require(user.PlayerId()), req ?? new CreateRoomRequest(null, null, null, null, null, null, null, null))))).RequireAuthorization();
        api.MapGet("/rooms/{code}", (string code, RoomService rooms) => Results.Ok(rooms.View(rooms.RequireByCode(code)))).RequireAuthorization();
        api.MapPost("/rooms/{code}/join", (string code, ClaimsPrincipal user, PlayerService players, RoomService rooms) =>
            Results.Ok(rooms.View(rooms.Join(players.Require(user.PlayerId()), code)))).RequireAuthorization();
        api.MapPost("/rooms/{code}/leave", (string code, ClaimsPrincipal user, PlayerService players, RoomService rooms) =>
            Results.Ok(rooms.View(rooms.Leave(players.Require(user.PlayerId()), code)))).RequireAuthorization();
        api.MapPost("/rooms/{code}/bots", (string code, AddBotRequest? req, ClaimsPrincipal user, PlayerService players, RoomService rooms) =>
            Results.Ok(rooms.View(rooms.AddBot(players.Require(user.PlayerId()), code, ParseDifficulty(req?.Difficulty), req?.CharacterId)))).RequireAuthorization();
        api.MapPost("/rooms/{code}/start", async (string code, ClaimsPrincipal user, PlayerService players, RoomService rooms, MatchOrchestrator orchestrator) =>
        {
            var match = await rooms.StartAsync(players.Require(user.PlayerId()), code);
            return Results.Ok(orchestrator.GetEnvelope(match.MatchId, user.PlayerId()));
        }).RequireAuthorization();

        // ---- Matchmaking, computer matches, challenges -----------------------
        api.MapPost("/matchmaking/queue", async (QueueRequest? req, ClaimsPrincipal user, PlayerService players, MatchmakingService mm) =>
            Results.Ok(await mm.EnqueueAsync(players.Require(user.PlayerId()), req?.ScoreTarget ?? 5, req?.Ranked ?? false))).RequireAuthorization();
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
        api.MapPost("/matches/computer", async (ComputerMatchRequest? req, ClaimsPrincipal user, PlayerService players, MatchmakingService mm, MatchOrchestrator orchestrator) =>
        {
            var match = await mm.StartComputerMatchAsync(players.Require(user.PlayerId()), ParseDifficulty(req?.Difficulty), req?.ScoreTarget ?? 5, req?.Auction ?? true);
            return Results.Ok(orchestrator.GetEnvelope(match.MatchId, user.PlayerId()));
        }).RequireAuthorization();

        api.MapPost("/challenges", async (CreateChallengeRequest? req, ClaimsPrincipal user, PlayerService players, ChallengeService challenges) =>
        {
            var c = await challenges.CreateAsync(players.Require(user.PlayerId()), req ?? new CreateChallengeRequest(null, null, null, null));
            return Results.Ok(challenges.View(c, includeToken: true));
        }).RequireAuthorization();
        api.MapGet("/challenges/incoming", (ClaimsPrincipal user, ChallengeService challenges) => Results.Ok(challenges.Incoming(user.PlayerId()))).RequireAuthorization();
        api.MapGet("/challenges/by-token/{token}", (string token, ChallengeService challenges) => Results.Ok(challenges.View(challenges.RequireByToken(token), false))).RequireAuthorization();
        api.MapGet("/challenges/{id}", (string id, ClaimsPrincipal user, ChallengeService challenges) =>
        {
            var c = challenges.Require(id);
            return Results.Ok(challenges.View(c, includeToken: c.ChallengerId == user.PlayerId()));
        }).RequireAuthorization();
        api.MapPost("/challenges/{id}/accept", async (string id, ClaimsPrincipal user, PlayerService players, ChallengeService challenges, MatchOrchestrator orchestrator) =>
        {
            var match = await challenges.AcceptAsync(players.Require(user.PlayerId()), challenges.Require(id));
            return Results.Ok(orchestrator.GetEnvelope(match.MatchId, user.PlayerId()));
        }).RequireAuthorization();
        api.MapPost("/challenges/by-token/{token}/accept", async (string token, ClaimsPrincipal user, PlayerService players, ChallengeService challenges, MatchOrchestrator orchestrator) =>
        {
            var match = await challenges.AcceptAsync(players.Require(user.PlayerId()), challenges.RequireByToken(token));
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

        // ---- Shop, leaderboards ---------------------------------------------
        api.MapGet("/shop/catalog", (ClaimsPrincipal user, PlayerService players, ShopService shop) => Results.Ok(shop.Catalog(players.Require(user.PlayerId())))).RequireAuthorization();
        api.MapPost("/shop/purchase", (PurchaseRequest req, ClaimsPrincipal user, PlayerService players, ShopService shop, EconomyService economy) =>
        {
            var p = players.Require(user.PlayerId());
            var item = shop.Purchase(p, req.ItemId, req.IdempotencyKey ?? $"shop:{p.Id}:{req.ItemId}");
            return Results.Ok(new { item, balance = economy.GetBalance(p.Id) });
        }).RequireAuthorization();
        api.MapPost("/shop/equip", (EquipRequest req, ClaimsPrincipal user, PlayerService players, ShopService shop) =>
            Results.Ok(shop.Equip(players.Require(user.PlayerId()), req.ItemId))).RequireAuthorization();
        api.MapGet("/leaderboards", (string? scope, ClaimsPrincipal user, LeaderboardService leaderboards) =>
            Results.Ok(leaderboards.Get(scope ?? "weekly", user.PlayerId()))).RequireAuthorization();

        // ---- Payments -------------------------------------------------------
        api.MapPost("/orders", async (OrderRequest req, ClaimsPrincipal user, PlayerService players, PaymentService payments, CancellationToken ct) =>
        {
            var order = await payments.CreateOrderAsync(players.Require(user.PlayerId()), req.ProductId, req.IdempotencyKey ?? Guid.NewGuid().ToString("N"), ct);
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
        }).AllowAnonymous();

        // Development helper: signs and delivers a webhook for an order so the full fulfilment path runs without Bachs.
        api.MapPost("/dev/bachs/simulate", async (SimulateWebhookRequest req, ClaimsPrincipal user, PaymentService payments, IOptions<BachsOptions> bachs, IHttpClientFactory http, HttpContext ctx) =>
        {
            if (!bachs.Value.IsFake)
            {
                return Results.Json(new { code = "NOT_AVAILABLE", message = "Simulation is only available with the fake Bachs client." }, statusCode: 403);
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
        var admin = api.MapGroup("/admin").AddEndpointFilter(async (ctx, next) =>
        {
            // Same sign-in as the admin dashboard: the X-Admin-Key header, or a player account listed in Admin:AdminUsernames.
            if (GameContentEndpoints.AdminActor(ctx.HttpContext) is null)
            {
                return Results.Json(new { code = "ADMIN_KEY_REQUIRED", message = "Provide a valid X-Admin-Key header or sign in with an admin account." }, statusCode: 401);
            }

            return await next(ctx);
        });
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
        admin.MapGet("/ledger", (InMemoryStore store, int? take) => Results.Ok(store.Ledger.Reverse().Take(take ?? 200)));
        admin.MapPut("/feature-flags", (FeatureFlagRequest req, HttpContext http, FeatureFlags flags, AfterRound1.Api.Content.ContentService content, ILoggerFactory lf) =>
        {
            if (string.IsNullOrWhiteSpace(req.Reason)) throw new ApiException("REASON_REQUIRED", "Flag changes need a reason for the audit log.");
            if (req.AuctionEnabled is { } a) flags.AuctionEnabled = a;
            if (req.BotsEnabled is { } b) flags.BotsEnabled = b;
            if (req.OneVsOneEnabled is { } o) flags.OneVsOneEnabled = o;
            if (req.PaymentsEnabled is { } p) flags.PaymentsEnabled = p;
            lf.CreateLogger("Admin").LogWarning("Feature flags changed: {@Flags}. Reason: {Reason}", flags.Snapshot(), req.Reason);
            content.Audit(GameContentEndpoints.AdminActor(http)!, "flags.update", "feature-flags",
                $"auction={req.AuctionEnabled?.ToString() ?? "-"} bots={req.BotsEnabled?.ToString() ?? "-"} 1v1={req.OneVsOneEnabled?.ToString() ?? "-"} payments={req.PaymentsEnabled?.ToString() ?? "-"}; {req.Reason}");
            return Results.Ok(flags.Snapshot());
        });
    }
}
