namespace AfterRound1.Api.Game;

public sealed record LevelProgress(int Level, long Xp, long XpIntoLevel, long XpForNextLevel);

/// <summary>Level curve driven by lifetime Round Points (never sold): reaching level L needs 50·L·(L−1) XP.</summary>
public static class Progression
{
    public static long XpToReach(int level) => 50L * level * (level - 1);

    public static LevelProgress For(long xp)
    {
        xp = Math.Max(0, xp);
        var level = 1;
        while (xp >= XpToReach(level + 1))
        {
            level++;
        }

        var floor = XpToReach(level);
        return new LevelProgress(level, xp, xp - floor, XpToReach(level + 1) - floor);
    }
}
