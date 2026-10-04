using System.Security.Cryptography;
using System.Text;

namespace AfterRound1.Rules;

/// <summary>
/// Pure, deterministic rule evaluation. No I/O, no clocks, no randomness.
/// Given the same inputs it always returns the same feasible sets, totals, outcomes and hashes.
/// </summary>
public static class RulesEngine
{
    // ---------------------------------------------------------------------
    // Finger values
    // ---------------------------------------------------------------------

    /// <summary>Legal finger values for a player this round, applying zero policy and the per-player no-repeat rule.</summary>
    public static FingerFeasibility GetFeasibleFingerValues(PlayerRoundState player, Ruleset ruleset)
    {
        var all = Enumerable.Range(ruleset.EffectiveFingerMin, ruleset.FingerMax - ruleset.EffectiveFingerMin + 1).ToList();
        if (!ruleset.NoRepeatFingers || player.PreviousFingerValue is null)
        {
            return new FingerFeasibility(player.PlayerId, all, player.PreviousFingerValue, false);
        }

        var legal = all.Where(v => v != player.PreviousFingerValue.Value).ToList();
        if (legal.Count == 0)
        {
            // Deterministic exception: when the rule would leave no legal value, allow the full set and record it.
            return new FingerFeasibility(player.PlayerId, all, player.PreviousFingerValue, true);
        }

        return new FingerFeasibility(player.PlayerId, legal, player.PreviousFingerValue, false);
    }

    public static ValidationResult ValidateNoRepeat(int? previousFingerValue, int nextFingerValue, Ruleset ruleset)
    {
        if (!ruleset.NoRepeatFingers || previousFingerValue is null || previousFingerValue.Value != nextFingerValue)
        {
            return ValidationResult.Ok;
        }

        return ValidationResult.Fail(RuleErrorCodes.FingerValueRepeated, "You cannot repeat your last value.");
    }

    public static ValidationResult ValidateFingerSelection(FingerSelection selection, PlayerRoundState player, Ruleset ruleset)
    {
        if (selection.Value < ruleset.FingerMin || selection.Value > ruleset.FingerMax)
        {
            return ValidationResult.Fail(RuleErrorCodes.FingerOutOfRange, $"Finger value must be between {ruleset.FingerMin} and {ruleset.FingerMax}.");
        }

        if (selection.Value == 0 && !ruleset.ZeroAllowed)
        {
            return ValidationResult.Fail(RuleErrorCodes.ZeroNotAllowed, "Zero is not allowed in this room.");
        }

        var feasibility = GetFeasibleFingerValues(player, ruleset);
        if (feasibility.NoRepeatException)
        {
            return ValidationResult.Ok;
        }

        return ValidateNoRepeat(player.PreviousFingerValue, selection.Value, ruleset);
    }

    // ---------------------------------------------------------------------
    // Totals and targets
    // ---------------------------------------------------------------------

    public static int TransformTotal(int rawTotal, Ruleset ruleset) => ruleset.TargetTransform switch
    {
        TargetTransform.Raw => rawTotal,
        TargetTransform.LastDigit => rawTotal % 10 == 0 && ruleset.ZeroMapsToTen ? 10 : rawTotal % 10,
        _ => throw new ArgumentOutOfRangeException(nameof(ruleset), ruleset.TargetTransform, "Unknown target transform"),
    };

    /// <summary>Set-based reachability over each active player's legal finger values (no Cartesian enumeration).</summary>
    public static IReadOnlyList<int> GetReachableRawTotals(IReadOnlyList<PlayerRoundState> roster, Ruleset ruleset)
    {
        var reachable = new HashSet<int> { 0 };
        foreach (var player in roster.Where(p => p.IsActive))
        {
            var legal = GetFeasibleFingerValues(player, ruleset).LegalValues;
            var next = new HashSet<int>();
            foreach (var sum in reachable)
            {
                foreach (var v in legal)
                {
                    next.Add(sum + v);
                }
            }

            reachable = next;
        }

        return reachable.OrderBy(x => x).ToList();
    }

    public static IReadOnlyList<int> GetFeasibleTargets(IReadOnlyList<PlayerRoundState> roster, Ruleset ruleset) =>
        GetReachableRawTotals(roster, ruleset)
            .Select(raw => TransformTotal(raw, ruleset))
            .Distinct()
            .OrderBy(x => x)
            .ToList();

    public static ValidationResult ValidateTargetSelection(TargetSelection selection, RoundContext round)
    {
        var ruleset = round.Ruleset;
        var activeCount = round.Roster.Count(p => p.IsActive);
        if (round.Roster.All(p => p.PlayerId != selection.PlayerId))
        {
            return ValidationResult.Fail(RuleErrorCodes.PlayerNotInRound, "Player is not part of this round.");
        }

        if (selection.Target < ruleset.TargetMin || selection.Target > ruleset.TargetMax(activeCount))
        {
            return ValidationResult.Fail(RuleErrorCodes.TargetOutOfRange, $"Target must be between {ruleset.TargetMin} and {ruleset.TargetMax(activeCount)}.");
        }

        var feasible = GetFeasibleTargets(round.Roster, ruleset);
        if (!feasible.Contains(selection.Target))
        {
            return ValidationResult.Fail(RuleErrorCodes.TargetNotFeasible, NotPossibleCopy(activeCount));
        }

        if (round.ReservedTargets.TryGetValue(selection.Target, out var holder) && holder != selection.PlayerId)
        {
            return ValidationResult.Fail(RuleErrorCodes.TargetReserved, "Reserved by another player.");
        }

        if (round.TargetsInAuction.Contains(selection.Target) && !(round.ReservedTargets.TryGetValue(selection.Target, out var h2) && h2 == selection.PlayerId))
        {
            return ValidationResult.Fail(RuleErrorCodes.TargetTemporarilyUnavailable, "This number is in an auction right now.");
        }

        if (ruleset.DuplicateTargets == DuplicateTargetPolicy.Unique)
        {
            var takenByOther = round.SelectedTargets.Any(kv => kv.Value == selection.Target && kv.Key != selection.PlayerId);
            if (takenByOther)
            {
                return ValidationResult.Fail(RuleErrorCodes.TargetAlreadySelected, "Taken by another player this round.");
            }
        }

        return ValidationResult.Ok;
    }

    public static string NotPossibleCopy(int activePlayers) => $"Not possible with {activePlayers} player{(activePlayers == 1 ? string.Empty : "s")}";

    public static RuleSnapshot BuildRuleSnapshot(RoundContext round)
    {
        var ruleset = round.Ruleset;
        var active = round.Roster.Where(p => p.IsActive).ToList();
        var reachableRaw = GetReachableRawTotals(round.Roster, ruleset);
        var feasible = reachableRaw.Select(r => TransformTotal(r, ruleset)).Distinct().OrderBy(x => x).ToList();
        var feasibleSet = feasible.ToHashSet();
        var min = ruleset.TargetMin;
        var max = ruleset.TargetMax(active.Count);
        var selectedByTarget = round.SelectedTargets
            .GroupBy(kv => kv.Value)
            .ToDictionary(g => g.Key, g => g.Select(kv => kv.Key).ToList());

        var targets = new List<TargetAvailability>();
        for (var t = min; t <= max; t++)
        {
            if (!feasibleSet.Contains(t))
            {
                targets.Add(new TargetAvailability(t, TargetStatus.DisabledByRule, NotPossibleCopy(active.Count), null));
                continue;
            }

            if (round.ReservedTargets.TryGetValue(t, out var holder))
            {
                targets.Add(new TargetAvailability(t, TargetStatus.Reserved, "Reserved", holder));
                continue;
            }

            if (round.TargetsInAuction.Contains(t))
            {
                targets.Add(new TargetAvailability(t, TargetStatus.TemporarilyUnavailable, "In auction", null));
                continue;
            }

            if (ruleset.DuplicateTargets == DuplicateTargetPolicy.Unique && selectedByTarget.TryGetValue(t, out var holders))
            {
                targets.Add(new TargetAvailability(t, TargetStatus.Selected, "Taken", holders[0]));
                continue;
            }

            targets.Add(new TargetAvailability(t, TargetStatus.Reachable, null, null));
        }

        var fingers = round.Roster.ToDictionary(p => p.PlayerId, p => GetFeasibleFingerValues(p, ruleset));

        return new RuleSnapshot(
            ruleset.RulesetId,
            ruleset.Version,
            round.SnapshotVersion,
            round.RoundIndex,
            active.Count,
            min,
            max,
            reachableRaw,
            feasible,
            targets,
            fingers,
            ruleset.Reservation == ReservationPolicy.Auction && !ruleset.Ranked);
    }

    // ---------------------------------------------------------------------
    // Round and match resolution
    // ---------------------------------------------------------------------

    public static RoundResult ResolveRound(RoundInput input)
    {
        var ruleset = input.Ruleset;
        if (input.Players.Count < 1)
        {
            throw new RulesViolationException(RuleErrorCodes.MatchNotActive, "A round needs at least one player.");
        }

        var roster = input.Players.Select(p => new PlayerRoundState(p.PlayerId, p.PreviousFingerValue, true, p.IsBot)).ToList();
        var feasibleTargets = GetFeasibleTargets(roster, ruleset).ToHashSet();
        var exceptions = new List<string>();
        var results = new List<PlayerRoundResult>();

        var seenTargets = new HashSet<int>();
        foreach (var p in input.Players)
        {
            var state = roster.First(r => r.PlayerId == p.PlayerId);
            var fingerCheck = ValidateFingerSelection(new FingerSelection(p.PlayerId, p.FingerValue), state, ruleset);
            if (!fingerCheck.IsValid)
            {
                throw new RulesViolationException(fingerCheck.Code!, $"{p.PlayerId}: {fingerCheck.Message}");
            }

            if (!feasibleTargets.Contains(p.Target))
            {
                throw new RulesViolationException(RuleErrorCodes.TargetNotFeasible, $"{p.PlayerId}: target {p.Target} is not feasible.");
            }

            if (ruleset.DuplicateTargets == DuplicateTargetPolicy.Unique && !seenTargets.Add(p.Target))
            {
                throw new RulesViolationException(RuleErrorCodes.TargetAlreadySelected, $"Target {p.Target} selected by more than one player.");
            }
        }

        var rawTotal = input.Players.Sum(p => p.FingerValue);
        var transformed = TransformTotal(rawTotal, ruleset);

        foreach (var p in input.Players)
        {
            var state = roster.First(r => r.PlayerId == p.PlayerId);
            var feas = GetFeasibleFingerValues(state, ruleset);
            if (feas.NoRepeatException)
            {
                exceptions.Add($"no_repeat_exception:{p.PlayerId}");
            }

            if (p.AutoSelected)
            {
                exceptions.Add($"auto_selected:{p.PlayerId}");
            }

            results.Add(new PlayerRoundResult(p.PlayerId, p.Target, p.FingerValue, p.Target == transformed, p.IsBot, p.AutoSelected, feas.NoRepeatException));
        }

        var winners = results.Where(r => r.Hit).Select(r => r.PlayerId).ToList();
        var hash = ComputeResultHash(ruleset, input.RoundIndex, results, rawTotal, transformed);

        return new RoundResult(input.RoundIndex, ruleset.RulesetId, ruleset.Version, rawTotal, transformed, winners, results, exceptions, hash);
    }

    public static MatchScoreState ResolveMatchScore(MatchScoreState state, RoundResult round)
    {
        if (state.IsComplete)
        {
            return state;
        }

        var ruleset = state.Ruleset;
        var scores = new Dictionary<string, int>(state.Scores);
        foreach (var winner in round.Winners)
        {
            scores[winner] = scores.GetValueOrDefault(winner) + 1;
        }

        if (ruleset.Mode == GameMode.Group && ruleset.GroupFormat == GroupFormat.Elimination)
        {
            return ResolveElimination(state, round, scores);
        }

        var roundsPlayed = state.RoundsPlayed + 1;
        var top = scores.Count == 0 ? 0 : scores.Values.Max();
        var leaders = scores.Where(kv => kv.Value == top).Select(kv => kv.Key).OrderBy(x => x, StringComparer.Ordinal).ToList();
        var second = scores.Values.Where(v => v < top).DefaultIfEmpty(0).Max();

        var byScore = scores.OrderByDescending(kv => kv.Value).ThenBy(kv => kv.Key, StringComparer.Ordinal).Select(kv => kv.Key).ToList();
        var reachedTarget = top >= ruleset.ScoreTarget && leaders.Count == 1 && top - second >= ruleset.WinByMargin;
        var hitRoundCap = ruleset.MaxRounds is { } cap && roundsPlayed >= cap;

        if (reachedTarget)
        {
            return state with { Scores = scores, RoundsPlayed = roundsPlayed, IsComplete = true, Outcome = MatchOutcome.Won, Winners = leaders, Standings = byScore };
        }

        if (hitRoundCap)
        {
            if (top == 0 || (leaders.Count > 1 && ruleset.TieHandling == TieHandling.NoScore))
            {
                return state with { Scores = scores, RoundsPlayed = roundsPlayed, IsComplete = true, Outcome = MatchOutcome.Drawn, Winners = Array.Empty<string>(), Standings = byScore };
            }

            return state with { Scores = scores, RoundsPlayed = roundsPlayed, IsComplete = true, Outcome = MatchOutcome.Won, Winners = leaders, Standings = byScore };
        }

        return state with { Scores = scores, RoundsPlayed = roundsPlayed };
    }

    /// <summary>
    /// Elimination: whoever hits leaves the table (escapes) in hit order. When one player is left the match ends;
    /// the first to escape is the champion and the one left is the last loser. The round cap ends it early with the
    /// remaining players ranked by escape order, then unplaced players in seat order.
    /// </summary>
    private static MatchScoreState ResolveElimination(MatchScoreState state, RoundResult round, Dictionary<string, int> scores)
    {
        var ruleset = state.Ruleset;
        var escaped = state.EscapeOrder.ToList();
        foreach (var winner in round.Winners)
        {
            if (!escaped.Contains(winner))
            {
                escaped.Add(winner);
            }
        }

        var roundsPlayed = state.RoundsPlayed + 1;
        var remaining = scores.Keys.Where(p => !escaped.Contains(p)).ToList();
        var next = state with { Scores = scores, RoundsPlayed = roundsPlayed, EscapeOrder = escaped };
        var hitRoundCap = ruleset.MaxRounds is { } cap && roundsPlayed >= cap;
        if (remaining.Count > 1 && !hitRoundCap)
        {
            return next;
        }

        var standings = escaped.Concat(remaining).ToList();
        if (escaped.Count == 0)
        {
            return next with { IsComplete = true, Outcome = MatchOutcome.Drawn, Winners = Array.Empty<string>(), Standings = standings };
        }

        return next with
        {
            IsComplete = true,
            Outcome = MatchOutcome.Won,
            Winners = new[] { escaped[0] },
            LastLoser = remaining.Count == 1 ? remaining[0] : null,
            Standings = standings,
        };
    }

    // ---------------------------------------------------------------------
    // Reservation auction
    // ---------------------------------------------------------------------

    public static long MinimumNextBid(AuctionState auction, IReadOnlyList<Bid> bids)
    {
        var high = HighestValidBid(auction, bids);
        return high is null ? auction.OpeningPrice : high.Amount + auction.MinIncrement;
    }

    public static ValidationResult ValidateBid(AuctionState auction, IReadOnlyList<Bid> bids, Bid candidate, Ruleset ruleset)
    {
        if (ruleset.Reservation != ReservationPolicy.Auction || ruleset.Ranked)
        {
            return ValidationResult.Fail(RuleErrorCodes.AuctionDisabled, "Auction disabled in this match.");
        }

        if (!auction.IsOpen)
        {
            return ValidationResult.Fail(RuleErrorCodes.AuctionClosed, "The auction has closed.");
        }

        var minimum = MinimumNextBid(auction, bids);
        if (candidate.Amount < minimum)
        {
            return ValidationResult.Fail(RuleErrorCodes.BidTooLow, $"Minimum next bid is {minimum}.");
        }

        return ValidationResult.Ok;
    }

    /// <summary>Highest amount wins; ties go to the earliest bid (lowest sequence). Bids below the opening price are ignored.</summary>
    public static AuctionResolution ResolveReservationAuction(AuctionState auction, IReadOnlyList<Bid> bids, Ruleset ruleset)
    {
        if (ruleset.Reservation != ReservationPolicy.Auction || ruleset.Ranked)
        {
            return new AuctionResolution(auction.AuctionId, auction.Target, null, 0, Array.Empty<Bid>(), bids.ToList());
        }

        var valid = bids.Where(b => b.Amount >= auction.OpeningPrice).OrderByDescending(b => b.Amount).ThenBy(b => b.Sequence).ToList();
        var ignored = bids.Where(b => b.Amount < auction.OpeningPrice).ToList();
        var winner = valid.FirstOrDefault();
        var refunded = valid.Skip(1).ToList();
        return new AuctionResolution(auction.AuctionId, auction.Target, winner?.PlayerId, winner?.Amount ?? 0, refunded, ignored);
    }

    private static Bid? HighestValidBid(AuctionState auction, IReadOnlyList<Bid> bids) =>
        bids.Where(b => b.Amount >= auction.OpeningPrice).OrderByDescending(b => b.Amount).ThenBy(b => b.Sequence).FirstOrDefault();

    // ---------------------------------------------------------------------
    // Hashing
    // ---------------------------------------------------------------------

    public static string ComputeResultHash(Ruleset ruleset, int roundIndex, IReadOnlyList<PlayerRoundResult> players, int rawTotal, int transformedTotal)
    {
        var sb = new StringBuilder();
        sb.Append(ruleset.RulesetId).Append('@').Append(ruleset.Version).Append('|').Append(roundIndex).Append('|');
        foreach (var p in players.OrderBy(p => p.PlayerId, StringComparer.Ordinal))
        {
            sb.Append(p.PlayerId).Append(':').Append(p.Target).Append(':').Append(p.FingerValue).Append(';');
        }

        sb.Append('|').Append(rawTotal).Append('|').Append(transformedTotal);
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(sb.ToString()));
        return Convert.ToHexStringLower(bytes);
    }
}
