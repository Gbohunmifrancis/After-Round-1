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

    private static CatalogItem Character(string id, string name, string art, ItemTier tier, long price, BotDifficulty? bot, string blurb, params PowerGrant[] powers) =>
        new(id, CatalogCategory.Character, name, blurb, price, null, null, 0, "lagos-night", false)
        {
            AssetUrl = art,
            Tier = tier,
            BotDifficulty = bot,
            Powers = powers,
            SortOrder = (int)tier * 100,
        };

    public static IReadOnlyList<CatalogItem> Items { get; } = new[]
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
        Hand("hand-nsibidi-ebony", "nsibidi-ebony", "Nsibidi Ebony", "Cross River · South-South", ItemTier.Mythic, 1.55m, 1.45m, 25000, "lagos-night", "Ebony glowing with ancestral signs. Diabolical: the needle slows for you and your slaps hit twice as hard.",
            new PowerGrant(PowerKind.SlowNeedle, 3), new PowerGrant(PowerKind.DoubleSlap, 2)),

        // Characters: personas players can equip, and the faces of the computer opponents.
        Character("char-baba-byte", "Baba Byte", "/assets/characters/baba-byte.webp", ItemTier.Rare, 3000, BotDifficulty.Oga, "The original computer opponent. Always fair, never tired."),
        Character("char-kechi", "Kechi", "/assets/characters/kechi.webp", ItemTier.Common, 1500, BotDifficulty.Chill, "Plays for the vibes and the gist."),
        Character("char-tunde-rockz", "Tunde Rockz", "/assets/characters/tunde-rockz.webp", ItemTier.Rare, 2500, BotDifficulty.Sharp, "Counts faster than a POS machine."),
        Character("char-the-conductor", "The Conductor", "/assets/characters/conductor.webp", ItemTier.Mythic, 15000, BotDifficulty.Oga,
            "Diabolical. Sees one locked finger before he locks his own, and once a round is revealed his finger can shift by one.",
            new PowerGrant(PowerKind.ThirdEye, 1), new PowerGrant(PowerKind.Shapeshift, 1)),
        Character("char-madam-koi-koi", "Madam Koi-Koi", "/assets/avatars/avatar-7.webp", ItemTier.Legendary, 12000, BotDifficulty.Sharp,
            "Diabolical. Her palm turns the first slap aside, and her slaps leech extra coins.",
            new PowerGrant(PowerKind.IronPalm, 1), new PowerGrant(PowerKind.CoinLeech, 1)),
        // The 7-day streak reward: never sold, earned by collecting the daily reward seven days in a row (Economy/StreakRewards.cs).
        // One mild perk, well below the paid characters: Steady Breath, the needle 10% slower in every duel (Slow Needle is 35%).
        Character("char-mai-gadi", "Mai Gadi Sule", "/assets/characters/mai-gadi.webp", ItemTier.Rare, 0, null,
            "The gate watchman who never missed a night. Seven days at his post taught him to breathe slow: in slap duels your needle sweeps a little slower.",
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
        new CatalogItem("room-lagos-night", CatalogCategory.RoomTheme, "Lagos Night board", "Indigo night, neon signs, worn wood.", 0, null, null, 0, "lagos-night", true),
        new CatalogItem("room-yard-game-day", CatalogCategory.RoomTheme, "Yard Game Day", "Chalk cream, plastic chairs, sunny afternoon.", 1800, null, null, 0, "yard-game-day", false),
        new CatalogItem("room-owambe-gold", CatalogCategory.RoomTheme, "Owambe Gold room", "Aubergine velvet and metallic gold.", 3500, null, null, 0, "owambe-gold", false),
        new CatalogItem("chant-classic", CatalogCategory.ChantPack, "Classic Chant", "The original ready-set-drop beat.", 0, null, null, 0, "lagos-night", true),
        new CatalogItem("chant-talking-drum", CatalogCategory.ChantPack, "Talking Drum", "Dundun-led count with a crowd cheer.", 1200, null, null, 0, "owambe-gold", false),
        new CatalogItem("coins-500", CatalogCategory.CoinPack, "500 Game Coins", "Starter pack.", 0, "500.00", "NGN", 500, "shop", false),
        new CatalogItem("coins-1200", CatalogCategory.CoinPack, "1,200 Game Coins", "Best value for a few outfits.", 0, "1000.00", "NGN", 1200, "shop", false),
        new CatalogItem("coins-3000", CatalogCategory.CoinPack, "3,000 Game Coins", "Owambe pack.", 0, "2000.00", "NGN", 3000, "shop", false),
    };

    /// <summary>Game events a sound can be uploaded for. Anything without an upload uses the built-in synthesized sound.</summary>
    public static IReadOnlyList<(string Event, string Label)> SoundEvents { get; } = new[]
    {
        ("music.lobby", "Lobby music loop"),
        ("music.match", "Match music loop"),
        ("music.duel", "Slap duel music loop"),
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
