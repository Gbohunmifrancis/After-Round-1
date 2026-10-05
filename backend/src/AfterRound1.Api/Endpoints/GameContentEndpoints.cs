using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using AfterRound1.Api.Content;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Realtime;
using AfterRound1.Rules.Bots;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Endpoints;

public sealed record InviteRequest(string ToPlayerId, string? Kind, string? RoomCode, int? ScoreTarget, bool? Ranked, bool? UseAuction, string? Difficulty);
public sealed record PressRequest(string? DuelId, string? ClientActionId);
public sealed record PowerRequest(string Power, string? TargetPlayerId, string? ClientActionId);
public sealed record PremiumUsernameRequest(string Username);
public sealed record ReservedUsernameInput(string Name, string? Class, long? PriceGameCoins, bool? ForSale);
public sealed record CoinAdjustRequest(long Amount, string Reason);
public sealed record GameFlagsRequest(bool? PowersEnabled, bool? SlapDuelEnabled, string Reason);
public sealed record EnableRequest(bool Enabled);

/// <summary>
/// Player directory and presence, invites, slap duel presses, diabolical powers, public content, premium usernames,
/// and the admin content API behind the dashboard.
/// </summary>
public static class GameContentEndpoints
{
    /// <summary>Admin = a valid X-Admin-Key header, or a signed-in player whose username is in Admin:AdminUsernames.</summary>
    public static string? AdminActor(HttpContext http)
    {
        var options = http.RequestServices.GetRequiredService<IOptions<AdminOptions>>().Value;
        if (http.Request.Headers.TryGetValue("X-Admin-Key", out var key) && !string.IsNullOrEmpty(options.ApiKey)
            && CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(key.ToString()), Encoding.UTF8.GetBytes(options.ApiKey)))
        {
            return http.Request.Headers.TryGetValue("X-Admin-Name", out var name) && !string.IsNullOrWhiteSpace(name) ? $"key:{name.ToString()[..Math.Min(32, name.ToString().Length)]}" : "admin-key";
        }

        var id = http.User.FindFirstValue(ClaimTypes.NameIdentifier);
        var store = http.RequestServices.GetRequiredService<InMemoryStore>();
        if (id is not null && store.Players.TryGetValue(id, out var p) && p.Username is { } u
            && options.AdminUsernames.Any(a => string.Equals(a.Trim(), u, StringComparison.OrdinalIgnoreCase)))
        {
            return $"@{u}";
        }

        return null;
    }

    public static void MapGameContent(this WebApplication app)
    {
        var api = app.MapGroup("/api/v1");

        // ---- Players, presence, invites -------------------------------------------------
        api.MapGet("/players/directory", (string? q, string? status, int? skip, int? take, ClaimsPrincipal user, PresenceService presence) =>
            Results.Ok(presence.Directory(q, status, skip ?? 0, take ?? 50, user.PlayerId()))).RequireAuthorization();

        api.MapPost("/invites", async (InviteRequest req, ClaimsPrincipal user, PlayerService players, ChallengeService challenges, MatchmakingService mm,
            RoomService rooms, IGameEventPublisher publisher, MatchOrchestrator orchestrator) =>
        {
            var me = players.Require(user.PlayerId());
            var target = players.Require(req.ToPlayerId);
            if (target.Id == me.Id)
            {
                throw new ApiException("INVALID_TARGET", "Invite someone other than yourself.");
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

                await publisher.PublishToPlayerAsync(target.Id, "RoomInvite", new { from = me.Id, fromName = me.DisplayName, roomCode = room.Code, roomName = room.Name });
                return Results.Ok(new { kind = "room", roomCode = room.Code, sent = true });
            }

            if (target.IsBot)
            {
                // Bots always say yes: straight into a match with that character.
                var match = await mm.StartComputerMatchAsync(me, target.BotDifficulty ?? BotDifficulty.Sharp, req.ScoreTarget ?? 5, req.UseAuction ?? true, target.Id);
                return Results.Ok(new { kind = "duel", matchId = match.MatchId, match = orchestrator.GetEnvelope(match.MatchId, me.Id) });
            }

            var challenge = await challenges.CreateAsync(me, new CreateChallengeRequest(target.Id, req.ScoreTarget, req.Ranked, req.UseAuction));
            return Results.Ok(new { kind = "duel", challenge = challenges.View(challenge, true) });
        }).RequireAuthorization();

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
            Results.Ok(content.Items(CatalogCategory.Character).Select(ContentService.View)));
        api.MapGet("/content/hands", (ContentService content) =>
            Results.Ok(content.Items(CatalogCategory.HandSkin).Select(ContentService.View)));
        api.MapGet("/content/sounds", (ContentService content) => Results.Ok(content.SoundOverrides()));
        api.MapGet("/content/powers", () => Results.Ok(ContentService.AllPowers()));

        // ---- Usernames ----------------------------------------------------------------------
        api.MapGet("/usernames/check", (string? username, ClaimsPrincipal user, UsernameService usernames) =>
            Results.Ok(usernames.Check(username, user.FindFirstValue(ClaimTypes.NameIdentifier))));
        api.MapGet("/usernames/premium", (string? q, int? take, InMemoryStore store) =>
            Results.Ok(store.ReservedUsernames.Values
                .Where(r => r.Class != UsernameClass.System && r.ForSale && r.OwnerPlayerId is null && (string.IsNullOrWhiteSpace(q) || r.Name.Contains(q.Trim(), StringComparison.OrdinalIgnoreCase)))
                .OrderBy(r => r.Class).ThenBy(r => r.Name).Take(Math.Clamp(take ?? 60, 1, 200))
                .Select(r => new { r.Name, Class = r.Class.ToString(), r.PriceGameCoins })));
        api.MapPost("/usernames/premium", (PremiumUsernameRequest req, ClaimsPrincipal user, PlayerService players, UsernameService usernames) =>
            Results.Ok(usernames.BuyPremium(players.Require(user.PlayerId()), req.Username))).RequireAuthorization();
        // Switch to a free username (registered players). Reserved and premium names answer with the same codes as /check.
        api.MapPut("/me/username", (PremiumUsernameRequest req, ClaimsPrincipal user, PlayerService players, UsernameService usernames) =>
        {
            var p = players.Require(user.PlayerId());
            if (p.IsGuest)
            {
                throw new ApiException("ACCOUNT_REQUIRED", "Create an account first.", 403);
            }

            usernames.Claim(p, req.Username);
            return Results.Ok(usernames.Check(p.Username, p.Id));
        }).RequireAuthorization();

        // ---- Admin ----------------------------------------------------------------------------
        var admin = api.MapGroup("/admin").AddEndpointFilter(async (ctx, next) =>
        {
            var actor = AdminActor(ctx.HttpContext);
            if (actor is null)
            {
                return Results.Json(new { code = "ADMIN_REQUIRED", message = "Sign in with an admin account or provide a valid X-Admin-Key header." }, statusCode: 401);
            }

            ctx.HttpContext.Items["admin"] = actor;
            return await next(ctx);
        });
        static string Actor(HttpContext http) => http.Items["admin"] as string ?? "admin";

        admin.MapGet("/whoami", (HttpContext http) => Results.Ok(new { actor = Actor(http) }));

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
        admin.MapGet("/assets", (string? kind, InMemoryStore store) =>
            Results.Ok(store.Assets.Values.Where(a => kind is null || a.Kind == kind).OrderByDescending(a => a.UploadedAt)
                .Select(a => new { a.Id, a.Url, a.ContentType, a.Kind, a.Bytes, a.OriginalName, a.UploadedAt, a.UploadedBy })));
        admin.MapDelete("/assets/{id}", (string id, HttpContext http, InMemoryStore store, AssetStorage storage, ContentService content) =>
        {
            if (!store.Assets.TryGetValue(id, out var asset))
            {
                throw ApiException.NotFound("Asset");
            }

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
        admin.MapPost("/usernames", (ReservedUsernameInput input, HttpContext http, InMemoryStore store, ContentService content) =>
        {
            var name = UsernamePolicy.Clean(input.Name);
            UsernamePolicy.ValidateFormat(name);
            var cls = Enum.TryParse<UsernameClass>(input.Class, true, out var parsed) ? parsed : UsernameClass.Game;
            var key = UsernamePolicy.Normalize(name);
            var existing = store.ReservedUsernames.GetValueOrDefault(key);
            var price = input.PriceGameCoins ?? existing?.PriceGameCoins ?? (cls == UsernameClass.Celebrity ? UsernamePolicy.CelebrityPrice : UsernamePolicy.GamePrice);
            var entry = new ReservedUsername(name, cls, cls == UsernameClass.System ? 0 : Math.Max(0, price), cls != UsernameClass.System && (input.ForSale ?? existing?.ForSale ?? true),
                existing?.OwnerPlayerId, existing?.SoldAt);
            store.ReservedUsernames[key] = entry;
            content.Audit(Actor(http), existing is null ? "username.reserve" : "username.update", name, $"{cls} {entry.PriceGameCoins} forSale={entry.ForSale}");
            return Results.Ok(entry);
        });
        admin.MapDelete("/usernames/{name}", (string name, HttpContext http, InMemoryStore store, ContentService content) =>
        {
            var key = UsernamePolicy.Normalize(name);
            if (store.ReservedUsernames.TryGetValue(key, out var r) && r.OwnerPlayerId is not null)
            {
                throw new ApiException("USERNAME_OWNED", "Someone bought this name; it can't be released.", 409);
            }

            store.ReservedUsernames.TryRemove(key, out _);
            content.Audit(Actor(http), "username.release", name, null);
            return Results.NoContent();
        });

        admin.MapGet("/players", (string? q, string? status, int? skip, int? take, PresenceService presence, EconomyService economy) =>
        {
            var dir = presence.Directory(q, status, skip ?? 0, take ?? 100, null);
            return Results.Ok(new
            {
                dir.Total,
                dir.Online,
                players = dir.Players.Select(p => new { player = p, balance = economy.GetBalance(p.PlayerId) }),
            });
        });
        admin.MapPost("/players/{playerId}/coins", (string playerId, CoinAdjustRequest req, HttpContext http, PlayerService players, EconomyService economy, ContentService content) =>
        {
            players.Require(playerId);
            if (req.Amount == 0 || Math.Abs(req.Amount) > 1_000_000 || string.IsNullOrWhiteSpace(req.Reason))
            {
                throw new ApiException("INVALID_ADJUSTMENT", "Give a non-zero amount up to 1,000,000 and a reason.");
            }

            var entry = economy.Post(playerId, Currency.GameCoins, req.Amount, "admin_adjustment", "admin", Actor(http), $"admin:{Guid.NewGuid():N}", Actor(http));
            content.Audit(Actor(http), "coins.adjust", playerId, $"{req.Amount:+#;-#} — {req.Reason}");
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

        admin.MapPut("/game-flags", (GameFlagsRequest req, HttpContext http, FeatureFlags flags, ContentService content) =>
        {
            if (req.PowersEnabled is { } p) flags.PowersEnabled = p;
            if (req.SlapDuelEnabled is { } s) flags.SlapDuelEnabled = s;
            content.Audit(Actor(http), "flags.update", "game", $"{System.Text.Json.JsonSerializer.Serialize(flags.Snapshot())} — {req.Reason}");
            return Results.Ok(flags.Snapshot());
        });
        admin.MapGet("/flags", (FeatureFlags flags) => Results.Ok(flags.Snapshot()));
        admin.MapGet("/audit", (int? take, InMemoryStore store) => Results.Ok(store.AdminAudit.Reverse().Take(Math.Clamp(take ?? 200, 1, 2000))));
    }

    private static IResult Outcome(ActionOutcome outcome) => outcome.Ok ? Results.Ok(outcome) : Results.Json(outcome, statusCode: 409);
}
