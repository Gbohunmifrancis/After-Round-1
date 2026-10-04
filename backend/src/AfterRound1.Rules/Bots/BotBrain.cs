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
