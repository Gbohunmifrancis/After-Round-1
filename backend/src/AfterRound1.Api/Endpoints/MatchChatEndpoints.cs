using System.Security.Claims;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;

namespace AfterRound1.Api.Endpoints;

public sealed record MatchChatRequest(string? Text);

/// <summary>Chat at the table (Game/MatchChat.cs): games between people only, never with the computer or bots.</summary>
public static class MatchChatEndpoints
{
    public static void MapMatchChat(this WebApplication app)
    {
        var api = app.MapGroup("/api/v1");

        // The table's chat: whether it's open, whether you can write (players at the table), and the recent lines (watchers read too).
        api.MapGet("/matches/{matchId}/chat", (string matchId, ClaimsPrincipal user, MatchOrchestrator orchestrator, MatchChat chat) =>
        {
            var s = orchestrator.Require(matchId);
            var me = user.PlayerId();
            var open = chat.IsOpen(s);
            bool seated;
            lock (s.Lock)
            {
                seated = s.FindPlayer(me) is { IsBot: false };
            }

            return Results.Ok(new
            {
                open,
                canSend = open && seated,
                cooldownSeconds = chat.Options.CooldownSeconds,
                maxLength = chat.Options.MaxLength,
                availableAt = chat.AvailableAt(matchId, me),
                messages = chat.Recent(matchId),
            });
        }).RequireAuthorization();

        api.MapPost("/matches/{matchId}/chat", (string matchId, MatchChatRequest req, ClaimsPrincipal user, MatchOrchestrator orchestrator, MatchChat chat) =>
            Results.Ok(chat.Post(orchestrator.Require(matchId), user.PlayerId(), req.Text))).RequireAuthorization();
    }
}
