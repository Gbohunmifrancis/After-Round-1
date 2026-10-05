namespace AfterRound1.Rules.Bots;

/// <summary>
/// What a mind knows about one opponent: how often they lay each finger, what they play after each finger, and how well each
/// prediction model has been doing on them. Built only from revealed fingers (public information).
/// <para>
/// Plain arrays and a dictionary with public setters, so it round-trips through System.Text.Json (e.g. a Postgres jsonb column).
/// The API keeps one per human player for story mode and passes it to every mind that player faces; see docs/story-mode-minds.md.
/// </para>
/// </summary>
public sealed class OpponentHistory
{
    /// <summary>Finger values 0..5.</summary>
    public const int Fingers = 6;

    /// <summary>Per-observation decay of the model scores, so the mixture follows an opponent who changes style.</summary>
    public const double ScoreDecay = 0.85;

    /// <summary>Per-round decay of <see cref="PayoffGap"/>: slower than the scores, so a mind that was caught out stays careful for a while.</summary>
    public const double GapDecay = 0.93;

    /// <summary>Model score keys (see <see cref="ModelScores"/>).</summary>
    public static readonly IReadOnlyList<string> ModelKeys = new[] { "legal", "frequency", "markov", "aim", "aimSharp", "mixture" };

    /// <summary>Finger counts, index = finger value (decayed when carried into a new match).</summary>
    public double[] Counts { get; set; } = new double[Fingers];

    /// <summary>Transition counts: <c>Transitions[prev][next]</c>.</summary>
    public double[][] Transitions { get; set; } = NewMatrix();

    /// <summary>Decayed log-likelihood of each prediction model on this opponent's revealed fingers (keys in <see cref="ModelKeys"/>).</summary>
    public Dictionary<string, double> ModelScores { get; set; } = new();

    /// <summary>Decayed number of observations behind <see cref="ModelScores"/>.</summary>
    public double ScoreWeight { get; set; }

    /// <summary>
    /// Decayed sum of (expected − realized) payoff of the mind's strategy against this opponent, in probabilities: positive when the
    /// opponent does better against the mind than its model predicted (the mind is being read), so a Mixed mind trusts its model less.
    /// </summary>
    public double PayoffGap { get; set; }

    /// <summary>Decayed number of rounds behind <see cref="PayoffGap"/>.</summary>
    public double GapWeight { get; set; }

    /// <summary>Fingers observed, all time (not decayed).</summary>
    public int Observations { get; set; }

    /// <summary>Matches this history has been carried through (incremented by <see cref="CarryForward"/>).</summary>
    public int Matches { get; set; }

    public double TotalCount
    {
        get
        {
            var s = 0.0;
            foreach (var c in Counts)
            {
                s += c;
            }

            return s;
        }
    }

    public double RowCount(int prev)
    {
        if (prev < 0 || prev >= Fingers)
        {
            return 0;
        }

        var s = 0.0;
        foreach (var c in Transitions[prev])
        {
            s += c;
        }

        return s;
    }

    public double Score(string key) => ModelScores.GetValueOrDefault(key);

    /// <summary>Adds one revealed finger (and its transition from <paramref name="previous"/>, when known). Values outside 0..5 are ignored.</summary>
    public void RecordFinger(int finger, int? previous)
    {
        if (finger < 0 || finger >= Fingers)
        {
            return;
        }

        Normalize();
        Counts[finger] += 1;
        if (previous is { } p && p >= 0 && p < Fingers)
        {
            Transitions[p][finger] += 1;
        }

        Observations++;
    }

    /// <summary>Adds one observation's log-likelihoods to the decayed model scores.</summary>
    public void RecordScores(IReadOnlyDictionary<string, double> logLikelihoods)
    {
        foreach (var key in ModelScores.Keys.ToList())
        {
            ModelScores[key] *= ScoreDecay;
        }

        foreach (var (key, ll) in logLikelihoods)
        {
            ModelScores[key] = ModelScores.GetValueOrDefault(key) + ll;
        }

        ScoreWeight = ScoreWeight * ScoreDecay + 1;
    }

    /// <summary>Adds one round's payoff gap (see <see cref="PayoffGap"/>).</summary>
    public void RecordGap(double gap)
    {
        PayoffGap = PayoffGap * GapDecay + gap;
        GapWeight = GapWeight * GapDecay + 1;
    }

    /// <summary>
    /// A copy for the opponent's next match: counts and transitions scaled by <paramref name="weight"/> (older matches fade),
    /// model scores kept at a smaller weight. Use 0 to forget everything, 1 to keep it all.
    /// </summary>
    public OpponentHistory CarryForward(double weight = 0.5)
    {
        weight = Math.Clamp(weight, 0, 1);
        Normalize();
        var copy = new OpponentHistory
        {
            Counts = Counts.Select(c => c * weight).ToArray(),
            Transitions = Transitions.Select(r => r.Select(c => c * weight).ToArray()).ToArray(),
            ModelScores = ModelScores.ToDictionary(kv => kv.Key, kv => kv.Value * weight * 0.5),
            ScoreWeight = ScoreWeight * weight * 0.5,
            PayoffGap = PayoffGap * weight * 0.5,
            GapWeight = GapWeight * weight * 0.5,
            Observations = Observations,
            Matches = Matches + 1,
        };
        return copy;
    }

    /// <summary>Deep copy.</summary>
    public OpponentHistory Clone()
    {
        Normalize();
        return new OpponentHistory
        {
            Counts = (double[])Counts.Clone(),
            Transitions = Transitions.Select(r => (double[])r.Clone()).ToArray(),
            ModelScores = new Dictionary<string, double>(ModelScores),
            ScoreWeight = ScoreWeight,
            PayoffGap = PayoffGap,
            GapWeight = GapWeight,
            Observations = Observations,
            Matches = Matches,
        };
    }

    /// <summary>Repairs shapes after deserialising old or hand-edited data.</summary>
    public void Normalize()
    {
        if (Counts is not { Length: Fingers })
        {
            var c = new double[Fingers];
            if (Counts is not null)
            {
                Array.Copy(Counts, c, Math.Min(Counts.Length, Fingers));
            }

            Counts = c;
        }

        if (Transitions is not { Length: Fingers } || Transitions.Any(r => r is not { Length: Fingers }))
        {
            var m = NewMatrix();
            if (Transitions is not null)
            {
                for (var i = 0; i < Math.Min(Transitions.Length, Fingers); i++)
                {
                    if (Transitions[i] is { } row)
                    {
                        Array.Copy(row, m[i], Math.Min(row.Length, Fingers));
                    }
                }
            }

            Transitions = m;
        }

        ModelScores ??= new Dictionary<string, double>();
    }

    private static double[][] NewMatrix() => Enumerable.Range(0, Fingers).Select(_ => new double[Fingers]).ToArray();
}
