using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Economy;

/// <summary>What the 7-day streak unlocks, and how far the player is.</summary>
public sealed record StreakRewardView(string ItemId, string Name, string Description, string? AssetUrl, string? PowerName, string? PowerDescription, int Goal, int Progress, bool Unlocked);

/// <summary>
/// The 7-day streak reward: a character that can't be bought (catalog <see cref="CatalogItem.Unlock"/> = <see cref="UnlockCode"/>), granted
/// on the daily-reward claim that makes the streak reach <see cref="Days"/> consecutive calendar days (in <c>Calendar:TimeZone</c>; a missed
/// day resets the streak to 1). It unlocks once per player, ever: the grant is recorded under a unique key, so a later streak (even after
/// an admin took the character back) grants nothing more.
/// </summary>
public sealed class StreakRewards
{
    public const string UnlockCode = "daily-streak-7";
    public const int Days = 7;

    private readonly InMemoryStore _store;
    private readonly ShopService _shop;
    private readonly NoticeService _notices;
    private readonly Db _db;
    private readonly ISystemClock _clock;

    public StreakRewards(InMemoryStore store, ShopService shop, NoticeService notices, Db db, ISystemClock clock)
    {
        _store = store;
        _shop = shop;
        _notices = notices;
        _db = db;
        _clock = clock;
    }

    /// <summary>The character the streak unlocks (the enabled catalog item with this unlock code), or null if there is none.</summary>
    public CatalogItem? Item => _store.Catalog.Values.Where(i => i.Unlock == UnlockCode && i.Enabled).OrderBy(i => i.Id, StringComparer.Ordinal).FirstOrDefault();

    public static string KeyFor(string playerId, string itemId) => $"streak-unlock:{playerId}:{itemId}";

    public StreakRewardView? View(Player p, int streak)
    {
        if (Item is not { } item)
        {
            return null;
        }

        var power = item.Powers.FirstOrDefault();
        return new StreakRewardView(item.Id, item.Name, item.Description, item.AssetUrl, power is null ? null : Rules.Powers.DisplayName(power.Kind),
            power is null ? null : Rules.Powers.Description(power.Kind), Days, Math.Clamp(streak, 0, Days), _shop.Owns(p.Id, item));
    }

    /// <summary>
    /// Called inside the claim's transaction with the streak after the claim. Returns the item when this claim unlocked it (for the
    /// celebration), else null.
    /// </summary>
    public CatalogItem? TryUnlock(Player p, int streak)
    {
        if (streak < Days || Item is not { } item)
        {
            return null;
        }

        var key = KeyFor(p.Id, item.Id);
        return _db.Tx(ctx =>
        {
            if (ctx.ItemGrants.AsNoTracking().Any(g => g.IdempotencyKey == key))
            {
                return null;
            }

            var now = _clock.UtcNow;
            var owned = _shop.Owns(p.Id, item);
            if (!owned)
            {
                _shop.AddToInventory(new InventoryItem(p.Id, item.Id, now, "streak"));
                _notices.Add(p.Id, "streak_unlock", $"You unlocked {item.Name}!", $"Seven days in a row. {item.Name} joins your crew: equip them from the shop's Characters tab.", item.Id);
            }

            ctx.ItemGrants.Add(new ItemGrant
            {
                PlayerId = p.Id,
                ItemId = item.Id,
                Action = "grant",
                Source = "streak",
                Reason = owned ? $"{Days}-day streak (already owned)" : $"{Days}-day streak",
                Actor = "system",
                IdempotencyKey = key,
                At = now,
            });
            ctx.SaveChanges();
            return owned ? null : item;
        });
    }
}
