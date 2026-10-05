using AfterRound1.Api.Contracts;
using AfterRound1.Api.Game;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace AfterRound1.Api.Realtime;

public static class HubGroups
{
    public static string Match(string matchId) => $"match:{matchId}";
}

/// <summary>Routes orchestrator events to SignalR groups. Auction events are mirrored to the AuctionHub so a client may subscribe to either.</summary>
public sealed class SignalRGameEventPublisher : IGameEventPublisher
{
    private readonly IHubContext<MatchHub> _match;
    private readonly IHubContext<AuctionHub> _auction;
    private readonly IHubContext<LobbyHub> _lobby;

    public SignalRGameEventPublisher(IHubContext<MatchHub> match, IHubContext<AuctionHub> auction, IHubContext<LobbyHub> lobby)
    {
        _match = match;
        _auction = auction;
        _lobby = lobby;
    }

    public async Task PublishMatchAsync(string matchId, GameEvent evt)
    {
        await _match.Clients.Group(HubGroups.Match(matchId)).SendAsync("GameEvent", evt);
        if (evt.Type.StartsWith("Auction", StringComparison.Ordinal))
        {
            await _auction.Clients.Group(HubGroups.Match(matchId)).SendAsync("GameEvent", evt);
        }
    }

    public Task PublishToPlayerAsync(string playerId, string type, object payload) =>
        _lobby.Clients.User(playerId).SendAsync("LobbyEvent", new { type, payload, serverTime = DateTimeOffset.UtcNow });

    public Task PublishToAllAsync(string type, object payload) =>
        _lobby.Clients.All.SendAsync("LobbyEvent", new { type, payload, serverTime = DateTimeOffset.UtcNow });
}

/// <summary>Matchmaking, room membership, presence, and challenge notifications.</summary>
[Authorize]
public sealed class LobbyHub : Hub
{
    private readonly PlayerService _players;
    private readonly PresenceService _presence;

    public LobbyHub(PlayerService players, PresenceService presence)
    {
        _players = players;
        _presence = presence;
    }

    private string PlayerId => Context.UserIdentifier ?? throw new HubException("Unauthenticated");

    public override async Task OnConnectedAsync()
    {
        _players.Touch(PlayerId);
        await _presence.ConnectedAsync(PlayerId);
        await base.OnConnectedAsync();
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        await _presence.DisconnectedAsync(PlayerId);
        await base.OnDisconnectedAsync(exception);
    }

    public Task Heartbeat()
    {
        _players.Touch(PlayerId);
        return Task.CompletedTask;
    }
}

/// <summary>Round start, rule snapshot, selections, lock deadlines, reveal, result, score, reconnect.</summary>
[Authorize]
public sealed class MatchHub : Hub
{
    private readonly MatchOrchestrator _orchestrator;
    private readonly PlayerService _players;

    public MatchHub(MatchOrchestrator orchestrator, PlayerService players)
    {
        _orchestrator = orchestrator;
        _players = players;
    }

    private string PlayerId => Context.UserIdentifier ?? throw new HubException("Unauthenticated");

    public async Task<MatchEnvelope> JoinMatch(string matchId)
    {
        var state = _orchestrator.Require(matchId);
        await Groups.AddToGroupAsync(Context.ConnectionId, HubGroups.Match(matchId));
        Context.Items["matchId"] = matchId;
        _players.Touch(PlayerId);
        if (state.FindPlayer(PlayerId) is not null)
        {
            await _orchestrator.SetConnectedAsync(matchId, PlayerId, true);
        }

        return _orchestrator.GetEnvelope(matchId, PlayerId);
    }

    public Task<MatchEnvelope> RequestReconnect(string matchId, long lastKnownSequence) => JoinMatch(matchId);

    public Task<ActionOutcome> SelectTarget(string matchId, int roundIndex, int target, string? clientActionId) =>
        _orchestrator.SelectTargetAsync(matchId, PlayerId, roundIndex, target, clientActionId);

    public Task<ActionOutcome> SelectFingerValue(string matchId, int roundIndex, int value, string? clientActionId) =>
        _orchestrator.SelectFingerAsync(matchId, PlayerId, roundIndex, value, clientActionId);

    public Task<ActionOutcome> LockSelections(string matchId, int roundIndex, string? clientActionId) =>
        _orchestrator.LockAsync(matchId, PlayerId, roundIndex, clientActionId);

    public async Task<object> RequestRematch(string matchId)
    {
        var r = await _orchestrator.RequestRematchAsync(matchId, PlayerId);
        return new { ok = r.Ok, code = r.Code, message = r.Message, newMatchId = r.NewMatchId };
    }

    public Task LeaveMatch(string matchId) => _orchestrator.LeaveAsync(matchId, PlayerId);

    /// <summary>Slap duel: press once while the gauge is live. Timed by the server on arrival.</summary>
    public Task<ActionOutcome> PressGauge(string matchId, string? duelId, string? clientActionId) =>
        _orchestrator.PressGaugeAsync(matchId, PlayerId, duelId, clientActionId);

    /// <summary>Use a manual diabolical power (Third Eye) on a target player.</summary>
    public Task<ActionOutcome> UsePower(string matchId, string power, string? targetPlayerId, string? clientActionId) =>
        _orchestrator.UsePowerAsync(matchId, PlayerId, power, targetPlayerId, clientActionId);

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        if (Context.Items.TryGetValue("matchId", out var id) && id is string matchId && _orchestrator.Find(matchId)?.FindPlayer(PlayerId) is not null)
        {
            await _orchestrator.SetConnectedAsync(matchId, PlayerId, false);
        }

        await base.OnDisconnectedAsync(exception);
    }
}

/// <summary>Feasible numbers, bid updates, acceptance/rejection, auction close, refund and settlement state.</summary>
[Authorize]
public sealed class AuctionHub : Hub
{
    private readonly MatchOrchestrator _orchestrator;

    public AuctionHub(MatchOrchestrator orchestrator)
    {
        _orchestrator = orchestrator;
    }

    private string PlayerId => Context.UserIdentifier ?? throw new HubException("Unauthenticated");

    public async Task<IReadOnlyList<AuctionView>> JoinAuction(string matchId)
    {
        await Groups.AddToGroupAsync(Context.ConnectionId, HubGroups.Match(matchId));
        return _orchestrator.GetEnvelope(matchId, PlayerId).Match.Auctions;
    }

    public Task<ActionOutcome> PlaceBid(string matchId, string auctionId, long amount, string? clientActionId) =>
        _orchestrator.PlaceBidAsync(matchId, PlayerId, auctionId, amount, clientActionId);
}
