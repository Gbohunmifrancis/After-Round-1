using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace AfterRound1.Api.Story;

// The Story Mode content: Story/StoryScript.json (dialogue, levels, characters, clans; docs/story-mode.md) and Story/StoryArt.json (art
// paths and map nodes copied from frontend/public/assets/story/manifest.json). Both are embedded in the assembly and read once.

public sealed record ScriptLine(string Speaker, string Line);

public sealed record ScriptClan(string Id, string Name, string Craft, string Color, string Motto, string RewardHand);

public sealed record ScriptChapter(string Id, int Index, string Title, string Region, string God, IReadOnlyList<ScriptLine> Intro, IReadOnlyList<ScriptLine> Outro);

public sealed record ScriptCharacter(string Id, string Kind, string Name, string Title, string? God, string Art);

public sealed record ScriptPower(string Kind, int Uses);

public sealed record ScriptLevel(
    string Id,
    string Chapter,
    int Index,
    string Opponent,
    string Mind,
    int ScoreTarget,
    string Hints,
    int Whispers,
    IReadOnlyList<ScriptPower> Powers,
    string Tip,
    string MindHint,
    IReadOnlyList<ScriptLine> Intro,
    IReadOnlyList<string> WinRound,
    IReadOnlyList<string> LoseRound,
    IReadOnlyList<ScriptLine> PlayerWins,
    IReadOnlyList<ScriptLine> PlayerLoses,
    IReadOnlyList<ScriptLine>? Bow = null,
    IReadOnlyList<string>? Group = null)
{
    /// <summary>The finale: a group elimination table instead of one opponent.</summary>
    [JsonIgnore]
    public bool IsFinale => Group is { Count: > 0 };
}

public sealed record StoryScriptData(
    int Version,
    string Title,
    IReadOnlyList<ScriptLine> Prologue,
    IReadOnlyList<ScriptLine> ClanChosen,
    IReadOnlyList<ScriptClan> Clans,
    IReadOnlyList<ScriptChapter> Chapters,
    IReadOnlyList<ScriptCharacter> Characters,
    IReadOnlyList<ScriptLevel> Levels,
    IReadOnlyList<ScriptLine> Epilogue);

public sealed record ArtNode(double X, double Y);

public sealed record ArtCharacter(string Portrait, string Avatar);

public sealed record ArtClan(string Banner, string Emblem);

public sealed record ArtRegion(string Background);

public sealed record StoryArtData(
    IReadOnlyDictionary<string, ArtNode> Nodes,
    IReadOnlyDictionary<string, ArtCharacter> Characters,
    IReadOnlyDictionary<string, ArtClan> Clans,
    IReadOnlyDictionary<string, ArtRegion> Regions);

public static class StoryResources
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private static readonly Lazy<StoryScriptData> ScriptValue = new(() => Normalize(Load<StoryScriptData>("AfterRound1.Api.Story.StoryScript.json")));
    private static readonly Lazy<StoryArtData> ArtValue = new(() => Load<StoryArtData>("AfterRound1.Api.Story.StoryArt.json"));

    public static StoryScriptData Script => ScriptValue.Value;

    public static StoryArtData Art => ArtValue.Value;

    /// <summary>Lists the script leaves out (the finale has no powers, most levels no bow) become empty, never null.</summary>
    private static StoryScriptData Normalize(StoryScriptData d) => d with
    {
        Prologue = d.Prologue ?? Array.Empty<ScriptLine>(),
        ClanChosen = d.ClanChosen ?? Array.Empty<ScriptLine>(),
        Epilogue = d.Epilogue ?? Array.Empty<ScriptLine>(),
        Chapters = (d.Chapters ?? Array.Empty<ScriptChapter>()).Select(c => c with { Intro = c.Intro ?? Array.Empty<ScriptLine>(), Outro = c.Outro ?? Array.Empty<ScriptLine>() }).ToList(),
        Levels = (d.Levels ?? Array.Empty<ScriptLevel>()).Select(l => l with
        {
            Powers = l.Powers ?? Array.Empty<ScriptPower>(),
            Intro = l.Intro ?? Array.Empty<ScriptLine>(),
            WinRound = l.WinRound ?? Array.Empty<string>(),
            LoseRound = l.LoseRound ?? Array.Empty<string>(),
            PlayerWins = l.PlayerWins ?? Array.Empty<ScriptLine>(),
            PlayerLoses = l.PlayerLoses ?? Array.Empty<ScriptLine>(),
            Tip = l.Tip ?? "",
            MindHint = l.MindHint ?? "",
        }).ToList(),
    };

    private static T Load<T>(string name)
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name)
                           ?? throw new InvalidOperationException($"Embedded story resource {name} is missing.");
        return JsonSerializer.Deserialize<T>(stream, Json) ?? throw new InvalidOperationException($"Embedded story resource {name} is empty.");
    }
}
