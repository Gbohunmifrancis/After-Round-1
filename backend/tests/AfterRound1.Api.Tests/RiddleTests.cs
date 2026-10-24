using AfterRound1.Api.Social;

namespace AfterRound1.Api.Tests;

/// <summary>The daily riddle (Social/PuzzleService.cs): no repeats until the whole list has been used, and answers checked kindly.</summary>
public class RiddleTests
{
    private static readonly byte[] Key = "riddle-test-key"u8.ToArray();

    [Fact]
    public void No_riddle_comes_back_until_every_other_one_has_had_its_day()
    {
        var n = PuzzleService.Riddles.Length;
        Assert.True(n >= 90, $"only {n} riddles");
        var start = new DateOnly(2026, 10, 25);
        var cycle = Enumerable.Range(0, n).Select(d => PuzzleService.RiddleIndexFor(start.AddDays(d), Key)).ToList();
        Assert.Equal(n, cycle.Distinct().Count());
        // And the next cycle starts over in the same order: day n is day 0 again, never two days running.
        Assert.Equal(cycle[0], PuzzleService.RiddleIndexFor(start.AddDays(n), Key));
        Assert.All(Enumerable.Range(0, 3 * n), d => Assert.NotEqual(PuzzleService.RiddleIndexFor(start.AddDays(d), Key), PuzzleService.RiddleIndexFor(start.AddDays(d + 1), Key)));
    }

    [Fact]
    public void Every_riddle_is_unique_and_answerable()
    {
        Assert.Equal(PuzzleService.Riddles.Length, PuzzleService.Riddles.Select(r => r.Q.Trim().ToLowerInvariant()).Distinct().Count());
        Assert.All(PuzzleService.Riddles, r =>
        {
            Assert.NotEmpty(r.A);
            Assert.All(r.A, a => Assert.True(PuzzleService.RiddleMatches(a, r.A), $"\"{a}\" doesn't match its own riddle: {r.Q}"));
        });
    }

    [Theory]
    [InlineData("Towel", "towel", true)]
    [InlineData("a towel", "towel", true)]
    [InlineData("The towels!", "towel", true)]
    [InlineData("sugar cane", "sugarcane", true)]
    [InlineData("Jollof Rice", "jollof rice", true)]
    [InlineData("tower", "towel", false)]
    [InlineData("", "towel", false)]
    public void Answers_forgive_case_articles_plurals_and_spacing(string guess, string accepted, bool ok) =>
        Assert.Equal(ok, PuzzleService.RiddleMatches(guess, [accepted]));
}
