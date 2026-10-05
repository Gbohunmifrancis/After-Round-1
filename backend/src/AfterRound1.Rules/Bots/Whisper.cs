namespace AfterRound1.Rules.Bots;

/// <summary>One opponent as the Whisper panel sees them: their legal fingers, the finger they may not repeat, and their target if locked.</summary>
public sealed record WhisperOpponent(string PlayerId, IReadOnlyList<int> LegalFingers, int? ForbiddenFinger = null, int? Target = null);

/// <summary>Per opponent, for one of my fingers: what they must lay to hit my number, and whether that hands them theirs.</summary>
/// <param name="NeededFinger">Their finger that makes the total my target (1v1: <c>T − g</c>); may be outside 0–5.</param>
/// <param name="NeededIsLegal">Whether they can lay <see cref="NeededFinger"/> this round.</param>
/// <param name="TheirWinningFinger">Their finger that would hit their own target (<c>U − g</c>), when their target is known.</param>
/// <param name="TheirWinningIsLegal">Whether they can lay <see cref="TheirWinningFinger"/> this round.</param>
public sealed record WhisperVersus(string PlayerId, int NeededFinger, bool NeededIsLegal, int? TheirWinningFinger, bool TheirWinningIsLegal);

/// <summary>One row of the panel: one of my legal fingers.</summary>
/// <param name="MyFinger">The finger I would lay.</param>
/// <param name="NeededOthersTotal">The total the others must lay between them for my number (<c>T − g</c>).</param>
/// <param name="MyHitChance">P(my number) if every opponent plays uniformly among their legal fingers.</param>
/// <param name="HandsOpponent">True when some opponent can hit their own (known) number if I lay this finger.</param>
/// <param name="HandChance">P(some opponent hits their known number) under the same uniform-legal assumption.</param>
/// <param name="Versus">1v1 only: the opponent finger needed for my number and for theirs. Empty at a group table (use <see cref="NeededOthersTotal"/>).</param>
public sealed record WhisperRow(
    int MyFinger,
    int NeededOthersTotal,
    double MyHitChance,
    bool HandsOpponent,
    double HandChance,
    IReadOnlyList<WhisperVersus> Versus);

public sealed record WhisperReport(int MyTarget, IReadOnlyList<WhisperRow> Rows, IReadOnlyList<WhisperOpponent> Opponents)
{
    /// <summary>The safest strong row: highest hit chance minus hand chance (ties: lower hand chance, then lower finger).</summary>
    public WhisperRow? Best => Rows.OrderByDescending(r => r.MyHitChance - r.HandChance).ThenBy(r => r.HandChance).ThenBy(r => r.MyFinger).FirstOrDefault();
}

/// <summary>
/// The Oracle's Whisper (docs/story-mode.md §4.2): for each of my legal fingers, the opponent finger needed to hit my number,
/// whether they can lay it, my hit chance against a uniform-legal opponent, and whether it hands an opponent their number.
/// Pure arithmetic on public information; the frontend mirrors it.
/// </summary>
public static class Whisper
{
    /// <param name="myLegalFingers">My legal fingers this round.</param>
    /// <param name="myTarget">My target number.</param>
    /// <param name="opponents">Every active opponent.</param>
    /// <param name="ruleset">Defaults to raw totals (story mode). Pass the match ruleset for last-digit variants.</param>
    public static WhisperReport Compute(IReadOnlyList<int> myLegalFingers, int myTarget, IReadOnlyList<WhisperOpponent> opponents, Ruleset? ruleset = null)
    {
        int Tr(int raw) => ruleset is null ? raw : RulesEngine.TransformTotal(raw, ruleset);

        // Distribution of the others' total, uniform over each opponent's legal fingers.
        double[] others = { 1.0 };
        foreach (var o in opponents)
        {
            var size = o.LegalFingers.Count == 0 ? 1 : o.LegalFingers.Max() + 1;
            var u = new double[size];
            foreach (var v in o.LegalFingers)
            {
                u[v] = 1.0 / o.LegalFingers.Count;
            }

            others = MindBrain.Convolve(others, u);
        }

        var theirTargets = opponents.Where(o => o.Target is not null).Select(o => o.Target!.Value).ToHashSet();
        var rows = new List<WhisperRow>();
        foreach (var g in myLegalFingers.Distinct().OrderBy(x => x))
        {
            double hit = 0, hand = 0;
            for (var s = 0; s < others.Length; s++)
            {
                if (others[s] == 0)
                {
                    continue;
                }

                var total = Tr(g + s);
                if (total == myTarget)
                {
                    hit += others[s];
                }
                else if (theirTargets.Contains(total))
                {
                    hand += others[s];
                }
            }

            var versus = new List<WhisperVersus>();
            if (opponents.Count == 1)
            {
                var o = opponents[0];
                var needed = Needed(g, myTarget, o.LegalFingers, Tr);
                int? theirs = o.Target is { } u ? Needed(g, u, o.LegalFingers, Tr) : null;
                versus.Add(new WhisperVersus(o.PlayerId, needed, o.LegalFingers.Contains(needed), theirs, theirs is { } t && o.LegalFingers.Contains(t)));
            }

            rows.Add(new WhisperRow(g, myTarget - g, Math.Round(hit, 6), hand > 1e-12, Math.Round(hand, 6), versus));
        }

        return new WhisperReport(myTarget, rows, opponents);
    }

    /// <summary>Builds the panel from a round's snapshot: my legal fingers and every other player's legal and forbidden finger.</summary>
    /// <param name="targets">Public targets by player id (the opponents' are optional).</param>
    /// <param name="activeOpponentIds">Restrict to these opponents when the snapshot's roster also lists players who already escaped.</param>
    public static WhisperReport FromSnapshot(
        RuleSnapshot snapshot,
        string myId,
        int myTarget,
        IReadOnlyDictionary<string, int>? targets = null,
        Ruleset? ruleset = null,
        IReadOnlyCollection<string>? activeOpponentIds = null)
    {
        var mine = snapshot.PlayerFingers[myId].LegalValues;
        var opponents = snapshot.PlayerFingers.Values
            .Where(f => f.PlayerId != myId && (activeOpponentIds is null || activeOpponentIds.Contains(f.PlayerId)))
            .OrderBy(f => f.PlayerId, StringComparer.Ordinal)
            .Select(f => new WhisperOpponent(
                f.PlayerId,
                f.LegalValues,
                f.NoRepeatException ? null : f.PreviousValue,
                targets is not null && targets.TryGetValue(f.PlayerId, out var t) ? t : null))
            .ToList();
        return Compute(mine, myTarget, opponents, ruleset);
    }

    /// <summary>The opponent finger that makes the total <paramref name="target"/>: <c>target − g</c> on raw totals; for last-digit rules a legal finger that does it, if any.</summary>
    private static int Needed(int g, int target, IReadOnlyList<int> legal, Func<int, int> tr)
    {
        foreach (var b in legal)
        {
            if (tr(g + b) == target)
            {
                return b;
            }
        }

        return target - g;
    }
}
