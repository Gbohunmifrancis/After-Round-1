using AfterRound1.Api.Domain;

namespace AfterRound1.Api.Economy;

public static class CatalogSeed
{
    public static IReadOnlyList<CatalogItem> Items { get; } = new[]
    {
        new CatalogItem("hand-classic", CatalogCategory.HandSkin, "Classic Palm", "Warm brown hand with a plain Ankara cuff.", 0, null, null, 0, "lagos-night", true),
        new CatalogItem("hand-gold-palm", CatalogCategory.HandSkin, "Gold Palm", "Owambe gold with foil speckles.", 1500, null, null, 0, "owambe-gold", false),
        new CatalogItem("hand-ankara-palm", CatalogCategory.HandSkin, "Ankara Palm", "Geometric Ankara repeat across the palm.", 2000, null, null, 0, "lagos-night", false),
        new CatalogItem("hand-chalk-dust", CatalogCategory.HandSkin, "Chalk Dust", "School-compound chalk marks.", 1000, null, null, 0, "yard-game-day", false),
        new CatalogItem("hand-danfo-night", CatalogCategory.HandSkin, "Danfo Night", "Yellow danfo stripes on black.", 2500, null, null, 0, "lagos-night", false),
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
}
