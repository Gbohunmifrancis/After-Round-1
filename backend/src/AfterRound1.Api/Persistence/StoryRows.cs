using AfterRound1.Rules.Bots;

namespace AfterRound1.Api.Persistence;

/// <summary>A player's Story Mode state: clan, prologue flag, saved clan, and what the minds know about their fingers.</summary>
public sealed class StoryPlayer
{
    public required string PlayerId { get; init; }
    public string? ClanId { get; set; }
    public bool PrologueSeen { get; set; }

    /// <summary>Story scenes this player has watched (level intros, results, chapter intros): each plays only the first time, on any device.</summary>
    public List<string> SeenScenes { get; set; } = new();

    /// <summary>The finale was won: the clan is saved (its reward hand was granted).</summary>
    public bool ClanSaved { get; set; }

    /// <summary>Every level, the finale included, is cleared.</summary>
    public bool Completed { get; set; }

    /// <summary>jsonb: the opponent model shared by every mind (docs/story-mode-minds.md §3). Carried forward at each story match start.</summary>
    public OpponentHistory? FingerHistory { get; set; }

    public int StoryMatches { get; set; }
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset UpdatedAt { get; set; }
}

/// <summary>One player on one level: attempts, results, best stars and score, and the first clear.</summary>
public sealed class StoryLevelProgress
{
    public required string PlayerId { get; init; }
    public required string LevelId { get; init; }
    public int Attempts { get; set; }
    public int Wins { get; set; }
    public int Losses { get; set; }
    public int Stars { get; set; }

    /// <summary>1v1: the best winning score (mine, theirs). Finale: best escape place in <see cref="BestPlace"/>.</summary>
    public int? BestScoreFor { get; set; }
    public int? BestScoreAgainst { get; set; }
    public int? BestPlace { get; set; }

    public DateTimeOffset? FirstClearedAt { get; set; }
    public string? FirstClearMatchId { get; set; }
    public DateTimeOffset? LastPlayedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }

    public bool Cleared => FirstClearedAt is not null;
}

/// <summary>Admin tuning of one level. A null field means "use the script's value".</summary>
public sealed class StoryLevelOverride
{
    public required string LevelId { get; init; }
    public string? Mind { get; set; }
    public int? ScoreTarget { get; set; }
    public int? TargetSeconds { get; set; }
    public int? FingerSeconds { get; set; }
    public string? Hints { get; set; }
    public int? Whispers { get; set; }

    /// <summary>jsonb: the opponent's powers for this level (replaces the script's list).</summary>
    public List<StoryPowerSetting>? Powers { get; set; }

    public bool? Enabled { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public string? UpdatedBy { get; set; }

    public bool IsEmpty => Mind is null && ScoreTarget is null && TargetSeconds is null && FingerSeconds is null && Hints is null && Whispers is null && Powers is null && Enabled is null;
}

public sealed record StoryPowerSetting(string Kind, int Uses);
