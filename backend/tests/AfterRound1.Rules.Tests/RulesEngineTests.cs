using AfterRound1.Rules;

namespace AfterRound1.Rules.Tests;

public class RulesEngineTests
{
    /// <summary>The classic last-digit variant (targets 1–10 whatever the table size), kept as an option.</summary>
    private static readonly Ruleset LastDigit = Rulesets.OneVsOne() with { TargetTransform = TargetTransform.LastDigit, ZeroMapsToTen = true };

    private static PlayerRoundState P(string id, int? prev = null) => new(id, prev);

    [Fact]
    public void Finger_values_zero_through_five_are_legal_when_zero_allowed()
    {
        var rs = Rulesets.OneVsOne();
        var f = RulesEngine.GetFeasibleFingerValues(P("a"), rs);
        Assert.Equal(new[] { 0, 1, 2, 3, 4, 5 }, f.LegalValues);
        Assert.False(f.NoRepeatException);
    }

    [Fact]
    public void Zero_is_excluded_when_zero_disallowed()
    {
        var rs = Rulesets.OneVsOne() with { ZeroAllowed = false };
        var f = RulesEngine.GetFeasibleFingerValues(P("a"), rs);
        Assert.Equal(new[] { 1, 2, 3, 4, 5 }, f.LegalValues);
        var v = RulesEngine.ValidateFingerSelection(new FingerSelection("a", 0), P("a"), rs);
        Assert.Equal(RuleErrorCodes.ZeroNotAllowed, v.Code);
    }

    [Fact]
    public void No_repeat_disables_previous_value_for_that_player_only()
    {
        var rs = Rulesets.OneVsOne();
        var a = RulesEngine.GetFeasibleFingerValues(P("a", 2), rs);
        var b = RulesEngine.GetFeasibleFingerValues(P("b", null), rs);
        Assert.DoesNotContain(2, a.LegalValues);
        Assert.Contains(2, b.LegalValues);
        Assert.Equal(RuleErrorCodes.FingerValueRepeated, RulesEngine.ValidateFingerSelection(new FingerSelection("a", 2), P("a", 2), rs).Code);
        Assert.True(RulesEngine.ValidateFingerSelection(new FingerSelection("a", 3), P("a", 2), rs).IsValid);
    }

    [Fact]
    public void No_repeat_exception_allows_full_set_when_no_alternative_exists()
    {
        var rs = Rulesets.OneVsOne() with { FingerMin = 3, FingerMax = 3, DuplicateTargets = DuplicateTargetPolicy.Allowed };
        var f = RulesEngine.GetFeasibleFingerValues(P("a", 3), rs);
        Assert.True(f.NoRepeatException);
        Assert.Equal(new[] { 3 }, f.LegalValues);
        Assert.True(RulesEngine.ValidateFingerSelection(new FingerSelection("a", 3), P("a", 3), rs).IsValid);

        var round = RulesEngine.ResolveRound(new RoundInput(rs, 1, new[]
        {
            new PlayerRoundInput("a", 6, 3, 3),
            new PlayerRoundInput("b", 6, 3, null),
        }));
        Assert.Contains("no_repeat_exception:a", round.Exceptions);
        Assert.Equal(new[] { "a", "b" }, round.Winners);
    }

    [Theory]
    [InlineData(1, 0, 5)]
    [InlineData(2, 0, 10)]
    [InlineData(8, 0, 40)]
    public void Raw_totals_span_zero_to_five_n(int players, int min, int max)
    {
        var rs = Rulesets.Group(maxPlayers: 8) with { TargetTransform = TargetTransform.Raw };
        var roster = Enumerable.Range(0, players).Select(i => P($"p{i}")).ToList();
        var raw = RulesEngine.GetReachableRawTotals(roster, rs);
        Assert.Equal(min, raw.Min());
        Assert.Equal(max, raw.Max());
        Assert.Equal(max - min + 1, raw.Count);
    }

    [Fact]
    public void Raw_totals_start_at_n_when_zero_disallowed()
    {
        var rs = Rulesets.Group() with { TargetTransform = TargetTransform.Raw, ZeroAllowed = false };
        var roster = new[] { P("a"), P("b"), P("c") };
        var raw = RulesEngine.GetReachableRawTotals(roster, rs);
        Assert.Equal(3, raw.Min());
        Assert.Equal(15, raw.Max());
    }

    [Fact]
    public void Infeasible_target_is_rejected_with_explanation()
    {
        var rs = Rulesets.OneVsOne() with { TargetTransform = TargetTransform.Raw, ZeroAllowed = false };
        var ctx = RoundContext.Simple(rs, 1, new[] { P("a"), P("b") });
        var v = RulesEngine.ValidateTargetSelection(new TargetSelection("a", 1), ctx);
        Assert.Equal(RuleErrorCodes.TargetNotFeasible, v.Code);
        Assert.Equal("Not possible with 2 players", v.Message);
        Assert.True(RulesEngine.ValidateTargetSelection(new TargetSelection("a", 2), ctx).IsValid);
    }

    [Theory]
    [InlineData(0, 10)]
    [InlineData(10, 10)]
    [InlineData(20, 10)]
    [InlineData(7, 7)]
    [InlineData(16, 6)]
    public void Last_digit_transform_maps_zero_to_ten(int raw, int expected)
    {
        Assert.Equal(expected, RulesEngine.TransformTotal(raw, LastDigit));
    }

    [Fact]
    public void Last_digit_without_zero_to_ten_yields_zero_to_nine()
    {
        var rs = LastDigit with { ZeroMapsToTen = false };
        Assert.Equal(0, RulesEngine.TransformTotal(10, rs));
        var feasible = RulesEngine.GetFeasibleTargets(new[] { P("a"), P("b") }, rs);
        Assert.Equal(Enumerable.Range(0, 10), feasible);
    }

    [Fact]
    public void Two_players_last_digit_reach_all_targets_one_to_ten()
    {
        var feasible = RulesEngine.GetFeasibleTargets(new[] { P("a"), P("b") }, LastDigit);
        Assert.Equal(Enumerable.Range(1, 10), feasible);
    }

    [Fact]
    public void Duplicate_target_is_rejected_in_unique_mode()
    {
        var rs = Rulesets.OneVsOne();
        var ctx = new RoundContext(rs, 1, new[] { P("a"), P("b") }, new Dictionary<string, int> { ["b"] = 7 }, new Dictionary<int, string>(), new HashSet<int>());
        Assert.Equal(RuleErrorCodes.TargetAlreadySelected, RulesEngine.ValidateTargetSelection(new TargetSelection("a", 7), ctx).Code);
        Assert.True(RulesEngine.ValidateTargetSelection(new TargetSelection("b", 7), ctx).IsValid); // re-selecting your own is fine

        var allowed = rs with { DuplicateTargets = DuplicateTargetPolicy.Allowed };
        Assert.True(RulesEngine.ValidateTargetSelection(new TargetSelection("a", 7), ctx with { Ruleset = allowed }).IsValid);
    }

    [Fact]
    public void Reserved_and_auction_targets_are_blocked_for_others()
    {
        var rs = Rulesets.OneVsOne();
        var ctx = new RoundContext(rs, 1, new[] { P("a"), P("b") }, new Dictionary<string, int>(), new Dictionary<int, string> { [7] = "b" }, new HashSet<int> { 3 });
        Assert.Equal(RuleErrorCodes.TargetReserved, RulesEngine.ValidateTargetSelection(new TargetSelection("a", 7), ctx).Code);
        Assert.True(RulesEngine.ValidateTargetSelection(new TargetSelection("b", 7), ctx).IsValid);
        Assert.Equal(RuleErrorCodes.TargetTemporarilyUnavailable, RulesEngine.ValidateTargetSelection(new TargetSelection("a", 3), ctx).Code);
    }

    [Fact]
    public void Snapshot_marks_every_status_distinctly()
    {
        var rs = Rulesets.OneVsOne() with { TargetTransform = TargetTransform.Raw, ZeroAllowed = false };
        var ctx = new RoundContext(rs, 2, new[] { P("a", 4), P("b") },
            new Dictionary<string, int> { ["b"] = 5 },
            new Dictionary<int, string> { [6] = "a" },
            new HashSet<int> { 8 });
        var snap = RulesEngine.BuildRuleSnapshot(ctx);

        Assert.Equal(0, snap.TargetMin);
        Assert.Equal(10, snap.TargetMax);
        Assert.Equal(TargetStatus.DisabledByRule, snap.Targets.Single(t => t.Target == 1).Status);
        Assert.Equal(TargetStatus.Selected, snap.Targets.Single(t => t.Target == 5).Status);
        Assert.Equal("b", snap.Targets.Single(t => t.Target == 5).HeldBy);
        Assert.Equal(TargetStatus.Reserved, snap.Targets.Single(t => t.Target == 6).Status);
        Assert.Equal(TargetStatus.TemporarilyUnavailable, snap.Targets.Single(t => t.Target == 8).Status);
        Assert.Equal(TargetStatus.Reachable, snap.Targets.Single(t => t.Target == 7).Status);
        Assert.DoesNotContain(4, snap.PlayerFingers["a"].LegalValues);
        Assert.Equal(4, snap.PlayerFingers["a"].PreviousValue);
        Assert.Equal(2, snap.RoundIndex);
    }

    [Fact]
    public void Resolve_round_computes_hit_and_deterministic_hash()
    {
        var rs = Rulesets.OneVsOne();
        var input = new RoundInput(rs, 1, new[]
        {
            new PlayerRoundInput("a", 2, 0, null),
            new PlayerRoundInput("b", 7, 2, null),
        });
        var r1 = RulesEngine.ResolveRound(input);
        var r2 = RulesEngine.ResolveRound(input);
        Assert.Equal(2, r1.RawTotal);
        Assert.Equal(2, r1.TransformedTotal);
        Assert.Equal(new[] { "a" }, r1.Winners);
        Assert.Equal(r1.ResultHash, r2.ResultHash);
        Assert.Equal(64, r1.ResultHash.Length);
    }

    [Fact]
    public void Resolve_round_zero_plus_zero_maps_to_ten()
    {
        var rs = LastDigit;
        var r = RulesEngine.ResolveRound(new RoundInput(rs, 1, new[]
        {
            new PlayerRoundInput("a", 10, 0, null),
            new PlayerRoundInput("b", 1, 0, null),
        }));
        Assert.Equal(0, r.RawTotal);
        Assert.Equal(10, r.TransformedTotal);
        Assert.Equal(new[] { "a" }, r.Winners);
    }

    [Fact]
    public void Resolve_round_rejects_repeated_finger_and_duplicate_targets()
    {
        var rs = Rulesets.OneVsOne();
        var ex = Assert.Throws<RulesViolationException>(() => RulesEngine.ResolveRound(new RoundInput(rs, 2, new[]
        {
            new PlayerRoundInput("a", 2, 3, 3),
            new PlayerRoundInput("b", 7, 2, null),
        })));
        Assert.Equal(RuleErrorCodes.FingerValueRepeated, ex.Code);

        var dup = Assert.Throws<RulesViolationException>(() => RulesEngine.ResolveRound(new RoundInput(rs, 2, new[]
        {
            new PlayerRoundInput("a", 7, 3, null),
            new PlayerRoundInput("b", 7, 2, null),
        })));
        Assert.Equal(RuleErrorCodes.TargetAlreadySelected, dup.Code);
    }

    [Fact]
    public void One_v_one_completes_at_score_target()
    {
        var rs = Rulesets.OneVsOne(scoreTarget: 3);
        var state = MatchScoreState.Start(rs, new[] { "a", "b" });
        RoundResult Win(string who) => new(1, rs.RulesetId, rs.Version, 0, 10, new[] { who }, Array.Empty<PlayerRoundResult>(), Array.Empty<string>(), "h");
        RoundResult Miss() => new(1, rs.RulesetId, rs.Version, 0, 10, Array.Empty<string>(), Array.Empty<PlayerRoundResult>(), Array.Empty<string>(), "h");

        state = RulesEngine.ResolveMatchScore(state, Win("a"));
        state = RulesEngine.ResolveMatchScore(state, Miss());
        state = RulesEngine.ResolveMatchScore(state, Win("b"));
        state = RulesEngine.ResolveMatchScore(state, Win("a"));
        Assert.False(state.IsComplete);
        state = RulesEngine.ResolveMatchScore(state, Win("a"));
        Assert.True(state.IsComplete);
        Assert.Equal(MatchOutcome.Won, state.Outcome);
        Assert.Equal(new[] { "a" }, state.Winners);
        Assert.Equal(3, state.Scores["a"]);
        Assert.Equal(1, state.Scores["b"]);
        Assert.Equal(5, state.RoundsPlayed);
        // Further rounds do not alter a completed match.
        Assert.Same(state, RulesEngine.ResolveMatchScore(state, Win("b")));
    }

    [Fact]
    public void Win_by_two_variant_requires_margin()
    {
        var rs = Rulesets.OneVsOne(scoreTarget: 2, winByMargin: 2);
        var state = MatchScoreState.Start(rs, new[] { "a", "b" });
        RoundResult Win(string who) => new(1, rs.RulesetId, rs.Version, 0, 10, new[] { who }, Array.Empty<PlayerRoundResult>(), Array.Empty<string>(), "h");
        state = RulesEngine.ResolveMatchScore(state, Win("a"));
        state = RulesEngine.ResolveMatchScore(state, Win("b"));
        state = RulesEngine.ResolveMatchScore(state, Win("a"));
        Assert.False(state.IsComplete);
        state = RulesEngine.ResolveMatchScore(state, Win("a"));
        Assert.True(state.IsComplete);
    }

    [Fact]
    public void Group_mode_ends_after_max_rounds_and_shares_ties()
    {
        var rs = Rulesets.Group(rounds: 2, format: GroupFormat.FixedRounds);
        var state = MatchScoreState.Start(rs, new[] { "a", "b", "c" });
        RoundResult Win(params string[] who) => new(1, rs.RulesetId, rs.Version, 0, 10, who, Array.Empty<PlayerRoundResult>(), Array.Empty<string>(), "h");
        state = RulesEngine.ResolveMatchScore(state, Win("a"));
        state = RulesEngine.ResolveMatchScore(state, Win("b"));
        Assert.True(state.IsComplete);
        Assert.Equal(MatchOutcome.Won, state.Outcome);
        Assert.Equal(new[] { "a", "b" }, state.Winners);

        var nobody = MatchScoreState.Start(rs, new[] { "a", "b" });
        nobody = RulesEngine.ResolveMatchScore(nobody, Win());
        nobody = RulesEngine.ResolveMatchScore(nobody, Win());
        Assert.Equal(MatchOutcome.Drawn, nobody.Outcome);
    }

    [Fact]
    public void Auction_highest_bid_wins_ties_go_to_earliest_and_losers_are_refunded()
    {
        var rs = Rulesets.OneVsOne();
        var auction = new AuctionState("auc", 1, 7, OpeningPrice: 10, MinIncrement: 10, IsOpen: true);
        var bids = new List<Bid>
        {
            new("b1", "a", 10, 1),
            new("b2", "b", 50, 2),
            new("b3", "c", 50, 3),
            new("b4", "d", 5, 4),
        };
        Assert.Equal(60, RulesEngine.MinimumNextBid(auction, bids));
        Assert.Equal(RuleErrorCodes.BidTooLow, RulesEngine.ValidateBid(auction, bids, new Bid("b5", "a", 55, 5), rs).Code);
        Assert.True(RulesEngine.ValidateBid(auction, bids, new Bid("b5", "a", 60, 5), rs).IsValid);

        var res = RulesEngine.ResolveReservationAuction(auction, bids, rs);
        Assert.Equal("b", res.WinnerPlayerId);
        Assert.Equal(50, res.WinningAmount);
        Assert.Equal(new[] { "b3", "b1" }, res.Refunded.Select(b => b.BidId));
        Assert.Equal(new[] { "b4" }, res.Ignored.Select(b => b.BidId));
    }

    [Fact]
    public void Auction_is_disabled_in_ranked_matches()
    {
        var rs = Rulesets.OneVsOne(ranked: true);
        var auction = new AuctionState("auc", 1, 7, 10, 10, true);
        Assert.Equal(RuleErrorCodes.AuctionDisabled, RulesEngine.ValidateBid(auction, Array.Empty<Bid>(), new Bid("b", "a", 100, 1), rs).Code);
        Assert.Null(RulesEngine.ResolveReservationAuction(auction, new[] { new Bid("b", "a", 100, 1) }, rs).WinnerPlayerId);
        Assert.False(RulesEngine.BuildRuleSnapshot(RoundContext.Simple(rs, 1, new[] { P("a"), P("b") })).AuctionEnabled);
    }

    [Fact]
    public void Target_distribution_sums_to_one_and_prefers_middle_totals()
    {
        var rs = Rulesets.OneVsOne();
        var dist = TargetDistribution.Targets(new[] { P("a"), P("b") }, rs);
        Assert.Equal(1.0, dist.Values.Sum(), 9);
        Assert.True(dist[5] > dist[1]);
        Assert.True(dist[5] > dist[10]);
    }
}
