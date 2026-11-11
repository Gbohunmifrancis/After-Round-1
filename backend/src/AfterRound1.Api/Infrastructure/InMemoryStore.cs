using System.Collections.Concurrent;
using AfterRound1.Api.Domain;

namespace AfterRound1.Api.Infrastructure;

/// <summary>
/// In-process state. Two kinds live here:
/// <list type="bullet">
/// <item><b>Caches of durable data</b> (players, balances, catalog, inventory, orders, reserved usernames and the indexes derived from
/// them). PostgreSQL is the system of record: these are loaded from it at startup (Persistence/DataBootstrapper.cs) and only change after
/// the row has been written in an open transaction (Persistence/Db.cs restores them if it rolls back).</item>
/// <item><b>Ephemeral state</b> that is deliberately not persisted: lobby rooms and challenges (live match state, the matchmaking queue
/// and presence live in their services). A restart clears them; players simply create a new room or challenge.</item>
/// </list>
/// The ledger, credit holds, processed webhooks, uploaded-asset records, refresh tokens, match history and the admin audit log are read
/// from the database directly and have no cache.
/// </summary>
public sealed class InMemoryStore
{
    // ---- caches of durable data ---------------------------------------------------------------------------------
    public ConcurrentDictionary<string, Player> Players { get; } = new();
    public ConcurrentDictionary<string, string> PlayerIdByUsername { get; } = new(StringComparer.OrdinalIgnoreCase);
    /// <summary>Look-alike guard: usernames normalized by UsernamePolicy.Normalize ("j0hn" and "john" share one entry).</summary>
    public ConcurrentDictionary<string, string> PlayerIdByUsernameSkeleton { get; } = new();
    /// <summary>Keyed by the trimmed, lower-case email.</summary>
    public ConcurrentDictionary<string, string> PlayerIdByEmail { get; } = new(StringComparer.Ordinal);
    /// <summary>Lagos Life players ("test:t_…" / "live:p_…"): every frame load and webhook looks one up, so never by scanning.</summary>
    public ConcurrentDictionary<string, string> PlayerIdByVatarId { get; } = new(StringComparer.Ordinal);
    /// <summary>Google account id ("sub") of players who sign in with Google.</summary>
    public ConcurrentDictionary<string, string> PlayerIdByGoogleSub { get; } = new(StringComparer.Ordinal);
    public ConcurrentDictionary<string, string> PlayerIdByPlaygamaId { get; } = new(StringComparer.Ordinal);
    /// <summary>Snapshots: an entry is replaced, never mutated, so readers need no lock.</summary>
    public ConcurrentDictionary<string, Balance> Balances { get; } = new();
    public ConcurrentDictionary<string, CatalogItem> Catalog { get; } = new();
    public ConcurrentDictionary<string, InventoryItem> Inventory { get; } = new();
    public ConcurrentDictionary<string, PaymentOrder> Orders { get; } = new();
    public ConcurrentDictionary<string, string> OrderIdByCheckoutId { get; } = new();
    /// <summary>Keyed by the normalized name (see UsernamePolicy.Normalize).</summary>
    public ConcurrentDictionary<string, ReservedUsername> ReservedUsernames { get; } = new();
    /// <summary>Bot player id per character id, so each character exists once on the leaderboard.</summary>
    public ConcurrentDictionary<string, string> BotIdByCharacter { get; } = new();

    // ---- ephemeral (in memory only) -----------------------------------------------------------------------------
    public ConcurrentDictionary<string, Room> Rooms { get; } = new();
    public ConcurrentDictionary<string, string> RoomIdByCode { get; } = new();
    public ConcurrentDictionary<string, Challenge> Challenges { get; } = new();
    public ConcurrentDictionary<string, string> ChallengeIdByToken { get; } = new();

    public ConcurrentDictionary<string, object> PlayerLocks { get; } = new();

    public object LockFor(string playerId) => PlayerLocks.GetOrAdd(playerId, _ => new object());

    /// <summary>The cached player behind an index entry (null when there is none, or it no longer matches).</summary>
    public Player? PlayerByVatarId(string key) =>
        PlayerIdByVatarId.TryGetValue(key, out var id) && Players.TryGetValue(id, out var p) && p.VatarId == key ? p : null;

    public Player? PlayerByPlaygamaId(string key) =>
        PlayerIdByPlaygamaId.TryGetValue(key, out var id) && Players.TryGetValue(id, out var p) && p.PlaygamaId == key ? p : null;

    public Player? PlayerByGoogleSub(string sub) =>
        PlayerIdByGoogleSub.TryGetValue(sub, out var id) && Players.TryGetValue(id, out var p) && p.GoogleSub == sub ? p : null;

    public static string InventoryKey(string playerId, string itemId) => $"{playerId}:{itemId}";

    /// <summary>Adds or refreshes a player in the cache and its username/email indexes.</summary>
    public void IndexPlayer(Player p)
    {
        Players[p.Id] = p;
        if (p.Username is { } u)
        {
            PlayerIdByUsername[u] = p.Id;
        }

        if (p.UsernameSkeleton is { } s)
        {
            PlayerIdByUsernameSkeleton[s] = p.Id;
        }

        if (p.EmailNormalized is { } e)
        {
            PlayerIdByEmail[e] = p.Id;
        }

        if (p.VatarId is { } v && !p.IsBot)
        {
            PlayerIdByVatarId[v] = p.Id;
        }

        if (p.GoogleSub is { } g && !p.IsBot)
        {
            PlayerIdByGoogleSub[g] = p.Id;
        }

        if (p.PlaygamaId is { } pg && !p.IsBot)
        {
            PlayerIdByPlaygamaId[pg] = p.Id;
        }

        if (p.IsBot && p.CharacterId is { } c)
        {
            BotIdByCharacter[c] = p.Id;
        }
    }
}
