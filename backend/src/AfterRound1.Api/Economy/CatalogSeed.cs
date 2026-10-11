using AfterRound1.Api.Domain;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;

namespace AfterRound1.Api.Economy;

/// <summary>
/// Launch catalogue. Admins can add, edit, disable and upload art for everything here at runtime; this is only the
/// starting set. Hand stats and prices follow docs/slap-duel/BUILD.md §5 (frontend/public/assets/armory/manifest.json).
/// </summary>
public static class CatalogSeed
{
    private static CatalogItem Hand(string id, string key, string name, string region, ItemTier tier, decimal power, decimal guard, long price, string theme, string blurb, params PowerGrant[] powers) =>
        new(id, CatalogCategory.HandSkin, name, blurb, price, null, null, 0, theme, price == 0)
        {
            AssetUrl = $"/assets/armory/{key}/card.webp",
            Assets = new Dictionary<string, string>
            {
                ["card"] = $"/assets/armory/{key}/card.webp",
                ["guardTwo"] = $"/assets/armory/{key}/guard-two.webp",
                ["guardOne"] = $"/assets/armory/{key}/guard-one.webp",
                ["slapSide"] = $"/assets/armory/{key}/slap-side.webp",
                ["fingers"] = $"/assets/armory/{key}/fingers-{{n}}.webp",
            },
            Tier = tier,
            Power = power,
            Guard = guard,
            Region = region,
            Powers = powers,
            SortOrder = (int)tier * 100 + (int)(price / 100),
        };

    /// <summary>
    /// A hand from the generated pack: the showcase render (frontend/public/assets/generated/hands, tools/brand/import_pack.py) is its
    /// shop art; its six finger poses, slap and guard poses and duel sprites are built in the armory (tools/armory/extend_pack.py).
    /// </summary>
    private static CatalogItem PackHand(string key, string name, string region, ItemTier tier, decimal power, decimal guard, long price, string theme, string blurb, params PowerGrant[] powers) =>
        new($"hand-{key}", CatalogCategory.HandSkin, name, blurb, price, null, null, 0, theme, false)
        {
            AssetUrl = $"/assets/generated/hands/{key}.webp",
            Assets = new Dictionary<string, string>
            {
                ["card"] = $"/assets/armory/{key}/card.webp",
                ["showcase"] = $"/assets/generated/hands/{key}.webp",
                ["guardTwo"] = $"/assets/armory/{key}/guard-two.webp",
                ["guardOne"] = $"/assets/armory/{key}/guard-one.webp",
                ["slapSide"] = $"/assets/armory/{key}/slap-side.webp",
                ["fingers"] = $"/assets/armory/{key}/fingers-{{n}}.webp",
            },
            Tier = tier,
            Power = power,
            Guard = guard,
            Region = region,
            Powers = powers,
            SortOrder = (int)tier * 100 + (int)(price / 100) + 1,
        };

    /// <summary>A character from the generated pack: the round head crop is the avatar (and its bot's face), the full art the portrait.</summary>
    private static CatalogItem PackCharacter(string key, string name, ItemTier tier, long price, BotDifficulty bot, string blurb, params PowerGrant[] powers) =>
        Character($"char-{key}", name, $"/assets/generated/characters/{key}-avatar.webp", tier, price, bot, blurb, powers) with
        {
            Assets = new Dictionary<string, string>
            {
                ["portrait"] = $"/assets/generated/characters/{key}.webp",
                ["avatar"] = $"/assets/generated/characters/{key}-avatar.webp",
            },
        };

    /// <summary>A room theme: the backdrop behind your table (a 1600 px plate) and a thumbnail for the shop.</summary>
    private static CatalogItem Room(string id, string key, string name, string blurb, long price, string theme, bool owned = false) =>
        new(id, CatalogCategory.RoomTheme, name, blurb, price, null, null, 0, theme, owned)
        {
            AssetUrl = $"/assets/generated/locations/{key}-thumb.webp",
            Assets = new Dictionary<string, string> { ["background"] = $"/assets/generated/locations/{key}.webp" },
            SortOrder = (int)(price / 100),
        };

    private static CatalogItem Character(string id, string name, string art, ItemTier tier, long price, BotDifficulty? bot, string blurb, params PowerGrant[] powers) =>
        new(id, CatalogCategory.Character, name, blurb, price, null, null, 0, "lagos-night", false)
        {
            AssetUrl = art,
            Tier = tier,
            BotDifficulty = bot,
            Powers = powers,
            SortOrder = (int)tier * 100,
        };

    public static IReadOnlyList<CatalogItem> Items { get; } = Launch();

    private static CatalogItem[] Launch() => new[]
    {
        // Hands: the original five ids are kept so existing owners keep what they bought.
        Hand("hand-classic", "classic", "Classic Palm", "Lagos · South-West", ItemTier.Common, 1.00m, 1.00m, 0, "lagos-night", "The hand every Naija child grew up with."),
        Hand("hand-chalk-dust", "chalk-dust", "Chalk Dust", "School compounds · Nationwide", ItemTier.Common, 1.05m, 1.05m, 800, "yard-game-day", "Fresh from the blackboard at break time."),
        Hand("hand-tiv-anger", "tiv-anger", "Tiv Anger Palm", "Benue · North-Central", ItemTier.Rare, 1.10m, 1.12m, 1800, "lagos-night", "Black-and-white Anger cloth stripes of the Tiv."),
        Hand("hand-akwete", "akwete", "Akwete Weaver", "Abia · South-East", ItemTier.Rare, 1.12m, 1.10m, 2000, "lagos-night", "Hand-loomed Akwete diamonds from the Igbo weavers."),
        Hand("hand-ankara-palm", "ankara", "Ankara Palm", "Lagos · South-West", ItemTier.Rare, 1.12m, 1.12m, 2200, "lagos-night", "Wax-print circles from Balogun market."),
        Hand("hand-danfo-night", "danfo-night", "Danfo Night", "Lagos · South-West", ItemTier.Rare, 1.15m, 1.08m, 2500, "lagos-night", "Yellow-and-black like a Lagos bus at midnight."),
        Hand("hand-lalle-henna", "lalle-henna", "Lalle Henna", "Kano · North-West", ItemTier.Epic, 1.20m, 1.22m, 4500, "owambe-gold", "Hausa lalle art: dyed fingertips and palm blooms."),
        Hand("hand-uli-artist", "uli-artist", "Uli Artist", "Anambra & Enugu · South-East", ItemTier.Epic, 1.22m, 1.20m, 5000, "owambe-gold", "Flowing Uli lines painted by Igbo women artists."),
        Hand("hand-adire-indigo", "adire-indigo", "Adire Indigo", "Abeokuta, Ogun · South-West", ItemTier.Epic, 1.25m, 1.18m, 5500, "lagos-night", "Dipped in the indigo pits of Itoku."),
        Hand("hand-sukur-iron", "sukur-iron", "Sukur Iron", "Adamawa · North-East", ItemTier.Epic, 1.18m, 1.30m, 6000, "lagos-night", "Forged in the Sukur furnaces. Diabolical: the first slap that would land bounces off.",
            new PowerGrant(PowerKind.IronPalm, 1)),
        Hand("hand-gold-palm", "owambe-gold", "Owambe Gold", "Lagos parties · South-West", ItemTier.Legendary, 1.32m, 1.30m, 9000, "owambe-gold", "Sprayed with money, dripping in gold."),
        Hand("hand-nok-terracotta", "nok-terracotta", "Nok Terracotta", "Plateau & Kaduna · North-Central", ItemTier.Legendary, 1.28m, 1.42m, 10000, "yard-game-day", "Fired clay that has stood for two thousand years."),
        Hand("hand-durbar-royal", "durbar-royal", "Durbar Royal", "Kano & Katsina · North-West", ItemTier.Legendary, 1.42m, 1.28m, 12000, "owambe-gold", "Rides out with the emir's horsemen at Sallah."),
        Hand("hand-benin-bronze", "benin-bronze", "Benin Bronze", "Edo · South-South", ItemTier.Mythic, 1.50m, 1.50m, 25000, "owambe-gold", "Cast by the royal guild of Igun Street."),
        Hand("hand-nsibidi-ebony", "nsibidi-ebony", "Nsibidi Ebony", "Cross River · South-South", ItemTier.Mythic, 1.55m, 1.45m, 25000, "lagos-night", "Ebony glowing with ancestral signs. Diabolical: the needle slows for you and your slaps hit one and a half times harder.",
            new PowerGrant(PowerKind.SlowNeedle, 3), new PowerGrant(PowerKind.DoubleSlap, 2)),

        // The generated hand pack (one showcase render each; see PackHand). Duel powers only, like every hand.
        PackHand("carnival-flare", "Carnival Flare", "Calabar · South-South", ItemTier.Rare, 1.14m, 1.10m, 2400, "owambe-gold",
            "Streamers and drums of the Calabar carnival: once a match the drums carry your opponent away, and your slap can't be dodged.",
            new PowerGrant(PowerKind.CarriedAway, 1)),
        PackHand("whisper-palm", "Whisper Palm", "Lagos · South-West", ItemTier.Rare, 1.10m, 1.14m, 2800, "lagos-night", "Concentric waves on the cuff: always on, your needle sweeps a little slower.",
            new PowerGrant(PowerKind.SteadyBreath, 1)),
        PackHand("solar-palm", "Solar Palm", "Kano · North-West", ItemTier.Rare, 1.12m, 1.14m, 3000, "owambe-gold", "A gold sunburst for calm timing: always on, your needle sweeps a little slower.",
            new PowerGrant(PowerKind.SteadyBreath, 1)),
        PackHand("mirror-palm", "Mirror Palm", "Abeokuta · South-West", ItemTier.Rare, 1.12m, 1.12m, 3200, "lagos-night", "An indigo mirror cuff: once a match your needle slows right down.",
            new PowerGrant(PowerKind.SlowNeedle, 1)),
        PackHand("cocoa-clutch", "Cocoa Clutch", "Ibadan · South-West", ItemTier.Rare, 1.10m, 1.30m, 3400, "yard-game-day", "A tight cocoa-farm grip: the first slap that would land bounces off.",
            new PowerGrant(PowerKind.IronPalm, 1)),
        PackHand("iron-palm", "Iron Palm", "Jos · North-Central", ItemTier.Epic, 1.16m, 1.30m, 4800, "lagos-night", "An iron-blue shield cuff: the first slap that would land bounces off.",
            new PowerGrant(PowerKind.IronPalm, 1)),
        PackHand("anchor-palm", "Anchor Palm", "Port Harcourt · South-South", ItemTier.Epic, 1.14m, 1.36m, 5000, "lagos-night", "Rust and iron from the wharf: the first slap that would land bounces off.",
            new PowerGrant(PowerKind.IronPalm, 1)),
        PackHand("echo-palm", "Echo Palm", "Lagos · South-West", ItemTier.Epic, 1.28m, 1.14m, 5200, "lagos-night", "Rings around the fingertips: twice a match your slap lands harder.",
            new PowerGrant(PowerKind.DoubleSlap, 2)),
        PackHand("river-glass", "River Glass", "Bayelsa · South-South", ItemTier.Epic, 1.18m, 1.24m, 5400, "lagos-night", "Water-glass ripples: twice a match your needle slows right down.",
            new PowerGrant(PowerKind.SlowNeedle, 2)),
        PackHand("echo-bronze", "Echo Bronze", "Benin City · South-South", ItemTier.Epic, 1.30m, 1.20m, 5600, "owambe-gold", "Bronze ripple engravings: once a match your slap lands harder.",
            new PowerGrant(PowerKind.DoubleSlap, 1)),
        PackHand("plateau-frost", "Plateau Frost", "Jos Plateau · North-Central", ItemTier.Legendary, 1.24m, 1.34m, 9000, "lagos-night", "Highland frost: three times a match your needle slows right down.",
            new PowerGrant(PowerKind.SlowNeedle, 3)),
        PackHand("thunderclap-palm", "Thunderclap Palm", "Abuja · North-Central", ItemTier.Legendary, 1.40m, 1.22m, 9500, "owambe-gold", "Cobalt and lightning: twice a match your slap lands harder.",
            new PowerGrant(PowerKind.DoubleSlap, 2)),
        PackHand("gold-thread-palm", "Gold Thread Palm", "Akwete, Abia · South-East", ItemTier.Legendary, 1.30m, 1.26m, 10000, "owambe-gold", "Emerald cloth woven with gold: once a match your slap takes extra coins.",
            new PowerGrant(PowerKind.CoinLeech, 1)),

        // Characters: personas players can equip, and the faces of the computer opponents. Every character has a slap-duel power (casual
        // rooms only, never the number round) and perks that work everywhere (Economy/CharacterKits.cs). Prices line up with the coin
        // packs below: a Common with the starter pack, a Rare with the 3,500 pack, a Legendary with the 10,000 pack.
        // One signature each, true to who they are (the blurb says exactly what the data below and Economy/CharacterKits.cs enforce):
        // Kechi's gist pays (chest), Tunde counts (aim + whisper), Baba Byte's firewall (block + never misses a day), Koi-Koi fines
        // (coins), the Conductor rules the road (hard slaps + fares), Mai Gadi keeps watch (calm + streak).
        Character("char-baba-byte", "Baba Byte", "/assets/characters/baba-byte.webp", ItemTier.Rare, 3000, BotDifficulty.Oga,
            "The first computer. His firewall blocks the first slap that would land on you, and he never misses a day.",
            new PowerGrant(PowerKind.IronPalm, 1)),
        Character("char-kechi", "Kechi", "/assets/characters/kechi.webp", ItemTier.Common, 1200, BotDifficulty.Chill,
            "Plays for the vibes and the gist, and her gist pays: a fatter daily chest. No duel tricks, just good vibes.",
            System.Array.Empty<PowerGrant>()),
        Character("char-tunde-rockz", "Tunde Rockz", "/assets/characters/tunde-rockz.webp", ItemTier.Rare, 2500, BotDifficulty.Sharp,
            "Counts faster than a POS machine: a calmer needle in slap duels and an extra Oracle whisper in Story Mode.",
            new PowerGrant(PowerKind.SlowNeedle, 2)),
        // Character powers only work in the slap duel: the number round is fair for everybody (CharacterKits holds their perks).
        Character("char-the-conductor", "The Conductor", "/assets/characters/conductor.webp", ItemTier.Mythic, 15000, BotDifficulty.Oga,
            "Owner of the road. His slaps land one and a half times harder, and he collects his fare on every win and every daily chest.",
            new PowerGrant(PowerKind.DoubleSlap, 2)),
        PackCharacter("madam-koi-koi", "Madam Koi-Koi", ItemTier.Legendary, 10000, BotDifficulty.Sharp,
            "The midnight teacher fines everybody: her slaps take extra coins, once a match her stare carries you away so you can't dodge, and she earns more from every win.",
            new PowerGrant(PowerKind.CoinLeech, 2), new PowerGrant(PowerKind.CarriedAway, 1)),

        // The generated character pack (tools/brand/import_pack.py). Same rule as everyone: one slap-duel power, perks that never touch
        // the number round or Round Points (Economy/CharacterKits.cs). Each is also a computer opponent at its difficulty.
        PackCharacter("pepper-palm", "Pepper Palm", ItemTier.Common, 1500, BotDifficulty.Sharp,
            "Hot-headed and fast: he goes for the big numbers and his slaps sting a little harder.",
            new PowerGrant(PowerKind.DoubleSlap, 1)),
        PackCharacter("danfo-conductor-ade", "Ade the Danfo Conductor", ItemTier.Rare, 2800, BotDifficulty.Sharp,
            "Calm in the rush hour: a steadier needle when the slaps fly, and a little extra fare on every win.",
            new PowerGrant(PowerKind.SlowNeedle, 1)),
        PackCharacter("campus-captain-chuka", "Chuka the Campus Captain", ItemTier.Rare, 3000, BotDifficulty.Sharp,
            "High energy, big confidence: his slap lands harder once a match, and wins pay him a little more.",
            new PowerGrant(PowerKind.DoubleSlap, 1)),
        PackCharacter("baba-drum", "Baba Drum", ItemTier.Rare, 3200, BotDifficulty.Chill,
            "The old drummer keeps the beat: his needle is always a little calmer, and his daily chest a little fuller.",
            new PowerGrant(PowerKind.SteadyBreath, 1)),
        PackCharacter("textile-artist-amaka", "Amaka the Textile Artist", ItemTier.Epic, 4500, BotDifficulty.Sharp,
            "A weaver's precision: a slower needle twice a match, and a fuller daily chest.",
            new PowerGrant(PowerKind.SlowNeedle, 2)),
        PackCharacter("market-strategist-bisi", "Bisi the Market Strategist", ItemTier.Epic, 5000, BotDifficulty.Oga,
            "Patient with the odds: a calm needle in every duel, an extra Oracle whisper and a fuller chest.",
            new PowerGrant(PowerKind.SteadyBreath, 1)),
        PackCharacter("river-guide-yusuf", "Yusuf the River Guide", ItemTier.Epic, 5000, BotDifficulty.Oga,
            "A calm guard: the first slap that would land on him slides off like water, and his streak never breaks.",
            new PowerGrant(PowerKind.IronPalm, 1)),
        PackCharacter("market-mama", "Market Mama", ItemTier.Epic, 5500, BotDifficulty.Sharp,
            "Nobody leaves her stall without paying: her slap takes extra coins once a match, and wins pay her more.",
            new PowerGrant(PowerKind.CoinLeech, 1)),
        PackCharacter("adaeze-needle", "Ada the Needle", ItemTier.Epic, 6000, BotDifficulty.Sharp,
            "The duel specialist: her needle slows three times a match, and her chest is a little fuller.",
            new PowerGrant(PowerKind.SlowNeedle, 3)),
        PackCharacter("aunty-algorithm", "Aunty Algorithm", ItemTier.Legendary, 9000, BotDifficulty.Oga,
            "She computes before she drops: a slower needle twice a match, two extra Oracle whispers and a bit more per win.",
            new PowerGrant(PowerKind.SlowNeedle, 2)),
        PackCharacter("oga-orbit", "Oga Orbit", ItemTier.Legendary, 10000, BotDifficulty.Oga,
            "Always switching style: his slap pulls extra coins once a match, and every win pays him more.",
            new PowerGrant(PowerKind.CoinLeech, 1)),
        PackCharacter("sukur-iron", "Sukur Ironsmith", ItemTier.Legendary, 11000, BotDifficulty.Oga,
            "Forged in the Sukur furnaces: the first two slaps that would land on him bounce off, and his streak never breaks.",
            new PowerGrant(PowerKind.IronPalm, 2)),
        PackCharacter("plateau-ghost", "Plateau Ghost", ItemTier.Legendary, 12000, BotDifficulty.Oga,
            "Now you see him: the first slap that would land passes right through him. Wins pay more, and his streak never breaks.",
            new PowerGrant(PowerKind.IronPalm, 1)),
        PackCharacter("oyin-oracle", "Oyin the Oracle", ItemTier.Mythic, 18000, BotDifficulty.Oga,
            "She hears the Oracle best: three extra whispers in Story Mode, a calm needle in every duel and a fuller chest.",
            new PowerGrant(PowerKind.SteadyBreath, 1)),
        PackCharacter("river-queen", "River Queen", ItemTier.Mythic, 20000, BotDifficulty.Oga,
            "The champion of the creeks: her slaps land harder twice a match, and every win and daily chest pays her more.",
            new PowerGrant(PowerKind.DoubleSlap, 2)),
        // The Lagos Life exclusive (Economy/LagosLife.cs): sold only to Lagos Life players, at a price that takes serious buying, and
        // unlocked free by each week's Lagos Life #1. The strongest duel kit in the game. Art is uploaded in the admin catalog editor.
        Character(AfterRound1.Api.Economy.LagosLifeEconomy.CrownItemId, "Adé Eko", "", ItemTier.Mythic, 250_000, null,
            "The Crown of Lagos. Lagos Life players only: win the week on the Lagos Life board and Adé Eko is yours free. Slaps land harder, take more coins, the needle crawls for them and the first slap that would land on them bounces off.",
            new PowerGrant(PowerKind.DoubleSlap, 2), new PowerGrant(PowerKind.CoinLeech, 2), new PowerGrant(PowerKind.SlowNeedle, 2), new PowerGrant(PowerKind.IronPalm, 1)) with
        {
            AssetUrl = null,
            SortOrder = 990,
        },
        // The 7-day streak reward: never sold, earned by collecting the daily reward seven days in a row (Economy/StreakRewards.cs).
        // One mild perk, well below the paid characters: Steady Breath, the needle 10% slower in every duel (Slow Needle is 35%).
        Character("char-mai-gadi", "Mai Gadi Sule", "/assets/characters/mai-gadi.webp", ItemTier.Rare, 0, null,
            "The gate watchman who never missed a night. Seven days at his post taught him to breathe slow (your needle sweeps a little slower in every slap duel) and to never break a streak.",
            new PowerGrant(PowerKind.SteadyBreath, 1)) with
        {
            Unlock = AfterRound1.Api.Economy.StreakRewards.UnlockCode,
            Assets = new Dictionary<string, string> { ["portrait"] = "/assets/characters/mai-gadi.webp", ["avatar"] = "/assets/characters/mai-gadi-avatar.webp" },
            SortOrder = 150,
        },

        new CatalogItem("outfit-lagos-vibes", CatalogCategory.Outfit, "Lagos Vibes", "Everyday Ankara crop top and skirt.", 0, null, null, 0, "lagos-night", true),
        new CatalogItem("outfit-market-queen", CatalogCategory.Outfit, "Market Queen", "Head wrap and off-shoulder Ankara.", 2500, null, null, 0, "yard-game-day", false),
        new CatalogItem("outfit-festival-flow", CatalogCategory.Outfit, "Festival Flow", "Sunglasses, beads and festival colours.", 3000, null, null, 0, "owambe-gold", false),
        new CatalogItem("outfit-yoruba-royal", CatalogCategory.Outfit, "Yoruba Royal", "Cream aso-oke with gele.", 4000, null, null, 0, "owambe-gold", false),
        // Room themes: the backdrop behind your table, from Lagos rooftops to the Jos Plateau (tools/brand/import_pack.py).
        Room("room-lagos-night", "lagos-night-rooftop", "Lagos Night rooftop", "The city lights and the Third Mainland Bridge behind your table.", 0, "lagos-night", owned: true),
        Room("room-yard-game-day", "yard-game-day", "Yard Game Day", "Chalk cream, plastic chairs, sunny afternoon.", 1800, "yard-game-day"),
        Room("room-owambe-gold", "owambe-gold-hall", "Owambe Gold hall", "Velvet, gold and a stage fit for a champion.", 3500, "owambe-gold"),
        Room("room-lagos-lagoon", "lagos-lagoon-boardwalk", "Lagoon Lights", "A boardwalk on the Lagos lagoon at blue hour.", 1200, "lagos-night"),
        Room("room-ibadan-cocoa-hill", "ibadan-cocoa-hill", "Cocoa Hill", "Red earth and cocoa trees on an Ibadan hilltop.", 1200, "yard-game-day"),
        Room("room-enugu-udi-hills", "enugu-udu-hills", "Udi Hills", "Green hills and a red-earth path near Enugu.", 1200, "yard-game-day"),
        Room("room-abeokuta-olumo", "abeokuta-olumo-rock", "Rock Solid", "Granite and greenery around Olumo Rock, Abeokuta.", 1500, "yard-game-day"),
        Room("room-port-harcourt-riverside", "port-harcourt-riverside", "Riverside Remix", "A riverside promenade in Port Harcourt at dusk.", 1500, "lagos-night"),
        Room("room-jos-plateau", "jos-plateau-night", "Plateau Chill", "Highland rocks, grasses and lanterns on the Jos Plateau.", 1800, "lagos-night"),
        Room("room-kano-city-gate", "kano-city-gate", "Northern Night", "A Sahel courtyard by an old Kano city gate.", 2000, "owambe-gold"),
        Room("room-abuja-zuma-rock", "abuja-zuma-rock", "Capital Clash", "Zuma Rock at dusk on the road to Abuja.", 2200, "lagos-night"),
        Room("room-calabar-carnival", "calabar-carnival-street", "Carnival Rush", "Calabar carnival lights, streamers and drums.", 2500, "owambe-gold"),
        Room("room-benin-bronze-court", "benin-city-bronze-court", "Bronze Court", "A bronze-toned palace courtyard in Benin City.", 3000, "owambe-gold"),
        new CatalogItem("chant-classic", CatalogCategory.ChantPack, "Classic Chant", "The original ready-set-drop beat.", 0, null, null, 0, "lagos-night", true),
        new CatalogItem("chant-talking-drum", CatalogCategory.ChantPack, "Talking Drum", "Dundun-led count with a crowd cheer.", 1200, null, null, 0, "owambe-gold", false),
        // Coin packs: the bigger the pack, the more coins per naira (1.2 coins per naira up to 2.5), and each one buys a tier outright.
        new CatalogItem("coins-500", CatalogCategory.CoinPack, "600 Game Coins", "Starter pack: a Common hand or a chant.", 0, "500.00", "NGN", 600, "shop", false) { SortOrder = 1 },
        new CatalogItem("coins-1200", CatalogCategory.CoinPack, "1,500 Game Coins", "Kechi, or a Common hand with change.", 0, "1000.00", "NGN", 1500, "shop", false) { SortOrder = 2 },
        new CatalogItem("coins-3000", CatalogCategory.CoinPack, "3,500 Game Coins", "Owambe pack: any Rare character or hand.", 0, "2000.00", "NGN", 3500, "shop", false) { SortOrder = 3 },
        new CatalogItem("coins-10000", CatalogCategory.CoinPack, "10,000 Game Coins", "Big Man pack: a Legendary, like Madam Koi-Koi.", 0, "5000.00", "NGN", 10000, "shop", false) { SortOrder = 4 },
        new CatalogItem("coins-25000", CatalogCategory.CoinPack, "25,000 Game Coins", "Chairman pack: a Mythic hand, or The Conductor and more.", 0, "10000.00", "NGN", 25000, "shop", false) { SortOrder = 5 },
    };

    /// <summary>Game events a sound can be uploaded for. Anything without an upload uses the built-in synthesized sound.</summary>
    public static IReadOnlyList<(string Event, string Label)> SoundEvents { get; } = new[]
    {
        ("music.lobby", "Lobby music loop"),
        ("music.match", "Match music loop"),
        ("music.duel", "Slap duel music loop"),
        ("music.chant", "Woro drum loop under the table's chant (match pages)"),
        ("chant.song", "Chant: \"After round one, original Panadol Extra, otungbede ooh\" (sung when a round starts)"),
        ("chant.gbede", "Chant: one \"gbede ooh\" (sung on every hand drop; trim it so the GBE lands about 0.3 s in)"),
        ("reveal.ready", "Reveal: Ready"),
        ("reveal.set", "Reveal: Set"),
        ("reveal.slam", "Reveal: hands slam"),
        ("round.win", "Round or match win"),
        ("round.lose", "Round or match lose"),
        ("slap.windup", "Slap wind-up"),
        ("slap.hit", "Slap lands (PAH!)"),
        ("slap.glance", "Glancing slap"),
        ("slap.whiff", "Dodge (WHIFF!)"),
        ("coins.gain", "Coins gained"),
        ("coins.loss", "Coins lost"),
        ("power.used", "Diabolical power used"),
        ("ui.tap", "Button tap"),
    };
}
