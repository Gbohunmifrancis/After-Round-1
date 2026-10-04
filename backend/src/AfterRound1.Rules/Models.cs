namespace AfterRound1.Rules;

/// <summary>What the engine needs to know about one player when computing a round.</summary>
public sealed record PlayerRoundState(string PlayerId, int? PreviousFingerValue, bool IsActive = true, bool IsBot = false);

public enum TargetStatus
{
    Reachable,
    Reserved,
    Selected,
    DisabledByRule,
    TemporarilyUnavailable,
}

public sealed record TargetAvailability(int Target, TargetStatus Status, string? Reason, string? HeldBy);

public sealed record FingerFeasibility(
    string PlayerId,
    IReadOnlyList<int> LegalValues,
    int? PreviousValue,
    bool NoRepeatException);

/// <summary>
/// Versioned, server-built view of what every player may do this round. Clients disable buttons from it; the server re-validates regardless.
/// </summary>
public sealed record RuleSnapshot(
    string RulesetId,
    int RulesetVersion,
    int SnapshotVersion,
    int RoundIndex,
    int PlayerCount,
    int TargetMin,
    int TargetMax,
    IReadOnlyList<int> ReachableRawTotals,
    IReadOnlyList<int> FeasibleTargets,
    IReadOnlyList<TargetAvailability> Targets,
    IReadOnlyDictionary<string, FingerFeasibility> PlayerFingers,
    bool AuctionEnabled);

/// <summary>Everything needed to validate target selections and build a snapshot for one round.</summary>
public sealed record RoundContext(
    Ruleset Ruleset,
    int RoundIndex,
    IReadOnlyList<PlayerRoundState> Roster,
    IReadOnlyDictionary<string, int> SelectedTargets,
    IReadOnlyDictionary<int, string> ReservedTargets,
    IReadOnlySet<int> TargetsInAuction,
    int SnapshotVersion = 1)
{
    public static RoundContext Simple(Ruleset ruleset, int roundIndex, IReadOnlyList<PlayerRoundState> roster) =>
        new(ruleset, roundIndex, roster, new Dictionary<string, int>(), new Dictionary<int, string>(), new HashSet<int>());
}

public sealed record TargetSelection(string PlayerId, int Target);

public sealed record FingerSelection(string PlayerId, int Value);

public sealed record PlayerRoundInput(
    string PlayerId,
    int Target,
    int FingerValue,
    int? PreviousFingerValue,
    bool IsBot = false,
    bool AutoSelected = false);

public sealed record RoundInput(Ruleset Ruleset, int RoundIndex, IReadOnlyList<PlayerRoundInput> Players);

public sealed record PlayerRoundResult(
    string PlayerId,
    int Target,
    int FingerValue,
    bool Hit,
    bool IsBot,
    bool AutoSelected,
    bool NoRepeatException);

public sealed record RoundResult(
    int RoundIndex,
    string RulesetId,
    int RulesetVersion,
    int RawTotal,
    int TransformedTotal,
    IReadOnlyList<string> Winners,
    IReadOnlyList<PlayerRoundResult> Players,
    IReadOnlyList<string> Exceptions,
    string ResultHash);

public enum MatchOutcome
{
    InProgress,
    Won,
    Drawn,
}

public sealed record MatchScoreState(
    Ruleset Ruleset,
    IReadOnlyDictionary<string, int> Scores,
    int RoundsPlayed,
    bool IsComplete,
    MatchOutcome Outcome,
    IReadOnlyList<string> Winners)
{
    /// <summary>Elimination order: first player to escape first (the champion). Empty for score-based formats.</summary>
    public IReadOnlyList<string> EscapeOrder { get; init; } = Array.Empty<string>();

    /// <summary>Elimination: the player left at the table when everyone else escaped.</summary>
    public string? LastLoser { get; init; }

    /// <summary>Final standings, best first (elimination: escape order then the last loser; otherwise by score).</summary>
    public IReadOnlyList<string> Standings { get; init; } = Array.Empty<string>();

    public static MatchScoreState Start(Ruleset ruleset, IEnumerable<string> playerIds) =>
        new(ruleset, playerIds.ToDictionary(p => p, _ => 0), 0, false, MatchOutcome.InProgress, Array.Empty<string>());
}

public sealed record Bid(string BidId, string PlayerId, long Amount, long Sequence);

public sealed record AuctionState(
    string AuctionId,
    int RoundIndex,
    int Target,
    long OpeningPrice,
    long MinIncrement,
    bool IsOpen);

public sealed record AuctionResolution(
    string AuctionId,
    int Target,
    string? WinnerPlayerId,
    long WinningAmount,
    IReadOnlyList<Bid> Refunded,
    IReadOnlyList<Bid> Ignored);
