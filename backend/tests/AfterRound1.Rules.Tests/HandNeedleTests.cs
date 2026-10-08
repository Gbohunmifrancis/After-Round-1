using AfterRound1.Rules;
using AfterRound1.Rules.Bots;

namespace AfterRound1.Rules.Tests;

public class HandNeedleTests
{
    private static readonly DuelConfig Cfg = new();

    [Fact]
    public void Cheaper_hands_sweep_faster_and_special_hands_slower()
    {
        var prices = new long[] { 0, 800, 1800, 2500, 5000, 9000, 12000, 25000 };
        var periods = prices.Select(p => HandNeedle.PeriodMs(p, false, Cfg)).ToList();
        Assert.Equal(650, periods[0]);
        Assert.Equal(1500, periods[^1]);
        Assert.Equal(periods.OrderBy(x => x), periods); // strictly by price
        Assert.True(HandNeedle.PeriodMs(25000, true, Cfg) > HandNeedle.PeriodMs(25000, false, Cfg));
        Assert.True(HandNeedle.PeriodMs(6000, true, Cfg) > HandNeedle.PeriodMs(6000, false, Cfg));
        Assert.True(HandNeedle.PeriodMs(1_000_000, true, Cfg) <= Cfg.NeedleMaxMs);
        Assert.Equal("Fast", HandNeedle.Label(HandNeedle.PeriodMs(0, false, Cfg)));
        Assert.Equal("Slow-mo", HandNeedle.Label(HandNeedle.PeriodMs(25000, false, Cfg)));
    }

    [Fact]
    public void Each_side_uses_its_own_hand_speed_and_slow_needle_slows_it_further()
    {
        var spec = new DuelSpec("d", new DuelSide("a", 1m, 1m, new[] { PowerKind.SlowNeedle }, 300), new DuelSide("b", 1m, 1m, Array.Empty<PowerKind>(), 1100), 0, 0.5, Cfg);
        Assert.Equal(405, spec.PeriodFor(spec.Slapper));
        Assert.Equal(1100, spec.PeriodFor(spec.Defender));
    }

    [Fact]
    public void Steady_breath_slows_your_own_needle_by_ten_percent_and_never_stacks_with_slow_needle()
    {
        var none = new DuelSide("a", 1m, 1m, Array.Empty<PowerKind>(), 300);
        var steady = none with { Powers = new[] { PowerKind.SteadyBreath } };
        var slow = none with { Powers = new[] { PowerKind.SlowNeedle } };
        var both = none with { Powers = new[] { PowerKind.SteadyBreath, PowerKind.SlowNeedle } };
        var other = new DuelSide("b", 1m, 1m, Array.Empty<PowerKind>(), 1100);

        Assert.Equal(300, new DuelSpec("d", none, other, 0, 0.5, Cfg).PeriodFor(none));
        Assert.Equal(330, new DuelSpec("d", steady, other, 0, 0.5, Cfg).PeriodFor(steady));
        Assert.Equal(405, new DuelSpec("d", slow, other, 0, 0.5, Cfg).PeriodFor(slow));
        Assert.Equal(405, new DuelSpec("d", both, other, 0, 0.5, Cfg).PeriodFor(both));
        // Only your own needle: the opponent's speed is untouched.
        Assert.Equal(1100, new DuelSpec("d", steady, other, 0, 0.5, Cfg).PeriodFor(other));
        // Mild by design: well below the paid Slow Needle.
        Assert.True(Cfg.SteadyBreathFactor is > 1.0 and < 1.2 && Cfg.SteadyBreathFactor < Cfg.SlowNeedleFactor);
        Assert.True(Powers.IsPassive(PowerKind.SteadyBreath));
        Assert.False(Powers.IsPassive(PowerKind.SlowNeedle));
    }

    [Fact]
    public void Steady_breath_is_announced_in_every_duel_and_changes_where_the_press_lands()
    {
        var steady = new DuelSide("a", 1m, 1m, new[] { PowerKind.SteadyBreath }, 1000);
        var plain = new DuelSide("b", 1m, 1m, Array.Empty<PowerKind>(), 1000);
        var spec = new DuelSpec("d", steady, plain, 0, 0.5, Cfg);
        // The same press time lands at a different gauge position on the slower needle: 500 ms of a 1100 ms sweep vs a 1000 ms sweep.
        Assert.Equal(500 / 1100.0, SlapDuelEngine.ScorePress(500, spec, steady).Position!.Value, 6);
        Assert.Equal(0.5, SlapDuelEngine.ScorePress(500, spec, plain).Position!.Value, 6);
        var result = SlapDuelEngine.Resolve(spec, 550, 500);
        Assert.Contains(("a", PowerKind.SteadyBreath), result.PowersUsed);
        Assert.DoesNotContain(result.PowersUsed, u => u.PlayerId == "b");
        // With Slow Needle too, only Slow Needle is announced for that side.
        var both = steady with { Powers = new[] { PowerKind.SteadyBreath, PowerKind.SlowNeedle } };
        var r2 = SlapDuelEngine.Resolve(spec with { Slapper = both }, 550, 500);
        Assert.Contains(("a", PowerKind.SlowNeedle), r2.PowersUsed);
        Assert.DoesNotContain(("a", PowerKind.SteadyBreath), r2.PowersUsed);
    }

    [Fact]
    public void The_rating_names_how_close_to_the_centre_the_press_landed()
    {
        Assert.Equal(PressRating.Perfect, SlapDuelEngine.Rate(0.52, 0.5, Cfg));
        Assert.Equal(PressRating.Great, SlapDuelEngine.Rate(0.56, 0.5, Cfg));
        Assert.Equal(PressRating.Good, SlapDuelEngine.Rate(0.62, 0.5, Cfg));
        Assert.Equal(PressRating.Weak, SlapDuelEngine.Rate(0.7, 0.5, Cfg));
        // How hard a slap lands is the precision itself: closer is always stronger.
        Assert.True(SlapDuelEngine.Accuracy(0.5, 0.5) > SlapDuelEngine.Accuracy(0.52, 0.5));
        Assert.True(SlapDuelEngine.Accuracy(0.52, 0.5) > SlapDuelEngine.Accuracy(0.6, 0.5));
    }

    /// <summary>The same sharp bot on a free hand vs a Mythic hand: perfect presses are rare on the cheap hand, common on the dear one.</summary>
    [Fact]
    public void Bots_suffer_from_fast_needles_too()
    {
        double PerfectRate(int period)
        {
            var rng = new Random(7);
            var perfect = 0;
            const int n = 4000;
            for (var i = 0; i < n; i++)
            {
                var side = new DuelSide("bot", 1m, 1m, Array.Empty<PowerKind>(), period);
                var spec = new DuelSpec("d", side, side with { PlayerId = "x" }, 0, SlapDuelEngine.ZoneCenter(rng), Cfg);
                var acc = BotBrain.DuelAccuracy(BotDifficulty.Oga, rng);
                var t = SlapDuelEngine.BotPressTime(spec, spec.Slapper, acc, BotBrain.DuelReactionMs(rng), rng);
                if (SlapDuelEngine.ScorePress(t, spec, spec.Slapper).Rating == PressRating.Perfect) perfect++;
            }

            return perfect / (double)n;
        }

        var cheap = PerfectRate(HandNeedle.PeriodMs(0, false, Cfg));
        var dear = PerfectRate(HandNeedle.PeriodMs(25000, true, Cfg));
        Assert.True(cheap < 0.6, $"free hand perfect rate {cheap:P1}");
        Assert.True(dear > cheap * 1.3, $"mythic {dear:P1} vs free {cheap:P1}");
    }
}
