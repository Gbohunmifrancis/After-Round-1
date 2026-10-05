using System.Security.Claims;
using AfterRound1.Api.Analytics;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;

namespace AfterRound1.Api.Endpoints;

public sealed record ItemGiftRequest(string ItemId, string? Reason, string? IdempotencyKey);
public sealed record ItemTakeBackRequest(string? Reason, string? IdempotencyKey);
public sealed record NoticeAckRequest(List<string>? Ids);

/// <summary>
/// Analytics report, item gifts and take-backs, a player's inventory for the admin, and the player's in-app notices.
/// Admin routes need an access token with role=admin (<see cref="GameContentEndpoints.AdminFilter"/>); every change is audited.
/// </summary>
public static class AdminOpsEndpoints
{
    public static void MapAdminOps(this WebApplication app)
    {
        var api = app.MapGroup("/api/v1");

        // ---- The player's notices ("You received …"), shown the next time they open the app.
        api.MapGet("/me/notices", (ClaimsPrincipal user, NoticeService notices) => Results.Ok(notices.Pending(user.PlayerId()))).RequireAuthorization();
        api.MapPost("/me/notices/ack", (NoticeAckRequest? req, ClaimsPrincipal user, NoticeService notices) =>
            Results.Ok(new { acknowledged = notices.Ack(user.PlayerId(), req?.Ids) })).RequireAuthorization();

        var admin = api.MapGroup("/admin").AddEndpointFilter(GameContentEndpoints.AdminFilter);
        static string Actor(HttpContext http) => http.Items["admin"] as string ?? "admin";

        // ---- Analytics (docs/analytics.md). Dates are calendar days (yyyy-MM-dd) in Calendar:TimeZone; default the last 30 days.
        admin.MapGet("/analytics/report", (string? from, string? to, bool? admins, bool? fresh, AnalyticsReportService reports) =>
            Results.Ok(reports.Report(ParseDay(from, "from"), ParseDay(to, "to"), admins ?? false, fresh ?? false)));

        // ---- One player for the admin: profile, wallet, inventory and item history.
        admin.MapGet("/players/{playerId}", (string playerId, PlayerService players, PresenceService presence, EconomyService economy, ItemGrantService grants) =>
        {
            var p = players.Require(playerId);
            return Results.Ok(new
            {
                player = presence.View(p),
                balance = economy.GetBalance(p.Id),
                role = p.IsBot ? "bot" : Domain.Roles.Of(p),
                email = p.Email,
                createdAt = p.CreatedAt,
                lastLoginAt = p.LastLoginAt,
                dailyStreak = p.DailyStreak,
                lastDailyClaim = p.LastDailyClaim,
                equipped = new { handSkin = p.EquippedHandSkin, outfit = p.EquippedOutfit, roomTheme = p.EquippedRoomTheme, chantPack = p.EquippedChantPack, character = p.EquippedCharacter },
                inventory = p.IsBot ? Array.Empty<OwnedItemView>() : grants.Inventory(p),
                itemHistory = grants.History(p.Id),
            });
        });
        admin.MapGet("/players/{playerId}/inventory", (string playerId, PlayerService players, ItemGrantService grants) => Results.Ok(grants.Inventory(players.Require(playerId))));

        // ---- Gift and take back (reason required; idempotent per key; the player is told in the app).
        admin.MapPost("/players/{playerId}/items", (string playerId, ItemGiftRequest req, HttpContext http, PlayerService players, ItemGrantService grants) =>
            Results.Ok(grants.Gift(players.Require(playerId), req.ItemId, req.Reason, Actor(http), req.IdempotencyKey)));
        admin.MapPost("/players/{playerId}/items/{itemId}/take-back", (string playerId, string itemId, ItemTakeBackRequest req, HttpContext http, PlayerService players, ItemGrantService grants) =>
            Results.Ok(grants.TakeBack(players.Require(playerId), itemId, req.Reason, Actor(http), req.IdempotencyKey)));
    }

    private static DateOnly? ParseDay(string? value, string name) =>
        string.IsNullOrWhiteSpace(value) ? null
        : DateOnly.TryParseExact(value.Trim(), "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var d) ? d
        : throw new ApiException("INVALID_DATE", $"{name} must look like 2026-10-05.");
}
