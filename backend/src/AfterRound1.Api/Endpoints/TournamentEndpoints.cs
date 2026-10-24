using System.Security.Claims;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;

namespace AfterRound1.Api.Endpoints;

public sealed record TournamentChatRequest(string? Text);
public sealed record TournamentReadyRequest(bool? Ready);
public sealed record TournamentCancelRequest(string? Reason);
public sealed record TournamentMuteRequest(bool? Muted);

/// <summary>Lagos Life tournaments (Game/Tournaments.cs) and their chat (Game/TournamentChat.cs).</summary>
public static class TournamentEndpoints
{
    public static void MapTournaments(this WebApplication app)
    {
        var api = app.MapGroup("/api/v1");

        // The tournament to show (running, next, or just finished); 204 when there's none, or for anyone outside Lagos Life.
        api.MapGet("/tournaments/current", (ClaimsPrincipal user, PlayerService players, TournamentService tournaments) =>
        {
            var me = players.Require(user.PlayerId());
            if (!tournaments.Options.Enabled || !TournamentService.Eligible(me) || tournaments.Current() is not { } t)
            {
                return Results.NoContent();
            }

            return Results.Ok(tournaments.View(t, me));
        }).RequireAuthorization();

        api.MapPost("/tournaments/{id}/join", (string id, ClaimsPrincipal user, PlayerService players, TournamentService tournaments) =>
        {
            var me = players.Require(user.PlayerId());
            return Results.Ok(tournaments.View(tournaments.Join(me, id), me));
        }).RequireAuthorization().RequireRateLimiting("create");

        api.MapPost("/tournaments/{id}/ready", (string id, TournamentReadyRequest? req, ClaimsPrincipal user, PlayerService players, TournamentService tournaments) =>
        {
            var me = players.Require(user.PlayerId());
            tournaments.Ready(me, id, req?.Ready ?? true);
            return Results.Ok(tournaments.View(tournaments.Require(id), me));
        }).RequireAuthorization();

        api.MapPost("/tournaments/{id}/chat", (string id, TournamentChatRequest req, ClaimsPrincipal user, PlayerService players, TournamentService tournaments) =>
            Results.Ok(tournaments.Chat(players.Require(user.PlayerId()), id, req.Text ?? ""))).RequireAuthorization();

        var admin = api.MapGroup("/admin").AddEndpointFilter(GameContentEndpoints.AdminFilter);
        admin.MapGet("/tournaments", (TournamentService tournaments) => Results.Ok(tournaments.List()));
        admin.MapPost("/tournaments", (CreateTournamentRequest req, ClaimsPrincipal user, PlayerService players, TournamentService tournaments) =>
            Results.Ok(tournaments.Create(req, players.Require(user.PlayerId()))));
        admin.MapGet("/tournaments/daily", (TournamentService tournaments) => Results.Ok(tournaments.Daily()));
        admin.MapPut("/tournaments/daily", (TournamentDailySettings req, TournamentService tournaments) => Results.Ok(tournaments.SetDaily(req)));
        admin.MapPut("/tournaments/{id}", (string id, UpdateTournamentRequest req, TournamentService tournaments) => Results.Ok(tournaments.Update(id, req)));
        admin.MapPost("/tournaments/{id}/cancel", (string id, TournamentCancelRequest? req, TournamentService tournaments) =>
        {
            tournaments.Cancel(id, string.IsNullOrWhiteSpace(req?.Reason) ? "The organisers called it off. Every entry fee has been refunded." : req.Reason.Trim()[..Math.Min(300, req.Reason.Trim().Length)]);
            return Results.Ok(tournaments.List());
        });
        admin.MapPost("/tournaments/{id}/mute/{playerId}", (string id, string playerId, TournamentMuteRequest? req, TournamentChat chat) =>
        {
            chat.Mute(id, playerId, req?.Muted ?? true);
            return Results.NoContent();
        });
    }
}
