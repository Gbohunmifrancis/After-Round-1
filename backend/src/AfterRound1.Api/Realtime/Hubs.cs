using AfterRound1.Api.Contracts;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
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

    public Task PublishToTopicAsync(string topic, string type, object payload) =>
        _lobby.Clients.Group(LiveTopics.Group(topic)).SendAsync("LobbyEvent", new { type, payload, serverTime = DateTimeOffset.UtcNow });
}

/// <summary>
/// Matchmaking, room membership, challenge notifications (to the player), and live topics: a page that shows presence, a leaderboard or
/// the clan board calls <see cref="Watch"/> when it opens and <see cref="Unwatch"/> when it closes, and gets that topic's pushes only meanwhile.
/// </summary>
[Authorize]
public sealed class LobbyHub : Hub
{
    private readonly PlayerService _players;
    private readonly PresenceService _presence;
    private readonly LiveTopics _topics;
    private readonly RuntimeStats _stats;

    public LobbyHub(PlayerService players, PresenceService presence, LiveTopics topics, RuntimeStats stats)
    {
        _players = players;
        _presence = presence;
        _topics = topics;
        _stats = stats;
    }

    private string PlayerId => Context.UserIdentifier ?? throw new HubException("Unauthenticated");

    public override async Task OnConnectedAsync()
    {
        _stats.LobbyConnected();
        _players.Touch(PlayerId);
        _presence.Connected(PlayerId);
        await base.OnConnectedAsync();
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        _stats.LobbyDisconnected();
        _topics.RemoveConnection(Context.ConnectionId);
        _presence.Disconnected(PlayerId);
        await base.OnDisconnectedAsync(exception);
    }

    public Task Heartbeat()
    {
        _players.Touch(PlayerId);
        return Task.CompletedTask;
    }

    /// <summary>Start receiving a live topic: "presence", "leaderboard:weekly|season|all-time" or "clanboard".</summary>
    public async Task Watch(string topic)
    {
        if (!LiveTopics.Known.Contains(topic))
        {
            throw new HubException($"Unknown topic '{topic}'.");
        }

        if (_topics.Add(Context.ConnectionId, topic))
        {
            await Groups.AddToGroupAsync(Context.ConnectionId, LiveTopics.Group(topic));
        }
    }

    /// <summary>Stop receiving a live topic.</summary>
    public async Task Unwatch(string topic)
    {
        if (_topics.Remove(Context.ConnectionId, topic))
        {
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, LiveTopics.Group(topic));
        }
    }
}

/// <summary>Round start, rule snapshot, selections, lock deadlines, reveal, result, score, reconnect.</summary>
[Authorize]
public sealed class MatchHub : Hub
{
    private readonly MatchOrchestrator _orchestrator;
    private readonly PlayerService _players;
    private readonly RuntimeStats _stats;

    private readonly AfterRound1.Api.Analytics.ActivityTracker? _activity;

    public MatchHub(MatchOrchestrator orchestrator, PlayerService players, RuntimeStats stats, AfterRound1.Api.Analytics.ActivityTracker? activity = null)
    {
        _orchestrator = orchestrator;
        _players = players;
        _stats = stats;
        _activity = activity;
    }

    public override Task OnConnectedAsync()
    {
        _stats.MatchConnected();
        return base.OnConnectedAsync();
    }

    private string PlayerId => Context.UserIdentifier ?? throw new HubException("Unauthenticated");

    public async Task<MatchEnvelope> JoinMatch(string matchId)
    {
        var state = _orchestrator.Require(matchId);
        _ = _orchestrator.GetEnvelope(matchId, PlayerId); // throws for a private table this player isn't at
        await Groups.AddToGroupAsync(Context.ConnectionId, HubGroups.Match(matchId));
        Context.Items["matchId"] = matchId;
        _players.Touch(PlayerId);
        if (state.FindPlayer(PlayerId) is not null)
        {
            _activity?.PlayedOn(matchId, PlayerId, ClientPlatform.For(Context.GetHttpContext(), PlayerId));
            await _orchestrator.SetConnectedAsync(matchId, PlayerId, true, Context.ConnectionId);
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
        _stats.MatchDisconnected();
        if (Context.Items.TryGetValue("matchId", out var id) && id is string matchId && _orchestrator.Find(matchId)?.FindPlayer(PlayerId) is not null)
        {
            await _orchestrator.SetConnectedAsync(matchId, PlayerId, false, Context.ConnectionId);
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
        var auctions = _orchestrator.GetEnvelope(matchId, PlayerId).Match.Auctions; // throws for a private table this player isn't at
        await Groups.AddToGroupAsync(Context.ConnectionId, HubGroups.Match(matchId));
        return auctions;
    }

    public Task<ActionOutcome> PlaceBid(string matchId, string auctionId, long amount, string? clientActionId) =>
        _orchestrator.PlaceBidAsync(matchId, PlayerId, auctionId, amount, clientActionId);
}
