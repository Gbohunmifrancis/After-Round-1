namespace AfterRound1.Api.Story;

/// <summary>How one story match went for the player.</summary>
/// <param name="Won">1v1: the match was won. Finale: the player escaped the table (was not the last one left).</param>
/// <param name="MyScore">1v1: rounds the player won.</param>
/// <param name="OpponentScore">1v1: rounds the opponent won.</param>
/// <param name="Place">Finale: the player's escape place (1 = escaped first), null if they never escaped.</param>
public sealed record StoryOutcome(bool Won, int MyScore, int OpponentScore, int? Place);

/// <summary>Pure Story Mode rules (docs/story-mode.md §6): who won and how many stars.</summary>
public static class StoryRules
{
    /// <summary>
    /// 1v1 stars: ★ a win; ★★ the opponent on at most half the score to win; ★★★ the opponent on at most one round. With scores to win
    /// of 2 or 3 those last two collapse (any win would be ★★★), so there ★★★ needs a clean sheet: first to 2: 2–0 ★★★, 2–1 ★★;
    /// first to 3: 3–0 ★★★, 3–1 ★★, 3–2 ★; first to 4: 4–0/4–1 ★★★, 4–2 ★★, 4–3 ★.
    /// </summary>
    public static int Stars(int scoreTarget, int opponentScore)
    {
        var threeStarMax = scoreTarget >= 4 ? 1 : 0;
        var twoStarMax = Math.Max(threeStarMax, scoreTarget / 2);
        return opponentScore <= threeStarMax ? 3 : opponentScore <= twoStarMax ? 2 : 1;
    }

    /// <summary>Finale stars: escaping first ★★★, second ★★, any later escape ★.</summary>
    public static int FinaleStars(int place) => place <= 1 ? 3 : place == 2 ? 2 : 1;

    /// <summary>The Council: escaping the table at all wins; the last one left loses.</summary>
    public static StoryOutcome Finale(IReadOnlyList<string> escapeOrder, string? lastLoser, string playerId, bool abandoned)
    {
        var index = escapeOrder.ToList().IndexOf(playerId);
        var escaped = index >= 0 && lastLoser != playerId && !abandoned;
        return new StoryOutcome(escaped, 0, 0, index >= 0 ? index + 1 : null);
    }

    public static int StarsFor(StoryOutcome outcome, int scoreTarget, bool finale) =>
        !outcome.Won ? 0 : finale ? FinaleStars(outcome.Place ?? 5) : Stars(scoreTarget, outcome.OpponentScore);

    public static string Ordinal(int n) => n switch
    {
        1 => "1st",
        2 => "2nd",
        3 => "3rd",
        _ => $"{n}th",
    };
}
