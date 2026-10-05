using AfterRound1.Rules;

namespace AfterRound1.Api.Contracts;

public sealed record PowerStateView(string Kind, string Name, string Description, int UsesLeft);

public sealed record MatchPlayerView(string PlayerId, string DisplayName, string AvatarId, bool IsBot, bool Connected, int Score, int? LastFingerValue, string HandSkin, bool Active,
    bool Escaped = false, bool Spectating = false, int? Placement = null, bool Abandoned = false, decimal HandPower = 1m, decimal HandGuard = 1m,
    IReadOnlyList<PowerStateView>? Powers = null, string? CharacterId = null);

public sealed record DuelPressView(bool Pressed, double? Position, double Accuracy, string Rating);

/// <summary>
/// One slap duel. Times are server epoch milliseconds: the gauge goes live at <c>StartsAtMs</c> and each side's needle
/// position is the triangle wave of (now − StartsAtMs) / period (<c>SlapperPeriodMs</c>, <c>DefenderPeriodMs</c>).
/// Press positions and the outcome are only filled in once resolved.
/// </summary>
public sealed record DuelView(string DuelId, int Index, int Count, string SlapperId, string DefenderId, string Status, long StartsAtMs, int WindowMs,
    int SlapperPeriodMs, int DefenderPeriodMs, double ZoneCenter, double PerfectBand, double GreatBand, double GoodBand,
    decimal SlapperPower, decimal DefenderGuard, IReadOnlyList<string> SlapperPowers, IReadOnlyList<string> DefenderPowers,
    bool SlapperPressed, bool DefenderPressed, string? Outcome, double? Intensity, DuelPressView? Slapper, DuelPressView? Defender,
    double? RawCoins, int? Coins, int? WouldCoins, string? LimitedBy, bool Stakes, IReadOnlyList<string> PowersUsed, long ServerNowMs);

public sealed record PowerUseView(int Round, string PlayerId, string Power, string Name, string Detail);

public sealed record RoundResultView(int RoundIndex, int RawTotal, int TransformedTotal, IReadOnlyList<string> Winners, IReadOnlyList<PlayerRoundResult> Players, IReadOnlyList<string> Exceptions, string ResultHash);

public sealed record RewardLine(string Label, string Currency, long Amount);

public sealed record RewardSummary(IReadOnlyList<RewardLine> Lines, long RoundPoints, long GameCoins, long AuctionSpent, long AuctionRefunded, int WinStreak);

public sealed record MatchResultView(string Outcome, IReadOnlyList<string> Winners, IReadOnlyDictionary<string, int> FinalScores, IReadOnlyDictionary<string, RewardSummary> Rewards, string? AbandonedBy,
    IReadOnlyList<string>? Standings = null, string? LastLoser = null, IReadOnlyList<DuelView>? Duels = null);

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
    IReadOnlyList<string> RuleChips,
    string? Format = null,
    int TargetMin = 0,
    int TargetMax = 10,
    DuelView? Duel = null,
    IReadOnlyList<string>? EscapeOrder = null,
    bool PowersEnabled = false,
    IReadOnlyList<PowerUseView>? PowerLog = null,
    string SlapDuel = "Off");

public sealed record BidView(string AuctionId, int Target, long Amount, bool Leading);

public sealed record PrivateSelectionView(int? Target, bool TargetLocked, int? Finger, bool FingerLocked, IReadOnlyList<BidView> MyBids, long HeldCredits, bool AutoSelectedTarget, bool AutoSelectedFinger,
    IReadOnlyDictionary<string, int>? Peeks = null, bool Spectating = false);

public sealed record ActionOutcome(bool Ok, string? Code, string? Message, string? ClientActionId, PrivateSelectionView? Mine);

public sealed record MatchEnvelope(MatchView Match, PrivateSelectionView? Mine);

public sealed record RematchOutcome(bool Ok, string? Code, string? Message, string? NewMatchId);
