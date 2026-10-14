using AfterRound1.Api.Auth;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Economy;

public sealed record ShopItemView(string Id, string Category, string Name, string Description, long PriceGameCoins, string? PriceMoney, string? MoneyCurrency, long GrantsGameCoins, string Theme, bool Owned, bool Equipped,
    string? AssetUrl = null, IReadOnlyDictionary<string, string>? Assets = null, string Tier = "Common", decimal Power = 1m, decimal Guard = 1m,
    IReadOnlyList<AfterRound1.Api.Content.PowerView>? Powers = null, bool Diabolical = false, string? Region = null, int? NeedleMs = null, string? NeedleSpeed = null,
    string? Unlock = null, string? UnlockHint = null, CharacterKitView? Kit = null);

public sealed class ShopService
{
    private readonly InMemoryStore _store;
    private readonly EconomyService _economy;
    private readonly ISystemClock _clock;
    private readonly Db _db;
    private readonly PlayerRepository _players;

    private readonly AfterRound1.Api.Payments.CoinClawback? _clawback;

    public ShopService(InMemoryStore store, EconomyService economy, ISystemClock clock, Db db, PlayerRepository players, AfterRound1.Api.Payments.CoinClawback? clawback = null)
    {
        _clawback = clawback;
        _store = store;
        _economy = economy;
        _clock = clock;
        _db = db;
        _players = players;
    }

    /// <summary>
    /// What the shop shows: enabled items, without sound uploads (those are admin overrides, not products). Story characters are never
    /// for sale; they only appear (as owned, to equip) once the player has unlocked them in Story Mode. Items earned by a feat
    /// (<see cref="CatalogItem.Unlock"/>, e.g. the 7-day streak character) are shown locked with how to earn them until owned.
    /// </summary>
    public IReadOnlyList<ShopItemView> Catalog(Player player) =>
        _store.Catalog.Values.Where(i => i.Enabled && i.Category != CatalogCategory.Sound && (!i.StoryOnly || Owns(player.Id, i))
                && (LagosLifeEconomy.VisibleTo(i, player) || Owns(player.Id, i)))
            .OrderBy(i => i.Category).ThenBy(i => i.SortOrder).ThenBy(i => i.PriceGameCoins).Select(i => View(player, i)).ToList();

    public bool Owns(string playerId, CatalogItem item) => item.DefaultOwned || _store.Inventory.ContainsKey(InMemoryStore.InventoryKey(playerId, item.Id));

    /// <summary>
    /// The ledger key for a purchase, built here and never taken from the client as is: the client's key only tells one of its own
    /// purchases of this item from another, inside the buyer's and the item's namespace (so it can't name another player's ledger entry).
    /// </summary>
    public static string PurchaseKey(string playerId, string itemId, string? clientKey)
    {
        var nonce = new string((clientKey ?? "").Where(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or ':').Take(48).ToArray());
        return $"shop:{playerId}:{itemId}:{(nonce.Length > 0 ? nonce : Guid.NewGuid().ToString("N"))}";
    }

    public ShopItemView Purchase(Player player, string itemId, string idempotencyKey)
    {
        if (!_store.Catalog.TryGetValue(itemId, out var item) || item.Category is CatalogCategory.CoinPack or CatalogCategory.Sound || !item.Enabled
            || !LagosLifeEconomy.VisibleTo(item, player))
        {
            throw ApiException.NotFound("Item");
        }

        // Guests play with what they have; buying needs an account (GuestPolicy).
        player.RequireAccount("buy from the shop");
        if (item.StoryOnly)
        {
            throw new ApiException("NOT_FOR_SALE", "Story characters can't be bought: beat them in Story Mode.", 409);
        }

        if (item.Unlock is not null)
        {
            throw new ApiException("NOT_FOR_SALE", $"{item.Name} can't be bought with coins. {UnlockHint(item.Unlock)}", 409);
        }

        if (Owns(player.Id, item))
        {
            throw new ApiException("ALREADY_OWNED", "You already own this item.");
        }

        // Coins owed from a refunded purchase are collected first.
        _clawback?.RequireNoDebt(player);

        // Debit and item in one transaction: never charged without the item, never the item without the charge.
        _db.Tx(_ =>
        {
            _db.LockPlayer(player.Id);
            if (Owns(player.Id, item))
            {
                throw new ApiException("ALREADY_OWNED", "You already own this item.");
            }

            _economy.Post(player.Id, Currency.GameCoins, -item.PriceGameCoins, "shop_purchase", "catalog_item", item.Id, idempotencyKey, player.Id);
            AddToInventory(new InventoryItem(player.Id, item.Id, _clock.UtcNow, "shop"));
        });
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

        if (item.Category is not (CatalogCategory.HandSkin or CatalogCategory.Outfit or CatalogCategory.RoomTheme or CatalogCategory.ChantPack or CatalogCategory.Character))
        {
            throw new ApiException("NOT_EQUIPPABLE", "This item cannot be equipped.");
        }

        _players.Update(player, p =>
        {
            switch (item.Category)
            {
                case CatalogCategory.HandSkin: p.EquippedHandSkin = item.Id; break;
                case CatalogCategory.Outfit: p.EquippedOutfit = item.Id; break;
                case CatalogCategory.RoomTheme: p.EquippedRoomTheme = item.Id; break;
                case CatalogCategory.ChantPack: p.EquippedChantPack = item.Id; break;
                case CatalogCategory.Character: p.EquippedCharacter = item.Id; break;
            }
        });

        return View(player, item);
    }

    public void GrantFromOrder(string playerId, CatalogItem item, string eventId)
    {
        if (item.Category == CatalogCategory.CoinPack)
        {
            _economy.Post(playerId, Currency.GameCoins, item.GrantsGameCoins, "coin_purchase", "order_event", eventId, $"fulfil:{eventId}", "bachs-webhook");
        }
        else if (!_store.Inventory.ContainsKey(InMemoryStore.InventoryKey(playerId, item.Id)))
        {
            AddToInventory(new InventoryItem(playerId, item.Id, _clock.UtcNow, "purchase"));
        }
    }

    /// <summary>Inserts an inventory row (joining the open transaction) and caches it.</summary>
    public void AddToInventory(InventoryItem entry) => _db.Tx(ctx =>
    {
        ctx.Inventory.Add(entry);
        ctx.SaveChanges();
        var key = InMemoryStore.InventoryKey(entry.PlayerId, entry.ItemId);
        _store.Inventory[key] = entry;
        _db.OnRollback(() => _store.Inventory.TryRemove(key, out _));
    });

    /// <summary>Removes an inventory row (refunds and chargebacks) and drops it from the cache.</summary>
    public void RemoveFromInventory(string playerId, string itemId) => _db.Tx(ctx =>
    {
        var key = InMemoryStore.InventoryKey(playerId, itemId);
        ctx.Inventory.Where(i => i.PlayerId == playerId && i.ItemId == itemId).ExecuteDelete();
        if (_store.Inventory.TryRemove(key, out var removed))
        {
            _db.OnRollback(() => _store.Inventory[key] = removed);
        }
    });

    private ShopItemView View(Player p, CatalogItem i)
    {
        var equipped = i.Id == p.EquippedHandSkin || i.Id == p.EquippedOutfit || i.Id == p.EquippedRoomTheme || i.Id == p.EquippedChantPack || i.Id == p.EquippedCharacter;
        var v = AfterRound1.Api.Content.ContentService.View(i);
        return new ShopItemView(i.Id, i.Category.ToString(), i.Name, i.Description, i.PriceGameCoins, i.PriceMoney, i.MoneyCurrency, i.GrantsGameCoins, i.Theme, Owns(p.Id, i), equipped,
            i.AssetUrl, i.Assets, i.Tier.ToString(), i.Power, i.Guard, v.Powers, i.Diabolical, i.Region, v.NeedleMs, v.NeedleSpeed,
            i.Unlock, i.Unlock is null ? null : UnlockHint(i.Unlock), v.Kit);
    }

    /// <summary>How an item that can't be bought is earned, in the player's words.</summary>
    public static string UnlockHint(string unlock) => unlock == StreakRewards.UnlockCode
        ? $"Earn it with a {StreakRewards.Days}-day streak: collect the daily reward {StreakRewards.Days} days in a row."
        : "Earn it in the game.";
}
