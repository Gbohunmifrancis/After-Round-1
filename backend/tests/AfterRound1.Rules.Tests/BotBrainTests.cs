using AfterRound1.Rules;
using AfterRound1.Rules.Bots;

namespace AfterRound1.Rules.Tests;

public class BotBrainTests
{
    [Theory]
    [InlineData(BotDifficulty.Chill)]
    [InlineData(BotDifficulty.Sharp)]
    [InlineData(BotDifficulty.Oga)]
    public void Bot_never_picks_unavailable_target_or_repeats_finger(BotDifficulty difficulty)
    {
        var rs = Rulesets.Group(maxPlayers: 4, rounds: 50);
        var rng = new Random(42);
        var roster = new List<PlayerRoundState> { new("bot", null, true, true), new("h1", null), new("h2", null), new("h3", null) };
        int? prev = null;

        for (var round = 1; round <= 50; round++)
        {
            var bot = roster[0] with { PreviousFingerValue = prev };
            roster[0] = bot;
            var taken = new Dictionary<string, int> { ["h1"] = 5, ["h2"] = 6 };
            var reserved = new Dictionary<int, string> { [7] = "h3" };
            var ctx = new RoundContext(rs, round, roster, taken, reserved, new HashSet<int> { 8 });
            var snap = RulesEngine.BuildRuleSnapshot(ctx);
            var dist = TargetDistribution.Targets(roster, rs);

            var target = BotBrain.ChooseTarget(snap, dist, difficulty, rng);
            Assert.True(RulesEngine.ValidateTargetSelection(new TargetSelection("bot", target), ctx).IsValid, $"round {round}: target {target}");
            Assert.DoesNotContain(target, new[] { 5, 6, 7, 8 });

            var finger = BotBrain.ChooseFinger(bot, target, roster, rs, difficulty, rng);
            Assert.True(RulesEngine.ValidateFingerSelection(new FingerSelection("bot", finger), bot, rs).IsValid, $"round {round}: finger {finger} after {prev}");
            Assert.NotEqual(prev, finger);
            prev = finger;
        }
    }

    [Fact]
    public void Bot_is_deterministic_for_a_seed()
    {
        var rs = Rulesets.OneVsOne();
        var roster = new List<PlayerRoundState> { new("bot", 3, true, true), new("h", null) };
        var ctx = RoundContext.Simple(rs, 1, roster);
        var snap = RulesEngine.BuildRuleSnapshot(ctx);
        var dist = TargetDistribution.Targets(roster, rs);

        var a = Enumerable.Range(0, 20).Select(_ => BotBrain.ChooseTarget(snap, dist, BotDifficulty.Sharp, new Random(7))).ToList();
        var b = Enumerable.Range(0, 20).Select(_ => BotBrain.ChooseTarget(snap, dist, BotDifficulty.Sharp, new Random(7))).ToList();
        Assert.Equal(a, b);
    }

    [Fact]
    public void Oga_picks_the_finger_that_maximises_hit_probability()
    {
        var rs = Rulesets.OneVsOne();
        var roster = new List<PlayerRoundState> { new("bot", null, true, true), new("h", null) };
        // Target 10 is hit by raw 0 or raw 10. Laying 5 lets the opponent's 5 hit, laying 0 lets the opponent's 0 hit: equal odds, tie broken by value.
        var finger = BotBrain.ChooseFinger(roster[0], 10, roster, rs, BotDifficulty.Oga, new Random(1));
        Assert.Equal(0, finger);
        // Target 1 is only hit with raw 1 or 11 => bot lays 0 (opp 1) or 1 (opp 0): equal; never 2-5 beyond reach? raw 11 unreachable with two hands.
        var finger1 = BotBrain.ChooseFinger(roster[0], 1, roster, rs, BotDifficulty.Oga, new Random(1));
        Assert.Contains(finger1, new[] { 0, 1 });
    }
}
