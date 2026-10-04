namespace AfterRound1.Rules;

public enum GameMode
{
    OneVsOne,
    Group,
}

public enum TargetTransform
{
    /// <summary>Target equals the raw sum of all finger values (0..5N).</summary>
    Raw,
    /// <summary>Target equals the last digit of the raw sum. With <see cref="Ruleset.ZeroMapsToTen"/> a last digit of 0 becomes target 10.</summary>
    LastDigit,
}

public enum DuplicateTargetPolicy
{
    /// <summary>Each target may be held by at most one player per round.</summary>
    Unique,
    /// <summary>Several players may pick the same target in the same round.</summary>
    Allowed,
}

public enum ReservationPolicy
{
    Disabled,
    Auction,
}

public enum TieHandling
{
    /// <summary>When nobody hits the total, nobody scores and the match continues.</summary>
    NoScore,
    /// <summary>At the end of a fixed number of rounds, equal top scores share the win.</summary>
    SharedWin,
}

/// <summary>
/// Versioned, immutable rule configuration. Every match stores the ruleset it was played under so results can be replayed.
/// </summary>
public sealed record Ruleset(
    string RulesetId,
    int Version,
    GameMode Mode,
    int MinPlayers,
    int MaxPlayers,
    int FingerMin,
    int FingerMax,
    bool ZeroAllowed,
    bool NoRepeatFingers,
    TargetTransform TargetTransform,
    bool ZeroMapsToTen,
    DuplicateTargetPolicy DuplicateTargets,
    int ScoreTarget,
    int? MaxRounds,
    int WinByMargin,
    TieHandling TieHandling,
    ReservationPolicy Reservation,
    bool Ranked,
    int TargetSelectionSeconds,
    int FingerSelectionSeconds,
    int AuctionSeconds)
{
    /// <summary>Lowest finger value a player may lay under this ruleset.</summary>
    public int EffectiveFingerMin => ZeroAllowed ? FingerMin : Math.Max(FingerMin, 1);

    /// <summary>Lowest target value in the target space (what the UI renders).</summary>
    public int TargetMin => TargetTransform switch
    {
        TargetTransform.LastDigit => ZeroMapsToTen ? 1 : 0,
        _ => 0,
    };

    /// <summary>Highest target value in the target space for a given active player count.</summary>
    public int TargetMax(int activePlayers) => TargetTransform switch
    {
        TargetTransform.LastDigit => ZeroMapsToTen ? 10 : 9,
        _ => FingerMax * activePlayers,
    };
}

public static class Rulesets
{
    public const string OneVsOneCasualId = "1v1-casual";
    public const string OneVsOneRankedId = "1v1-ranked";
    public const string GroupCasualId = "group-casual";

    /// <summary>Default 1v1: first to <paramref name="scoreTarget"/> round wins, zero allowed, no repeat, unique targets, last-digit targets 1–10.</summary>
    public static Ruleset OneVsOne(int scoreTarget = 5, bool ranked = false, int winByMargin = 1) => new(
        RulesetId: ranked ? OneVsOneRankedId : OneVsOneCasualId,
        Version: 1,
        Mode: GameMode.OneVsOne,
        MinPlayers: 2,
        MaxPlayers: 2,
        FingerMin: 0,
        FingerMax: 5,
        ZeroAllowed: true,
        NoRepeatFingers: true,
        TargetTransform: TargetTransform.LastDigit,
        ZeroMapsToTen: true,
        DuplicateTargets: DuplicateTargetPolicy.Unique,
        ScoreTarget: scoreTarget,
        MaxRounds: null,
        WinByMargin: winByMargin,
        TieHandling: TieHandling.NoScore,
        Reservation: ranked ? ReservationPolicy.Disabled : ReservationPolicy.Auction,
        Ranked: ranked,
        TargetSelectionSeconds: 20,
        FingerSelectionSeconds: 15,
        AuctionSeconds: 30);

    /// <summary>Casual group room: fixed number of rounds, every player who hits the total scores a point.</summary>
    public static Ruleset Group(int maxPlayers = 8, int rounds = 5, bool ranked = false) => new(
        RulesetId: GroupCasualId,
        Version: 1,
        Mode: GameMode.Group,
        MinPlayers: 2,
        MaxPlayers: maxPlayers,
        FingerMin: 0,
        FingerMax: 5,
        ZeroAllowed: true,
        NoRepeatFingers: true,
        TargetTransform: TargetTransform.LastDigit,
        ZeroMapsToTen: true,
        DuplicateTargets: DuplicateTargetPolicy.Unique,
        ScoreTarget: int.MaxValue,
        MaxRounds: rounds,
        WinByMargin: 1,
        TieHandling: TieHandling.SharedWin,
        Reservation: ranked ? ReservationPolicy.Disabled : ReservationPolicy.Auction,
        Ranked: ranked,
        TargetSelectionSeconds: 20,
        FingerSelectionSeconds: 15,
        AuctionSeconds: 30);
}
