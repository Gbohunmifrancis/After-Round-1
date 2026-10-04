namespace AfterRound1.Rules.Bots;

public enum BotDifficulty
{
    /// <summary>A relaxed game: random legal choices.</summary>
    Chill,
    /// <summary>A good challenge: probability-weighted choices with some noise.</summary>
    Sharp,
    /// <summary>For real finger masters: best-probability choices.</summary>
    Oga,
}

/// <summary>
/// Deterministic (seeded) decision policy for computer opponents. Difficulty changes decision quality only; the rules never change.
/// Every choice is drawn from the same <see cref="RuleSnapshot"/> a human would receive, so a bot cannot pick an infeasible target or repeat a finger value.
/// </summary>
public static class BotBrain
{
    /// <summary>Slap duel timing accuracy for a bot: Chill N(0.45, 0.20), Sharp N(0.65, 0.15), Oga N(0.80, 0.10), clamped to [0, 1].</summary>
    public static double DuelAccuracy(BotDifficulty difficulty, Random rng)
    {
        var (mean, sd) = difficulty switch
        {
            BotDifficulty.Chill => (0.45, 0.20),
            BotDifficulty.Sharp => (0.65, 0.15),
            _ => (0.80, 0.10),
        };
        var u1 = 1.0 - rng.NextDouble();
        var u2 = rng.NextDouble();
        var normal = Math.Sqrt(-2 * Math.Log(u1)) * Math.Cos(2 * Math.PI * u2);
        return Math.Clamp(mean + sd * normal, 0, 1);
    }

    /// <summary>Bots react at least 250 ms after the duel gauge goes live.</summary>
    public static int DuelReactionMs(Random rng) => 250 + rng.Next(500);

    public static int ChooseTarget(RuleSnapshot snapshot, IReadOnlyDictionary<int, double> targetDistribution, BotDifficulty difficulty, Random rng)
    {
        var available = snapshot.Targets.Where(t => t.Status == TargetStatus.Reachable).Select(t => t.Target).ToList();
        if (available.Count == 0)
        {
            throw new RulesViolationException(RuleErrorCodes.TargetNotFeasible, "No available targets for bot.");
        }

        switch (difficulty)
        {
            case BotDifficulty.Chill:
                return available[rng.Next(available.Count)];
            case BotDifficulty.Sharp:
            {
                // Weighted by likelihood, which favours central totals without always picking the single best.
                var weights = available.Select(t => Math.Max(targetDistribution.GetValueOrDefault(t), 1e-9)).ToList();
                return WeightedPick(available, weights, rng);
            }
            default:
            {
                var best = available.OrderByDescending(t => targetDistribution.GetValueOrDefault(t)).ThenBy(t => t).ToList();
                // Small chance to take the second-best so the bot is not perfectly predictable.
                return best.Count > 1 && rng.NextDouble() < 0.15 ? best[1] : best[0];
            }
        }
    }

    public static int ChooseFinger(
        PlayerRoundState self,
        int ownTarget,
        IReadOnlyList<PlayerRoundState> roster,
        Ruleset ruleset,
        BotDifficulty difficulty,
        Random rng)
    {
        var legal = RulesEngine.GetFeasibleFingerValues(self, ruleset).LegalValues;
        if (legal.Count == 0)
        {
            throw new RulesViolationException(RuleErrorCodes.FingerOutOfRange, "No legal finger values for bot.");
        }

        if (difficulty == BotDifficulty.Chill)
        {
            return legal[rng.Next(legal.Count)];
        }

        var others = roster.Where(p => p.PlayerId != self.PlayerId && p.IsActive).ToList();
        var scored = legal
            .Select(v => (Value: v, P: TargetDistribution.HitProbability(self, v, ownTarget, others, ruleset)))
            .OrderByDescending(x => x.P)
            .ThenBy(x => x.Value)
            .ToList();

        if (difficulty == BotDifficulty.Sharp && rng.NextDouble() < 0.3)
        {
            return legal[rng.Next(legal.Count)];
        }

        return scored[0].Value;
    }

    private static int WeightedPick(IReadOnlyList<int> items, IReadOnlyList<double> weights, Random rng)
    {
        var total = weights.Sum();
        var roll = rng.NextDouble() * total;
        for (var i = 0; i < items.Count; i++)
        {
            roll -= weights[i];
            if (roll <= 0)
            {
                return items[i];
            }
        }

        return items[^1];
    }
}
