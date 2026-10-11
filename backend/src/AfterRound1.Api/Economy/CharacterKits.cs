namespace AfterRound1.Api.Economy;

/// <summary>
/// Perks a character gives the player who has it equipped. They work outside the number round only (rounds stay fair everywhere, ranked
/// included): more Game Coins, a bigger daily chest, a streak that survives a missed day, extra whispers in Story Mode. They never touch
/// Round Points, so the leaderboard can't be bought.
/// </summary>
public enum PerkKind
{
    /// <summary>Extra Game Coins on every match win, in percent of the win reward (the computer-match daily cap still applies).</summary>
    CoinBoost,

    /// <summary>Extra Game Coins from the daily chest, in percent.</summary>
    ChestBoost,

    /// <summary>Missing a single day doesn't break the daily-reward streak.</summary>
    StreakShield,

    /// <summary>Extra Oracle's Whispers in every Story level that has whispers (and in character trials).</summary>
    StoryWhisper,
}

public sealed record PerkGrant(PerkKind Kind, int Value);

public sealed record PerkView(string Kind, string Name, string Description, int Value);

/// <summary>
/// A character's identity at the table: a title, an avatar frame, the line they enter with, taunts when they win a round, a victory line,
/// and their perks. Shown for players who equip the character and for the character's own bot.
/// </summary>
public sealed record CharacterKit(string Title, string Frame, string Entrance, IReadOnlyList<string> Taunts, string Victory, IReadOnlyList<PerkGrant> Perks, string? Theme = null);

/// <param name="Theme">The character's own theme music (an MP3 under /assets/generated/music), when they have one.</param>
public sealed record CharacterKitView(string Title, string Frame, string Entrance, IReadOnlyList<string> Taunts, string Victory, IReadOnlyList<PerkView> Perks, string? Theme = null);

public static class CharacterKits
{
    private static PerkGrant Coins(int pct) => new(PerkKind.CoinBoost, pct);
    private static PerkGrant Chest(int pct) => new(PerkKind.ChestBoost, pct);
    private static PerkGrant Whisper(int n) => new(PerkKind.StoryWhisper, n);
    private static readonly PerkGrant Shield = new(PerkKind.StreakShield, 1);

    public static IReadOnlyDictionary<string, CharacterKit> All { get; } = new Dictionary<string, CharacterKit>
    {
        ["char-kechi"] = new("The Gist Queen", "ankara",
            "Kechi don land! Who get gist for me?",
            ["Ehen! I knew it.", "You see your life?", "Gist me after, I'm busy winning."],
            "Na vibes win this one. Pay me in gist.",
            [Chest(20)]),
        ["char-tunde-rockz"] = new("The POS Machine", "neon",
            "Tunde Rockz in the building. Numbers, line up!",
            ["Calculated.", "Too fast for you.", "I counted that before you blinked."],
            "Receipt printed. Transaction successful.",
            [Whisper(1)]),
        ["char-baba-byte"] = new("The First Computer", "chalk",
            "Baba Byte has booted. Fair game, as always.",
            ["As computed.", "A fair hit.", "Logic does not get tired."],
            "Game over. Insert another coin, my child.",
            [Shield]),
        ["char-madam-koi-koi"] = new("The Midnight Teacher", "ember",
            "Koi... koi... koi... Who is making noise in my class?",
            ["Sit down!", "Detention.", "I heard your fingers coming."],
            "Class dismissed. Leave your coins on the desk.",
            [Coins(20)]),
        ["char-the-conductor"] = new("Owner of the Road", "royal",
            "Ojuelegba! Oshodi! Enter with your change o!",
            ["Shift, shift!", "No change, no ride.", "Next bus stop: your loss."],
            "Last stop. Everybody come down.",
            [Coins(25), Chest(25)]),
        // The Lagos Life exclusive (Economy/LagosLife.cs): the weekly #1's crown.
        [AfterRound1.Api.Economy.LagosLifeEconomy.CrownItemId] = new("The Crown of Lagos", "royal",
            "Eko o ni baje! The crown has entered.",
            ["Kneel.", "Eko for show.", "The crown no dey shake."],
            "Lagos has spoken. The crown stays.",
            [Coins(30), Chest(30)]),
        ["char-mai-gadi"] = new("Guardian of the Gate", "emerald",
            "Mai Gadi Sule is on duty. Nobody passes without counting.",
            ["Halt!", "Gate closed.", "Seven nights, no sleep. I saw that."],
            "The gate is safe. Go home and sleep, my friend.",
            [Shield]),

        // The generated character pack.
        ["char-pepper-palm"] = new("The Hot Hand", "ember",
            "Pepper don land! Who wan taste am?",
            ["Pepper dem!", "E dey hot?", "Too spicy for you."],
            "I told you: pepper no dey joke.",
            [Coins(5)]),
        ["char-danfo-conductor-ade"] = new("Rush-Hour Ade", "neon",
            "Oshodi, Obalende! Ade is on the route!",
            ["Move body!", "Change dey?", "Next stop: my win."],
            "Final bus stop. Thank you for travelling with Ade.",
            [Coins(10)], Music("ade-danfo-conductor-theme")),
        ["char-campus-captain-chuka"] = new("The Campus Captain", "gold",
            "Captain Chuka has arrived. Team, positions!",
            ["Goal!", "Too easy.", "Captain's call."],
            "Match point, campus. Captain wins again.",
            [Coins(10)], Music("chuka-campus-captain-theme")),
        ["char-baba-drum"] = new("Keeper of the Beat", "chalk",
            "Baba Drum is here. Listen to the rhythm, my child.",
            ["Tum-tum!", "Feel the beat.", "The drum never lies."],
            "The drum has spoken.",
            [Chest(15)]),
        ["char-textile-artist-amaka"] = new("The Weaver", "ankara",
            "Amaka has set up her loom. Every thread counts.",
            ["Neat stitch.", "Pattern complete.", "Woven tight."],
            "A masterpiece, if I say so myself.",
            [Chest(15)], Music("amaka-textile-artist-theme")),
        ["char-market-strategist-bisi"] = new("The Market Strategist", "gold",
            "Bisi has studied the market. Prices are set.",
            ["As I priced it.", "The numbers favour me.", "Buy low, win high."],
            "Market closed. Profits counted.",
            [Whisper(1), Chest(15)], Music("bisi-market-strategist-theme")),
        ["char-river-guide-yusuf"] = new("The River Guide", "creek",
            "Yusuf knows these waters. Follow the current.",
            ["Steady now.", "The river shows the way.", "Calm water, sharp eyes."],
            "Safe to shore, as always.",
            [Shield], Music("yusuf-river-guide-theme")),
        ["char-market-mama"] = new("Queen of the Stalls", "ankara",
            "Market Mama is open for business. Come and buy!",
            ["Pay me!", "No credit today.", "Na my market be this."],
            "Sold! Everything sold!",
            [Coins(15)]),
        ["char-adaeze-needle"] = new("The Needle", "emerald",
            "Ada the Needle is in. Precision, please.",
            ["Right on the mark.", "Threaded.", "Sharp as ever."],
            "Not a stitch out of place.",
            [Chest(10)]),
        ["char-aunty-algorithm"] = new("The Calculator", "neon",
            "Aunty Algorithm is computing. Please wait…",
            ["Predicted.", "Probability: mine.", "I ran the numbers."],
            "Output: victory. Process complete.",
            [Whisper(2), Coins(10)]),
        ["char-oga-orbit"] = new("The Style Switcher", "royal",
            "Oga Orbit don enter orbit. Who dey my lane?",
            ["New style!", "You no fit predict me.", "Orbit complete."],
            "Gravity is on my side.",
            [Coins(20)]),
        ["char-sukur-iron"] = new("The Ironsmith", "ember",
            "Sukur Ironsmith steps from the furnace.",
            ["Forged!", "Iron doesn't bend.", "Hammer down."],
            "Tempered and unbroken.",
            [Shield]),
        ["char-plateau-ghost"] = new("The Highland Trickster", "creek",
            "Did you see him come in? Plateau Ghost is here.",
            ["Boo.", "You missed me.", "Now you see me…"],
            "…now you don't. Vanished with the win.",
            [Coins(15), Shield]),
        ["char-oyin-oracle"] = new("The Oracle", "gold",
            "Oyin the Oracle has seen this match before.",
            ["As foretold.", "The signs were clear.", "I saw it coming."],
            "Destiny, delivered.",
            [Whisper(3), Chest(20)]),
        ["char-river-queen"] = new("Champion of the Creeks", "royal",
            "Make way: the River Queen has arrived.",
            ["Ripple!", "The tide is mine.", "Bow to the river."],
            "The river always wins.",
            [Coins(25), Chest(20)]),
    };

    private static string Music(string key) => $"/assets/generated/music/{key}.mp3";

    /// <summary>The kit written in code for a character (the default an admin edit starts from and a reset returns to).</summary>
    public static CharacterKit? Default(string? characterId) => characterId is not null && All.TryGetValue(characterId, out var kit) ? kit : null;

    /// <summary>A character's kit: the admin's edit stored on the catalog item (<see cref="Domain.CatalogItem.Kit"/>), else the default.</summary>
    public static CharacterKit? For(Domain.CatalogItem? item) => item is null ? null : item.Kit ?? Default(item.Id);

    /// <summary>A character's kit by id, from the live catalog (admin edits included).</summary>
    public static CharacterKit? For(IReadOnlyDictionary<string, Domain.CatalogItem> catalog, string? characterId) =>
        characterId is null ? null : catalog.TryGetValue(characterId, out var item) ? For(item) : Default(characterId);

    /// <summary>The value of one perk on an equipped character (0 when it has none), admin edits included.</summary>
    public static int Perk(IReadOnlyDictionary<string, Domain.CatalogItem> catalog, string? characterId, PerkKind kind) =>
        For(catalog, characterId)?.Perks.Where(p => p.Kind == kind).Sum(p => p.Value) ?? 0;

    /// <summary>The avatar frames the table can draw (an edited kit must use one of them).</summary>
    public static IReadOnlyList<string> Frames { get; } = All.Values.Select(k => k.Frame).Distinct().Order(StringComparer.Ordinal).ToList();

    /// <summary>Highest value an admin can give each perk.</summary>
    public static int MaxPerk(PerkKind kind) => kind switch
    {
        PerkKind.CoinBoost => 100,
        PerkKind.ChestBoost => 100,
        PerkKind.StreakShield => 1,
        PerkKind.StoryWhisper => 5,
        _ => 0,
    };

    public static string Name(PerkKind kind) => kind switch
    {
        PerkKind.CoinBoost => "Coin Boost",
        PerkKind.ChestBoost => "Fat Chest",
        PerkKind.StreakShield => "Streak Shield",
        PerkKind.StoryWhisper => "Oracle's Favour",
        _ => kind.ToString(),
    };

    public static string Describe(PerkGrant p) => p.Kind switch
    {
        PerkKind.CoinBoost => $"+{p.Value}% Game Coins on every match win.",
        PerkKind.ChestBoost => $"+{p.Value}% coins from the daily chest.",
        PerkKind.StreakShield => "Miss a day and your daily streak survives.",
        PerkKind.StoryWhisper => $"+{p.Value} Oracle's Whisper in Story levels that have whispers.",
        _ => "",
    };

    public static CharacterKitView? View(Domain.CatalogItem item) => For(item) is { } k
        ? new CharacterKitView(k.Title, k.Frame, k.Entrance, k.Taunts, k.Victory, k.Perks.Select(p => new PerkView(p.Kind.ToString(), Name(p.Kind), Describe(p), p.Value)).ToList(), k.Theme)
        : null;
}
