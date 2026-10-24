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

    /// <summary>
    /// A bot's hand: random, with no reading of anyone (no odds against people, no peeking). Mostly a hand that can still make its own
    /// number (never more than it called, never so few that nobody's hand could make it up), but now and then any legal hand at all, a
    /// bluff, so a kept low number after a miss doesn't leave it swinging between the same two values (0, 2, 0, 2) where people read it.
    /// A hand it laid two or three drops ago is less likely again, so no loop builds up. Chill bluffs most, Oga least.
    /// <paramref name="recent"/> is its own last hands this match, newest first (the newest is already ruled out by no-repeat).
    /// </summary>
    public static int ChooseFinger(
        PlayerRoundState self,
        int ownTarget,
        IReadOnlyList<PlayerRoundState> roster,
        Ruleset ruleset,
        BotDifficulty difficulty,
        Random rng,
        IReadOnlyList<int>? recent = null)
    {
        var legal = RulesEngine.GetFeasibleFingerValues(self, ruleset).LegalValues;
        if (legal.Count == 0)
        {
            throw new RulesViolationException(RuleErrorCodes.FingerOutOfRange, "No legal finger values for bot.");
        }

        // Raw totals: what everyone else can add between them decides which of its hands can still make its number. (Last-digit
        // variants wrap, so any legal hand can reach the number there.)
        Func<int, bool> canMake = _ => true;
        if (ruleset.TargetTransform == TargetTransform.Raw)
        {
            var others = roster.Where(p => p.IsActive && p.PlayerId != self.PlayerId)
                .Select(p => RulesEngine.GetFeasibleFingerValues(p, ruleset).LegalValues)
                .Where(v => v.Count > 0)
                .ToList();
            var othersMin = others.Sum(v => v.Min());
            var othersMax = others.Sum(v => v.Max());
            canMake = v => v + othersMin <= ownTarget && v + othersMax >= ownTarget;
        }

        // Each bluff hand's weight against 1 for a hand that can make it, and the most of the time it may bluff in all (with one
        // hand that can make a 0 or a 10, five bluffs would otherwise outweigh it).
        var (bluff, maxBluff) = difficulty switch
        {
            BotDifficulty.Chill => (0.45, 0.45),
            BotDifficulty.Sharp => (0.3, 0.4),
            _ => (0.18, 0.3),
        };
        var weights = legal.Select(v =>
        {
            var w = canMake(v) ? 1.0 : bluff;
            if (recent is { Count: > 1 })
            {
                // Its hand from two drops ago (the A-B-A-B loop) counts most; three drops ago a little.
                if (recent[1] == v)
                {
                    w *= 0.4;
                }

                if (recent.Count > 2 && recent[2] == v)
                {
                    w *= 0.75;
                }
            }

            return w;
        }).ToList();

        var made = legal.Select((v, i) => canMake(v) ? weights[i] : 0).Sum();
        var bluffed = weights.Sum() - made;
        if (made > 0 && bluffed / (made + bluffed) > maxBluff)
        {
            var k = maxBluff * made / ((1 - maxBluff) * bluffed);
            weights = legal.Select((v, i) => canMake(v) ? weights[i] : weights[i] * k).ToList();
        }

        return WeightedPick(legal, weights, rng);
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
