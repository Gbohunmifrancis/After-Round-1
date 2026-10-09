using System.Collections.Concurrent;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Api.Realtime;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Social;

public sealed record FriendRequestView(string Id, PresenceView Player, DateTimeOffset CreatedAt);

/// <summary>Friends (online first), requests sent to me, requests I sent.</summary>
public sealed record FriendsView(IReadOnlyList<PresenceView> Friends, IReadOnlyList<FriendRequestView> Incoming, IReadOnlyList<FriendRequestView> Outgoing);

/// <summary>A search hit with how it relates to me: "friend", "incoming" (they asked me), "outgoing" (I asked them) or "none".</summary>
public sealed record PlayerSearchHit(PresenceView Player, string Relation, string? RequestId);

/// <summary>
/// Friends: search players by name or @username, send a request, the other player accepts or declines. Friends see each other online
/// and get a "<i>name</i> is online" popup (<see cref="FriendOnlineEvent"/>) when one of them opens the game. Accounts only (guests are
/// asked to sign up). Rows live in PostgreSQL (<c>friendships</c>); each player's friend list is cached in memory once read.
/// </summary>
public sealed class FriendService
{
    public const string FriendOnlineEvent = "FriendOnline";
    public const string FriendRequestEvent = "FriendRequest";
    public const string FriendAcceptedEvent = "FriendAccepted";
    public const int MaxFriends = 300;
    public const int MaxPendingOutgoing = 50;
    // A flaky connection that drops and comes back right away is not "coming online" again; anything longer is.
    private static readonly TimeSpan OnlinePopupQuiet = TimeSpan.FromMinutes(2);

    private readonly Db _db;
    private readonly InMemoryStore _store;
    private readonly PresenceService _presence;
    private readonly IGameEventPublisher _publisher;
    private readonly ISystemClock _clock;
    private readonly ILogger<FriendService> _log;
    private readonly PushService? _push;
    private readonly ConcurrentDictionary<string, HashSet<string>> _friendsOf = new();
    private readonly ConcurrentDictionary<string, DateTimeOffset> _lastAnnounced = new();

    public FriendService(Db db, InMemoryStore store, PresenceService presence, IGameEventPublisher publisher, ISystemClock clock, ILogger<FriendService> log, PushService? push = null)
    {
        _push = push;
        _db = db;
        _store = store;
        _presence = presence;
        _publisher = publisher;
        _clock = clock;
        _log = log;
        presence.CameOnline += OnCameOnline;
    }

    /// <summary>Accepted friends of a player (cached).</summary>
    public IReadOnlySet<string> FriendIds(string playerId) => _friendsOf.GetOrAdd(playerId, id =>
        _db.Read(ctx => ctx.Friendships.AsNoTracking()
            .Where(f => f.Status == "accepted" && (f.RequesterId == id || f.AddresseeId == id))
            .Select(f => f.RequesterId == id ? f.AddresseeId : f.RequesterId)
            .ToHashSet()));

    private void Invalidate(params string[] ids)
    {
        foreach (var id in ids)
        {
            _friendsOf.TryRemove(id, out _);
        }
    }

    private Player Person(string id) =>
        _store.Players.TryGetValue(id, out var p) && !p.IsBot ? p : throw ApiException.NotFound("Player");

    public FriendsView Overview(string me)
    {
        var rows = _db.Read(ctx => ctx.Friendships.AsNoTracking().Where(f => f.RequesterId == me || f.AddresseeId == me).ToList());
        var friends = rows.Where(f => f.Status == "accepted")
            .Select(f => f.RequesterId == me ? f.AddresseeId : f.RequesterId)
            .Select(id => _store.Players.TryGetValue(id, out var p) ? _presence.View(p) : null)
            .OfType<PresenceView>()
            .OrderBy(v => v.Status == "Offline" ? 1 : 0).ThenByDescending(v => v.LastSeenAt)
            .ToList();
        FriendRequestView? Req(Friendship f, string other) =>
            _store.Players.TryGetValue(other, out var p) ? new FriendRequestView(f.Id, _presence.View(p), f.CreatedAt) : null;
        var incoming = rows.Where(f => f.Status == "pending" && f.AddresseeId == me).OrderByDescending(f => f.CreatedAt)
            .Select(f => Req(f, f.RequesterId)).OfType<FriendRequestView>().ToList();
        var outgoing = rows.Where(f => f.Status == "pending" && f.RequesterId == me).OrderByDescending(f => f.CreatedAt)
            .Select(f => Req(f, f.AddresseeId)).OfType<FriendRequestView>().ToList();
        return new FriendsView(friends, incoming, outgoing);
    }

    /// <summary>Players (people with accounts, never bots or guests) whose name or @username contains the query.</summary>
    public IReadOnlyList<PlayerSearchHit> Search(string me, string? query, int take = 20)
    {
        var q = (query ?? "").Trim().TrimStart('@');
        if (q.Length < 2)
        {
            return [];
        }

        var rows = _db.Read(ctx => ctx.Friendships.AsNoTracking().Where(f => f.RequesterId == me || f.AddresseeId == me).ToList());
        var relation = rows.ToDictionary(
            f => f.RequesterId == me ? f.AddresseeId : f.RequesterId,
            f => (Relation: f.Status == "accepted" ? "friend" : f.RequesterId == me ? "outgoing" : "incoming", f.Id));
        return _store.Players.Values
            .Where(p => p.Id != me && !p.IsBot && !p.IsGuest && p.SuspendedAt is null)
            .Where(p => (p.Username?.Contains(q, StringComparison.OrdinalIgnoreCase) ?? false) || p.DisplayName.Contains(q, StringComparison.OrdinalIgnoreCase))
            // Exact @username first, then usernames that start with the query, then the rest by recent activity.
            .OrderBy(p => string.Equals(p.Username, q, StringComparison.OrdinalIgnoreCase) ? 0 : (p.Username?.StartsWith(q, StringComparison.OrdinalIgnoreCase) ?? false) ? 1 : 2)
            .ThenByDescending(p => p.LastSeenAt)
            .Take(Math.Clamp(take, 1, 30))
            .Select(p => relation.TryGetValue(p.Id, out var r) ? new PlayerSearchHit(_presence.View(p), r.Relation, r.Id) : new PlayerSearchHit(_presence.View(p), "none", null))
            .ToList();
    }

    public async Task<FriendsView> RequestAsync(Player me, string targetId)
    {
        me.RequireAccount("add friends");
        var target = Person(targetId);
        if (target.Id == me.Id)
        {
            throw new ApiException("INVALID_TARGET", "You can't add yourself.");
        }

        if (target.IsGuest)
        {
            throw new ApiException("GUEST_TARGET", $"{target.DisplayName} is playing as a guest. Ask them to sign up first.", 409);
        }

        var now = _clock.UtcNow;
        var notify = (string?)null;
        _db.Tx(ctx =>
        {
            var existing = ctx.Friendships.AsTracking().FirstOrDefault(f => (f.RequesterId == me.Id && f.AddresseeId == target.Id) || (f.RequesterId == target.Id && f.AddresseeId == me.Id));
            if (existing is { Status: "accepted" })
            {
                return;
            }

            if (existing is not null && existing.RequesterId == target.Id)
            {
                // They already asked me: adding them back accepts.
                existing.Status = "accepted";
                existing.RespondedAt = now;
                notify = FriendAcceptedEvent;
                return;
            }

            if (existing is not null)
            {
                return; // already requested
            }

            if (FriendIds(me.Id).Count >= MaxFriends)
            {
                throw new ApiException("TOO_MANY_FRIENDS", $"You can have up to {MaxFriends} friends.", 409);
            }

            if (ctx.Friendships.Count(f => f.RequesterId == me.Id && f.Status == "pending") >= MaxPendingOutgoing)
            {
                throw new ApiException("TOO_MANY_REQUESTS", "You have too many requests waiting. Wait for some answers first.", 409);
            }

            ctx.Friendships.Add(new Friendship { Id = Ids.New("fr"), RequesterId = me.Id, AddresseeId = target.Id, Status = "pending", CreatedAt = now });
            notify = FriendRequestEvent;
        });

        Invalidate(me.Id, target.Id);
        if (notify is not null)
        {
            await _publisher.PublishToPlayerAsync(target.Id, notify, new { playerId = me.Id, displayName = me.DisplayName, username = me.Username, avatarId = me.AvatarId });
        }

        return Overview(me.Id);
    }

    public async Task<FriendsView> RespondAsync(Player me, string requestId, bool accept)
    {
        var now = _clock.UtcNow;
        var row = _db.Tx(ctx =>
        {
            var f = ctx.Friendships.AsTracking().FirstOrDefault(x => x.Id == requestId && x.AddresseeId == me.Id && x.Status == "pending")
                    ?? throw ApiException.NotFound("Friend request");
            if (accept)
            {
                f.Status = "accepted";
                f.RespondedAt = now;
            }
            else
            {
                ctx.Friendships.Remove(f);
            }

            return f;
        });

        Invalidate(row.RequesterId, row.AddresseeId);
        if (accept)
        {
            await _publisher.PublishToPlayerAsync(row.RequesterId, FriendAcceptedEvent, new { playerId = me.Id, displayName = me.DisplayName, username = me.Username, avatarId = me.AvatarId });
        }

        return Overview(me.Id);
    }

    /// <summary>Removes a friend, or cancels a request I sent.</summary>
    public FriendsView Remove(Player me, string otherId)
    {
        _db.Tx(ctx => ctx.Friendships
            .Where(f => (f.RequesterId == me.Id && f.AddresseeId == otherId) || (f.RequesterId == otherId && f.AddresseeId == me.Id && f.Status == "accepted"))
            .ExecuteDelete());
        Invalidate(me.Id, otherId);
        return Overview(me.Id);
    }

    /// <summary>A player opened the game (first lobby connection): tell their online friends, at most once per quiet period.</summary>
    private void OnCameOnline(string playerId)
    {
        if (!_store.Players.TryGetValue(playerId, out var p) || p.IsBot || p.IsGuest)
        {
            return;
        }

        var now = _clock.UtcNow;
        if (_lastAnnounced.TryGetValue(playerId, out var last) && now - last < OnlinePopupQuiet)
        {
            return;
        }

        _lastAnnounced[playerId] = now;
        _ = Task.Run(async () =>
        {
            try
            {
                var connected = _presence.ConnectedIds.ToHashSet();
                var payload = new { playerId = p.Id, displayName = p.DisplayName, username = p.Username, avatarId = p.AvatarId };
                var friends = FriendIds(playerId);
                foreach (var friend in friends.Where(connected.Contains))
                {
                    await _publisher.PublishToPlayerAsync(friend, FriendOnlineEvent, payload);
                }

                // Friends who are away get a (rare) push instead.
                _push?.FriendOnline(p, friends.Where(f => !connected.Contains(f)).ToList());
            }
            catch (Exception ex)
            {
                _log.LogWarning(ex, "Could not announce {PlayerId} to their friends", playerId);
            }
        });
    }
}
