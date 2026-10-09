using AfterRound1.Rules;
using AfterRound1.Rules.Bots;

namespace AfterRound1.Rules.Tests;

public class SlapDuelAndEliminationTests
{
    private static PlayerRoundState P(string id) => new(id, null);

    // ------------------------------------------------------------------ the board grows with the table

    [Theory]
    [InlineData(2, 10)]
    [InlineData(3, 15)]
    [InlineData(5, 25)]
    [InlineData(8, 40)]
    public void Default_targets_run_from_zero_to_five_per_player(int players, int max)
    {
        var rs = Rulesets.Group(maxPlayers: 8);
        var roster = Enumerable.Range(0, players).Select(i => P($"p{i}")).ToList();
        var snap = RulesEngine.BuildRuleSnapshot(RoundContext.Simple(rs, 1, roster));
        Assert.Equal(0, snap.TargetMin);
        Assert.Equal(max, snap.TargetMax);
        Assert.Equal(Enumerable.Range(0, max + 1), snap.FeasibleTargets);
    }

    [Fact]
    public void Board_shrinks_as_players_escape()
    {
        var rs = Rulesets.Group();
        var roster = new[] { P("a"), P("b"), new PlayerRoundState("gone", null, IsActive: false) };
        var snap = RulesEngine.BuildRuleSnapshot(RoundContext.Simple(rs, 3, roster));
        Assert.Equal(10, snap.TargetMax);
    }

    // ------------------------------------------------------------------ elimination

    private static RoundResult Hit(Ruleset rs, params string[] who) =>
        new(1, rs.RulesetId, rs.Version, 7, 7, who, Array.Empty<PlayerRoundResult>(), Array.Empty<string>(), "h");

    [Fact]
    public void Elimination_winners_leave_until_one_player_is_left()
    {
        var rs = Rulesets.Group();
        var state = MatchScoreState.Start(rs, new[] { "a", "b", "c", "d" });
        state = RulesEngine.ResolveMatchScore(state, Hit(rs, "c"));
        Assert.False(state.IsComplete);
        state = RulesEngine.ResolveMatchScore(state, Hit(rs));
        state = RulesEngine.ResolveMatchScore(state, Hit(rs, "a"));
        Assert.False(state.IsComplete);
        state = RulesEngine.ResolveMatchScore(state, Hit(rs, "d"));
        Assert.True(state.IsComplete);
        Assert.Equal(MatchOutcome.Won, state.Outcome);
        Assert.Equal(new[] { "c" }, state.Winners);
        Assert.Equal("b", state.LastLoser);
        Assert.Equal(new[] { "c", "a", "d", "b" }, state.Standings);
        Assert.Equal(4, state.RoundsPlayed);
    }

    [Fact]
    public void Elimination_round_cap_ends_with_escape_order_then_the_rest()
    {
        var rs = Rulesets.Group(rounds: 2);
        var state = MatchScoreState.Start(rs, new[] { "a", "b", "c" });
        state = RulesEngine.ResolveMatchScore(state, Hit(rs, "b"));
        state = RulesEngine.ResolveMatchScore(state, Hit(rs));
        Assert.True(state.IsComplete);
        Assert.Equal(new[] { "b" }, state.Winners);
        Assert.Null(state.LastLoser);
        Assert.Equal("b", state.Standings[0]);
    }

    [Fact]
    public void Elimination_with_no_hits_at_the_cap_is_a_draw()
    {
        var rs = Rulesets.Group(rounds: 1);
        var state = RulesEngine.ResolveMatchScore(MatchScoreState.Start(rs, new[] { "a", "b" }), Hit(rs));
        Assert.Equal(MatchOutcome.Drawn, state.Outcome);
    }

    // ------------------------------------------------------------------ slap duel (BUILD.md §4 worked examples)

    private static DuelSpec Spec(decimal power, decimal guard, double zone = 0.5, IReadOnlyCollection<PowerKind>? sp = null, IReadOnlyCollection<PowerKind>? dp = null) =>
        new("d1", new DuelSide("s", power, 1m, sp ?? Array.Empty<PowerKind>()), new DuelSide("d", 1m, guard, dp ?? Array.Empty<PowerKind>()), 1000, zone, new DuelConfig());

    private static long At(DuelSpec spec, DuelSide side, double accuracy) =>
        SlapDuelEngine.PressTimeForAccuracy(spec, side, accuracy, spec.StartsAtMs + 250, new Random(3)) ?? throw new InvalidOperationException();

    [Theory]
    [InlineData(1.42, 1.12, 0.96, 0.71, DuelOutcome.Hit, 24)]
    [InlineData(1.00, 1.50, 0.55, 0.30, DuelOutcome.Hit, 7)]
    [InlineData(1.55, 1.00, 1.00, 0.00, DuelOutcome.Hit, 31)]
    [InlineData(1.50, 1.28, 0.64, 0.88, DuelOutcome.Dodged, 0)]
    [InlineData(1.12, 1.12, 0.70, 0.70, DuelOutcome.Glancing, 7)]
    public void Worked_examples_from_the_build_document(double power, double guard, double aS, double aD, DuelOutcome outcome, int debit)
    {
        var spec = Spec((decimal)power, (decimal)guard);
        long? dPress = aD == 0 ? null : At(spec, spec.Defender, aD);
        var r = SlapDuelEngine.Resolve(spec, At(spec, spec.Slapper, aS), dPress);
        Assert.Equal(outcome, r.Outcome);
        var caps = SlapDuelEngine.ApplyCaps(r.RawCoins, r.CapMultiplier, lostToday: 0, balance: 10_000, spec.Config);
        Assert.Equal(debit, caps.Debit);
    }

    [Fact]
    public void Press_time_for_accuracy_lands_on_that_accuracy()
    {
        var rng = new Random(9);
        for (var i = 0; i < 300; i++)
        {
            var spec = Spec(1m, 1m, zone: 0.3 + rng.NextDouble() * 0.4);
            var target = rng.NextDouble();
            var t = SlapDuelEngine.PressTimeForAccuracy(spec, spec.Slapper, target, spec.StartsAtMs + 250, rng);
            Assert.NotNull(t);
            // presses are whole milliseconds: 1 ms moves the needle by 1/900 of the bar
            Assert.InRange(SlapDuelEngine.ScorePress(t, spec, spec.Slapper).Accuracy, target - 4e-3, target + 4e-3);
        }
    }

    [Fact]
    public void A_slapper_who_never_presses_still_slaps_weakly_and_a_frozen_defender_is_hit()
    {
        var spec = Spec(1m, 1m);
        // No press is a weak slap at the last moment, never "no slap": a decent dodge beats it, a frozen defender takes it.
        var auto = SlapDuelEngine.Resolve(spec, null, null);
        Assert.Equal(DuelOutcome.Hit, auto.Outcome);
        Assert.Equal(PressRating.Weak, auto.Slapper.Rating);
        Assert.Equal(spec.Config.AutoSlapAccuracy, auto.Slapper.Accuracy, 3);
        Assert.Equal(DuelOutcome.Dodged, SlapDuelEngine.Resolve(spec, null, At(spec, spec.Defender, 0.5)).Outcome);
        var hit = SlapDuelEngine.Resolve(spec, At(spec, spec.Slapper, 0.5), null);
        Assert.Equal(DuelOutcome.Hit, hit.Outcome);
        Assert.Equal(PressRating.Frozen, hit.Defender.Rating);
    }

    [Fact]
    public void Carried_away_means_the_defender_cannot_dodge_and_the_power_is_announced()
    {
        var spec = Spec(1m, 1m, sp: new[] { PowerKind.CarriedAway });
        // A perfect dodge doesn't count: the defender was looking away.
        var r = SlapDuelEngine.Resolve(spec, At(spec, spec.Slapper, 0.6), At(spec, spec.Defender, 1.0));
        Assert.Equal(DuelOutcome.Hit, r.Outcome);
        Assert.Equal(PressRating.Frozen, r.Defender.Rating);
        Assert.Contains((spec.Slapper.PlayerId, PowerKind.CarriedAway), r.PowersUsed);
        // Without the power the same presses are a dodge.
        var plain = Spec(1m, 1m);
        Assert.Equal(DuelOutcome.Dodged, SlapDuelEngine.Resolve(plain, At(plain, plain.Slapper, 0.6), At(plain, plain.Defender, 1.0)).Outcome);
    }

    [Fact]
    public void Caps_per_duel_daily_and_protected_floor()
    {
        var cfg = new DuelConfig();
        Assert.Equal(60, SlapDuelEngine.ApplyCaps(80, 1, 0, 10_000, cfg).Debit);
        Assert.Equal("perDuelCap", SlapDuelEngine.ApplyCaps(80, 1, 0, 10_000, cfg).LimitedBy);
        // No balance limit (practice and bot duels): the would-be debit is the capped raw amount, not an overflowed floor.
        Assert.Equal(new DuelDebit(31, 31, null), SlapDuelEngine.ApplyCaps(31, 1, 0, long.MaxValue / 2, cfg));
        Assert.Equal(10, SlapDuelEngine.ApplyCaps(30, 1, 290, 10_000, cfg).Debit);
        Assert.Equal(10, SlapDuelEngine.ApplyCaps(30, 1, 0, 60, cfg).Debit);
        Assert.Equal("protectedFloor", SlapDuelEngine.ApplyCaps(30, 1, 0, 60, cfg).LimitedBy);
        Assert.Equal(0, SlapDuelEngine.ApplyCaps(30, 1, 0, 20, cfg).Debit);
        Assert.Equal(90, SlapDuelEngine.ApplyCaps(120, 1.5, 0, 10_000, cfg).Debit);
    }

    // ------------------------------------------------------------------ diabolical powers

    [Fact]
    public void Iron_palm_turns_a_landed_slap_into_a_dodge()
    {
        var spec = Spec(1.5m, 1m, dp: new[] { PowerKind.IronPalm });
        var r = SlapDuelEngine.Resolve(spec, At(spec, spec.Slapper, 0.95), At(spec, spec.Defender, 0.2));
        Assert.Equal(DuelOutcome.Dodged, r.Outcome);
        Assert.Contains(("d", PowerKind.IronPalm), r.PowersUsed);
    }

    [Fact]
    public void Double_slap_and_coin_leech_raise_the_take()
    {
        var plain = Spec(1m, 1m);
        var cursed = Spec(1m, 1m, sp: new[] { PowerKind.DoubleSlap, PowerKind.CoinLeech });
        var a = SlapDuelEngine.Resolve(plain, At(plain, plain.Slapper, 0.6), null);
        var b = SlapDuelEngine.Resolve(cursed, At(cursed, cursed.Slapper, 0.6), null);
        Assert.Equal(0.6, a.Intensity, 3);
        Assert.Equal(0.9, b.Intensity, 3);
        Assert.Equal(20 * 0.9 * 1.5, b.RawCoins, 3);
        Assert.Equal(1.5, b.CapMultiplier);
        Assert.Equal(2, b.PowersUsed.Count);
    }

    [Fact]
    public void Slow_needle_slows_only_its_owner()
    {
        var spec = Spec(1m, 1m, sp: new[] { PowerKind.SlowNeedle });
        Assert.Equal(1485, spec.PeriodFor(spec.Slapper));
        Assert.Equal(1100, spec.PeriodFor(spec.Defender));
    }

    [Theory]
    [InlineData(7, 6, 2, 3)]
    [InlineData(7, 8, 2, 1)]
    [InlineData(7, 9, 2, null)]
    [InlineData(7, 6, 5, null)]
    public void Shapeshift_moves_one_finger_only_when_it_makes_the_hit(int target, int raw, int finger, int? expected)
    {
        Assert.Equal(expected, Powers.ShapeshiftValue(target, raw, finger, new[] { 0, 1, 2, 3, 4, 5 }));
    }

    [Fact]
    public void Bot_duel_accuracy_follows_difficulty()
    {
        var rng = new Random(1);
        double Mean(BotDifficulty d) => Enumerable.Range(0, 4000).Average(_ => BotBrain.DuelAccuracy(d, rng));
        Assert.InRange(Mean(BotDifficulty.Chill), 0.40, 0.50);
        Assert.InRange(Mean(BotDifficulty.Sharp), 0.60, 0.70);
        Assert.InRange(Mean(BotDifficulty.Oga), 0.75, 0.83);
    }
}
