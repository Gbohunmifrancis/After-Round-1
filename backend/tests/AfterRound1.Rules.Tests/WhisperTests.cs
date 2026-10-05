using AfterRound1.Rules;
using AfterRound1.Rules.Bots;

namespace AfterRound1.Rules.Tests;

public class WhisperTests
{
    [Fact]
    public void One_vs_one_rows_show_the_needed_finger_its_legality_my_chance_and_the_danger()
    {
        // I can lay anything but 2; they just played 3 (legal 0,1,2,4,5). My number 7, theirs 6.
        var report = Whisper.Compute(new[] { 0, 1, 3, 4, 5 }, 7, new[] { new WhisperOpponent("h", new[] { 0, 1, 2, 4, 5 }, ForbiddenFinger: 3, Target: 6) });
        Assert.Equal(new[] { 0, 1, 3, 4, 5 }, report.Rows.Select(r => r.MyFinger));

        var g0 = report.Rows.Single(r => r.MyFinger == 0);
        Assert.Equal(7, g0.Versus[0].NeededFinger);          // they would need 7: impossible
        Assert.False(g0.Versus[0].NeededIsLegal);
        Assert.Equal(0, g0.MyHitChance);
        Assert.False(g0.HandsOpponent);                       // 6 − 0 = 6: impossible for them too

        var g4 = report.Rows.Single(r => r.MyFinger == 4);
        Assert.Equal(3, g4.Versus[0].NeededFinger);           // they need 3, the finger they can't repeat
        Assert.False(g4.Versus[0].NeededIsLegal);
        Assert.Equal(0, g4.MyHitChance);
        Assert.True(g4.HandsOpponent);                        // their 2 makes 6
        Assert.Equal(2, g4.Versus[0].TheirWinningFinger);
        Assert.Equal(0.2, g4.HandChance, 6);

        var g5 = report.Rows.Single(r => r.MyFinger == 5);
        Assert.Equal(2, g5.Versus[0].NeededFinger);
        Assert.True(g5.Versus[0].NeededIsLegal);
        Assert.Equal(0.2, g5.MyHitChance, 6);
        Assert.True(g5.HandsOpponent);                        // their 1 makes 6
        Assert.Equal(0.2, g5.HandChance, 6);

        var g3 = report.Rows.Single(r => r.MyFinger == 3);    // needs their 4 (legal), would hand them 6 with their 3 (illegal)
        Assert.Equal(0.2, g3.MyHitChance, 6);
        Assert.False(g3.HandsOpponent);
        Assert.Equal(3, report.Best!.MyFinger);
    }

    [Fact]
    public void Unknown_opponent_target_never_warns()
    {
        var report = Whisper.Compute(new[] { 0, 1, 2, 3, 4, 5 }, 5, new[] { new WhisperOpponent("h", new[] { 0, 1, 2, 3, 4, 5 }) });
        Assert.All(report.Rows, r =>
        {
            Assert.False(r.HandsOpponent);
            Assert.Null(r.Versus[0].TheirWinningFinger);
            Assert.Equal(1.0 / 6, r.MyHitChance, 6);
        });
    }

    [Fact]
    public void Group_rows_give_probabilities_over_the_others_total()
    {
        var everyone = new[] { 0, 1, 2, 3, 4, 5 };
        var opponents = new[]
        {
            new WhisperOpponent("a", everyone, Target: 6),
            new WhisperOpponent("b", new[] { 0, 1, 2, 3, 5 }, ForbiddenFinger: 4, Target: 9),
        };
        var report = Whisper.Compute(everyone, 7, opponents);
        var expectedOthers = TargetDistribution.RawTotals(new[] { new PlayerRoundState("a", null), new PlayerRoundState("b", 4) }, Rulesets.Group());
        foreach (var row in report.Rows)
        {
            Assert.Empty(row.Versus);
            Assert.Equal(7 - row.MyFinger, row.NeededOthersTotal);
            Assert.Equal(expectedOthers.GetValueOrDefault(7 - row.MyFinger), row.MyHitChance, 6);
            var hand = expectedOthers.GetValueOrDefault(6 - row.MyFinger) + expectedOthers.GetValueOrDefault(9 - row.MyFinger);
            Assert.Equal(hand, row.HandChance, 6);
            Assert.Equal(hand > 0, row.HandsOpponent);
        }
    }

    [Fact]
    public void Built_from_a_snapshot_it_uses_the_same_legal_fingers_a_human_gets()
    {
        var rs = Rulesets.OneVsOne();
        var roster = new List<PlayerRoundState> { new("me", 1), new("bot", 5, true, true) };
        var snapshot = RulesEngine.BuildRuleSnapshot(RoundContext.Simple(rs, 3, roster));
        var report = Whisper.FromSnapshot(snapshot, "me", 8, new Dictionary<string, int> { ["bot"] = 4 });
        Assert.DoesNotContain(report.Rows, r => r.MyFinger == 1);
        Assert.Equal(5, report.Opponents[0].ForbiddenFinger);
        Assert.Equal(new[] { 0, 1, 2, 3, 4 }, report.Opponents[0].LegalFingers);
        var g3 = report.Rows.Single(r => r.MyFinger == 3);
        Assert.Equal(5, g3.Versus[0].NeededFinger);
        Assert.False(g3.Versus[0].NeededIsLegal);             // the bot can't repeat its 5
        Assert.True(g3.HandsOpponent);                         // its 1 makes 4
    }

    [Fact]
    public void Last_digit_rules_find_the_wrapping_finger()
    {
        // Last-digit variant with zero mapped to ten: 0 + 0 counts as 10, so my fist hits 10 with their fist (raw T − g would say 10).
        var rs = Rulesets.OneVsOne() with { TargetTransform = TargetTransform.LastDigit, ZeroMapsToTen = true };
        var report = Whisper.Compute(new[] { 0 }, 10, new[] { new WhisperOpponent("h", new[] { 0, 1, 2, 3, 4, 5 }) }, rs);
        Assert.Equal(0, report.Rows[0].Versus[0].NeededFinger);
        Assert.True(report.Rows[0].Versus[0].NeededIsLegal);
        Assert.Equal(1.0 / 6, report.Rows[0].MyHitChance, 6);
    }
}
