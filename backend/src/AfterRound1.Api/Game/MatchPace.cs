namespace AfterRound1.Api.Game;

/// <summary>How fast a table plays. Each player picks one while onboarding (the client sends it with every match request).</summary>
public enum GameSpeed
{
    Relaxed,
    Normal,
    Quick,
}

/// <summary>
/// A table's pace. Nobody is ever played for: <see cref="TargetSeconds"/> and <see cref="FingerSeconds"/> are the soft clocks (after them
/// the waiting player is nudged), and a player who still hasn't moved <see cref="AfkSeconds"/> later forfeits (leaves the table).
/// <see cref="RevealSeconds"/> is how long the dropped hands stay on the table, and <see cref="Bpm"/> the chant's tempo on the clients.
/// </summary>
public sealed record MatchPace(GameSpeed Speed, int TargetSeconds, int FingerSeconds, double RevealSeconds, int AfkSeconds, int Bpm, double BotDelayScale)
{
    public static readonly MatchPace Relaxed = new(GameSpeed.Relaxed, 30, 20, 3.5, 60, 84, 1.6);
    public static readonly MatchPace Normal = new(GameSpeed.Normal, 20, 12, 2.6, 45, 96, 1.2);
    public static readonly MatchPace Quick = new(GameSpeed.Quick, 12, 8, 1.8, 30, 112, 0.8);

    public static MatchPace For(GameSpeed speed) => speed switch
    {
        GameSpeed.Relaxed => Relaxed,
        GameSpeed.Quick => Quick,
        _ => Normal,
    };

    /// <summary>"relaxed", "normal" or "quick" (any case); anything else is Normal.</summary>
    public static GameSpeed Parse(string? speed) => Enum.TryParse<GameSpeed>(speed, true, out var s) && Enum.IsDefined(s) ? s : GameSpeed.Normal;

    public static MatchPace From(string? speed) => For(Parse(speed));

    /// <summary>The header every match request carries: the speed the player picked while onboarding.</summary>
    public const string Header = "X-Game-Speed";

    public static GameSpeed FromRequest(Microsoft.AspNetCore.Http.HttpContext http) => Parse(http.Request.Headers[Header].ToString());

    /// <summary>A table of people who asked for different speeds plays at the slowest one, so nobody is rushed.</summary>
    public static MatchPace Slowest(params GameSpeed[] speeds) => For(speeds.Length == 0 ? GameSpeed.Normal : speeds.Min());
}
