namespace AfterRound1.Rules.Bots;

/// <summary>
/// A seat's decision policy for simulated matches: a story mind or a scripted "human" baseline. One instance per seat per match
/// (it may keep state between rounds); <see cref="MatchSimulator"/> drives it through the real <see cref="RulesEngine"/>.
/// </summary>
public interface IFingerPolicy
{
    string Name { get; }

    /// <summary>Called once before the first round.</summary>
    void BeginMatch(string selfId, int matchSalt);

    /// <summary>How long after the target phase opens this seat locks its target (lower locks first; targets are unique).</summary>
    int LockDelayMs(Random rng);

    /// <summary>A target from the snapshot's available targets, or null to be auto-selected.</summary>
    int? ChooseTarget(RuleSnapshot snapshot, MindView view, Random rng);

    int ChooseFinger(MindView view, Random rng);

    /// <summary>After the reveal: the finger-phase view and the round result (every revealed finger).</summary>
    void Observe(MindView view, RoundResult result);
}

/// <summary>A story mind in a seat. Pass <paramref name="histories"/> to carry what it learns across matches (e.g. a story run).</summary>
public sealed class MindPolicy(MindProfile profile, Dictionary<string, OpponentHistory>? histories = null) : IFingerPolicy
{
    private readonly Dictionary<string, OpponentHistory> _histories = histories ?? new Dictionary<string, OpponentHistory>();
    private readonly bool _carry = histories is not null;
    private int _salt;

    public MindProfile Profile => profile;

    public string Name => profile.Id;

    public IReadOnlyDictionary<string, OpponentHistory> Histories => _histories;

    public void BeginMatch(string selfId, int matchSalt)
    {
        _salt = matchSalt;
        if (!_carry)
        {
            _histories.Clear();
        }
    }

    public int LockDelayMs(Random rng) => MindBrain.LockDelayMs(profile, rng);

    public int? ChooseTarget(RuleSnapshot snapshot, MindView view, Random rng) =>
        MindBrain.ChooseTarget(profile, snapshot, view with { MatchSalt = _salt }, _histories, rng);

    public int ChooseFinger(MindView view, Random rng) => MindBrain.ChooseFinger(profile, view with { MatchSalt = _salt }, _histories, rng);

    public void Observe(MindView view, RoundResult result) =>
        MindBrain.ObserveRound(profile, view with { MatchSalt = _salt }, result.Players.ToDictionary(p => p.PlayerId, p => p.FingerValue), _histories);
}

/// <summary>Scripted "human" baselines for balance simulations.</summary>
public static class Baselines
{
    /// <summary>Human lock delay: 2.5–9 s.</summary>
    public static int HumanLockDelayMs(Random rng) => 2500 + rng.Next(6501);

    internal static IReadOnlyList<int> Available(RuleSnapshot s) => s.Targets.Where(t => t.Status == TargetStatus.Reachable).Select(t => t.Target).ToList();

    internal static IReadOnlyList<int> Legal(MindView view) =>
        RulesEngine.GetFeasibleFingerValues(view.Roster.First(p => p.PlayerId == view.SelfId), view.Ruleset).LegalValues;

    /// <summary>Samples an available target in proportion to its likelihood under uniform-legal play (how most people pick).</summary>
    internal static int? LikelyTarget(RuleSnapshot s, MindView view, Random rng)
    {
        var available = Available(s);
        if (available.Count == 0)
        {
            return null;
        }

        var dist = TargetDistribution.Targets(view.Roster, view.Ruleset);
        var w = available.Select(t => Math.Max(dist.GetValueOrDefault(t), 1e-9)).ToList();
        var roll = rng.NextDouble() * w.Sum();
        for (var i = 0; i < w.Count; i++)
        {
            roll -= w[i];
            if (roll <= 0)
            {
                return available[i];
            }
        }

        return available[^1];
    }

    /// <summary>The most likely available target under uniform-legal play (ties at random).</summary>
    internal static int? MostLikelyTarget(RuleSnapshot s, MindView view, Random rng)
    {
        var available = Available(s);
        if (available.Count == 0)
        {
            return null;
        }

        var dist = TargetDistribution.Targets(view.Roster, view.Ruleset);
        var max = available.Max(t => dist.GetValueOrDefault(t));
        var best = available.Where(t => dist.GetValueOrDefault(t) >= max - 1e-12).ToList();
        return best[rng.Next(best.Count)];
    }

    internal static int Pick(IReadOnlyList<int> values, IReadOnlyList<double> weights, Random rng)
    {
        var roll = rng.NextDouble() * weights.Sum();
        for (var i = 0; i < values.Count; i++)
        {
            roll -= weights[i];
            if (roll <= 0)
            {
                return values[i];
            }
        }

        return values[^1];
    }
}

/// <summary>Random target, uniformly random legal finger.</summary>
public sealed class RandomLegalPolicy : IFingerPolicy
{
    public string Name => "RandomLegal";

    public void BeginMatch(string selfId, int matchSalt)
    {
    }

    public int LockDelayMs(Random rng) => Baselines.HumanLockDelayMs(rng);

    public int? ChooseTarget(RuleSnapshot snapshot, MindView view, Random rng)
    {
        var a = Baselines.Available(snapshot);
        return a.Count == 0 ? null : a[rng.Next(a.Count)];
    }

    public int ChooseFinger(MindView view, Random rng)
    {
        var legal = Baselines.Legal(view);
        return legal[rng.Next(legal.Count)];
    }

    public void Observe(MindView view, RoundResult result)
    {
    }
}

/// <summary>Favourite fingers (default: loves 2, then 3), likely targets, never aims.</summary>
public sealed class HabitPolicy(IReadOnlyList<double>? weights = null) : IFingerPolicy
{
    private readonly IReadOnlyList<double> _weights = weights ?? new[] { 1.0, 1, 6, 4, 1, 1 };

    public string Name => "Habit";

    public void BeginMatch(string selfId, int matchSalt)
    {
    }

    public int LockDelayMs(Random rng) => Baselines.HumanLockDelayMs(rng);

    public int? ChooseTarget(RuleSnapshot snapshot, MindView view, Random rng) => Baselines.LikelyTarget(snapshot, view, rng);

    public int ChooseFinger(MindView view, Random rng)
    {
        var legal = Baselines.Legal(view);
        return Baselines.Pick(legal, legal.Select(v => v < _weights.Count ? _weights[v] : 1).ToList(), rng);
    }

    public void Observe(MindView view, RoundResult result)
    {
    }
}

/// <summary>Repeats a cycle of fingers (default 1, 4, 2), likely targets, never aims.</summary>
public sealed class PatternPolicy(IReadOnlyList<int>? cycle = null) : IFingerPolicy
{
    private readonly IReadOnlyList<int> _cycle = cycle ?? new[] { 1, 4, 2 };
    private int _i;

    public string Name => "Pattern";

    public void BeginMatch(string selfId, int matchSalt) => _i = 0;

    public int LockDelayMs(Random rng) => Baselines.HumanLockDelayMs(rng);

    public int? ChooseTarget(RuleSnapshot snapshot, MindView view, Random rng) => Baselines.LikelyTarget(snapshot, view, rng);

    public int ChooseFinger(MindView view, Random rng)
    {
        var legal = Baselines.Legal(view);
        var next = _cycle[_i % _cycle.Count];
        _i++;
        return legal.Contains(next) ? next : legal[rng.Next(legal.Count)];
    }

    public void Observe(MindView view, RoundResult result)
    {
    }
}

/// <summary>
/// A sharp human: takes the most likely total, then lays the finger with the best chance of hitting it against uniform-legal
/// opponents, avoiding fingers that hand an opponent their number (ties at random). Knows the no-repeat rule; doesn't learn.
/// </summary>
public sealed class SmartPolicy : IFingerPolicy
{
    private static readonly MindProfile Brain = new("Smart", "Uniform-legal best response", 0, null, PredictionModel.Legal, DecisionPolicy.BestResponse, 0.01, 1.0, TargetPolicy.Likely, LockSpeed.Medium, 0.6, 0.15, GroupAware: true);

    public string Name => "Smart";

    public void BeginMatch(string selfId, int matchSalt)
    {
    }

    public int LockDelayMs(Random rng) => Baselines.HumanLockDelayMs(rng);

    public int? ChooseTarget(RuleSnapshot snapshot, MindView view, Random rng) => Baselines.MostLikelyTarget(snapshot, view, rng);

    public int ChooseFinger(MindView view, Random rng) => MindBrain.ChooseFinger(Brain, view, null, rng);

    public void Observe(MindView view, RoundResult result)
    {
    }
}

/// <summary>
/// An adaptive human who counts the opponent's fingers (frequency and "what they play after a 2") and best-responds, like
/// a player who has spotted Kpàtá's love of the fist. The baseline that punishes minds with tells.
/// </summary>
public sealed class ReaderPolicy : IFingerPolicy
{
    private static readonly MindProfile Brain = new("Reader", "Counts your fingers", 0, null, PredictionModel.Markov, DecisionPolicy.BestResponse, 0.01, 1.0, TargetPolicy.Likely, LockSpeed.Medium, 0.6, 0.15, GroupAware: true);
    private readonly Dictionary<string, OpponentHistory> _histories = new();

    public string Name => "Reader";

    public void BeginMatch(string selfId, int matchSalt) => _histories.Clear();

    public int LockDelayMs(Random rng) => Baselines.HumanLockDelayMs(rng);

    public int? ChooseTarget(RuleSnapshot snapshot, MindView view, Random rng) => Baselines.MostLikelyTarget(snapshot, view, rng);

    public int ChooseFinger(MindView view, Random rng) => MindBrain.ChooseFinger(Brain, view, _histories, rng);

    public void Observe(MindView view, RoundResult result)
    {
        foreach (var p in result.Players.Where(p => p.PlayerId != view.SelfId))
        {
            if (!_histories.TryGetValue(p.PlayerId, out var h))
            {
                _histories[p.PlayerId] = h = new OpponentHistory();
            }

            h.RecordFinger(p.FingerValue, view.Roster.FirstOrDefault(r => r.PlayerId == p.PlayerId)?.PreviousFingerValue);
        }
    }
}

/// <summary>
/// A typical player: aims like <see cref="SmartPolicy"/> most rounds (<paramref name="focus"/>), plays a random legal finger otherwise,
/// and picks likely targets. The human proxy for the level curve.
/// </summary>
public sealed class CasualPolicy(double focus = 0.6) : IFingerPolicy
{
    private readonly SmartPolicy _smart = new();

    public string Name => "Casual";

    public void BeginMatch(string selfId, int matchSalt)
    {
    }

    public int LockDelayMs(Random rng) => Baselines.HumanLockDelayMs(rng);

    public int? ChooseTarget(RuleSnapshot snapshot, MindView view, Random rng) => Baselines.LikelyTarget(snapshot, view, rng);

    public int ChooseFinger(MindView view, Random rng)
    {
        if (rng.NextDouble() < focus)
        {
            return _smart.ChooseFinger(view, rng);
        }

        var legal = Baselines.Legal(view);
        return legal[rng.Next(legal.Count)];
    }

    public void Observe(MindView view, RoundResult result)
    {
    }
}

/// <summary>
/// Diagnostic, not a fair human: computes the mind's exact mixed strategy for the round (it is a deterministic function of public
/// information) and best-responds to it. Its win rate measures how exploitable a mind is; a good mixed strategy keeps it low.
/// </summary>
public sealed class ExploiterPolicy(MindPolicy victim, string victimId) : IFingerPolicy
{
    private int _salt;

    public string Name => "Exploiter";

    public void BeginMatch(string selfId, int matchSalt) => _salt = matchSalt;

    public int LockDelayMs(Random rng) => Baselines.HumanLockDelayMs(rng);

    public int? ChooseTarget(RuleSnapshot snapshot, MindView view, Random rng) => Baselines.MostLikelyTarget(snapshot, view, rng);

    public int ChooseFinger(MindView view, Random rng)
    {
        var legal = Baselines.Legal(view);
        var mindView = view with { SelfId = victimId, MatchSalt = _salt };
        var pi = MindBrain.FingerStrategy(victim.Profile, mindView, victim.Histories);
        var mine = view.Targets[view.SelfId];
        var theirs = view.Targets[victimId];
        var scores = legal.Select(b =>
        {
            var v = 0.0;
            for (var a = 0; a < pi.Length; a++)
            {
                var total = RulesEngine.TransformTotal(a + b, view.Ruleset);
                v += total == mine ? pi[a] : total == theirs ? -pi[a] : 0;
            }

            return v;
        }).ToList();
        var max = scores.Max();
        var best = legal.Where((_, i) => scores[i] >= max - 1e-9).ToList();
        return best[rng.Next(best.Count)];
    }

    public void Observe(MindView view, RoundResult result)
    {
    }
}

/// <summary>Result of one simulated match.</summary>
public sealed record SimulatedMatch(
    MatchOutcome Outcome,
    IReadOnlyList<string> Winners,
    IReadOnlyList<string> Standings,
    IReadOnlyDictionary<string, int> Scores,
    int Rounds,
    string? LastLoser);

/// <summary>
/// Plays whole matches between policies through the real <see cref="RulesEngine"/>: targets locked in lock-delay order and
/// validated against a fresh snapshot (unique per round), fingers validated with the no-repeat rule, rounds resolved and scored
/// exactly as the server does. 1v1 first-to-N and group elimination (escaped players leave the table; the board shrinks).
/// Throws <see cref="InvalidOperationException"/> if a policy returns an illegal target or finger.
/// </summary>
public static class MatchSimulator
{
    public static SimulatedMatch Play(IReadOnlyList<(string Id, IFingerPolicy Policy)> seats, Ruleset ruleset, int seed, int maxRounds = 200)
    {
        var rngs = seats.Select((_, i) => new Random(unchecked(seed * 7919 + i * 104729 + 17))).ToArray();
        var prev = seats.ToDictionary(s => s.Id, _ => (int?)null);
        var salt = unchecked(seed * 31 + 7);
        foreach (var (id, policy) in seats)
        {
            policy.BeginMatch(id, salt);
        }

        var state = MatchScoreState.Start(ruleset, seats.Select(s => s.Id));
        var round = 0;
        while (!state.IsComplete && round < maxRounds)
        {
            round++;
            var escaped = state.EscapeOrder.ToHashSet();
            var active = seats.Select((s, i) => (s.Id, s.Policy, Index: i)).Where(s => !escaped.Contains(s.Id)).ToList();
            var roster = active.Select(s => new PlayerRoundState(s.Id, prev[s.Id])).ToList();

            var order = active
                .Select(s => (Seat: s, Delay: s.Policy.LockDelayMs(rngs[s.Index])))
                .OrderBy(x => x.Delay)
                .ThenBy(x => x.Seat.Index)
                .Select(x => x.Seat)
                .ToList();

            var selected = new Dictionary<string, int>();
            foreach (var s in order)
            {
                var ctx = new RoundContext(ruleset, round, roster, new Dictionary<string, int>(selected), new Dictionary<int, string>(), new HashSet<int>());
                var snapshot = RulesEngine.BuildRuleSnapshot(ctx);
                var view = new MindView(ruleset, roster, s.Id, new Dictionary<string, int>(selected), round);
                var target = s.Policy.ChooseTarget(snapshot, view, rngs[s.Index]);
                if (target is null)
                {
                    var avail = Baselines.Available(snapshot);
                    if (avail.Count == 0)
                    {
                        throw new InvalidOperationException($"No target left for {s.Id} in round {round}.");
                    }

                    target = avail[rngs[s.Index].Next(avail.Count)];
                }

                var check = RulesEngine.ValidateTargetSelection(new TargetSelection(s.Id, target.Value), ctx);
                if (!check.IsValid || snapshot.Targets.First(t => t.Target == target.Value).Status != TargetStatus.Reachable)
                {
                    throw new InvalidOperationException($"{s.Policy.Name} ({s.Id}) chose illegal target {target} in round {round}: {check.Code}");
                }

                selected[s.Id] = target.Value;
            }

            var fingerViews = new Dictionary<string, MindView>();
            var inputs = new List<PlayerRoundInput>();
            foreach (var s in active)
            {
                var view = new MindView(ruleset, roster, s.Id, selected, round);
                fingerViews[s.Id] = view;
                var finger = s.Policy.ChooseFinger(view, rngs[s.Index]);
                var state0 = roster.First(r => r.PlayerId == s.Id);
                var check = RulesEngine.ValidateFingerSelection(new FingerSelection(s.Id, finger), state0, ruleset);
                if (!check.IsValid || !RulesEngine.GetFeasibleFingerValues(state0, ruleset).LegalValues.Contains(finger))
                {
                    throw new InvalidOperationException($"{s.Policy.Name} ({s.Id}) chose illegal finger {finger} after {prev[s.Id]} in round {round}: {check.Code}");
                }

                inputs.Add(new PlayerRoundInput(s.Id, selected[s.Id], finger, prev[s.Id]));
            }

            var result = RulesEngine.ResolveRound(new RoundInput(ruleset, round, inputs));
            state = RulesEngine.ResolveMatchScore(state, result);
            foreach (var s in active)
            {
                s.Policy.Observe(fingerViews[s.Id], result);
            }

            foreach (var p in result.Players)
            {
                prev[p.PlayerId] = p.FingerValue;
            }
        }

        var outcome = state.IsComplete ? state.Outcome : MatchOutcome.Drawn;
        return new SimulatedMatch(outcome, state.IsComplete ? state.Winners : Array.Empty<string>(), state.Standings, state.Scores, state.RoundsPlayed, state.LastLoser);
    }

    /// <summary>
    /// Plays <paramref name="matches"/> 1v1 matches of <paramref name="a"/> against <paramref name="b"/> (alternating seats) and
    /// returns A's share of the decided matches. Deterministic for a seed; matches run in parallel.
    /// </summary>
    public static double WinRate(Func<IFingerPolicy> a, Func<IFingerPolicy> b, Ruleset ruleset, int matches, int seed)
    {
        var wins = new int[matches];
        var decided = new int[matches];
        Parallel.For(0, matches, i =>
        {
            var pa = a();
            var pb = b();
            var seats = i % 2 == 0
                ? new[] { ("a", pa), ("b", pb) }
                : new[] { ("b", pb), ("a", pa) };
            var r = Play(seats, ruleset, unchecked(seed + i * 9973));
            if (r.Outcome == MatchOutcome.Won)
            {
                decided[i] = 1;
                wins[i] = r.Winners.Contains("a") ? 1 : 0;
            }
        });

        var d = decided.Sum();
        return d == 0 ? 0.5 : wins.Sum() / (double)d;
    }
}
