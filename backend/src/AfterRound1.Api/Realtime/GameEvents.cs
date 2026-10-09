namespace AfterRound1.Api.Realtime;

/// <summary>Envelope for every server-to-client event. Clients discard events whose sequence is not greater than the last one they applied.</summary>
public sealed record GameEvent(
    string Type,
    long Sequence,
    DateTimeOffset ServerTime,
    string MatchId,
    int RoundIndex,
    string RulesetId,
    int RulesetVersion,
    object Payload);

public static class EventTypes
{
    public const string StateChanged = "StateChanged";
    public const string RuleSnapshotPublished = "RuleSnapshotPublished";
    public const string PlayerPresenceChanged = "PlayerPresenceChanged";
    public const string TargetStateChanged = "TargetStateChanged";
    public const string FingerSelectionLocked = "FingerSelectionLocked";
    public const string RoundLockClosed = "RoundLockClosed";
    public const string RevealStarted = "RevealStarted";
    public const string RoundResolved = "RoundResolved";
    public const string ScoreUpdated = "ScoreUpdated";
    public const string AuctionStateChanged = "AuctionStateChanged";
    public const string AuctionSettled = "AuctionSettled";
    public const string MatchCompleted = "MatchCompleted";
    public const string ReconnectState = "ReconnectState";
    public const string ActionRejected = "ActionRejected";
    public const string RematchRequested = "RematchRequested";
    public const string RematchReady = "RematchReady";
    public const string PlayerEscaped = "PlayerEscaped";
    public const string PowerUsed = "PowerUsed";
    public const string SlapDuelStarted = "SlapDuelStarted";
    public const string SlapDuelPress = "SlapDuelPress";
    public const string SlapDuelResolved = "SlapDuelResolved";

    /// <summary>The soft clock ran out: the players still choosing (playerIds) are nudged, and forfeit at forfeitAt.</summary>
    public const string Nudge = "Nudge";

    /// <summary>Somebody accepted fresh numbers after a run of misses (votes), or the table re-picked by itself (forced).</summary>
    public const string FreshNumbersOffered = "FreshNumbersOffered";
}

public interface IGameEventPublisher
{
    Task PublishMatchAsync(string matchId, GameEvent evt);
    Task PublishToPlayerAsync(string playerId, string type, object payload);

    /// <summary>
    /// Lobby-hub connections watching a live topic (<see cref="LiveTopics"/>: presence, a leaderboard scope, the clan board). There is
    /// deliberately no "everyone" broadcast: at 10k connections one would cost 10k writes per change.
    /// </summary>
    Task PublishToTopicAsync(string topic, string type, object payload);
}

public sealed class NullGameEventPublisher : IGameEventPublisher
{
    public Task PublishMatchAsync(string matchId, GameEvent evt) => Task.CompletedTask;
    public Task PublishToPlayerAsync(string playerId, string type, object payload) => Task.CompletedTask;
    public Task PublishToTopicAsync(string topic, string type, object payload) => Task.CompletedTask;
}
