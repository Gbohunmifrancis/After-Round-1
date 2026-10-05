using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;

namespace AfterRound1.Api.Economy;

public sealed record ShopItemView(string Id, string Category, string Name, string Description, long PriceGameCoins, string? PriceMoney, string? MoneyCurrency, long GrantsGameCoins, string Theme, bool Owned, bool Equipped,
    string? AssetUrl = null, IReadOnlyDictionary<string, string>? Assets = null, string Tier = "Common", decimal Power = 1m, decimal Guard = 1m,
    IReadOnlyList<AfterRound1.Api.Content.PowerView>? Powers = null, bool Diabolical = false, string? Region = null);

public sealed class ShopService
{
    private readonly InMemoryStore _store;
    private readonly EconomyService _economy;
    private readonly ISystemClock _clock;

    public ShopService(InMemoryStore store, EconomyService economy, ISystemClock clock)
    {
        _store = store;
        _economy = economy;
        _clock = clock;
        foreach (var item in CatalogSeed.Items)
        {
            _store.Catalog.TryAdd(item.Id, item);
        }
    }

    /// <summary>What the shop shows: enabled items, without sound uploads (those are admin overrides, not products).</summary>
    public IReadOnlyList<ShopItemView> Catalog(Player player) =>
        _store.Catalog.Values.Where(i => i.Enabled && i.Category != CatalogCategory.Sound)
            .OrderBy(i => i.Category).ThenBy(i => i.SortOrder).ThenBy(i => i.PriceGameCoins).Select(i => View(player, i)).ToList();

    public bool Owns(string playerId, CatalogItem item) => item.DefaultOwned || _store.Inventory.ContainsKey(InMemoryStore.InventoryKey(playerId, item.Id));

    public ShopItemView Purchase(Player player, string itemId, string idempotencyKey)
    {
        if (!_store.Catalog.TryGetValue(itemId, out var item) || item.Category is CatalogCategory.CoinPack or CatalogCategory.Sound || !item.Enabled)
        {
            throw ApiException.NotFound("Item");
        }

        if (Owns(player.Id, item))
        {
            throw new ApiException("ALREADY_OWNED", "You already own this item.");
        }

        _economy.Post(player.Id, Currency.GameCoins, -item.PriceGameCoins, "shop_purchase", "catalog_item", item.Id, idempotencyKey, player.Id);
        _store.Inventory[InMemoryStore.InventoryKey(player.Id, item.Id)] = new InventoryItem(player.Id, item.Id, _clock.UtcNow, "shop");
        return View(player, item);
    }

    public ShopItemView Equip(Player player, string itemId)
    {
        if (!_store.Catalog.TryGetValue(itemId, out var item))
        {
            throw ApiException.NotFound("Item");
        }

        if (!Owns(player.Id, item))
        {
            throw new ApiException("NOT_OWNED", "Buy this item before equipping it.");
        }

        switch (item.Category)
        {
            case CatalogCategory.HandSkin: player.EquippedHandSkin = item.Id; break;
            case CatalogCategory.Outfit: player.EquippedOutfit = item.Id; break;
            case CatalogCategory.RoomTheme: player.EquippedRoomTheme = item.Id; break;
            case CatalogCategory.ChantPack: player.EquippedChantPack = item.Id; break;
            case CatalogCategory.Character: player.EquippedCharacter = item.Id; break;
            default: throw new ApiException("NOT_EQUIPPABLE", "This item cannot be equipped.");
        }

        return View(player, item);
    }

    public void GrantFromOrder(string playerId, CatalogItem item, string eventId)
    {
        if (item.Category == CatalogCategory.CoinPack)
        {
            _economy.Post(playerId, Currency.GameCoins, item.GrantsGameCoins, "coin_purchase", "order_event", eventId, $"fulfil:{eventId}", "bachs-webhook");
        }
        else
        {
            _store.Inventory.TryAdd(InMemoryStore.InventoryKey(playerId, item.Id), new InventoryItem(playerId, item.Id, _clock.UtcNow, "purchase"));
        }
    }

    private ShopItemView View(Player p, CatalogItem i)
    {
        var equipped = i.Id == p.EquippedHandSkin || i.Id == p.EquippedOutfit || i.Id == p.EquippedRoomTheme || i.Id == p.EquippedChantPack || i.Id == p.EquippedCharacter;
        var v = AfterRound1.Api.Content.ContentService.View(i);
        return new ShopItemView(i.Id, i.Category.ToString(), i.Name, i.Description, i.PriceGameCoins, i.PriceMoney, i.MoneyCurrency, i.GrantsGameCoins, i.Theme, Owns(p.Id, i), equipped,
            i.AssetUrl, i.Assets, i.Tier.ToString(), i.Power, i.Guard, v.Powers, i.Diabolical, i.Region);
    }
}
