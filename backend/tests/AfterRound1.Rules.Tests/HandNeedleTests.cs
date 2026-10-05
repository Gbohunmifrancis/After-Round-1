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
        Assert.Equal(280, periods[0]);
        Assert.Equal(1100, periods[^1]);
        Assert.Equal(periods.OrderBy(x => x), periods); // strictly by price
        Assert.True(HandNeedle.PeriodMs(25000, true, Cfg) > HandNeedle.PeriodMs(25000, false, Cfg));
        Assert.True(HandNeedle.PeriodMs(6000, true, Cfg) > HandNeedle.PeriodMs(6000, false, Cfg));
        Assert.True(HandNeedle.PeriodMs(1_000_000, true, Cfg) <= Cfg.NeedleMaxMs);
        Assert.Equal("Insane", HandNeedle.Label(HandNeedle.PeriodMs(0, false, Cfg)));
        Assert.Equal("Calm", HandNeedle.Label(HandNeedle.PeriodMs(25000, false, Cfg)));
    }

    [Fact]
    public void Each_side_uses_its_own_hand_speed_and_slow_needle_slows_it_further()
    {
        var spec = new DuelSpec("d", new DuelSide("a", 1m, 1m, new[] { PowerKind.SlowNeedle }, 300), new DuelSide("b", 1m, 1m, Array.Empty<PowerKind>(), 1100), 0, 0.5, Cfg);
        Assert.Equal(405, spec.PeriodFor(spec.Slapper));
        Assert.Equal(1100, spec.PeriodFor(spec.Defender));
    }

    [Fact]
    public void The_green_band_is_tiny()
    {
        Assert.Equal(PressRating.Perfect, SlapDuelEngine.Rate(0.51, 0.5, Cfg));
        Assert.Equal(PressRating.Great, SlapDuelEngine.Rate(0.53, 0.5, Cfg));
        Assert.Equal(PressRating.Good, SlapDuelEngine.Rate(0.6, 0.5, Cfg));
        Assert.Equal(PressRating.Weak, SlapDuelEngine.Rate(0.65, 0.5, Cfg));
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
        Assert.True(cheap < 0.15, $"free hand perfect rate {cheap:P1}");
        Assert.True(dear > cheap * 3, $"mythic {dear:P1} vs free {cheap:P1}");
    }
}
