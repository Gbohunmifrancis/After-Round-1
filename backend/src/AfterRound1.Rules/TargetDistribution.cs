namespace AfterRound1.Rules;

/// <summary>
/// Probability mass of raw totals and transformed targets, assuming each player picks uniformly among their legal finger values.
/// Used by auction pricing (rarity) and bot decision quality. Deterministic and allocation-light (dynamic programming over sums).
/// </summary>
public static class TargetDistribution
{
    public static IReadOnlyDictionary<int, double> RawTotals(IEnumerable<PlayerRoundState> roster, Ruleset ruleset)
    {
        var dist = new Dictionary<int, double> { [0] = 1.0 };
        foreach (var player in roster.Where(p => p.IsActive))
        {
            var legal = RulesEngine.GetFeasibleFingerValues(player, ruleset).LegalValues;
            var p = 1.0 / legal.Count;
            var next = new Dictionary<int, double>();
            foreach (var (sum, mass) in dist)
            {
                foreach (var v in legal)
                {
                    next[sum + v] = next.GetValueOrDefault(sum + v) + mass * p;
                }
            }

            dist = next;
        }

        return dist;
    }

    public static IReadOnlyDictionary<int, double> Targets(IEnumerable<PlayerRoundState> roster, Ruleset ruleset)
    {
        var result = new Dictionary<int, double>();
        foreach (var (raw, mass) in RawTotals(roster, ruleset))
        {
            var t = RulesEngine.TransformTotal(raw, ruleset);
            result[t] = result.GetValueOrDefault(t) + mass;
        }

        return result;
    }

    /// <summary>Probability that the transformed total equals <paramref name="target"/> if <paramref name="self"/> lays <paramref name="fingerValue"/> and the others choose uniformly.</summary>
    public static double HitProbability(PlayerRoundState self, int fingerValue, int target, IEnumerable<PlayerRoundState> others, Ruleset ruleset)
    {
        var othersRaw = RawTotals(others.Where(o => o.PlayerId != self.PlayerId), ruleset);
        double p = 0;
        foreach (var (raw, mass) in othersRaw)
        {
            if (RulesEngine.TransformTotal(raw + fingerValue, ruleset) == target)
            {
                p += mass;
            }
        }

        return p;
    }
}
