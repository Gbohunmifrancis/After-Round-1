using AfterRound1.Rules;

namespace AfterRound1.Api.Contracts;

public sealed record MatchPlayerView(string PlayerId, string DisplayName, string AvatarId, bool IsBot, bool Connected, int Score, int? LastFingerValue, string HandSkin, bool Active);

public sealed record RoundResultView(int RoundIndex, int RawTotal, int TransformedTotal, IReadOnlyList<string> Winners, IReadOnlyList<PlayerRoundResult> Players, IReadOnlyList<string> Exceptions, string ResultHash);

public sealed record RewardLine(string Label, string Currency, long Amount);

public sealed record RewardSummary(IReadOnlyList<RewardLine> Lines, long RoundPoints, long GameCoins, long AuctionSpent, long AuctionRefunded, int WinStreak);

public sealed record MatchResultView(string Outcome, IReadOnlyList<string> Winners, IReadOnlyDictionary<string, int> FinalScores, IReadOnlyDictionary<string, RewardSummary> Rewards, string? AbandonedBy);

public sealed record AuctionView(string AuctionId, int Target, long OpeningPrice, long CurrentBid, string? LeadingPlayerId, long MinNextBid, int BidCount, string DemandLabel, string ReasonCode, string Explanation, string Status, string? WinnerPlayerId, long WinningAmount, DateTimeOffset ClosesAt, bool LossBidsRefunded);

public sealed record MatchView(
    string MatchId,
    string? RoomId,
    string Mode,
    bool VsComputer,
    string? BotDifficulty,
    string RulesetId,
    int RulesetVersion,
    int ScoreTarget,
    int? MaxRounds,
    bool Ranked,
    string Phase,
    int RoundIndex,
    string? RoundId,
    DateTimeOffset? PhaseDeadline,
    DateTimeOffset ServerTime,
    long Sequence,
    IReadOnlyList<MatchPlayerView> Players,
    RuleSnapshot? Snapshot,
    IReadOnlyDictionary<string, int> SelectedTargets,
    IReadOnlyList<string> TargetLocked,
    IReadOnlyList<string> FingerLocked,
    RoundResultView? LastResult,
    IReadOnlyList<RoundResultView> History,
    MatchResultView? Result,
    IReadOnlyList<AuctionView> Auctions,
    bool AuctionEnabled,
    string? PriorMatchId,
    string? RematchMatchId,
    IReadOnlyList<string> RematchRequestedBy,
    IReadOnlyList<string> RuleChips);

public sealed record BidView(string AuctionId, int Target, long Amount, bool Leading);

public sealed record PrivateSelectionView(int? Target, bool TargetLocked, int? Finger, bool FingerLocked, IReadOnlyList<BidView> MyBids, long HeldCredits, bool AutoSelectedTarget, bool AutoSelectedFinger);

public sealed record ActionOutcome(bool Ok, string? Code, string? Message, string? ClientActionId, PrivateSelectionView? Mine);

public sealed record MatchEnvelope(MatchView Match, PrivateSelectionView? Mine);

public sealed record RematchOutcome(bool Ok, string? Code, string? Message, string? NewMatchId);
