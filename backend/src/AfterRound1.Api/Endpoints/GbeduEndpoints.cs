using System.Security.Claims;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;

namespace AfterRound1.Api.Endpoints;

/// <summary>Gbedu Hour (Game/GbeduHour.cs): the daily happy hour for Lagos Life players, and its admin settings.</summary>
public static class GbeduEndpoints
{
    public static void MapGbedu(this WebApplication app)
    {
        var api = app.MapGroup("/api/v1");

        // Today's (or the next) Gbedu Hour; 204 when it's switched off, or for anyone outside Lagos Life.
        api.MapGet("/gbedu", (ClaimsPrincipal user, PlayerService players, GbeduService gbedu) =>
        {
            var me = players.Require(user.PlayerId());
            var view = gbedu.View();
            return me.IsVatar && !me.IsBot && view.Enabled ? Results.Ok(view) : Results.NoContent();
        }).RequireAuthorization();

        var admin = api.MapGroup("/admin").AddEndpointFilter(GameContentEndpoints.AdminFilter);
        admin.MapGet("/gbedu", (GbeduService gbedu) => Results.Ok(gbedu.Settings()));
        admin.MapPut("/gbedu", (GbeduSettings req, GbeduService gbedu) => Results.Ok(gbedu.Set(req)));
    }
}
