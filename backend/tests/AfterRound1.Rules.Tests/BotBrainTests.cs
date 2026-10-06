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

    [Theory]
    [InlineData(BotDifficulty.Chill)]
    [InlineData(BotDifficulty.Sharp)]
    [InlineData(BotDifficulty.Oga)]
    public void Bot_fingers_are_random_and_never_above_the_number_it_called(BotDifficulty difficulty)
    {
        var rs = Rulesets.OneVsOne();
        var roster = new List<PlayerRoundState> { new("bot", null, true, true), new("h", null) };
        var rng = new Random(7);
        foreach (var target in new[] { 0, 1, 2, 3, 4, 7, 10 })
        {
            var seen = new HashSet<int>();
            for (var i = 0; i < 300; i++)
            {
                var finger = BotBrain.ChooseFinger(roster[0], target, roster, rs, difficulty, rng);
                Assert.InRange(finger, 0, Math.Min(5, target));
                seen.Add(finger);
            }

            // Random, not a fixed "best" move: every allowed value turns up.
            Assert.Equal(Math.Min(5, target) + 1, seen.Count);
        }
    }

    [Fact]
    public void A_bot_that_called_zero_after_showing_a_fist_shows_the_smallest_legal_hand()
    {
        var rs = Rulesets.OneVsOne();
        var bot = new PlayerRoundState("bot", 0, true, true);
        var roster = new List<PlayerRoundState> { bot, new("h", null) };
        Assert.Equal(1, BotBrain.ChooseFinger(bot, 0, roster, rs, BotDifficulty.Oga, new Random(1)));
    }
}
