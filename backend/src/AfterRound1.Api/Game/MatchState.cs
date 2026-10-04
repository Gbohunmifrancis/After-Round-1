using AfterRound1.Api.Contracts;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;

namespace AfterRound1.Api.Game;

public enum MatchPhase
{
    Lobby,
    TargetSelection,
    FingerSelection,
    Reveal,
    Completed,
    Abandoned,
}

public sealed class MatchPlayer
{
    public required string PlayerId { get; init; }
    public required string DisplayName { get; init; }
    public required string AvatarId { get; init; }
    public required string HandSkin { get; init; }
    public bool IsBot { get; init; }
    public BotDifficulty? Difficulty { get; init; }
    public bool HubConnected { get; set; }
    public DateTimeOffset LastSeenAt { get; set; }
    public bool Active { get; set; } = true;
    public int? LastFingerValue { get; set; }
}

public sealed class BidRecord
{
    public required string BidId { get; init; }
    public required string PlayerId { get; init; }
    public required long Amount { get; init; }
    public required long Sequence { get; init; }
    public required DateTimeOffset PlacedAt { get; init; }
}

public sealed class AuctionRecord
{
    public required string AuctionId { get; init; }
    public required int Target { get; init; }
    public required long OpeningPrice { get; init; }
    public required long MinIncrement { get; init; }
    public required string ReasonCode { get; init; }
    public required string DemandLabel { get; init; }
    public required string Explanation { get; init; }
    public required string FormulaVersion { get; init; }
    public required double Probability { get; init; }
    public required DateTimeOffset OpenedAt { get; init; }
    public required DateTimeOffset ClosesAt { get; init; }
    public List<BidRecord> Bids { get; } = new();
    /// <summary>Hold ids per bidder, so a raise only holds the delta and settlement can capture or release everything.</summary>
    public Dictionary<string, List<string>> HoldsByPlayer { get; } = new();
    public string Status { get; set; } = "Open";
    public string? WinnerPlayerId { get; set; }
    public long WinningAmount { get; set; }

    public AuctionState ToRulesState() => new(AuctionId, 0, Target, OpeningPrice, MinIncrement, Status == "Open");
    public IReadOnlyList<Bid> RuleBids() => Bids.Select(b => new Bid(b.BidId, b.PlayerId, b.Amount, b.Sequence)).ToList();
}

public sealed class BotAction
{
    public required string PlayerId { get; init; }
    public required MatchPhase Phase { get; init; }
    public required int RoundIndex { get; init; }
    public required DateTimeOffset DueAt { get; init; }
}

public sealed class RoundState
{
    public required int Index { get; init; }
    public required DateTimeOffset StartedAt { get; init; }
    public Dictionary<string, int> Targets { get; } = new();
    public HashSet<string> TargetLocked { get; } = new();
    public HashSet<string> AutoTarget { get; } = new();
    public Dictionary<string, int> Fingers { get; } = new();
    public HashSet<string> FingerLocked { get; } = new();
    public HashSet<string> AutoFinger { get; } = new();
    public Dictionary<int, string> Reserved { get; } = new();
    public Dictionary<string, AuctionRecord> Auctions { get; } = new();
    public RuleSnapshot? Snapshot { get; set; }
    public RoundResult? Result { get; set; }
    public DateTimeOffset? LockClosedAt { get; set; }
    public DateTimeOffset? RevealedAt { get; set; }
    public List<PlayerRoundInput> Inputs { get; } = new();

    public HashSet<int> TargetsInAuction() => Auctions.Values.Where(a => a.Status == "Open" && a.Bids.Count > 0).Select(a => a.Target).ToHashSet();
}

public sealed class MatchState
{
    public required string MatchId { get; init; }
    public string? RoomId { get; init; }
    public required Ruleset Ruleset { get; init; }
    public required bool VsComputer { get; init; }
    public BotDifficulty? Difficulty { get; init; }
    public required List<MatchPlayer> Players { get; init; }
    public required Random Rng { get; init; }
    public required int Seed { get; init; }
    public string? PriorMatchId { get; init; }
    public string? RematchMatchId { get; set; }
    public HashSet<string> RematchRequestedBy { get; } = new();
    public MatchPhase Phase { get; set; } = MatchPhase.Lobby;
    public int RoundIndex { get; set; }
    public RoundState? Round { get; set; }
    public List<RoundState> Rounds { get; } = new();
    public MatchScoreState Score { get; set; } = null!;
    public DateTimeOffset? PhaseDeadline { get; set; }
    public long Sequence;
    public int SnapshotVersion;
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset? StartedAt { get; set; }
    public DateTimeOffset? EndedAt { get; set; }
    public string? AbandonedBy { get; set; }
    public bool AuctionEnabled { get; set; }
    public List<BotAction> BotActions { get; } = new();
    public Dictionary<string, List<RewardLine>> Rewards { get; } = new();
    public Dictionary<string, (long Spent, long Refunded)> AuctionLedger { get; } = new();
    public List<(long Sequence, string Type, DateTimeOffset At, object Payload)> EventLog { get; } = new();
    public object Lock { get; } = new();

    public bool IsActive => Phase is MatchPhase.TargetSelection or MatchPhase.FingerSelection or MatchPhase.Reveal or MatchPhase.Lobby;
    public string RoundId => $"{MatchId}:{RoundIndex}";
    public MatchPlayer? FindPlayer(string playerId) => Players.FirstOrDefault(p => p.PlayerId == playerId);
    public IEnumerable<MatchPlayer> ActivePlayers => Players.Where(p => p.Active);
}

public sealed record MatchSpec(
    Ruleset Ruleset,
    IReadOnlyList<MatchPlayer> Players,
    bool VsComputer,
    BotDifficulty? Difficulty,
    string? RoomId,
    string? PriorMatchId,
    int? Seed);
