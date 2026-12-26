using System.Security.Claims;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Content;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Api.Realtime;
using AfterRound1.Rules.Bots;

namespace AfterRound1.Api.Endpoints;

public sealed record CowrieRequest(int Index, string? Page);
public sealed record PuzzleAnswerRequest(string? Answer);
public sealed record InviteRequest(string ToPlayerId, string? Kind, string? RoomCode, int? ScoreTarget, bool? Ranked, bool? UseAuction, string? Difficulty);
public sealed record PressRequest(string? DuelId, string? ClientActionId);
public sealed record FriendRequestBody(string? PlayerId);
public sealed record PowerRequest(string Power, string? TargetPlayerId, string? ClientActionId);
public sealed record PremiumUsernameRequest(string Username);
public sealed record ReservedUsernameInput(string Name, string? Class, long? PriceGameCoins, bool? ForSale);
public sealed record CoinAdjustRequest(long Amount, string Reason, string? IdempotencyKey = null);
public sealed record GameFlagsRequest(bool? PowersEnabled, bool? SlapDuelEnabled, string Reason);
public sealed record EnableRequest(bool Enabled);
public sealed record RoleRequest(string Role, string? Reason);

/// <summary>
/// Player directory and presence, invites, slap duel presses, diabolical powers, public content, premium usernames,
/// and the admin content API behind the dashboard.
/// </summary>
public static class GameContentEndpoints
{
    /// <summary>
    /// The admin behind a request: a valid access token whose role claim is <c>admin</c>, for an account that is still an admin (a
    /// demotion takes effect immediately, not when the token expires). Returns <c>@username</c>, or null.
    /// </summary>
    public static string? AdminActor(HttpContext http)
    {
        if (http.User.Identity?.IsAuthenticated != true || !http.User.IsInRole(Roles.Admin) || AuthClaims.PlayerId(http.User) is not { } id)
        {
            return null;
        }

        var store = http.RequestServices.GetRequiredService<InMemoryStore>();
        return store.Players.TryGetValue(id, out var p) && p.IsAdmin && p.EmailVerified ? $"@{p.Username ?? p.Id}" : null;
    }

    /// <summary>Endpoint filter for both admin route groups: 401 without a valid token, 403 for a token without the admin role.</summary>
    public static async ValueTask<object?> AdminFilter(EndpointFilterInvocationContext ctx, EndpointFilterDelegate next)
    {
        var http = ctx.HttpContext;
        if (http.User.Identity?.IsAuthenticated != true)
        {
            return Results.Json(new { code = "UNAUTHENTICATED", message = "Sign in with an admin account." }, statusCode: 401);
        }

        var actor = AdminActor(http);
        var bans = http.RequestServices.GetRequiredService<AfterRound1.Api.Moderation.BanService>();
        if (actor is null && http.User.IsInRole(Roles.Admin))
        {
            // The token still says admin but the account was demoted since: refused, nothing more (a former admin, not an intruder).
            return Results.Json(new { code = "ADMIN_REQUIRED", message = "This account is not an admin any more." }, statusCode: 403);
        }

        if (actor is null && (HttpMethods.IsGet(http.Request.Method) || HttpMethods.IsHead(http.Request.Method)))
        {
            // Opening an admin page (or a link to one) only reads: refused, never scored. A link someone sends must not be able to get a
            // player suspended for visiting it.
            return Results.Json(new { code = "ADMIN_REQUIRED", message = "This area is for After Round 1 admins only." }, statusCode: 403);
        }

        if (actor is null)
        {
            // A signed-in player or guest trying to change something in the admin area: points on their fraud score (a curious tap is
            // forgiven; repeated attempts bring an identity check, then a suspension). Moderation/FraudService.
            var score = http.RequestServices.GetRequiredService<AfterRound1.Api.Moderation.FraudService>()
                .Flag(AuthClaims.PlayerId(http.User), AfterRound1.Api.Moderation.FraudService.AdminProbe, "admin_probe", $"{http.Request.Method} {http.Request.Path}", http);
            return score >= AfterRound1.Api.Moderation.FraudService.SuspendAt
                ? Results.Json(new { code = AfterRound1.Api.Moderation.BanService.BannedCode, message = "This device has been banned from After Round 1." }, statusCode: 403)
                : Results.Json(new { code = "ADMIN_REQUIRED", message = "This area is for After Round 1 admins only." }, statusCode: 403);
        }

        bans.AdminSeen(AfterRound1.Api.Auth.ClientInfo.From(http));
        http.Items["admin"] = actor;
        return await next(ctx);
    }

    public static void MapGameContent(this WebApplication app)
    {
        var api = app.MapGroup("/api/v1");

        // ---- Players, presence, invites -------------------------------------------------
        // Who's around: people only (computer players are picked from "Play computer" / "Add computer"), only those online, and only a
        // handful at a time (enough to pick an opponent; nobody can list everyone). Finding someone by name is /friends/search.
        api.MapGet("/players/directory", (string? q, int? skip, int? take, ClaimsPrincipal user, PresenceService presence) =>
            Results.Ok(presence.Directory(q, "online", skip ?? 0, Math.Clamp(take ?? 20, 1, 24), user.PlayerId(), includeBots: false))).RequireAuthorization();

        // ---- The daily hidden-clue hunt (Social/PuzzleService) -------------------------------
        api.MapGet("/puzzles/today", (ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Social.PuzzleService puzzles) =>
            Results.Ok(puzzles.View(players.Require(user.PlayerId())))).RequireAuthorization();
        api.MapPost("/puzzles/cowrie", (CowrieRequest req, ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Social.PuzzleService puzzles) =>
            Results.Ok(puzzles.Find(players.Require(user.PlayerId()), req.Index, req.Page))).RequireAuthorization().RequireRateLimiting("create");
        api.MapPost("/puzzles/riddle", (PuzzleAnswerRequest req, ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Social.PuzzleService puzzles) =>
            Results.Ok(puzzles.SolveRiddle(players.Require(user.PlayerId()), req.Answer))).RequireAuthorization().RequireRateLimiting("create");
        api.MapPost("/puzzles/code", (PuzzleAnswerRequest req, ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Social.PuzzleService puzzles) =>
            Results.Ok(puzzles.SolveCode(players.Require(user.PlayerId()), req.Answer))).RequireAuthorization().RequireRateLimiting("create");

        // ---- Friends ----------------------------------------------------------------------
        api.MapGet("/friends", (ClaimsPrincipal user, AfterRound1.Api.Social.FriendService friends) => Results.Ok(friends.Overview(user.PlayerId()))).RequireAuthorization();
        api.MapGet("/friends/search", (string? q, ClaimsPrincipal user, AfterRound1.Api.Social.FriendService friends) =>
            Results.Ok(friends.Search(user.PlayerId(), q))).RequireAuthorization();
        api.MapPost("/friends/requests", async (FriendRequestBody req, ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Social.FriendService friends) =>
            Results.Ok(await friends.RequestAsync(players.Require(user.PlayerId()), req.PlayerId ?? ""))).RequireAuthorization().RequireRateLimiting("create");
        api.MapPost("/friends/requests/{id}/accept", async (string id, ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Social.FriendService friends) =>
            Results.Ok(await friends.RespondAsync(players.Require(user.PlayerId()), id, accept: true))).RequireAuthorization();
        api.MapPost("/friends/requests/{id}/decline", async (string id, ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Social.FriendService friends) =>
            Results.Ok(await friends.RespondAsync(players.Require(user.PlayerId()), id, accept: false))).RequireAuthorization();
        api.MapDelete("/friends/{playerId}", (string playerId, ClaimsPrincipal user, PlayerService players, AfterRound1.Api.Social.FriendService friends) =>
            Results.Ok(friends.Remove(players.Require(user.PlayerId()), playerId))).RequireAuthorization();

        api.MapPost("/invites", async (InviteRequest req, HttpContext http, ClaimsPrincipal user, PlayerService players, ChallengeService challenges, MatchmakingService mm,
            RoomService rooms, IGameEventPublisher publisher, MatchOrchestrator orchestrator, AfterRound1.Api.Social.PushService push) =>
        {
            var me = players.Require(user.PlayerId());
            var target = players.Require(req.ToPlayerId);
            if (target.Id == me.Id)
            {
                throw new ApiException("INVALID_TARGET", "Invite someone other than yourself.");
            }

            // Someone in a game can't be invited (to a room or a 1v1): nothing is sent until they're done.
            if (!target.IsBot && orchestrator.ActiveMatchFor(target.Id) is not null)
            {
                throw new ApiException("PLAYER_IN_GAME", $"{target.DisplayName} is in a game right now. Invite them when it's over.", 409);
            }

            if (string.Equals(req.Kind, "room", StringComparison.OrdinalIgnoreCase))
            {
                var room = rooms.RequireByCode(req.RoomCode ?? throw new ApiException("ROOM_REQUIRED", "Which room?"));
                if (!room.PlayerIds.Contains(me.Id))
                {
                    throw ApiException.Forbidden("Join the room before inviting people to it.");
                }

                if (target.IsBot)
                {
                    rooms.AddBot(me, room.Code, target.BotDifficulty ?? BotDifficulty.Sharp, target.CharacterId);
                    return Results.Ok(new { kind = "room", roomCode = room.Code, botSeated = true });
                }

                rooms.Invited(room, me, target);
                await publisher.PublishToPlayerAsync(target.Id, "RoomInvite", new { from = me.Id, fromName = me.DisplayName, fromAvatarId = me.AvatarId, roomCode = room.Code, roomName = room.Name, players = room.PlayerIds.Count });
                push.RoomInvited(me, target.Id, room.Code, room.Name);
                return Results.Ok(new { kind = "room", roomCode = room.Code, sent = true });
            }

            if (target.IsBot)
            {
                // Bots always say yes: straight into a match with that character.
                var match = await mm.StartComputerMatchAsync(me, target.BotDifficulty ?? BotDifficulty.Sharp, req.ScoreTarget ?? 5, req.UseAuction ?? true, target.Id, MatchPace.FromRequest(http));
                return Results.Ok(new { kind = "duel", matchId = match.MatchId, match = orchestrator.GetEnvelope(match.MatchId, me.Id) });
            }

            var challenge = await challenges.CreateAsync(me, new CreateChallengeRequest(target.Id, req.ScoreTarget, req.Ranked, req.UseAuction), MatchPace.FromRequest(http));
            return Results.Ok(new { kind = "duel", challenge = challenges.View(challenge, true) });
        }).RequireAuthorization().RequireRateLimiting("create");

        api.MapGet("/invites", (ClaimsPrincipal user, ChallengeService challenges, InMemoryStore store) =>
        {
            var id = user.PlayerId();
            var outgoing = store.Challenges.Values.Where(c => c.ChallengerId == id && c.ChallengedId is not null)
                .OrderByDescending(c => c.CreatedAt).Take(20).Select(c => challenges.View(c, true)).ToList();
            return Results.Ok(new { incoming = challenges.Incoming(id), outgoing });
        }).RequireAuthorization();

        // ---- Slap duel and powers --------------------------------------------------------
        api.MapPost("/matches/{matchId}/duel/press", async (string matchId, PressRequest? req, ClaimsPrincipal user, MatchOrchestrator orchestrator) =>
            Outcome(await orchestrator.PressGaugeAsync(matchId, user.PlayerId(), req?.DuelId, req?.ClientActionId))).RequireAuthorization();

        api.MapPost("/matches/{matchId}/powers", async (string matchId, PowerRequest req, ClaimsPrincipal user, MatchOrchestrator orchestrator) =>
            Outcome(await orchestrator.UsePowerAsync(matchId, user.PlayerId(), req.Power, req.TargetPlayerId, req.ClientActionId))).RequireAuthorization();

        // ---- Public content -----------------------------------------------------------------
        api.MapGet("/content/characters", (ContentService content) =>
            Results.Ok(content.Items(CatalogCategory.Character).Select(ContentService.View))).AllowAnonymous();
        api.MapGet("/content/hands", (ContentService content) =>
            Results.Ok(content.Items(CatalogCategory.HandSkin).Select(ContentService.View))).AllowAnonymous();
        api.MapGet("/content/sounds", (ContentService content) => Results.Ok(content.SoundOverrides())).AllowAnonymous();
        api.MapGet("/content/powers", () => Results.Ok(ContentService.AllPowers())).AllowAnonymous();

        // ---- Usernames ----------------------------------------------------------------------
        api.MapGet("/usernames/check", (string? username, ClaimsPrincipal user, UsernameService usernames) =>
            Results.Ok(usernames.Check(username, AuthClaims.PlayerId(user)))).AllowAnonymous();
        api.MapGet("/usernames/premium", (string? q, int? take, ClaimsPrincipal user, UsernameService usernames, InMemoryStore store) =>
            Results.Ok(store.ReservedUsernames.Values
                .Where(r => usernames.OnSaleTo(r, AuthClaims.PlayerId(user)) && r.OwnerPlayerId is null && (string.IsNullOrWhiteSpace(q) || r.Name.Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)))
                .OrderBy(r => r.Class).ThenBy(r => r.Name).Take(Math.Clamp(take ?? 60, 1, 200))
                .Select(r => new { r.Name, Class = r.Class.ToString(), r.PriceGameCoins }))).AllowAnonymous();
        api.MapPost("/usernames/premium", (PremiumUsernameRequest req, ClaimsPrincipal user, PlayerService players, UsernameService usernames, AccountSecurity security) =>
            Results.Ok(usernames.BuyPremium(security.RequireVerified(players.Require(user.PlayerId()), "buy a premium username"), req.Username))).RequireAuthorization();
        // Switch to a free username. Reserved and premium names answer with the same codes as /check.
        api.MapPut("/me/username", (PremiumUsernameRequest req, ClaimsPrincipal user, PlayerService players, UsernameService usernames) =>
        {
            var p = players.Require(user.PlayerId()).RequireAccount("pick a username");
            usernames.Claim(p, req.Username);
            return Results.Ok(usernames.Check(p.Username, p.Id));
        }).RequireAuthorization();

        // ---- Admin ----------------------------------------------------------------------------
        var admin = api.MapGroup("/admin").AddEndpointFilter(AdminFilter);
        static string Actor(HttpContext http) => http.Items["admin"] as string ?? "admin";

        admin.MapGet("/whoami", (HttpContext http, ClaimsPrincipal user, PlayerService players) =>
        {
            var p = players.Require(user.PlayerId());
            return Results.Ok(new { actor = Actor(http), role = Roles.Admin, player = players.View(p), account = ApiEndpoints.Account(p) });
        });

        admin.MapGet("/catalog", (string? category, ContentService content) =>
        {
            CatalogCategory? c = Enum.TryParse<CatalogCategory>(category, true, out var parsed) ? parsed : null;
            return Results.Ok(content.Items(c, includeDisabled: true).Select(ContentService.View));
        });
        admin.MapPost("/catalog", (CatalogItemInput input, HttpContext http, ContentService content) =>
            Results.Ok(ContentService.View(content.Upsert(input, Actor(http)))));
        admin.MapPut("/catalog/{id}", (string id, CatalogItemInput input, HttpContext http, ContentService content) =>
            Results.Ok(ContentService.View(content.Upsert(input with { Id = id }, Actor(http)))));
        admin.MapPost("/catalog/{id}/enabled", (string id, EnableRequest req, HttpContext http, ContentService content) =>
            Results.Ok(ContentService.View(content.SetEnabled(id, req.Enabled, Actor(http)))));

        admin.MapGet("/powers", () => Results.Ok(ContentService.AllPowers()));
        admin.MapGet("/sound-events", (ContentService content) =>
        {
            var active = content.SoundOverrides();
            return Results.Ok(CatalogSeed.SoundEvents.Select(e => new { e.Event, e.Label, uploadedUrl = active.GetValueOrDefault(e.Event) }));
        });

        admin.MapPost("/assets", async (HttpRequest request, HttpContext http, AssetStorage storage, ContentService content, CancellationToken ct) =>
        {
            if (!request.HasFormContentType)
            {
                throw new ApiException("MULTIPART_REQUIRED", "Upload with multipart/form-data and a \"file\" field.", 415);
            }

            var form = await request.ReadFormAsync(ct);
            var file = form.Files.GetFile("file") ?? throw new ApiException("FILE_REQUIRED", "Attach a file in the \"file\" field.");
            await using var stream = file.OpenReadStream();
            var asset = await storage.SaveAsync(stream, file.FileName, Actor(http), ct);
            content.Audit(Actor(http), "asset.upload", asset.Id, $"{asset.OriginalName} ({asset.ContentType}, {asset.Bytes} bytes)");
            return Results.Ok(new { asset.Id, asset.Url, asset.ContentType, asset.Kind, asset.Bytes, asset.OriginalName, asset.UploadedAt });
        }).DisableAntiforgery();
        admin.MapGet("/assets", (string? kind, AssetStorage storage) =>
            Results.Ok(storage.List(kind).Select(a => new { a.Id, a.Url, a.ContentType, a.Kind, a.Bytes, a.OriginalName, a.UploadedAt, a.UploadedBy })));
        admin.MapDelete("/assets/{id}", (string id, HttpContext http, InMemoryStore store, AssetStorage storage, ContentService content) =>
        {
            var asset = storage.Find(id) ?? throw ApiException.NotFound("Asset");

            var inUse = store.Catalog.Values.Where(i => i.AssetUrl == asset.Url || i.Assets.Values.Contains(asset.Url)).Select(i => i.Id).ToList();
            if (inUse.Count > 0)
            {
                throw new ApiException("ASSET_IN_USE", $"Still used by {string.Join(", ", inUse)}.", 409);
            }

            storage.Delete(id);
            content.Audit(Actor(http), "asset.delete", id, asset.OriginalName);
            return Results.NoContent();
        });

        admin.MapGet("/bots", (InMemoryStore store, PresenceService presence, ContentService content) =>
            Results.Ok(content.Items(CatalogCategory.Character, includeDisabled: true).Where(c => c.BotDifficulty is not null).Select(c =>
            {
                var botId = store.BotIdByCharacter.GetValueOrDefault(c.Id);
                var bot = botId is null ? null : store.Players.GetValueOrDefault(botId);
                return new { character = ContentService.View(c), botPlayer = bot is null ? null : presence.View(bot) };
            })));

        admin.MapGet("/usernames", (string? q, string? @class, int? take, InMemoryStore store) =>
            Results.Ok(store.ReservedUsernames.Values
                .Where(r => (string.IsNullOrWhiteSpace(q) || r.Name.Contains(q.Trim(), StringComparison.OrdinalIgnoreCase))
                            && (@class is null || string.Equals(r.Class.ToString(), @class, StringComparison.OrdinalIgnoreCase)))
                .OrderBy(r => r.Class).ThenBy(r => r.Name).Take(Math.Clamp(take ?? 300, 1, 2000))
                .Select(r => new { r.Name, Class = r.Class.ToString(), r.PriceGameCoins, r.ForSale, r.OwnerPlayerId, r.SoldAt })));
        admin.MapPost("/usernames", (ReservedUsernameInput input, HttpContext http, UsernameService usernames, ContentService content) =>
        {
            var name = UsernamePolicy.Clean(input.Name);
            UsernamePolicy.ValidateFormat(name);
            var cls = Enum.TryParse<UsernameClass>(input.Class, true, out var parsed) ? parsed : UsernameClass.Game;
            var entry = usernames.Reserve(name, cls, input.PriceGameCoins, input.ForSale, out var created);
            content.Audit(Actor(http), created ? "username.reserve" : "username.update", name, $"{cls} {entry.PriceGameCoins} forSale={entry.ForSale}");
            return Results.Ok(entry);
        });
        admin.MapDelete("/usernames/{name}", (string name, HttpContext http, UsernameService usernames, ContentService content) =>
        {
            usernames.Release(name);
            content.Audit(Actor(http), "username.release", name, null);
            return Results.NoContent();
        });

        // Players with their presence (Online / InMatch / Spectating / Offline) and last seen, from the shared in-memory presence snapshot:
        // filter by status (all, online, Online, InMatch, Spectating, Offline) and role (admin, player, guest, bot, humans), sort by status
        // (default), lastSeen, lastSeenAsc or name. The dashboard polls it every ~15 s; see PresenceService.AdminDirectory.
        // Guests stay out of the list (and the counts) unless role=guest. platform=web|mobile|both|android|ios|lagoslife keeps players who used that
        // app in the last 30 days; each row carries the apps it used (Analytics/PlatformIndex).
        admin.MapGet("/players", (string? q, string? status, string? role, string? sort, string? platform, int? skip, int? take, PresenceService presence, EconomyService economy,
            AfterRound1.Api.Analytics.PlatformIndex platforms, InMemoryStore store) =>
        {
            var apps = platforms.Current();
            var filter = string.IsNullOrWhiteSpace(platform) || platform == "all" ? null : platform;
            var dir = presence.AdminDirectory(q, status, role, sort, skip ?? 0, take ?? 100,
                filter is null ? null : p => AfterRound1.Api.Analytics.PlatformIndex.Matches(apps.GetValueOrDefault(p.Id), filter));
            var accounts = apps.Where(kv => store.Players.TryGetValue(kv.Key, out var p) && !p.IsBot && !p.IsGuest).Select(kv => kv.Value).ToList();
            return Results.Ok(new
            {
                dir.Total,
                dir.Online,
                byStatus = dir.ByStatus,
                asOf = dir.AsOf,
                guests = dir.Guests,
                // Signed-up players by the apps they used in the last 30 days.
                apps = new
                {
                    web = accounts.Count(a => a.Web),
                    mobile = accounts.Count(a => a.Mobile),
                    both = accounts.Count(a => a is { Web: true, Mobile: true }),
                    webOnly = accounts.Count(a => a is { Web: true, Mobile: false }),
                    mobileOnly = accounts.Count(a => a is { Web: false, Mobile: true }),
                    lagosLife = accounts.Count(a => a.LagosLife),
                    windowDays = AfterRound1.Api.Analytics.PlatformIndex.WindowDays,
                },
                players = dir.Rows.Select(x => new
                {
                    player = x.View,
                    balance = economy.GetBalance(x.Player.Id),
                    role = x.Player.IsBot ? "bot" : Roles.Of(x.Player),
                    email = x.Player.Email,
                    createdAt = x.Player.CreatedAt,
                    // Only while the lock is still in force.
                    lockedUntil = x.Player.LockedUntil > DateTimeOffset.UtcNow ? x.Player.LockedUntil : null,
                    // Moderation: suspended right now (null end = indefinitely).
                    suspended = x.Player.IsSuspendedAt(DateTimeOffset.UtcNow),
                    suspendedUntil = x.Player.IsSuspendedAt(DateTimeOffset.UtcNow) ? x.Player.SuspendedUntil : null,
                    platforms = apps.GetValueOrDefault(x.Player.Id)?.Platforms ?? [],
                    lastPlatform = apps.GetValueOrDefault(x.Player.Id)?.Last,
                }),
            });
        });

        // Promote or demote a player (audited). An admin can't demote themself, so there is always at least one admin.
        admin.MapPost("/players/{playerId}/role", (string playerId, RoleRequest req, HttpContext http, ClaimsPrincipal user, PlayerService players, AccountService accounts, NoticeService notices,
            TokenService tokens, ContentService content) =>
        {
            var actor = players.Require(user.PlayerId());
            var before = players.Require(playerId).Role;
            var target = accounts.SetRole(actor, playerId, req.Role?.Trim().ToLowerInvariant());
            if (before == Roles.Admin && target.Role != Roles.Admin)
            {
                // Sign the demoted account out everywhere so it picks up its new role at the next sign-in.
                tokens.RevokeAllFor(target.Id, "role_changed");
            }

            if (before != target.Role)
            {
                notices.Add(target.Id, "role", target.IsAdmin ? "You're now an After Round 1 admin" : $"Your role changed to {target.Role}",
                    target.IsAdmin ? "Open the menu to find the admin dashboard." : before == Roles.Admin ? "Sign in again to continue." : null);
            }

            content.Audit(Actor(http), target.IsAdmin ? "player.promote" : "player.demote", target.Id,
                $"@{target.Username} {before} -> {target.Role}" + (string.IsNullOrWhiteSpace(req.Reason) ? "" : $" — {req.Reason}"));
            return Results.Ok(new { player = players.View(target), role = target.Role });
        });
        // Grant (+) or deduct (-) Game Coins through the ledger, audited, with a reason. Idempotent per IdempotencyKey (a retried request
        // returns the first entry); the player gets an in-app notice. A deduction can't take a balance below zero.
        admin.MapPost("/players/{playerId}/coins", (string playerId, CoinAdjustRequest req, HttpContext http, PlayerService players, EconomyService economy, ContentService content,
            NoticeService notices, Db db) =>
        {
            var target = players.Require(playerId);
            if (req.Amount == 0 || Math.Abs(req.Amount) > 1_000_000 || string.IsNullOrWhiteSpace(req.Reason))
            {
                throw new ApiException("INVALID_ADJUSTMENT", "Give a non-zero amount up to 1,000,000 and a reason.");
            }

            var key = $"admin:{(string.IsNullOrWhiteSpace(req.IdempotencyKey) ? Guid.NewGuid().ToString("N") : req.IdempotencyKey.Trim())}";
            if (economy.FindByIdempotencyKey(key) is { } done)
            {
                return done.PlayerId == playerId ? Results.Ok(done) : throw new ApiException("IDEMPOTENCY_KEY_REUSED", "That idempotency key was used for a different request.", 409);
            }

            var entry = db.Tx(_ =>
            {
                var e = economy.Post(playerId, Currency.GameCoins, req.Amount, "admin_adjustment", "admin", Actor(http), key, Actor(http));
                content.Audit(Actor(http), "coins.adjust", playerId, $"{req.Amount:+#;-#} — {req.Reason}");
                if (!target.IsBot)
                {
                    notices.Add(playerId, req.Amount > 0 ? "coins_granted" : "coins_removed",
                        req.Amount > 0 ? $"You received {req.Amount:N0} Game Coins!" : $"{-req.Amount:N0} Game Coins were removed from your wallet", null, null, req.Amount);
                }

                return e;
            });
            return Results.Ok(entry);
        });

        admin.MapGet("/live", (MatchOrchestrator orchestrator) =>
            Results.Ok(orchestrator.All().Where(m => m.IsActive).OrderByDescending(m => m.CreatedAt).Take(100).Select(m => new
            {
                m.MatchId,
                Mode = m.Ruleset.Mode.ToString(),
                Phase = m.Phase.ToString(),
                m.RoundIndex,
                m.CreatedAt,
                Players = m.Players.Select(p => new { p.PlayerId, p.DisplayName, p.IsBot, p.Active, p.Escaped }),
            })));

        admin.MapPut("/game-flags", (GameFlagsRequest req, HttpContext http, FeatureFlags flags, SettingsRepository settings, ContentService content) =>
        {
            if (req.PowersEnabled is { } p) flags.PowersEnabled = p;
            if (req.SlapDuelEnabled is { } s) flags.SlapDuelEnabled = s;
            settings.SaveFlags(flags);
            content.Audit(Actor(http), "flags.update", "game", $"{System.Text.Json.JsonSerializer.Serialize(flags.Snapshot())} — {req.Reason}");
            return Results.Ok(flags.Snapshot());
        });
        admin.MapGet("/flags", (FeatureFlags flags) => Results.Ok(flags.Snapshot()));
        admin.MapGet("/audit", (int? take, ContentService content) => Results.Ok(content.AuditLog(take ?? 200)));
    }

    private static IResult Outcome(ActionOutcome outcome) => outcome.Ok ? Results.Ok(outcome) : Results.Json(outcome, statusCode: 409);
}
