using AfterRound1.Api.Contracts;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;

namespace AfterRound1.Api.Game;

/// <summary>How much help the Oracle's Whisper gives on a story level (docs/story-mode.md §4.2).</summary>
public enum HintLevel
{
    Full,
    Partial,
    Whisper,
    None,
}

/// <summary>
/// The story side of a live match: which level it plays, the mind behind each god or herald seat (MindBrain replaces BotBrain for those
/// seats), what each mind knows about the player, the opponent powers of the level and the Whisper budget. Lives with the match in memory.
/// </summary>
public sealed class StoryMatch
{
    public required string LevelId { get; init; }
    public required int Number { get; init; }
    public required int ChapterIndex { get; init; }
    public required bool IsFinale { get; init; }
    public required bool IsGod { get; init; }
    public required string HumanId { get; init; }
    public required HintLevel Hints { get; init; }
    public required IReadOnlyList<string> OpponentIds { get; init; }

    /// <summary>The mind driving each bot seat.</summary>
    public required IReadOnlyDictionary<string, MindProfile> Minds { get; init; }

    /// <summary>Per mind seat: what it knows about each opponent (the player's history is a CarryForward copy of the stored one).</summary>
    public required Dictionary<string, Dictionary<string, OpponentHistory>> Histories { get; init; }

    /// <summary>The level's powers for each bot seat; they replace the character's own powers in this match.</summary>
    public required IReadOnlyDictionary<string, IReadOnlyList<(PowerKind Kind, int Uses)>> BotPowers { get; init; }

    /// <summary>MindView.MatchSalt (drives the style switch of M15/M16).</summary>
    public required int Salt { get; init; }

    /// <summary>Whisper levels: how many Full panels the player may still open this match.</summary>
    public int WhispersLeft { get; set; }

    /// <summary>Rounds in which the player opened a whisper (one spend per round).</summary>
    public HashSet<int> WhisperRounds { get; } = new();

    /// <summary>Filled when the match ends (the story result shown on MatchResultView.story).</summary>
    public StoryResultView? Result { get; set; }

    public bool Finished { get; set; }

    public StoryMatchInfo Info() => new(LevelId, Number, Hints.ToString(), Hints == HintLevel.Whisper ? WhispersLeft : 0, OpponentIds);
}
