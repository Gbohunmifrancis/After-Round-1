namespace AfterRound1.Api.Contracts;

// Story Mode views, exactly as docs/story-api.md describes them (camelCase JSON, nulls omitted).

/// <summary>A dialogue line. Speaker is a character id, "narrator" or "elder"; placeholders are already resolved for the player.</summary>
public sealed record DialogueLineView(string Speaker, string Line);

public sealed record StoryCharacterView(string Id, string Kind, string Name, string Title, string? GodId, string PortraitUrl, string AvatarUrl,
    string? BotPlayerId, bool? UnlockedForPlayer);

public sealed record ClanView(string Id, string Name, string Craft, string Color, string Motto, string BannerUrl, string EmblemUrl, string RewardHandId);

public sealed record StoryPowerView(string Kind, int Uses);

public sealed record MapNodeView(double X, double Y);

public sealed record LevelView(
    string Id,
    string ChapterId,
    int Index,
    int Number,
    StoryCharacterView? Opponent,
    IReadOnlyList<StoryCharacterView>? Group,
    string Mind,
    int ScoreTarget,
    string Hints,
    int Whispers,
    IReadOnlyList<StoryPowerView> Powers,
    string Tip,
    string MindHint,
    string Status,
    int Stars,
    string? BestScore,
    StoryRewardsView FirstClearReward,
    MapNodeView MapNode);

public sealed record ChapterView(string Id, int Index, string Title, string Region, string GodId, string BackgroundUrl, bool Unlocked, bool Completed);

public sealed record StoryView(
    ClanView? Clan,
    bool CanChangeClan,
    bool PrologueSeen,
    IReadOnlyList<ClanView> Clans,
    IReadOnlyList<ChapterView> Chapters,
    IReadOnlyList<LevelView> Levels,
    IReadOnlyList<StoryCharacterView> Characters,
    int TotalStars,
    bool Completed,
    bool ClanSaved,
    string? NextLevelId,
    IReadOnlyList<string>? SeenScenes = null);

public sealed record ChapterScriptView(IReadOnlyList<DialogueLineView> Intro, IReadOnlyList<DialogueLineView> Outro);

public sealed record LevelScriptView(IReadOnlyList<DialogueLineView> Intro, IReadOnlyList<string> WinRound, IReadOnlyList<string> LoseRound,
    IReadOnlyList<DialogueLineView> PlayerWins, IReadOnlyList<DialogueLineView> PlayerLoses, IReadOnlyList<DialogueLineView>? Bow);

public sealed record StoryScriptView(
    IReadOnlyList<DialogueLineView> Prologue,
    IReadOnlyList<DialogueLineView> ClanChosen,
    IReadOnlyList<DialogueLineView> Epilogue,
    IReadOnlyDictionary<string, ChapterScriptView> Chapters,
    IReadOnlyDictionary<string, LevelScriptView> Levels);

public sealed record ClanBoardRow(string ClanId, string Name, string Color, string EmblemUrl, long Score, int Rank, int Members, bool IsMine);

public sealed record ClanBoardView(string Period, IReadOnlyList<ClanBoardRow> Rows);

// ---- Admin -------------------------------------------------------------------------------------------------------------------------

/// <summary>A level's tunable settings (defaults from the script, overrides from the admin, or the effective mix).</summary>
public sealed record StoryLevelSettingsView(string? Mind, int? ScoreTarget, int? TargetSeconds, int? FingerSeconds, string? Hints, int? Whispers,
    IReadOnlyList<StoryPowerView>? Powers, bool? Enabled);

public sealed record StoryLevelStatsView(int Players, int Attempts, int Wins, int Losses, int Clears, double ClearRate, double AverageStars);

public sealed record AdminStoryLevelView(string Id, int Number, string ChapterId, string? OpponentId, IReadOnlyList<string>? Group,
    StoryLevelSettingsView Defaults, StoryLevelSettingsView Overrides, StoryLevelSettingsView Effective, StoryLevelStatsView Stats,
    DateTimeOffset? OverriddenAt, string? OverriddenBy);

public sealed record AdminStoryLevelProgressView(string LevelId, int Number, string Status, int Stars, string? BestScore, int Attempts, int Wins, int Losses,
    DateTimeOffset? FirstClearedAt, DateTimeOffset? LastPlayedAt);

public sealed record AdminStoryPlayerView(string PlayerId, string DisplayName, string? ClanId, bool PrologueSeen, bool ClanSaved, bool Completed, int TotalStars,
    IReadOnlyList<AdminStoryLevelProgressView> Levels, int FingerObservations, int StoryMatches, DateTimeOffset? UpdatedAt);
