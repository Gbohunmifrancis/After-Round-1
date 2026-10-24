using System.Collections.Concurrent;
using System.Diagnostics;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Realtime;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Game;

public enum PresenceStatus
{
    Offline,
    Online,
    InMatch,
    Spectating,
}

/// <param name="PlayingWith">In a match: the others at that table (bots included), so a list can show one row per game.</param>
public sealed record PresenceView(string PlayerId, string DisplayName, string? Username, string AvatarId, bool IsBot, string Status, string? MatchId, DateTimeOffset LastSeenAt,
    int Level, int Wins, int Losses, int MatchesPlayed, string? CharacterId, string? BotDifficulty, IReadOnlyList<PlayingWithView>? PlayingWith = null);

public sealed record PlayingWithView(string PlayerId, string DisplayName, string AvatarId, bool IsBot);

public sealed record PlayerDirectoryView(IReadOnlyList<PresenceView> Players, int Total, int Online);

/// <summary>One row of the admin Players tab: the cached player and their presence view.</summary>
public sealed record AdminPresenceRow(Player Player, PresenceView View);

/// <summary>A page of the admin Players tab. <paramref name="ByStatus"/>: people (no bots) per status. <paramref name="AsOf"/>: when the presence snapshot was taken.</summary>
/// <summary><paramref name="ByStatus"/> and <paramref name="Online"/> count signed-up people only; <paramref name="Guests"/> is how many guests there are.</summary>
public sealed record AdminDirectoryView(IReadOnlyList<AdminPresenceRow> Rows, int Total, int Online, IReadOnlyDictionary<string, int> ByStatus, DateTimeOffset AsOf, int Guests);

/// <summary>Lobby topic "presence": the players whose status changed since the last batch (most recent first) and everyone online now.</summary>
public sealed record PresenceBatch(IReadOnlyList<PresenceView> Players, int Online);

/// <summary>
/// Who is around. Every connected lobby-hub connection counts; a player is Online while connected (or seen in the last 90 s), InMatch while
/// seated in a live match, Spectating once they have escaped an elimination table. Bots are always available.
///
/// <para><b>Scale.</b> A change (connect, disconnect, match end) only marks the player as changed; <see cref="PresenceBroadcaster"/> sends
/// the changes as one "PresenceBatch" per second to the connections watching the "presence" topic (the home "who's around" panel and the
/// players page), never to everyone. The directory is served from a snapshot of every player rebuilt at most every
/// <c>Presence:DirectoryCacheMs</c>, and match status comes from the orchestrator's per-player index, so a directory request costs one pass
/// over a cached list instead of (players x matches) work.</para>
/// </summary>
public sealed class PresenceService
{
    private readonly ConcurrentDictionary<string, int> _connections = new();
    private readonly ConcurrentDictionary<string, long> _changed = new();
    private readonly InMemoryStore _store;
    private readonly ISystemClock _clock;
    private readonly MatchOrchestrator _matches;
    private readonly EconomyService _economy;
    private readonly AfterRound1.Api.Persistence.PlayerRepository _players;
    private readonly PresenceOptions _options;
    private readonly AfterRound1.Api.Analytics.ActivityTracker? _activity;
    private readonly object _snapshotGate = new();
    private Snapshot? _snapshot;

    public PresenceService(InMemoryStore store, ISystemClock clock, MatchOrchestrator matches, EconomyService economy,
        AfterRound1.Api.Persistence.PlayerRepository players, IOptions<PresenceOptions> options, AfterRound1.Api.Analytics.ActivityTracker? activity = null)
    {
        _activity = activity;
        _players = players;
        _store = store;
        _clock = clock;
        _matches = matches;
        _economy = economy;
        _options = options.Value;
    }

    /// <summary>Whether the player has the game open right now (at least one lobby connection).</summary>
    public bool IsConnected(string playerId) => _connections.ContainsKey(playerId);

    /// <summary>Players with at least one lobby connection.</summary>
    public int ConnectedPlayers => _connections.Count;

    /// <summary>The players with at least one lobby connection right now (analytics samples them once a minute).</summary>
    public IEnumerable<string> ConnectedIds => _connections.Keys;

    /// <summary>Raised with the player id when a player opens their first lobby connection (FriendService tells their friends).</summary>
    public event Action<string>? CameOnline;

    public void Connected(string playerId)
    {
        var n = _connections.AddOrUpdate(playerId, 1, (_, c) => c + 1);
        Touch(playerId);
        if (n == 1)
        {
            Changed(playerId);
            CameOnline?.Invoke(playerId);
            // Analytics: the first connection (any tab or device) opens, or continues, the player's session.
            if (_activity is not null && _store.Players.TryGetValue(playerId, out var p))
            {
                _activity.SessionStarted(p);
            }
        }
    }

    public void Disconnected(string playerId)
    {
        var n = _connections.AddOrUpdate(playerId, 0, (_, c) => Math.Max(0, c - 1));
        if (n == 0)
        {
            _connections.TryRemove(new KeyValuePair<string, int>(playerId, 0));
            Changed(playerId);
            _activity?.SessionEnded(playerId);
        }
    }

    /// <summary>Marks a player's presence as changed; it goes out in the next batch (if anyone is watching).</summary>
    public void Changed(string playerId) => _changed[playerId] = Stopwatch.GetTimestamp();

    public void Touch(string playerId)
    {
        if (_store.Players.TryGetValue(playerId, out var p))
        {
            _players.Touch(p);
        }
    }

    private bool IsStoryBot(Player p) => p.IsBot && p.CharacterId is { } c && _store.Catalog.TryGetValue(c, out var item) && item.StoryOnly;

    public (PresenceStatus Status, string? MatchId) StatusOf(Player p)
    {
        if (!p.IsBot && _matches.ActiveMatchFor(p.Id) is { } match && match.FindPlayer(p.Id) is { } seat)
        {
            return (seat.Escaped ? PresenceStatus.Spectating : PresenceStatus.InMatch, match.MatchId);
        }

        if (p.IsBot || _connections.ContainsKey(p.Id) || (_clock.UtcNow - p.LastSeenAt).TotalSeconds < 90)
        {
            return (PresenceStatus.Online, null);
        }

        return (PresenceStatus.Offline, null);
    }

    public PresenceView View(Player p)
    {
        var (status, matchId) = StatusOf(p);
        return View(p, status, matchId);
    }

    private PresenceView View(Player p, PresenceStatus status, string? matchId)
    {
        var level = Progression.For(_economy.GetBalance(p.Id).RoundPoints).Level;
        // A match's seats are fixed when it is created, so reading them outside its lock is safe.
        var with = matchId is not null && _matches.Find(matchId) is { } m
            ? m.Players.Where(x => x.PlayerId != p.Id && !x.Abandoned && !x.SatOut).Select(x => new PlayingWithView(x.PlayerId, x.DisplayName, x.AvatarId, x.IsBot)).ToList()
            : null;
        return new PresenceView(p.Id, p.DisplayName, p.Username, p.AvatarId, p.IsBot, status.ToString(), matchId, p.LastSeenAt, level, p.Wins, p.Losses, p.MatchesPlayed,
            p.CharacterId ?? p.EquippedCharacter, p.BotDifficulty?.ToString(), with);
    }

    /// <summary>
    /// Everyone (people and bots), online first, then by most recently seen. Filter by status or name. Story bots (gods and heralds) are
    /// only met in Story Mode, so they are left out unless <paramref name="includeStoryBots"/> (admin).
    /// </summary>
    public PlayerDirectoryView Directory(string? query, string? status, int skip, int take, string? exceptId, bool includeStoryBots = false, bool includeBots = true)
    {
        var entries = includeStoryBots ? Build(includeStoryBots: true).Entries : Current().Entries;
        IEnumerable<Entry> all = entries.Where(e => e.Player.Id != exceptId && (includeBots || !e.Player.IsBot));
        if (!string.IsNullOrWhiteSpace(query))
        {
            var q = query.Trim().TrimStart('@');
            all = all.Where(e => e.Player.DisplayName.Contains(q, StringComparison.OrdinalIgnoreCase) || (e.Player.Username?.Contains(q, StringComparison.OrdinalIgnoreCase) ?? false));
        }

        if (!string.IsNullOrWhiteSpace(status) && !string.Equals(status, "all", StringComparison.OrdinalIgnoreCase))
        {
            all = string.Equals(status, "online", StringComparison.OrdinalIgnoreCase)
                ? all.Where(e => e.Status != PresenceStatus.Offline)
                : all.Where(e => string.Equals(e.Status.ToString(), status, StringComparison.OrdinalIgnoreCase));
        }

        var matching = all.ToList();
        var page = matching.Skip(Math.Max(0, skip)).Take(Math.Clamp(take, 1, 100)).Select(e => View(e.Player, e.Status, e.MatchId)).ToList();
        return new PlayerDirectoryView(page, matching.Count, matching.Count(e => e.Status != PresenceStatus.Offline));
    }

    /// <summary>
    /// The admin Players tab: everyone in the shared snapshot (no extra pass over the players per request), filtered by status and role
    /// and sorted by status or last seen. Each (status, role, sort) list is built once per snapshot and reused by every admin poll until
    /// the snapshot is rebuilt (<c>Presence:DirectoryCacheMs</c>); only a name search walks the list.
    /// </summary>
    /// <remarks>"humans" means signed-up people (players and admins): guests only appear under the "guest" role. <paramref name="keep"/> is an
    /// extra filter on the player (the admin app filter), applied before paging.</remarks>
    public AdminDirectoryView AdminDirectory(string? query, string? status, string? role, string? sort, int skip, int take, Func<Player, bool>? keep = null)
    {
        var snap = Current();
        var st = string.IsNullOrWhiteSpace(status) ? "all" : status.Trim().ToLowerInvariant();
        var rl = string.IsNullOrWhiteSpace(role) ? "all" : role.Trim().ToLowerInvariant();
        var so = string.IsNullOrWhiteSpace(sort) ? "status" : sort.Trim().ToLowerInvariant();
        var list = snap.Views.GetOrAdd($"{st}|{rl}|{so}", _ =>
        {
            IEnumerable<Entry> e = snap.Entries;
            e = rl switch
            {
                "all" => e,
                "humans" => e.Where(x => !x.Player.IsBot && !x.Player.IsGuest),
                "bot" or "bots" => e.Where(x => x.Player.IsBot),
                _ => e.Where(x => !x.Player.IsBot && string.Equals(Roles.Of(x.Player), rl, StringComparison.Ordinal)),
            };
            e = st switch
            {
                "all" => e,
                "online" => e.Where(x => x.Status != PresenceStatus.Offline),
                _ => e.Where(x => string.Equals(x.Status.ToString(), st, StringComparison.OrdinalIgnoreCase)),
            };
            return (so switch
            {
                "lastseen" or "last_seen" => e.OrderByDescending(x => x.SeenAt),
                "lastseenasc" or "last_seen_asc" => e.OrderBy(x => x.SeenAt),
                "name" => e.OrderBy(x => x.Player.DisplayName, StringComparer.OrdinalIgnoreCase),
                _ => e, // the snapshot's order: online first, people before bots, most recently seen first
            }).ToList();
        });
        var counts = snap.Counts ??= snap.Entries.Where(x => !x.Player.IsBot && !x.Player.IsGuest).GroupBy(x => x.Status.ToString()).ToDictionary(g => g.Key, g => g.Count());
        var guests = snap.Guests ??= snap.Entries.Count(x => !x.Player.IsBot && x.Player.IsGuest);
        IReadOnlyList<Entry> matching = list;
        if (keep is not null)
        {
            matching = matching.Where(x => keep(x.Player)).ToList();
        }

        if (!string.IsNullOrWhiteSpace(query))
        {
            var q = query.Trim().TrimStart('@');
            matching = matching.Where(x => x.Player.DisplayName.Contains(q, StringComparison.OrdinalIgnoreCase) || (x.Player.Username?.Contains(q, StringComparison.OrdinalIgnoreCase) ?? false)
                || x.Player.Id.Equals(q, StringComparison.Ordinal) || (x.Player.Email?.Contains(q, StringComparison.OrdinalIgnoreCase) ?? false)).ToList();
        }

        var page = matching.Skip(Math.Max(0, skip)).Take(Math.Clamp(take, 1, 200)).Select(x => new AdminPresenceRow(x.Player, View(x.Player, x.Status, x.MatchId))).ToList();
        var online = counts.Where(c => c.Key != nameof(PresenceStatus.Offline)).Sum(c => c.Value);
        return new AdminDirectoryView(page, matching.Count, online, counts, DateTimeOffset.UtcNow - Stopwatch.GetElapsedTime(snap.BuiltAt), guests);
    }

    /// <summary>People online right now (bots are never counted).</summary>
    public int OnlineCount() => Current().Online;

    /// <summary>Builds the views for a batch: the given people (bots are never sent as online users).</summary>
    internal IReadOnlyList<PresenceView> Views(IEnumerable<string> playerIds) =>
        playerIds.Select(id => _store.Players.GetValueOrDefault(id)).OfType<Player>().Where(p => !p.IsBot).Select(View).ToList();

    /// <summary>Takes the changes since the last call, most recent first, at most <paramref name="max"/> (older ones are superseded anyway).</summary>
    internal IReadOnlyList<string> TakeChanges(int max)
    {
        if (_changed.IsEmpty)
        {
            return Array.Empty<string>();
        }

        var taken = new List<KeyValuePair<string, long>>();
        foreach (var kv in _changed)
        {
            if (_changed.TryRemove(kv))
            {
                taken.Add(kv);
            }
        }

        return taken.OrderByDescending(kv => kv.Value).Take(Math.Max(0, max)).Select(kv => kv.Key).ToList();
    }

    internal void DiscardChanges() => _changed.Clear();

    private Snapshot Current()
    {
        var ttl = TimeSpan.FromMilliseconds(Math.Max(0, _options.DirectoryCacheMs));
        var snap = Volatile.Read(ref _snapshot);
        if (snap is not null && Stopwatch.GetElapsedTime(snap.BuiltAt) < ttl)
        {
            return snap;
        }

        // One rebuild at a time; concurrent callers use the previous snapshot meanwhile (or wait for the first one).
        if (snap is not null && !Monitor.TryEnter(_snapshotGate))
        {
            return snap;
        }

        if (snap is null)
        {
            Monitor.Enter(_snapshotGate);
        }

        try
        {
            snap = Volatile.Read(ref _snapshot);
            if (snap is not null && Stopwatch.GetElapsedTime(snap.BuiltAt) < ttl)
            {
                return snap;
            }

            snap = Build(includeStoryBots: false);
            Volatile.Write(ref _snapshot, snap);
            return snap;
        }
        finally
        {
            Monitor.Exit(_snapshotGate);
        }
    }

    private Snapshot Build(bool includeStoryBots)
    {
        var entries = new List<Entry>(_store.Players.Count);
        foreach (var p in _store.Players.Values)
        {
            if (!includeStoryBots && IsStoryBot(p))
            {
                continue;
            }

            // Suspended players are hidden from the public directory while suspended (the admin view still lists them).
            if (!includeStoryBots && p.IsSuspendedAt(_clock.UtcNow))
            {
                continue;
            }

            var (status, matchId) = StatusOf(p);
            entries.Add(new Entry(p, status, matchId, p.LastSeenAt));
        }

        entries.Sort(static (a, b) =>
        {
            var c = (a.Status == PresenceStatus.Offline ? 1 : 0).CompareTo(b.Status == PresenceStatus.Offline ? 1 : 0);
            if (c != 0)
            {
                return c;
            }

            c = (a.Player.IsBot ? 1 : 0).CompareTo(b.Player.IsBot ? 1 : 0);
            return c != 0 ? c : b.SeenAt.CompareTo(a.SeenAt);
        });
        // "Online" counts people only: computer players are always available and never shown as online users.
        return new Snapshot(Stopwatch.GetTimestamp(), entries, entries.Count(e => !e.Player.IsBot && e.Status != PresenceStatus.Offline));
    }

    private readonly record struct Entry(Player Player, PresenceStatus Status, string? MatchId, DateTimeOffset SeenAt);

    private sealed record Snapshot(long BuiltAt, IReadOnlyList<Entry> Entries, int Online)
    {
        /// <summary>Admin lists derived from this snapshot, keyed by (status, role, sort); built on first use.</summary>
        public ConcurrentDictionary<string, List<Entry>> Views { get; } = new();

        /// <summary>Signed-up people per status (bots and guests left out), for the admin filter chips.</summary>
        public Dictionary<string, int>? Counts { get; set; }

        /// <summary>How many guests (no account yet) there are.</summary>
        public int? Guests { get; set; }
    }
}

/// <summary>
/// Sends presence changes to the "presence" topic: at most one "PresenceBatch" per <c>Presence:BroadcastIntervalMs</c>, with the most
/// recently changed players (up to <c>Presence:MaxBatchRows</c>) and the online count, and only when something changed. With nobody
/// watching, changes are discarded without building anything.
/// </summary>
public sealed class PresenceBroadcaster : BackgroundService
{
    private readonly PresenceService _presence;
    private readonly IGameEventPublisher _publisher;
    private readonly LiveTopics _topics;
    private readonly PresenceOptions _options;
    private readonly ILogger<PresenceBroadcaster> _log;
    private int _lastOnline = -1;

    public PresenceBroadcaster(PresenceService presence, IGameEventPublisher publisher, LiveTopics topics, IOptions<PresenceOptions> options, ILogger<PresenceBroadcaster> log)
    {
        _presence = presence;
        _publisher = publisher;
        _topics = topics;
        _options = options.Value;
        _log = log;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(Math.Max(100, _options.BroadcastIntervalMs)));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await FlushAsync();
            }
            catch (Exception ex)
            {
                _log.LogWarning(ex, "Presence broadcast failed");
            }
        }
    }

    /// <summary>One broadcast round (also called by tests).</summary>
    public async Task FlushAsync()
    {
        if (!_topics.HasWatchers(LiveTopics.Presence))
        {
            _presence.DiscardChanges();
            _lastOnline = -1;
            return;
        }

        var changed = _presence.TakeChanges(_options.MaxBatchRows);
        var online = _presence.OnlineCount();
        if (changed.Count == 0 && online == _lastOnline)
        {
            return;
        }

        _lastOnline = online;
        await _publisher.PublishToTopicAsync(LiveTopics.Presence, "PresenceBatch", new PresenceBatch(_presence.Views(changed), online));
    }
}

/// <summary>
/// Pushes a leaderboard scope (weekly, season, all-time: the full LeaderboardView, read from the Redis sorted sets) as "LeaderboardUpdated"
/// to the connections watching "leaderboard:{scope}" (the leaderboard page, on that tab) after matches end, at most every
/// <c>Leaderboard:PushIntervalMs</c>, and only when the board actually changed. Scopes nobody watches cost nothing.
/// </summary>
public sealed class LeaderboardPublisher
{
    private static readonly string[] Scopes = { "weekly", "season", "all-time" };
    private readonly LeaderboardService _leaderboards;
    private readonly IGameEventPublisher _publisher;
    private readonly ISystemClock _clock;
    private readonly LiveTopics _topics;
    private readonly LeaderboardOptions _options;
    private readonly ConcurrentDictionary<string, int> _sent = new();
    private DateTimeOffset _last = DateTimeOffset.MinValue;
    private int _pending;

    public LeaderboardPublisher(LeaderboardService leaderboards, IGameEventPublisher publisher, ISystemClock clock, LiveTopics topics, IOptions<LeaderboardOptions> options)
    {
        _leaderboards = leaderboards;
        _publisher = publisher;
        _clock = clock;
        _topics = topics;
        _options = options.Value;
    }

    public async Task MatchEndedAsync()
    {
        if (Interlocked.Exchange(ref _pending, 1) == 1)
        {
            return;
        }

        var wait = TimeSpan.FromMilliseconds(Math.Max(0, _options.PushIntervalMs)) - (_clock.UtcNow - _last);
        if (wait > TimeSpan.Zero)
        {
            await Task.Delay(wait);
        }

        Interlocked.Exchange(ref _pending, 0);
        _last = _clock.UtcNow;
        foreach (var scope in Scopes)
        {
            var topic = LiveTopics.Leaderboard(scope);
            if (!_topics.HasWatchers(topic))
            {
                // Whoever opens the page next fetches it over REST; push again on the first change after that.
                _sent.TryRemove(scope, out _);
                continue;
            }

            var board = _leaderboards.Get(scope, null, 100);
            var signature = Signature(board);
            if (_sent.TryGetValue(scope, out var last) && last == signature)
            {
                continue;
            }

            _sent[scope] = signature;
            await _publisher.PublishToTopicAsync(topic, "LeaderboardUpdated", board);
        }
    }

    private static int Signature(LeaderboardView board)
    {
        var hash = new HashCode();
        hash.Add(board.Period);
        foreach (var r in board.Rows)
        {
            hash.Add(r.PlayerId);
            hash.Add(r.RoundPoints);
            hash.Add(r.DisplayName);
            hash.Add(r.AvatarId);
            hash.Add(r.Wins);
            hash.Add(r.Losses);
            hash.Add(r.WinStreak);
            hash.Add(r.SlapsLanded);
        }

        return hash.ToHashCode();
    }
}
