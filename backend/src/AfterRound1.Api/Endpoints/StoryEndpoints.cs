using System.Security.Claims;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Game;
using AfterRound1.Api.Story;

namespace AfterRound1.Api.Endpoints;

public sealed record ChooseClanRequest(string? ClanId);

public sealed record ScenesSeenRequest(IReadOnlyList<string>? Keys);
public sealed record WhisperRequest(bool? On, string? ClientActionId);
public sealed record StoryResetRequest(string? Reason);

/// <summary>Story Mode routes (docs/story-api.md): the player's story, dialogue, clan, starting a level, the Whisper, the clan board and admin tuning.</summary>
public static class StoryEndpoints
{
    public static void MapStory(this WebApplication app)
    {
        var api = app.MapGroup("/api/v1");

        api.MapGet("/story", (ClaimsPrincipal user, PlayerService players, StoryService story) =>
            Results.Ok(story.View(players.Require(user.PlayerId())))).RequireAuthorization();
        api.MapGet("/story/script", (ClaimsPrincipal user, PlayerService players, StoryService story) =>
            Results.Ok(story.ScriptView(players.Require(user.PlayerId())))).RequireAuthorization();
        api.MapPost("/story/prologue-seen", (ClaimsPrincipal user, PlayerService players, StoryService story) =>
        {
            story.MarkPrologueSeen(players.Require(user.PlayerId()));
            return Results.NoContent();
        }).RequireAuthorization();
        api.MapPost("/story/scenes-seen", (ScenesSeenRequest? req, ClaimsPrincipal user, PlayerService players, StoryService story) =>
        {
            story.MarkScenesSeen(players.Require(user.PlayerId()), req?.Keys);
            return Results.NoContent();
        }).RequireAuthorization();
        api.MapPost("/story/clan", (ChooseClanRequest? req, ClaimsPrincipal user, PlayerService players, StoryService story) =>
            Results.Ok(story.ChooseClan(players.Require(user.PlayerId()), req?.ClanId))).RequireAuthorization();
        api.MapPost("/story/levels/{levelId}/start", async (string levelId, HttpContext http, ClaimsPrincipal user, PlayerService players, StoryService story, MatchOrchestrator orchestrator) =>
        {
            var me = players.Require(user.PlayerId());
            var match = await story.StartLevelAsync(me, levelId, MatchPace.FromRequest(http));
            return Results.Ok(orchestrator.GetEnvelope(match.MatchId, me.Id));
        }).RequireAuthorization();
        api.MapGet("/story/clans/board", (string? period, ClaimsPrincipal user, StoryService story) =>
            Results.Ok(story.ClanBoardView(period, user.PlayerId()))).RequireAuthorization();

        // The Oracle's Whisper: spend one on a story Whisper level, or turn the Full panel on/off in other non-ranked matches.
        api.MapPost("/matches/{matchId}/whisper", async (string matchId, WhisperRequest? req, ClaimsPrincipal user, MatchOrchestrator orchestrator) =>
        {
            var outcome = await orchestrator.SetWhisperAsync(matchId, user.PlayerId(), req?.On, req?.ClientActionId);
            return outcome.Ok ? Results.Ok(outcome) : Results.Json(outcome, statusCode: 409);
        }).RequireAuthorization();

        // After a run of misses: agree to pick fresh numbers (both players must; computer players always agree).
        api.MapPost("/matches/{matchId}/fresh-numbers", async (string matchId, ClaimsPrincipal user, MatchOrchestrator orchestrator) =>
        {
            var outcome = await orchestrator.VoteFreshNumbersAsync(matchId, user.PlayerId());
            return outcome.Ok ? Results.Ok(outcome) : Results.Json(outcome, statusCode: 409);
        }).RequireAuthorization();

        // ---- Admin (JWT role admin; changes are audited) ----
        var admin = api.MapGroup("/admin/story").AddEndpointFilter(GameContentEndpoints.AdminFilter);
        static string Actor(HttpContext http) => http.Items["admin"] as string ?? "admin";

        admin.MapGet("/levels", (StoryService story) => Results.Ok(story.AdminLevels()));
        admin.MapPut("/levels/{levelId}", (string levelId, JsonElement body, HttpContext http, StoryService story) =>
            Results.Ok(story.UpdateLevel(levelId, body, Actor(http))));
        admin.MapGet("/players/{playerId}", (string playerId, StoryService story) => Results.Ok(story.AdminPlayer(playerId)));
        admin.MapPost("/players/{playerId}/reset", (string playerId, StoryResetRequest? req, HttpContext http, StoryService story) =>
        {
            story.ResetPlayer(playerId, req?.Reason, Actor(http));
            return Results.NoContent();
        });
    }
}
