using AfterRound1.Api.Content;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Economy;

public sealed record ItemGrantResult(string Action, string PlayerId, string ItemId, string ItemName, string Category, bool Replayed, bool Unequipped, string? EquippedNow, DateTimeOffset At);

public sealed record OwnedItemView(string ItemId, string Name, string Category, string Tier, string? AssetUrl, string Source, DateTimeOffset? AcquiredAt, bool Equipped, bool Default,
    bool StoryOnly, string? Unlock, bool Diabolical);

/// <summary>
/// Admin gifts and take-backs of items (hand skins, outfits, characters, room themes, chant packs), through the inventory, audited, with
/// a required reason and an idempotency key (a retried request is a no-op that returns the first result). Taking back an equipped item
/// puts the player back on the default of that kind; default (starter) items can't be taken back. The player gets an in-app notice.
/// Coins go through the ledger (<c>POST /admin/players/{id}/coins</c>).
/// </summary>
public sealed class ItemGrantService
{
    private static readonly CatalogCategory[] Giftable = { CatalogCategory.HandSkin, CatalogCategory.Outfit, CatalogCategory.Character, CatalogCategory.RoomTheme, CatalogCategory.ChantPack };
    private readonly InMemoryStore _store;
    private readonly AvatarService _avatars;
    private readonly ShopService _shop;
    private readonly PlayerRepository _players;
    private readonly ContentService _content;
    private readonly NoticeService _notices;
    private readonly Db _db;
    private readonly ISystemClock _clock;

    public ItemGrantService(InMemoryStore store, ShopService shop, PlayerRepository players, ContentService content, NoticeService notices, Db db, ISystemClock clock, AvatarService avatars)
    {
        _avatars = avatars;
        _store = store;
        _shop = shop;
        _players = players;
        _content = content;
        _notices = notices;
        _db = db;
        _clock = clock;
    }

    /// <summary>Everything the player owns: their inventory plus the starter items everyone has (marked <c>Default</c>).</summary>
    public IReadOnlyList<OwnedItemView> Inventory(Player p)
    {
        var rows = _db.Read(ctx => ctx.Inventory.AsNoTracking().Where(i => i.PlayerId == p.Id).ToList());
        var owned = rows.Select(r => (Row: (InventoryItem?)r, Item: _store.Catalog.GetValueOrDefault(r.ItemId))).Where(x => x.Item is not null)
            .Concat(_store.Catalog.Values.Where(i => i.DefaultOwned && Giftable.Contains(i.Category) && rows.All(r => r.ItemId != i.Id)).Select(i => (Row: (InventoryItem?)null, Item: (CatalogItem?)i)));
        return owned.Select(x => new OwnedItemView(x.Item!.Id, x.Item.Name, x.Item.Category.ToString(), x.Item.Tier.ToString(), x.Item.AssetUrl,
                x.Row?.Source ?? "default", x.Row?.AcquiredAt, IsEquipped(p, x.Item.Id), x.Item.DefaultOwned, x.Item.StoryOnly, x.Item.Unlock, x.Item.Diabolical))
            .OrderBy(v => v.Category).ThenBy(v => v.Default ? 0 : 1).ThenBy(v => v.Name).ToList();
    }

    /// <summary>The item history of a player: gifts, take-backs and unlocks, newest first.</summary>
    public IReadOnlyList<ItemGrant> History(string playerId, int take = 50) =>
        _db.Read(ctx => ctx.ItemGrants.AsNoTracking().Where(g => g.PlayerId == playerId).OrderByDescending(g => g.Id).Take(Math.Clamp(take, 1, 200)).ToList());

    public ItemGrantResult Gift(Player target, string itemId, string? reason, string actor, string? idempotencyKey) =>
        Run(target, itemId, reason, actor, idempotencyKey, "grant", (item, now) =>
        {
            if (_shop.Owns(target.Id, item))
            {
                throw new ApiException("ALREADY_OWNED", $"{target.DisplayName} already owns {item.Name}.", 409);
            }

            _shop.AddToInventory(new InventoryItem(target.Id, item.Id, now, "gift"));
            _notices.Add(target.Id, "gift", $"You received {item.Name}!", $"A gift from the After Round 1 team. Find it in the shop and equip it.", item.Id);
            return (false, null);
        });

    public ItemGrantResult TakeBack(Player target, string itemId, string? reason, string actor, string? idempotencyKey) =>
        Run(target, itemId, reason, actor, idempotencyKey, "revoke", (item, _) =>
        {
            if (item.DefaultOwned)
            {
                throw new ApiException("DEFAULT_ITEM", $"{item.Name} is a starter item everyone has; it can't be taken back.", 409);
            }

            if (!_store.Inventory.ContainsKey(InMemoryStore.InventoryKey(target.Id, item.Id)))
            {
                throw new ApiException("NOT_OWNED", $"{target.DisplayName} doesn't own {item.Name}.", 409);
            }

            _shop.RemoveFromInventory(target.Id, item.Id);
            string? now = null;
            var unequipped = IsEquipped(target, item.Id);
            if (unequipped)
            {
                // Back to the default of that kind (no character at all for characters).
                now = DefaultFor(item.Category);
                _players.Update(target, p =>
                {
                    switch (item.Category)
                    {
                        case CatalogCategory.HandSkin: p.EquippedHandSkin = now!; break;
                        case CatalogCategory.Outfit: p.EquippedOutfit = now!; break;
                        case CatalogCategory.RoomTheme: p.EquippedRoomTheme = now!; break;
                        case CatalogCategory.ChantPack: p.EquippedChantPack = now!; break;
                        case CatalogCategory.Character: p.EquippedCharacter = null; break;
                    }
                });
            }

            if (item.Category == CatalogCategory.Character)
            {
                _avatars.CharacterLost(target, item.Id);
            }

            _notices.Add(target.Id, "take_back", $"{item.Name} was removed from your collection", unequipped ? "It was equipped, so you're back on the default." : null, item.Id);
            return (unequipped, now);
        });

    private ItemGrantResult Run(Player target, string itemId, string? reason, string actor, string? idempotencyKey, string action,
        Func<CatalogItem, DateTimeOffset, (bool Unequipped, string? EquippedNow)> apply)
    {
        if (target.IsBot)
        {
            throw new ApiException("BOT_PLAYER", "Bots play as their character; they have no inventory to change.");
        }

        if (string.IsNullOrWhiteSpace(reason))
        {
            throw new ApiException("REASON_REQUIRED", "Give a reason (it goes in the audit log).");
        }

        reason = reason.Trim();
        if (reason.Length > 300)
        {
            reason = reason[..300];
        }

        var item = _store.Catalog.GetValueOrDefault(itemId ?? "") ?? throw ApiException.NotFound("Item");
        if (!Giftable.Contains(item.Category))
        {
            throw new ApiException("NOT_GIFTABLE", "Only hand skins, outfits, characters, room themes and chant packs can be gifted or taken back. Use coins for coins.");
        }

        var key = $"admin-{action}:{(string.IsNullOrWhiteSpace(idempotencyKey) ? Guid.NewGuid().ToString("N") : idempotencyKey.Trim())}";
        if (key.Length > 200)
        {
            throw new ApiException("INVALID_IDEMPOTENCY_KEY", "Idempotency keys are at most 180 characters.");
        }

        try
        {
            return _db.Tx(ctx =>
            {
                _db.LockPlayer(target.Id);
                if (ctx.ItemGrants.AsNoTracking().FirstOrDefault(g => g.IdempotencyKey == key) is { } done)
                {
                    return Replay(done, target, item);
                }

                var now = _clock.UtcNow;
                var (unequipped, equippedNow) = apply(item, now);
                ctx.ItemGrants.Add(new ItemGrant
                {
                    PlayerId = target.Id,
                    ItemId = item.Id,
                    Action = action,
                    Source = "admin",
                    Reason = reason,
                    Actor = actor,
                    IdempotencyKey = key,
                    Unequipped = unequipped,
                    At = now,
                });
                ctx.SaveChanges();
                _content.Audit(actor, action == "grant" ? "item.gift" : "item.take_back", target.Id,
                    $"{item.Category} {item.Id} ({item.Name}){(unequipped ? $", unequipped -> {equippedNow ?? "none"}" : "")} — {reason}");
                return new ItemGrantResult(action, target.Id, item.Id, item.Name, item.Category.ToString(), false, unequipped, equippedNow, now);
            });
        }
        catch (Exception ex) when (Db.IsUniqueViolation(ex, "ix_item_grants_idempotency_key"))
        {
            // The same request ran concurrently and won: return its result.
            var done = _db.Read(c => c.ItemGrants.AsNoTracking().First(g => g.IdempotencyKey == key));
            return Replay(done, target, item);
        }
    }

    private static ItemGrantResult Replay(ItemGrant done, Player target, CatalogItem item)
    {
        if (done.PlayerId != target.Id || done.ItemId != item.Id)
        {
            throw new ApiException("IDEMPOTENCY_KEY_REUSED", "That idempotency key was used for a different request.", 409);
        }

        return new ItemGrantResult(done.Action, done.PlayerId, done.ItemId, item.Name, item.Category.ToString(), true, done.Unequipped, null, done.At);
    }

    private string? DefaultFor(CatalogCategory category)
    {
        if (category == CatalogCategory.Character)
        {
            return null;
        }

        var starter = new Player { Id = "-", DisplayName = "-" };
        var fallback = category switch
        {
            CatalogCategory.HandSkin => starter.EquippedHandSkin,
            CatalogCategory.Outfit => starter.EquippedOutfit,
            CatalogCategory.RoomTheme => starter.EquippedRoomTheme,
            _ => starter.EquippedChantPack,
        };
        return _store.Catalog.TryGetValue(fallback, out var f) && f.DefaultOwned
            ? fallback
            : _store.Catalog.Values.Where(i => i.Category == category && i.DefaultOwned).OrderBy(i => i.SortOrder).ThenBy(i => i.Id).Select(i => i.Id).FirstOrDefault() ?? fallback;
    }

    private static bool IsEquipped(Player p, string itemId) =>
        itemId == p.EquippedHandSkin || itemId == p.EquippedOutfit || itemId == p.EquippedRoomTheme || itemId == p.EquippedChantPack || itemId == p.EquippedCharacter;
}
