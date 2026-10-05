using AfterRound1.Rules;
using AfterRound1.Rules.Bots;
using Xunit.Abstractions;

namespace AfterRound1.Rules.Tests;

/// <summary>The scripted "human" baselines the ladder is measured against.</summary>
public static class LadderBaselines
{
    public static readonly IReadOnlyList<(string Name, Func<IFingerPolicy> Make)> Required = new (string, Func<IFingerPolicy>)[]
    {
        ("RandomLegal", () => new RandomLegalPolicy()),
        ("Habit", () => new HabitPolicy()),
        ("Pattern", () => new PatternPolicy()),
        ("Smart", () => new SmartPolicy()),
    };

    public static readonly IReadOnlyList<(string Name, Func<IFingerPolicy> Make)> Extra = new (string, Func<IFingerPolicy>)[]
    {
        ("Casual", () => new CasualPolicy()),
        ("Reader", () => new ReaderPolicy()),
    };

    /// <summary>Win rate of each mind (rows, M1..M15) against each baseline (columns), first-to-N 1v1.</summary>
    public static double[,] Matrix(IReadOnlyList<MindProfile> minds, IReadOnlyList<(string Name, Func<IFingerPolicy> Make)> baselines, int matches, int scoreToWin = 5, int seed = 1000)
    {
        var rs = Rulesets.OneVsOne(scoreToWin);
        var m = new double[minds.Count, baselines.Count];
        for (var i = 0; i < minds.Count; i++)
        {
            for (var j = 0; j < baselines.Count; j++)
            {
                var mind = minds[i];
                m[i, j] = MatchSimulator.WinRate(() => new MindPolicy(mind), baselines[j].Make, rs, matches, seed);
            }
        }

        return m;
    }

    public static double HeadToHead(MindProfile a, MindProfile b, int matches, int scoreToWin = 5, int seed = 5000) =>
        MatchSimulator.WinRate(() => new MindPolicy(a), () => new MindPolicy(b), Rulesets.OneVsOne(scoreToWin), matches, seed);

    /// <summary>A five-seat elimination table: the human baseline against four copies of a mind (the finale uses M16).</summary>
    public static (double First, double Last, double AvgRank, double Rounds) Finale(Func<IFingerPolicy> human, MindProfile mind, int matches, int seed = 4242)
    {
        var rs = Rulesets.Group(maxPlayers: 5, rounds: 80);
        var first = new int[matches];
        var last = new int[matches];
        var rank = new int[matches];
        var rounds = new int[matches];
        Parallel.For(0, matches, i =>
        {
            var seats = Enumerable.Range(0, 5)
                .Select(k => k == i % 5 ? ("human", human()) : ($"god{k}", (IFingerPolicy)new MindPolicy(mind)))
                .ToList();
            var r = MatchSimulator.Play(seats, rs, seed + i * 7);
            first[i] = r.Winners.Contains("human") ? 1 : 0;
            last[i] = r.LastLoser == "human" ? 1 : 0;
            rank[i] = r.Standings.ToList().IndexOf("human") + 1;
            rounds[i] = r.Rounds;
        });
        return (first.Average(), last.Average(), rank.Average(), rounds.Average());
    }
}

/// <summary>Computes the ladder matrix once for all the ladder assertions (fixed seeds, so the result is deterministic).</summary>
public sealed class LadderFixture
{
    public const int Matches = 48;

    /// <summary>M16 plays exactly like M15 in 1v1 (group awareness only matters at a group table), so the 1v1 ladder is M1..M15.</summary>
    public IReadOnlyList<MindProfile> Minds { get; } = MindProfiles.All.Take(15).ToList();

    public double[,] WinRates { get; }

    public LadderFixture()
    {
        WinRates = LadderBaselines.Matrix(Minds, LadderBaselines.Required, Matches);
    }

    public double Rate(string mindId, string baseline) =>
        WinRates[Minds.ToList().FindIndex(m => m.Id == mindId), LadderBaselines.Required.ToList().FindIndex(b => b.Name == baseline)];
}

public class MindLadderTests(LadderFixture ladder, ITestOutputHelper output) : IClassFixture<LadderFixture>
{
    /// <summary>Allowed dip between any lower and higher mind (sampling noise at 48 matches per cell).</summary>
    private const double Tolerance = 0.1;

    [Theory]
    [InlineData("RandomLegal")]
    [InlineData("Habit")]
    [InlineData("Pattern")]
    [InlineData("Smart")]
    public void Every_level_is_at_least_as_hard_as_the_one_before(string baseline)
    {
        var rates = ladder.Minds.Select(m => ladder.Rate(m.Id, baseline)).ToList();
        output.WriteLine($"{baseline}: " + string.Join(" ", ladder.Minds.Select((m, i) => $"{m.Id}={rates[i]:F2}")));
        for (var j = 1; j < rates.Count; j++)
        {
            var bestBelow = rates.Take(j).Max();
            Assert.True(rates[j] >= bestBelow - Tolerance, $"{ladder.Minds[j].Id} vs {baseline}: {rates[j]:F2} < {bestBelow:F2} − {Tolerance}");
        }

        // And the ladder really climbs: the top is clearly harder than the bottom.
        Assert.True(rates[^1] - rates[0] >= 0.45, $"{baseline}: M15 {rates[^1]:F2} vs M1 {rates[0]:F2}");
    }

    [Fact]
    public void Minds_from_M9_exploit_habit_and_pattern_players_clearly()
    {
        foreach (var m in ladder.Minds.Skip(8))
        {
            Assert.True(ladder.Rate(m.Id, "Habit") >= 0.9, $"{m.Id} vs Habit {ladder.Rate(m.Id, "Habit"):F2}");
            Assert.True(ladder.Rate(m.Id, "Pattern") >= 0.9, $"{m.Id} vs Pattern {ladder.Rate(m.Id, "Pattern"):F2}");
        }

        // The learning minds beat a habit far more often than the random-handed first herald does.
        Assert.True(ladder.Rate("M9", "Habit") - ladder.Rate("M1", "Habit") >= 0.5);
    }

    [Fact]
    public void Minds_from_M12_are_not_exploited_by_a_pattern_player()
    {
        foreach (var m in ladder.Minds.Skip(11))
        {
            Assert.True(1 - ladder.Rate(m.Id, "Pattern") <= 0.05, $"Pattern beats {m.Id} {1 - ladder.Rate(m.Id, "Pattern"):F2} of the time");
        }
    }

    [Fact]
    public void Early_levels_are_beatable_by_a_sharp_player_and_late_levels_are_not()
    {
        Assert.True(ladder.Rate("M1", "Smart") <= 0.1);
        Assert.True(ladder.Rate("M5", "Smart") <= 0.1);
        Assert.True(ladder.Rate("M15", "Smart") >= 0.85);
    }

    [Theory]
    [InlineData("M12", "M6")]
    [InlineData("M15", "M9")]
    [InlineData("M9", "M3")]
    [InlineData("M6", "M3")]
    [InlineData("M14", "M11")]
    public void Higher_minds_beat_lower_minds_head_to_head(string higher, string lower)
    {
        var wr = LadderBaselines.HeadToHead(MindProfiles.Get(higher)!, MindProfiles.Get(lower)!, 48);
        output.WriteLine($"{higher} vs {lower}: {wr:F2}");
        Assert.True(wr >= 0.65, $"{higher} vs {lower}: {wr:F2}");
    }

    [Fact]
    public void The_council_of_group_aware_minds_is_the_hardest_table()
    {
        var random = LadderBaselines.Finale(() => new RandomLegalPolicy(), MindProfiles.M16, 30);
        var casualVsCouncil = LadderBaselines.Finale(() => new CasualPolicy(), MindProfiles.M16, 30);
        var casualVsHeralds = LadderBaselines.Finale(() => new CasualPolicy(), MindProfiles.M3, 30);
        output.WriteLine($"random vs 4×M16 {random}; casual vs 4×M16 {casualVsCouncil}; casual vs 4×M3 {casualVsHeralds}");

        // A fair seat would be last one time in five.
        Assert.True(random.Last >= 0.4, $"random human last {random.Last:F2}");
        Assert.True(casualVsCouncil.Last > casualVsHeralds.Last + 0.15, $"{casualVsCouncil.Last:F2} vs {casualVsHeralds.Last:F2}");
        Assert.True(casualVsCouncil.AvgRank > casualVsHeralds.AvgRank);
    }
}
