using System.Collections.Concurrent;
using AfterRound1.Api.Domain;

namespace AfterRound1.Api.Infrastructure;

/// <summary>
/// First-playable persistence: thread-safe in-memory collections behind one object so a relational store (PostgreSQL per the TRD)
/// can replace it without touching services. Nothing here is authoritative across restarts.
/// </summary>
public sealed class InMemoryStore
{
    public ConcurrentDictionary<string, Player> Players { get; } = new();
    public ConcurrentDictionary<string, string> PlayerIdByUsername { get; } = new(StringComparer.OrdinalIgnoreCase);
    public ConcurrentDictionary<string, Room> Rooms { get; } = new();
    public ConcurrentDictionary<string, string> RoomIdByCode { get; } = new();
    public ConcurrentDictionary<string, Challenge> Challenges { get; } = new();
    public ConcurrentDictionary<string, string> ChallengeIdByToken { get; } = new();
    public ConcurrentDictionary<string, Balance> Balances { get; } = new();
    public ConcurrentQueue<LedgerEntry> Ledger { get; } = new();
    public ConcurrentDictionary<string, LedgerEntry> LedgerByIdempotencyKey { get; } = new();
    public ConcurrentDictionary<string, CreditHold> Holds { get; } = new();
    public ConcurrentDictionary<string, CatalogItem> Catalog { get; } = new();
    public ConcurrentDictionary<string, InventoryItem> Inventory { get; } = new();
    public ConcurrentDictionary<string, PaymentOrder> Orders { get; } = new();
    public ConcurrentDictionary<string, string> OrderIdByCheckoutId { get; } = new();
    public ConcurrentDictionary<string, ProcessedWebhook> ProcessedWebhooks { get; } = new();
    public ConcurrentDictionary<string, object> PlayerLocks { get; } = new();

    public object LockFor(string playerId) => PlayerLocks.GetOrAdd(playerId, _ => new object());

    public static string InventoryKey(string playerId, string itemId) => $"{playerId}:{itemId}";
}
