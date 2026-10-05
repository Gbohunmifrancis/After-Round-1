namespace AfterRound1.Rules.Bots;

/// <summary>
/// The public table as a mind sees it this round: the ruleset, the active roster (with everyone's previous finger, so the
/// no-repeat rule is known), its own id and the targets locked so far (in the finger phase: everyone's target).
/// </summary>
/// <param name="Roster">Players in the round. Inactive players (escaped in elimination) are ignored.</param>
/// <param name="Targets">Locked targets by player id. Target phase: those locked so far; finger phase: all of them.</param>
public sealed record MindView(
    Ruleset Ruleset,
    IReadOnlyList<PlayerRoundState> Roster,
    string SelfId,
    IReadOnlyDictionary<string, int> Targets,
    int RoundIndex)
{
    /// <summary>Per-match salt for style switching (M15/M16); any stable number for the match, e.g. derived from the match seed.</summary>
    public int MatchSalt { get; init; }
}

/// <summary>
/// Story-mode opponent minds (docs/story-mode.md §4, docs/story-mode-minds.md). Static and deterministic for a given
/// <see cref="Random"/>: the same inputs and seed always give the same choices. A mind only reads public information
/// (roster, legal fingers, locked targets, revealed fingers through <see cref="OpponentHistory"/>) and only returns values
/// that pass the same validation a human's do.
/// </summary>
public static class MindBrain
{
    private const int RegretIterations = 120;
    private const int TargetRegretIterations = 32;
    private const double MinProbability = 1e-3;
    private const double TrustGain = 1.5;
    private const double GapPenalty = 30.0;
    private const double GapSlack = 0.03;
    private const double MinTrust = 0.02;

    private enum Component
    {
        None,
        Legal,
        Frequency,
        Markov,
        Aim,
        AimSharp,
    }

    private static readonly Component[] MixtureComponents = { Component.Legal, Component.Frequency, Component.Markov, Component.Aim, Component.AimSharp };

    // Prior log-weights so an empty history leans on the simplest model.
    private static double Prior(Component c) => c switch
    {
        Component.Legal => 0,
        Component.Frequency => -0.4,
        Component.Markov => -0.8,
        Component.Aim => -0.4,
        Component.AimSharp => -0.8,
        _ => 0,
    };

    private static string Key(Component c) => c switch
    {
        Component.Legal => "legal",
        Component.Frequency => "frequency",
        Component.Markov => "markov",
        Component.Aim => "aim",
        Component.AimSharp => "aimSharp",
        _ => "none",
    };

    // ---------------------------------------------------------------------
    // Timing
    // ---------------------------------------------------------------------

    /// <summary>Milliseconds after the target phase opens before the mind locks its target. Fast minds take the best totals first.</summary>
    public static int LockDelayMs(MindProfile profile, Random rng)
    {
        var (min, max) = LockWindowMs(profile.LockSpeed);
        return min + rng.Next(max - min + 1);
    }

    /// <summary>The lock delay window for a speed, in milliseconds.</summary>
    public static (int Min, int Max) LockWindowMs(LockSpeed speed) => speed switch
    {
        LockSpeed.Slow => (7000, 13000),
        LockSpeed.Medium => (3500, 7500),
        LockSpeed.Fast => (1800, 4000),
        _ => (700, 2000),
    };

    /// <summary>Milliseconds after the finger phase opens before the mind locks its finger (cosmetic; the finger is hidden until the reveal).</summary>
    public static int FingerDelayMs(MindProfile profile, Random rng)
    {
        var (min, max) = LockWindowMs(profile.LockSpeed);
        return min / 2 + rng.Next(Math.Max(1, max / 2 - min / 2));
    }

    /// <summary>Slap-duel timing accuracy: N(mean, sd) clamped to [0, 1]. Feed it to <c>SlapDuelEngine.PressTimeForAccuracy</c>.</summary>
    public static double DuelAccuracy(MindProfile profile, Random rng)
    {
        var u1 = 1.0 - rng.NextDouble();
        var u2 = rng.NextDouble();
        var normal = Math.Sqrt(-2 * Math.Log(u1)) * Math.Cos(2 * Math.PI * u2);
        return Math.Clamp(profile.DuelAccuracyMean + profile.DuelAccuracySd * normal, 0, 1);
    }

    // ---------------------------------------------------------------------
    // Style (M15 / M16)
    // ---------------------------------------------------------------------

    /// <summary>The style names a <see cref="MindProfile.StyleSwitch"/> mind rotates through.</summary>
    public static readonly IReadOnlyList<string> Styles = new[] { "exploit", "balanced", "guarded" };

    /// <summary>The style of a style-switching mind this round (stable for the round, so target and finger agree), or "fixed".</summary>
    public static string StyleFor(MindProfile profile, MindView view)
    {
        if (!profile.StyleSwitch)
        {
            return "fixed";
        }

        var h = StableHash(view.SelfId) ^ (uint)(view.MatchSalt * 0x9E3779B1);
        h ^= (uint)view.RoundIndex * 0x85EBCA6Bu;
        h ^= h >> 13;
        h *= 0xC2B2AE35u;
        h ^= h >> 16;
        return Styles[(int)(h % (uint)Styles.Count)];
    }

    /// <summary>The effective parameters this round (style-switching minds change them per round).</summary>
    public static MindProfile Effective(MindProfile profile, MindView view) => StyleFor(profile, view) switch
    {
        "exploit" => profile with { Trust = Math.Min(profile.Trust + 0.2, 0.95), Deny = Math.Max(profile.Deny - 0.2, 0) },
        "guarded" => profile with { Trust = profile.Trust * 0.5, Deny = 1.0 },
        _ => profile,
    };

    // ---------------------------------------------------------------------
    // Target
    // ---------------------------------------------------------------------

    /// <summary>
    /// Picks the mind's target from the snapshot's available (<see cref="TargetStatus.Reachable"/>) targets, or null when none is
    /// available (let the orchestrator auto-select at the deadline). Pass the snapshot built after the earlier locks, so taken
    /// numbers are excluded.
    /// </summary>
    public static int? ChooseTarget(MindProfile profile, RuleSnapshot snapshot, MindView view, IReadOnlyDictionary<string, OpponentHistory>? histories, Random rng)
    {
        var available = snapshot.Targets.Where(t => t.Status == TargetStatus.Reachable).Select(t => t.Target).ToList();
        if (available.Count == 0)
        {
            return null;
        }

        var p = Effective(profile, view);
        if (p.Epsilon > 0 && rng.NextDouble() < p.Epsilon)
        {
            return available[rng.Next(available.Count)];
        }

        if (p.TargetPolicy == TargetPolicy.Random)
        {
            return available[rng.Next(available.Count)];
        }

        var table = Table.Build(p, view, histories, includeAim: false);
        var likely = table.OthersSumForTargets();
        var selfUniform = Uniform(table.SelfLegal, table.Size);
        var totals = Convolve(selfUniform, likely);
        double Likely(int target)
        {
            var s = 0.0;
            for (var raw = 0; raw < totals.Length; raw++)
            {
                if (table.Transform(raw) == target)
                {
                    s += totals[raw];
                }
            }

            return s;
        }

        if (p.TargetPolicy == TargetPolicy.Likely)
        {
            var weights = available.Select(t => Math.Max(Likely(t), 1e-9)).ToList();
            return available[WeightedIndex(weights, rng)];
        }

        // BestResponse: the value of the finger game that follows each candidate target.
        var best = available[0];
        var bestScore = double.NegativeInfinity;
        var humanLikely = TargetDistribution.Targets(view.Roster, view.Ruleset);
        foreach (var t in available)
        {
            double value;
            if (table.Opponents.Count == 1)
            {
                var opp = table.Opponents[0];
                int? u = view.Targets.TryGetValue(opp.Player.PlayerId, out var locked) ? locked : GuessOpponentTarget(available, t, humanLikely);
                value = p.Decision == DecisionPolicy.Mixed
                    ? RestrictedGame(table, opp, t, u, p.Deny, table.Trust(opp, p), TargetRegretIterations).Value
                    : MaxEv(table, t, p.Deny);
            }
            else
            {
                value = MaxEv(table, t, p.Deny);
            }

            var score = value + 1e-3 * Likely(t);
            if (score > bestScore + 1e-12)
            {
                bestScore = score;
                best = t;
            }
        }

        return best;
    }

    private static int? GuessOpponentTarget(List<int> available, int mine, IReadOnlyDictionary<int, double> likely)
    {
        int? best = null;
        var bestP = double.NegativeInfinity;
        foreach (var t in available)
        {
            if (t == mine)
            {
                continue;
            }

            var pr = likely.GetValueOrDefault(t);
            if (pr > bestP)
            {
                bestP = pr;
                best = t;
            }
        }

        return best;
    }

    // ---------------------------------------------------------------------
    // Finger
    // ---------------------------------------------------------------------

    /// <summary>Picks the mind's finger for this round: always one of its legal values (range, zero rule, no-repeat).</summary>
    public static int ChooseFinger(MindProfile profile, MindView view, IReadOnlyDictionary<string, OpponentHistory>? histories, Random rng)
    {
        var dist = FingerStrategy(profile, view, histories);
        var roll = rng.NextDouble();
        var last = -1;
        for (var v = 0; v < dist.Length; v++)
        {
            if (dist[v] <= 0)
            {
                continue;
            }

            last = v;
            roll -= dist[v];
            if (roll <= 0)
            {
                return v;
            }
        }

        return last;
    }

    /// <summary>The mind's probability for each of its fingers this round (index = finger value; zero for illegal values).</summary>
    public static double[] FingerStrategy(MindProfile profile, MindView view, IReadOnlyDictionary<string, OpponentHistory>? histories)
    {
        var p = Effective(profile, view);
        var table = Table.Build(p, view, histories, includeAim: true);
        var legal = table.SelfLegal;
        var size = table.Size;
        var uniform = Uniform(legal, size);
        var target = view.Targets.TryGetValue(view.SelfId, out var t) ? t : (int?)null;

        double[] pi;
        if (p.Decision == DecisionPolicy.Random || target is null)
        {
            pi = (double[])uniform.Clone();
        }
        else if (p.Decision == DecisionPolicy.Mixed && table.Opponents.Count == 1)
        {
            var opp = table.Opponents[0];
            int? u = view.Targets.TryGetValue(opp.Player.PlayerId, out var ut) ? ut : null;
            pi = RestrictedGame(table, opp, target.Value, u, p.Deny, table.Trust(opp, p), RegretIterations).Strategy;
        }
        else
        {
            var ev = Ev(table, target.Value, p.Deny);
            pi = new double[size];
            if (p.Decision == DecisionPolicy.BestResponse)
            {
                var max = legal.Max(f => ev[f]);
                foreach (var f in legal.Where(f => ev[f] >= max - 1e-9))
                {
                    pi[f] = 1;
                }
            }
            else
            {
                var temperature = Math.Max(p.Temperature, 1e-4);
                var max = legal.Max(f => ev[f]);
                foreach (var f in legal)
                {
                    pi[f] = Math.Exp((ev[f] - max) / temperature);
                }
            }
        }

        if (p.Habit is { } habit)
        {
            foreach (var f in legal)
            {
                pi[f] *= f < habit.Count ? Math.Max(habit[f], 0) : 1;
            }
        }

        Normalize(pi, uniform);
        if (p.Epsilon > 0)
        {
            for (var v = 0; v < size; v++)
            {
                pi[v] = (1 - p.Epsilon) * pi[v] + p.Epsilon * uniform[v];
            }
        }

        return pi;
    }

    // ---------------------------------------------------------------------
    // Learning
    // ---------------------------------------------------------------------

    /// <summary>
    /// After the reveal: teaches the mind about every opponent from this round's revealed fingers. Call it with the same view the
    /// finger phase used (roster with previous fingers, all targets) and the histories passed to <see cref="ChooseFinger"/>, before
    /// the next round. It scores each prediction model, measures whether the opponent is beating the mind's model (the payoff gap
    /// that lowers a Mixed mind's trust), then adds the fingers to the counts. Missing histories are created.
    /// </summary>
    /// <param name="revealedFingers">Revealed finger by player id (the mind's own entry is ignored).</param>
    public static void ObserveRound(MindProfile profile, MindView view, IReadOnlyDictionary<string, int> revealedFingers, IDictionary<string, OpponentHistory> histories)
    {
        var opponents = view.Roster.Where(r => r.IsActive && r.PlayerId != view.SelfId && revealedFingers.ContainsKey(r.PlayerId)).ToList();
        if (opponents.Count == 0 || view.Roster.All(r => r.PlayerId != view.SelfId))
        {
            return;
        }

        foreach (var o in opponents)
        {
            if (!histories.TryGetValue(o.PlayerId, out var h) || h is null)
            {
                histories[o.PlayerId] = new OpponentHistory();
            }
        }

        var readOnly = histories.ToDictionary(kv => kv.Key, kv => kv.Value);
        double? gap = null;
        // Only a mixture mind uses the gap (it sets a Mixed mind's trust), so others skip the extra work.
        if (profile.Model == PredictionModel.Mixture
            && view.Targets.TryGetValue(view.SelfId, out var target)
            && opponents.Count == view.Roster.Count(r => r.IsActive) - 1)
        {
            // Expected vs realized payoff of the strategy it actually played, with Deny = 1 (the real game), in probabilities.
            var x = FingerStrategy(profile, view, readOnly);
            var table = Table.Build(Effective(profile, view), view, readOnly, includeAim: true);
            var deny = view.Roster.Where(r => r.IsActive && r.PlayerId != view.SelfId && view.Targets.ContainsKey(r.PlayerId))
                .Select(r => view.Targets[r.PlayerId]).ToHashSet();
            double Payoff(int raw)
            {
                var t = table.Transform(raw);
                return t == target ? 1 : deny.Contains(t) ? -1 : 0;
            }

            var predicted = table.OthersSum();
            var actual = opponents.Sum(o => revealedFingers[o.PlayerId]);
            double expected = 0, realized = 0;
            for (var a = 0; a < x.Length; a++)
            {
                if (x[a] <= 0)
                {
                    continue;
                }

                realized += x[a] * Payoff(a + actual);
                for (var s = 0; s < predicted.Length; s++)
                {
                    expected += x[a] * predicted[s] * Payoff(a + s);
                }
            }

            gap = expected - realized;
        }

        foreach (var o in opponents)
        {
            var h = histories[o.PlayerId];
            ObserveFinger(h, view, o.PlayerId, revealedFingers[o.PlayerId]);
            if (gap is { } g)
            {
                h.RecordGap(g);
            }
        }
    }

    /// <summary>
    /// Low-level: records one opponent's revealed finger (model scores, then counts) without the payoff gap. Prefer
    /// <see cref="ObserveRound"/>; this is for tools that track a player without a mind.
    /// </summary>
    public static void ObserveFinger(OpponentHistory history, MindView view, string opponentId, int revealedFinger)
    {
        history.Normalize();
        var opp = view.Roster.FirstOrDefault(p => p.PlayerId == opponentId);
        if (opp is null)
        {
            return;
        }

        if (revealedFinger >= 0 && revealedFinger < OpponentHistory.Fingers && view.Roster.Any(p => p.PlayerId == view.SelfId))
        {
            var table = Table.Build(MindProfiles.M16, view, new Dictionary<string, OpponentHistory> { [opponentId] = history }, includeAim: true, allComponents: true);
            var o = table.Opponents.FirstOrDefault(x => x.Player.PlayerId == opponentId);
            if (o is not null)
            {
                var ll = new Dictionary<string, double>();
                foreach (var c in MixtureComponents)
                {
                    if (o.Components.TryGetValue(c, out var q))
                    {
                        ll[Key(c)] = Math.Log(Math.Max(q[revealedFinger], MinProbability));
                    }
                }

                ll["mixture"] = Math.Log(Math.Max(o.Prediction[revealedFinger], MinProbability));
                history.RecordScores(ll);
            }
        }

        history.RecordFinger(revealedFinger, opp.PreviousFingerValue);
    }

    /// <summary>The mind's predicted distribution of an opponent's finger (index = finger value), as used in its decisions.</summary>
    public static double[] PredictFinger(MindProfile profile, MindView view, string opponentId, IReadOnlyDictionary<string, OpponentHistory>? histories)
    {
        var table = Table.Build(Effective(profile, view), view, histories, includeAim: view.Targets.ContainsKey(view.SelfId));
        var o = table.Opponents.FirstOrDefault(x => x.Player.PlayerId == opponentId)
                ?? throw new ArgumentException($"{opponentId} is not an active opponent", nameof(opponentId));
        return (double[])o.Prediction.Clone();
    }

    // ---------------------------------------------------------------------
    // Values
    // ---------------------------------------------------------------------

    /// <summary>EV of each own finger: P(hit own target) − λ·P(any opponent hits a known target), over the convolved predictions.</summary>
    private static double[] Ev(Table table, int target, double deny)
    {
        var sum = table.OthersSum();
        var ev = new double[table.Size];
        foreach (var f in table.SelfLegal)
        {
            var e = 0.0;
            for (var s = 0; s < sum.Length; s++)
            {
                if (sum[s] == 0)
                {
                    continue;
                }

                var total = table.Transform(f + s);
                if (total == target)
                {
                    e += sum[s];
                }
                else if (deny > 0 && table.DenySet.Contains(total))
                {
                    e -= deny * sum[s];
                }
            }

            ev[f] = e;
        }

        return ev;
    }

    private static double MaxEv(Table table, int target, double deny)
    {
        var ev = Ev(table, target, deny);
        return table.SelfLegal.Max(f => ev[f]);
    }

    /// <summary>
    /// Restricted Nash response for 1v1: the mind's mixed strategy x against an opponent who plays the prediction q with
    /// probability <paramref name="trust"/> and a free (adversarial) strategy y otherwise. Regret matching+ with linear averaging.
    /// </summary>
    private static (double[] Strategy, double Value) RestrictedGame(Table table, Opponent opp, int target, int? oppTarget, double deny, double trust, int iterations)
    {
        var a = table.SelfLegal;
        var b = opp.Legal;
        int na = a.Count, nb = b.Count;
        var m = new double[na * nb];
        for (var i = 0; i < na; i++)
        {
            for (var k = 0; k < nb; k++)
            {
                var total = table.Transform(a[i] + b[k]);
                m[i * nb + k] = total == target ? 1 : oppTarget is { } u && total == u ? -deny : 0;
            }
        }

        var q = new double[nb];
        for (var k = 0; k < nb; k++)
        {
            q[k] = opp.Prediction[b[k]];
        }

        Normalize(q, null);

        var rx = new double[na];
        var ry = new double[nb];
        var x = new double[na];
        var y = new double[nb];
        var z = new double[nb];
        var sx = new double[na];
        var sy = new double[nb];
        var ux = new double[na];
        var uy = new double[nb];
        for (var it = 1; it <= iterations; it++)
        {
            FromRegrets(rx, x);
            FromRegrets(ry, y);
            for (var k = 0; k < nb; k++)
            {
                z[k] = trust * q[k] + (1 - trust) * y[k];
            }

            var vx = 0.0;
            for (var i = 0; i < na; i++)
            {
                var u = 0.0;
                for (var k = 0; k < nb; k++)
                {
                    u += m[i * nb + k] * z[k];
                }

                ux[i] = u;
                vx += x[i] * u;
            }

            var vy = 0.0;
            for (var k = 0; k < nb; k++)
            {
                var u = 0.0;
                for (var i = 0; i < na; i++)
                {
                    u -= x[i] * m[i * nb + k];
                }

                uy[k] = u;
                vy += y[k] * u;
            }

            for (var i = 0; i < na; i++)
            {
                rx[i] = Math.Max(rx[i] + ux[i] - vx, 0);
                sx[i] += it * x[i];
            }

            for (var k = 0; k < nb; k++)
            {
                ry[k] = Math.Max(ry[k] + uy[k] - vy, 0);
                sy[k] += it * y[k];
            }
        }

        Normalize(sx, null);
        Normalize(sy, null);
        var value = 0.0;
        for (var i = 0; i < na; i++)
        {
            for (var k = 0; k < nb; k++)
            {
                value += sx[i] * m[i * nb + k] * (trust * q[k] + (1 - trust) * sy[k]);
            }
        }

        var strategy = new double[table.Size];
        for (var i = 0; i < na; i++)
        {
            strategy[a[i]] = sx[i];
        }

        return (strategy, value);
    }

    private static void FromRegrets(double[] regrets, double[] into)
    {
        var s = 0.0;
        foreach (var r in regrets)
        {
            s += r;
        }

        for (var i = 0; i < regrets.Length; i++)
        {
            into[i] = s > 0 ? regrets[i] / s : 1.0 / regrets.Length;
        }
    }

    // ---------------------------------------------------------------------
    // The table: legal sets and predictions for everyone
    // ---------------------------------------------------------------------

    private sealed class Opponent
    {
        public required PlayerRoundState Player { get; init; }
        public required IReadOnlyList<int> Legal { get; init; }
        public required OpponentHistory History { get; init; }
        public required double[] Prediction { get; init; }
        public required Dictionary<Component, double[]> Components { get; init; }
    }

    private sealed class Table
    {
        public required Ruleset Ruleset { get; init; }
        public required int Size { get; init; }
        public required IReadOnlyList<int> SelfLegal { get; init; }
        public required List<Opponent> Opponents { get; init; }
        public required HashSet<int> DenySet { get; init; }
        public required bool TrustModels { get; init; }

        public int Transform(int raw) => Ruleset.TargetTransform == TargetTransform.Raw ? raw : RulesEngine.TransformTotal(raw, Ruleset);

        public double[] OthersSum()
        {
            double[] sum = { 1.0 };
            foreach (var o in Opponents)
            {
                sum = Convolve(sum, o.Prediction);
            }

            return sum;
        }

        public double[] OthersSumForTargets() => OthersSum();

        /// <summary>
        /// How much a Mixed mind trusts its prediction of <paramref name="o"/>: its base trust, raised when the mixture predicts better
        /// than uniform-legal, lowered when the opponent does better against it than the model expected (it is being read).
        /// </summary>
        public double Trust(Opponent o, MindProfile p)
        {
            if (!TrustModels)
            {
                return p.Trust;
            }

            var h = o.History;
            var advantage = (h.Score("mixture") - h.Score("legal")) / Math.Max(h.ScoreWeight, 1);
            var gap = h.PayoffGap / Math.Max(h.GapWeight, 1);
            var trust = Math.Clamp(p.Trust + TrustGain * advantage, 0, 0.97);
            return Math.Max(MinTrust, trust * Math.Exp(-GapPenalty * Math.Max(0, gap - GapSlack)));
        }

        public static Table Build(MindProfile p, MindView view, IReadOnlyDictionary<string, OpponentHistory>? histories, bool includeAim, bool allComponents = false)
        {
            var rs = view.Ruleset;
            var size = rs.FingerMax + 1;
            var self = view.Roster.FirstOrDefault(r => r.PlayerId == view.SelfId)
                       ?? throw new ArgumentException($"{view.SelfId} is not in the roster", nameof(view));
            var selfLegal = RulesEngine.GetFeasibleFingerValues(self, rs).LegalValues;
            var active = view.Roster.Where(r => r.IsActive && r.PlayerId != view.SelfId).ToList();
            var groupBlind = active.Count > 1 && !p.GroupAware;
            var model = groupBlind ? PredictionModel.Legal : p.Model;
            var legalSets = active.ToDictionary(o => o.PlayerId, o => RulesEngine.GetFeasibleFingerValues(o, rs).LegalValues);
            var uniforms = active.ToDictionary(o => o.PlayerId, o => Uniform(legalSets[o.PlayerId], size));
            var selfUniform = Uniform(selfLegal, size);

            var opponents = new List<Opponent>();
            foreach (var o in active)
            {
                var history = histories?.GetValueOrDefault(o.PlayerId) ?? new OpponentHistory();
                history.Normalize();
                var legal = legalSets[o.PlayerId];
                var components = new Dictionary<Component, double[]>();
                var wanted = model switch
                {
                    PredictionModel.None => new[] { Component.None },
                    PredictionModel.Legal => new[] { Component.Legal },
                    PredictionModel.Frequency => new[] { Component.Frequency },
                    PredictionModel.Markov => new[] { Component.Markov },
                    _ => MixtureComponents,
                };

                // Aim needs the opponent's target; the score bookkeeping wants every component.
                double[]? othersForAim = null;
                if (includeAim && view.Targets.ContainsKey(o.PlayerId))
                {
                    othersForAim = selfUniform;
                    foreach (var other in active.Where(x => x.PlayerId != o.PlayerId))
                    {
                        othersForAim = Convolve(othersForAim, uniforms[other.PlayerId]);
                    }
                }

                var computed = allComponents ? wanted.Concat(MixtureComponents).Distinct()
                    : p.AimRead > 0 && model != PredictionModel.Mixture ? wanted.Append(Component.Aim)
                    : wanted;
                foreach (var c in computed)
                {
                    var q = c switch
                    {
                        Component.None => Enumerable.Range(0, size).Select(v => v >= rs.EffectiveFingerMin ? 1.0 : 0).ToArray(),
                        Component.Legal => uniforms[o.PlayerId],
                        Component.Frequency => Frequency(history, legal, size),
                        Component.Markov => Markov(history, legal, size, o.PreviousFingerValue),
                        Component.Aim or Component.AimSharp when othersForAim is not null =>
                            Aim(view, o.PlayerId, legal, size, othersForAim, c == Component.AimSharp),
                        _ => null,
                    };
                    if (q is not null)
                    {
                        Normalize(q, uniforms[o.PlayerId]);
                        components[c] = q;
                    }
                }

                double[] prediction;
                if (model == PredictionModel.Mixture)
                {
                    prediction = new double[size];
                    var available = MixtureComponents.Where(components.ContainsKey).ToList();
                    var logW = available.Select(c => Prior(c) + history.Score(Key(c))).ToList();
                    var max = logW.Max();
                    var w = logW.Select(l => Math.Exp(l - max)).ToList();
                    var ws = w.Sum();
                    for (var i = 0; i < available.Count; i++)
                    {
                        var q = components[available[i]];
                        for (var v = 0; v < size; v++)
                        {
                            prediction[v] += w[i] / ws * q[v];
                        }
                    }
                }
                else
                {
                    prediction = components[wanted[0]];
                    if (p.AimRead > 0 && components.TryGetValue(Component.Aim, out var aim))
                    {
                        prediction = prediction.Select((v, i) => (1 - p.AimRead) * v + p.AimRead * aim[i]).ToArray();
                    }
                }

                opponents.Add(new Opponent { Player = o, Legal = legal, History = history, Prediction = prediction, Components = components });
            }

            var deny = new HashSet<int>();
            if (!groupBlind)
            {
                foreach (var o in active)
                {
                    if (view.Targets.TryGetValue(o.PlayerId, out var u))
                    {
                        deny.Add(u);
                    }
                }
            }

            return new Table
            {
                Ruleset = rs,
                Size = size,
                SelfLegal = selfLegal,
                Opponents = opponents,
                DenySet = deny,
                TrustModels = model == PredictionModel.Mixture,
            };
        }

        private static double[] Frequency(OpponentHistory h, IReadOnlyList<int> legal, int size)
        {
            var q = new double[size];
            foreach (var v in legal)
            {
                q[v] = (v < h.Counts.Length ? h.Counts[v] : 0) + 1.0;
            }

            return q;
        }

        private static double[] Markov(OpponentHistory h, IReadOnlyList<int> legal, int size, int? previous)
        {
            var freq = Frequency(h, legal, size);
            Normalize(freq, null);
            if (previous is not { } prev || prev < 0 || prev >= h.Transitions.Length)
            {
                return freq;
            }

            var row = h.Transitions[prev];
            var q = new double[size];
            var n = 0.0;
            foreach (var v in legal)
            {
                var c = v < row.Length ? row[v] : 0;
                q[v] = c + 0.5;
                n += c;
            }

            Normalize(q, null);
            var w = n / (n + 3.0);
            for (var v = 0; v < size; v++)
            {
                q[v] = w * q[v] + (1 - w) * freq[v];
            }

            return q;
        }

        /// <summary>The opponent plays for their own number against uniform-legal everyone else (and avoids handing out other numbers).</summary>
        private static double[] Aim(MindView view, string opponentId, IReadOnlyList<int> legal, int size, double[] others, bool sharp)
        {
            var rs = view.Ruleset;
            var own = view.Targets[opponentId];
            var otherTargets = view.Targets.Where(kv => kv.Key != opponentId).Select(kv => kv.Value).ToHashSet();
            var beta = sharp ? 45.0 : 10.0;
            var deny = sharp ? 1.0 : 0.5;
            var q = new double[size];
            var scores = new double[size];
            var max = double.NegativeInfinity;
            foreach (var b in legal)
            {
                var s = 0.0;
                for (var raw = 0; raw < others.Length; raw++)
                {
                    if (others[raw] == 0)
                    {
                        continue;
                    }

                    var total = RulesEngine.TransformTotal(raw + b, rs);
                    if (total == own)
                    {
                        s += others[raw];
                    }
                    else if (otherTargets.Contains(total))
                    {
                        s -= deny * others[raw];
                    }
                }

                scores[b] = s;
                max = Math.Max(max, s);
            }

            foreach (var b in legal)
            {
                q[b] = Math.Exp(beta * (scores[b] - max));
            }

            return q;
        }
    }

    // ---------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------

    private static double[] Uniform(IReadOnlyList<int> legal, int size)
    {
        var u = new double[size];
        foreach (var v in legal)
        {
            u[v] = 1.0 / legal.Count;
        }

        return u;
    }

    internal static double[] Convolve(double[] a, double[] b)
    {
        var r = new double[a.Length + b.Length - 1];
        for (var i = 0; i < a.Length; i++)
        {
            if (a[i] == 0)
            {
                continue;
            }

            for (var j = 0; j < b.Length; j++)
            {
                r[i + j] += a[i] * b[j];
            }
        }

        return r;
    }

    private static void Normalize(double[] values, double[]? fallback)
    {
        var s = 0.0;
        foreach (var v in values)
        {
            s += v;
        }

        if (s <= 0 || double.IsNaN(s) || double.IsInfinity(s))
        {
            if (fallback is not null)
            {
                Array.Copy(fallback, values, values.Length);
            }
            else
            {
                Array.Fill(values, 1.0 / values.Length);
            }

            return;
        }

        for (var i = 0; i < values.Length; i++)
        {
            values[i] /= s;
        }
    }

    private static int WeightedIndex(IReadOnlyList<double> weights, Random rng)
    {
        var total = weights.Sum();
        var roll = rng.NextDouble() * total;
        for (var i = 0; i < weights.Count; i++)
        {
            roll -= weights[i];
            if (roll <= 0)
            {
                return i;
            }
        }

        return weights.Count - 1;
    }

    private static uint StableHash(string s)
    {
        var h = 2166136261u;
        foreach (var ch in s)
        {
            h = (h ^ ch) * 16777619u;
        }

        return h;
    }
}
