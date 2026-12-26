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
    IReadOnlyList<string>? Standings = null, string? LastLoser = null, IReadOnlyList<DuelView>? Duels = null, StoryResultView? Story = null,
    bool TimeUp = false, IReadOnlyList<string>? SharedDraw = null);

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
    string SlapDuel = "Off",
    StoryMatchInfo? Story = null,
    string Speed = "Normal",
    double RevealSeconds = 2.6,
    int Bpm = 96,
    bool Overtime = false,
    IReadOnlyList<string>? WaitingFor = null,
    string? CancelReason = null,
    int MissStreak = 0,
    IReadOnlyList<string>? FreshNumberVotes = null,
    LagosStakeView? LagosStake = null,
    DateTimeOffset? EndsAt = null,
    bool Welcome = false,
    string? TournamentId = null,
    bool Chat = false,
    bool Paused = false);

/// <summary>A Lagos Life staked match: Vatar holds the stakes (the world's game money) and pays the winner the pot less its cut.</summary>
public sealed record LagosStakeView(long Stake, long Pot, long WinnerTakes, string Mode);

public sealed record BidView(string AuctionId, int Target, long Amount, bool Leading);

public sealed record PrivateSelectionView(int? Target, bool TargetLocked, int? Finger, bool FingerLocked, IReadOnlyList<BidView> MyBids, long HeldCredits, bool AutoSelectedTarget, bool AutoSelectedFinger,
    IReadOnlyDictionary<string, int>? Peeks = null, bool Spectating = false, WhisperView? Whisper = null);

public sealed record ActionOutcome(bool Ok, string? Code, string? Message, string? ClientActionId, PrivateSelectionView? Mine);

public sealed record MatchEnvelope(MatchView Match, PrivateSelectionView? Mine);

public sealed record RematchOutcome(bool Ok, string? Code, string? Message, string? NewMatchId);

// ---- Story Mode and the Oracle's Whisper (docs/story-api.md) ----------------------------------------------------------------------

/// <summary>One of my legal fingers: the opponent finger my number needs, my hit chance and whether it hands someone their number.</summary>
public sealed record WhisperRowView(int MyFinger, int? NeededOpponentFinger, bool NeededIsLegal, double HitChance, string? HandsOverTo, double HandsOverChance);

public sealed record WhisperOpponentView(string PlayerId, int? ForbiddenFinger, IReadOnlyList<int> LegalFingers, int? Target);

/// <summary>The Oracle's Whisper panel (PrivateSelectionView.whisper). <c>Full</c> has rows in the finger phase; <c>Partial</c> never does.</summary>
public sealed record WhisperView(string Level, IReadOnlyList<WhisperOpponentView> Opponents, IReadOnlyList<WhisperRowView>? Rows);

/// <summary>On MatchView.story: the story level this match plays (everyone in the match sees it).</summary>
public sealed record StoryMatchInfo(string LevelId, int Number, string Hints, int WhispersLeft, IReadOnlyList<string> OpponentIds);

public sealed record StoryRewardsView(long GameCoins, long RoundPoints, IReadOnlyList<string> Unlocks);

/// <summary>On MatchResultView.story: what the match did to the player's story progress.</summary>
public sealed record StoryResultView(string LevelId, bool Won, int Stars, int PreviousStars, bool FirstClear, StoryRewardsView Rewards,
    string? NextLevelId, string? ChapterCompleted, bool ClanSaved, bool StoryCompleted);
