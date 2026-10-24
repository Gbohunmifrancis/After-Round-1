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
    public void Bot_fingers_are_random_mostly_able_to_make_its_number_and_any_hand_can_turn_up(BotDifficulty difficulty)
    {
        var rs = Rulesets.OneVsOne();
        var roster = new List<PlayerRoundState> { new("bot", null, true, true), new("h", null) };
        var rng = new Random(7);
        foreach (var target in new[] { 0, 1, 2, 3, 4, 7, 10 })
        {
            var counts = new int[6];
            for (var i = 0; i < 2000; i++)
            {
                counts[BotBrain.ChooseFinger(roster[0], target, roster, rs, difficulty, rng)]++;
            }

            // Random, not a fixed "best" move: every hand turns up, including the odd bluff.
            Assert.All(counts, c => Assert.True(c > 0, $"target {target}: [{string.Join(",", counts)}]"));
            // But mostly one that can still make its number with the other hand's 0 to 5.
            var makes = Enumerable.Range(0, 6).Where(v => v <= target && v + 5 >= target).Sum(v => counts[v]);
            Assert.True(makes > 1000, $"target {target}: only {makes} of 2000 could make it");
        }
    }

    [Theory]
    [InlineData(BotDifficulty.Chill)]
    [InlineData(BotDifficulty.Sharp)]
    [InlineData(BotDifficulty.Oga)]
    public void A_bot_that_keeps_a_low_number_through_misses_does_not_swing_between_two_hands(BotDifficulty difficulty)
    {
        // Madam Koi-Koi kept 2 after a miss and went 0, 2, 0, 2: no-repeat plus "never above 2" left her only two hands.
        var rs = Rulesets.OneVsOne();
        var rng = new Random(11);
        var hands = new List<int>();
        int? prev = null;
        for (var i = 0; i < 600; i++)
        {
            var bot = new PlayerRoundState("bot", prev, true, true);
            var roster = new List<PlayerRoundState> { bot, new("h", null) };
            var recent = hands.AsEnumerable().Reverse().Take(3).ToList();
            var f = BotBrain.ChooseFinger(bot, 2, roster, rs, difficulty, rng, recent);
            Assert.NotEqual(prev, f);
            hands.Add(f);
            prev = f;
        }

        var loops = Enumerable.Range(3, hands.Count - 3).Count(i => hands[i] == hands[i - 2] && hands[i - 1] == hands[i - 3]);
        Assert.True(loops < 60, $"{loops} A-B-A-B repeats in 600 hands");
        Assert.Equal(6, hands.Distinct().Count());
    }

    [Fact]
    public void A_bot_that_called_zero_after_showing_a_fist_still_lays_a_legal_hand()
    {
        var rs = Rulesets.OneVsOne();
        var bot = new PlayerRoundState("bot", 0, true, true);
        var roster = new List<PlayerRoundState> { bot, new("h", null) };
        for (var seed = 0; seed < 50; seed++)
        {
            Assert.InRange(BotBrain.ChooseFinger(bot, 0, roster, rs, BotDifficulty.Oga, new Random(seed)), 1, 5);
        }
    }
}
