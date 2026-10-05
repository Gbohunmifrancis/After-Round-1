namespace AfterRound1.Rules.Bots;

/// <summary>How a mind predicts an opponent's finger (docs/story-mode.md §4.3).</summary>
public enum PredictionModel
{
    /// <summary>Ignores the opponent: every value in the finger range is equally likely, even the one they may not repeat.</summary>
    None,
    /// <summary>Uniform over the opponent's legal fingers: knows the no-repeat rule, nothing else.</summary>
    Legal,
    /// <summary>The opponent's finger frequencies (Laplace-smoothed), restricted to their legal fingers.</summary>
    Frequency,
    /// <summary>Conditioned on the opponent's previous finger ("after a 2 they play 4"), backing off to <see cref="Frequency"/> when data is thin.</summary>
    Markov,
    /// <summary>Blend of Legal, Frequency, Markov and two "Aim" models (the opponent plays for their own number), each weighted by its recent predictive log-likelihood.</summary>
    Mixture,
}

/// <summary>How a mind turns predictions into a finger.</summary>
public enum DecisionPolicy
{
    /// <summary>Uniform over its legal fingers.</summary>
    Random,
    /// <summary>Softmax over expected value with <see cref="MindProfile.Temperature"/>.</summary>
    Weighted,
    /// <summary>Argmax of expected value (ties broken at random).</summary>
    BestResponse,
    /// <summary>
    /// Equilibrium-style mixed strategy: regret matching over the finger game (both targets, both legal sets) against an opponent who
    /// follows the prediction with probability <c>trust</c> and plays adversarially otherwise (a restricted Nash response), then sampled.
    /// Exploits a predictable opponent, stays hard to exploit against an adaptive one.
    /// </summary>
    Mixed,
}

/// <summary>How a mind picks its target number.</summary>
public enum TargetPolicy
{
    /// <summary>Uniform over the available targets.</summary>
    Random,
    /// <summary>Sampled in proportion to how likely each total is under its prediction.</summary>
    Likely,
    /// <summary>The target with the best value of the finger game that follows, given its legal fingers and its opponent model.</summary>
    BestResponse,
}

/// <summary>How quickly a mind locks its target (targets are unique per round, so the first to lock takes the best total).</summary>
public enum LockSpeed
{
    Slow,
    Medium,
    Fast,
    Fastest,
}

/// <summary>
/// The parameters of one opponent mind. A mind only ever sees public information (the round roster, legal fingers, locked targets
/// and revealed fingers) and its choices are validated like a human's.
/// </summary>
/// <param name="Id">Stable id, "M1".."M16".</param>
/// <param name="Name">Short description for admin and docs.</param>
/// <param name="Epsilon">Chance of a uniformly random legal move (target and finger are drawn separately).</param>
/// <param name="Habit">Optional weights on its own fingers 0–5 (its "tell"); multiplied into its finger distribution. Null = no habit.</param>
/// <param name="Model">How it predicts its opponents' fingers.</param>
/// <param name="Decision">How it turns predictions into a finger.</param>
/// <param name="Temperature">Softmax temperature for <see cref="DecisionPolicy.Weighted"/> (and group <see cref="DecisionPolicy.Mixed"/>), in units of hit probability.</param>
/// <param name="Deny">λ: value of finger f = P(hit own target) − λ·P(an opponent hits theirs).</param>
/// <param name="TargetPolicy">How it picks its target.</param>
/// <param name="LockSpeed">How quickly it locks its target.</param>
/// <param name="DuelAccuracyMean">Mean slap-duel timing accuracy (0–1).</param>
/// <param name="DuelAccuracySd">Spread of its slap-duel timing accuracy.</param>
/// <param name="AimRead">Non-mixture models: weight of the "Aim" read blended into its prediction once targets are locked (it assumes
/// you lay a finger that can hit your own number). Mixture minds learn this weight from your play instead.</param>
/// <param name="Trust">Mixed only: base trust in its prediction (restricted-Nash weight). Rises when the opponent proves predictable,
/// falls when the opponent does better against it than its model expected (it is being read).</param>
/// <param name="StyleSwitch">Changes style between rounds (exploit / balanced / guarded), so its own play is hard to model (M15).</param>
/// <param name="GroupAware">In group play: models every opponent separately, convolves their predictions and denies all their numbers (M16).
/// Without it a mind treats a table of several opponents as uniform-legal players and only plays for its own number.</param>
public sealed record MindProfile(
    string Id,
    string Name,
    double Epsilon,
    IReadOnlyList<double>? Habit,
    PredictionModel Model,
    DecisionPolicy Decision,
    double Temperature,
    double Deny,
    TargetPolicy TargetPolicy,
    LockSpeed LockSpeed,
    double DuelAccuracyMean,
    double DuelAccuracySd,
    double AimRead = 0,
    double Trust = 0.6,
    bool StyleSwitch = false,
    bool GroupAware = false);

/// <summary>The sixteen story minds (docs/story-mode.md §4.3), tuned by simulation (docs/story-mode-balance.md).</summary>
public static class MindProfiles
{
    private static double[] Tell(double weight, params int[] fingers)
    {
        var w = new[] { 1.0, 1, 1, 1, 1, 1 };
        foreach (var f in fingers)
        {
            w[f] = weight;
        }

        return w;
    }

    public static readonly MindProfile M1 = new(
        "M1", "Random hands", Epsilon: 1.0, Habit: null, Model: PredictionModel.None, Decision: DecisionPolicy.Random, Temperature: 1.0, Deny: 0,
        TargetPolicy: TargetPolicy.Random, LockSpeed: LockSpeed.Slow, DuelAccuracyMean: 0.4, DuelAccuracySd: 0.2, AimRead: 0, Trust: 0.6);

    public static readonly MindProfile M2 = new(
        "M2", "Loves 2 and 3", Epsilon: 0.5, Habit: Tell(4, 2, 3), Model: PredictionModel.None, Decision: DecisionPolicy.Weighted, Temperature: 0.1, Deny: 0,
        TargetPolicy: TargetPolicy.Random, LockSpeed: LockSpeed.Slow, DuelAccuracyMean: 0.45, DuelAccuracySd: 0.19, AimRead: 0, Trust: 0.6);

    public static readonly MindProfile M3 = new(
        "M3", "Fist and full hand", Epsilon: 0.3, Habit: Tell(4, 0, 5), Model: PredictionModel.Legal, Decision: DecisionPolicy.Weighted, Temperature: 0.08, Deny: 0,
        TargetPolicy: TargetPolicy.Likely, LockSpeed: LockSpeed.Slow, DuelAccuracyMean: 0.5, DuelAccuracySd: 0.18, AimRead: 0, Trust: 0.6);

    public static readonly MindProfile M4 = new(
        "M4", "Knows the no-repeat rule", Epsilon: 0.25, Habit: Tell(2.5, 1, 4), Model: PredictionModel.Legal, Decision: DecisionPolicy.Weighted, Temperature: 0.07, Deny: 0.2,
        TargetPolicy: TargetPolicy.Likely, LockSpeed: LockSpeed.Medium, DuelAccuracyMean: 0.52, DuelAccuracySd: 0.17, AimRead: 0, Trust: 0.6);

    public static readonly MindProfile M5 = new(
        "M5", "Counts your favourites", Epsilon: 0.2, Habit: Tell(2.5, 3), Model: PredictionModel.Frequency, Decision: DecisionPolicy.Weighted, Temperature: 0.06, Deny: 0.3,
        TargetPolicy: TargetPolicy.Likely, LockSpeed: LockSpeed.Medium, DuelAccuracyMean: 0.55, DuelAccuracySd: 0.16, AimRead: 0.1, Trust: 0.6);

    public static readonly MindProfile M6 = new(
        "M6", "Learns your fingers", Epsilon: 0.5, Habit: Tell(1.5, 2), Model: PredictionModel.Frequency, Decision: DecisionPolicy.Weighted, Temperature: 0.04, Deny: 0.4,
        TargetPolicy: TargetPolicy.BestResponse, LockSpeed: LockSpeed.Medium, DuelAccuracyMean: 0.6, DuelAccuracySd: 0.15, AimRead: 0.2, Trust: 0.6);

    public static readonly MindProfile M7 = new(
        "M7", "Reads your rhythm", Epsilon: 0.4, Habit: Tell(1.5, 4), Model: PredictionModel.Markov, Decision: DecisionPolicy.Weighted, Temperature: 0.05, Deny: 0.4,
        TargetPolicy: TargetPolicy.BestResponse, LockSpeed: LockSpeed.Medium, DuelAccuracyMean: 0.6, DuelAccuracySd: 0.15, AimRead: 0.3, Trust: 0.6);

    public static readonly MindProfile M8 = new(
        "M8", "Reads your rhythm, sharply", Epsilon: 0.38, Habit: Tell(1.5, 1), Model: PredictionModel.Markov, Decision: DecisionPolicy.Weighted, Temperature: 0.03, Deny: 0.5,
        TargetPolicy: TargetPolicy.BestResponse, LockSpeed: LockSpeed.Medium, DuelAccuracyMean: 0.63, DuelAccuracySd: 0.14, AimRead: 0.4, Trust: 0.6);

    public static readonly MindProfile M9 = new(
        "M9", "Rhythm reader, ringed fingers", Epsilon: 0.33, Habit: Tell(1.3, 4, 5), Model: PredictionModel.Markov, Decision: DecisionPolicy.BestResponse, Temperature: 0.03, Deny: 0.5,
        TargetPolicy: TargetPolicy.BestResponse, LockSpeed: LockSpeed.Fast, DuelAccuracyMean: 0.68, DuelAccuracySd: 0.12, AimRead: 0.5, Trust: 0.6);

    public static readonly MindProfile M10 = new(
        "M10", "Blends every read", Epsilon: 0.25, Habit: null, Model: PredictionModel.Mixture, Decision: DecisionPolicy.Weighted, Temperature: 0.03, Deny: 0.6,
        TargetPolicy: TargetPolicy.BestResponse, LockSpeed: LockSpeed.Fast, DuelAccuracyMean: 0.68, DuelAccuracySd: 0.12, AimRead: 0, Trust: 0.6);

    public static readonly MindProfile M11 = new(
        "M11", "Mixed strategy", Epsilon: 0.2, Habit: null, Model: PredictionModel.Mixture, Decision: DecisionPolicy.Mixed, Temperature: 0.03, Deny: 0.6,
        TargetPolicy: TargetPolicy.BestResponse, LockSpeed: LockSpeed.Fast, DuelAccuracyMean: 0.7, DuelAccuracySd: 0.11, AimRead: 0, Trust: 0.6);

    public static readonly MindProfile M12 = new(
        "M12", "No tells", Epsilon: 0.12, Habit: null, Model: PredictionModel.Mixture, Decision: DecisionPolicy.Mixed, Temperature: 0.03, Deny: 0.7,
        TargetPolicy: TargetPolicy.BestResponse, LockSpeed: LockSpeed.Fastest, DuelAccuracyMean: 0.75, DuelAccuracySd: 0.1, AimRead: 0, Trust: 0.6);

    public static readonly MindProfile M13 = new(
        "M13", "Twin counters", Epsilon: 0.08, Habit: null, Model: PredictionModel.Mixture, Decision: DecisionPolicy.Mixed, Temperature: 0.03, Deny: 0.7,
        TargetPolicy: TargetPolicy.BestResponse, LockSpeed: LockSpeed.Fastest, DuelAccuracyMean: 0.75, DuelAccuracySd: 0.1, AimRead: 0, Trust: 0.65);

    public static readonly MindProfile M14 = new(
        "M14", "The last champion", Epsilon: 0.05, Habit: null, Model: PredictionModel.Mixture, Decision: DecisionPolicy.Mixed, Temperature: 0.03, Deny: 0.8,
        TargetPolicy: TargetPolicy.BestResponse, LockSpeed: LockSpeed.Fastest, DuelAccuracyMean: 0.78, DuelAccuracySd: 0.09, AimRead: 0, Trust: 0.65);

    public static readonly MindProfile M15 = new(
        "M15", "Changes style every round", Epsilon: 0.03, Habit: null, Model: PredictionModel.Mixture, Decision: DecisionPolicy.Mixed, Temperature: 0.03, Deny: 0.8,
        TargetPolicy: TargetPolicy.BestResponse, LockSpeed: LockSpeed.Fastest, DuelAccuracyMean: 0.82, DuelAccuracySd: 0.08, AimRead: 0, Trust: 0.7, StyleSwitch: true);

    public static readonly MindProfile M16 = new(
        "M16", "The Council (group-aware)", Epsilon: 0.03, Habit: null, Model: PredictionModel.Mixture, Decision: DecisionPolicy.Mixed, Temperature: 0.03, Deny: 0.8,
        TargetPolicy: TargetPolicy.BestResponse, LockSpeed: LockSpeed.Fastest, DuelAccuracyMean: 0.82, DuelAccuracySd: 0.08, AimRead: 0, Trust: 0.7, StyleSwitch: true, GroupAware: true);

    /// <summary>M1..M16 in ladder order.</summary>
    public static readonly IReadOnlyList<MindProfile> All = new[] { M1, M2, M3, M4, M5, M6, M7, M8, M9, M10, M11, M12, M13, M14, M15, M16 };

    /// <summary>The mind with this id ("M1".."M16", case-insensitive), or null.</summary>
    public static MindProfile? Get(string id) => All.FirstOrDefault(m => string.Equals(m.Id, id, StringComparison.OrdinalIgnoreCase));

    /// <summary>The mind for a story level (1..16).</summary>
    public static MindProfile ForLevel(int level) => All[Math.Clamp(level, 1, All.Count) - 1];

    /// <summary>
    /// The closest mind to a normal-match bot difficulty, for callers that want to move Chill/Sharp/Oga onto minds later.
    /// <see cref="BotBrain"/> itself is unchanged and still drives normal matches.
    /// </summary>
    public static MindProfile Closest(BotDifficulty difficulty) => difficulty switch
    {
        BotDifficulty.Chill => M1,
        BotDifficulty.Sharp => M4,
        _ => M8,
    };
}
