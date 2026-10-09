namespace AfterRound1.Rules;

/// <summary>
/// "Diabolical" powers carried by some characters and hand skins. They bend the rules on purpose, so they are
/// server-enforced, limited per match, only active when <see cref="Ruleset.PowersEnabled"/> (never in ranked), and every
/// use is announced to the table after it happens.
/// </summary>
public enum PowerKind
{
    None = 0,

    /// <summary>During a round: after fingers are revealed, nudge your own finger by ±1 if that makes your target hit.</summary>
    Shapeshift,

    /// <summary>During a round: see one opponent's locked finger before you lock yours.</summary>
    ThirdEye,

    /// <summary>Slap duel, as defender: the first slap that would land is turned into a dodge.</summary>
    IronPalm,

    /// <summary>Slap duel, as slapper: a landed slap hits 1.5× harder (capped at full intensity).</summary>
    DoubleSlap,

    /// <summary>Slap duel, as slapper: takes 1.5× the coins from the defender (the per-duel cap rises by the same factor).</summary>
    CoinLeech,

    /// <summary>Slap duel: your own gauge needle sweeps 35% slower, so it is easier to stop in the green.</summary>
    SlowNeedle,

    /// <summary>
    /// Slap duel, passive: your own gauge needle sweeps 10% slower in every duel (never used up). A mild perk (the 7-day streak character);
    /// it does not stack with <see cref="SlowNeedle"/>, which wins when both are present.
    /// </summary>
    SteadyBreath,

    /// <summary>Slap duel, as slapper: the defender is carried away (looking elsewhere) for one slap, so it can't be dodged.</summary>
    CarriedAway,
}

public static class Powers
{
    /// <summary>Default uses per match. Admin can override per character or skin.</summary>
    public static int DefaultUses(PowerKind kind) => kind switch
    {
        PowerKind.Shapeshift => 1,
        PowerKind.ThirdEye => 1,
        PowerKind.IronPalm => 1,
        PowerKind.DoubleSlap => 2,
        PowerKind.CoinLeech => 1,
        PowerKind.SlowNeedle => 3,
        PowerKind.SteadyBreath => 1,
        PowerKind.CarriedAway => 1,
        _ => 0,
    };

    public static string DisplayName(PowerKind kind) => kind switch
    {
        PowerKind.Shapeshift => "Shapeshift Finger",
        PowerKind.ThirdEye => "Third Eye",
        PowerKind.IronPalm => "Iron Palm",
        PowerKind.DoubleSlap => "Double Slap",
        PowerKind.CoinLeech => "Coin Leech",
        PowerKind.SlowNeedle => "Slow Needle",
        PowerKind.SteadyBreath => "Steady Breath",
        PowerKind.CarriedAway => "Carried Away",
        _ => "None",
    };

    public static string Description(PowerKind kind) => kind switch
    {
        PowerKind.Shapeshift => "Once a round is revealed, your finger can change by one if it makes your number hit.",
        PowerKind.ThirdEye => "Peek at one opponent's locked finger before you lock yours.",
        PowerKind.IronPalm => "The first slap that would land on you turns into a dodge.",
        PowerKind.DoubleSlap => "Your landed slaps hit one and a half times harder.",
        PowerKind.CoinLeech => "Your landed slaps take one and a half times the coins.",
        PowerKind.SlowNeedle => "Your gauge needle moves slower in slap duels.",
        PowerKind.SteadyBreath => "Always on: your gauge needle moves a little slower (10%) in every slap duel.",
        PowerKind.CarriedAway => "Your opponent is carried away and looks elsewhere: your slap can't be dodged.",
        _ => "",
    };

    /// <summary>Passive powers work in every duel and are never used up (their uses count stays put; every use is still announced).</summary>
    public static bool IsPassive(PowerKind kind) => kind == PowerKind.SteadyBreath;

    /// <summary>
    /// Shapeshift: the finger value the holder would switch to so their own target hits, or null when no ±1 change works.
    /// The new value must be legal for the holder (range, zero rule and no-repeat).
    /// </summary>
    public static int? ShapeshiftValue(int target, int rawTotal, int currentFinger, IReadOnlyList<int> legalValues)
    {
        var delta = target - rawTotal;
        if (delta is not (1 or -1))
        {
            return null;
        }

        var next = currentFinger + delta;
        return legalValues.Contains(next) ? next : null;
    }
}
