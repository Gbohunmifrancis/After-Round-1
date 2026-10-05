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
    /// <summary>Look-alike guard: usernames normalized by UsernamePolicy.Normalize ("j0hn" and "john" share one entry).</summary>
    public ConcurrentDictionary<string, string> PlayerIdByUsernameSkeleton { get; } = new();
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
    public ConcurrentDictionary<string, UploadedAsset> Assets { get; } = new();
    /// <summary>Keyed by the normalized name (see UsernamePolicy.Normalize).</summary>
    public ConcurrentDictionary<string, ReservedUsername> ReservedUsernames { get; } = new();
    /// <summary>Bot player id per character id, so each character exists once on the leaderboard.</summary>
    public ConcurrentDictionary<string, string> BotIdByCharacter { get; } = new();
    public ConcurrentQueue<AdminAuditEntry> AdminAudit { get; } = new();

    public object LockFor(string playerId) => PlayerLocks.GetOrAdd(playerId, _ => new object());

    public static string InventoryKey(string playerId, string itemId) => $"{playerId}:{itemId}";
}
