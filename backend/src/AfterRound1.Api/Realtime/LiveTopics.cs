using System.Collections.Concurrent;

namespace AfterRound1.Api.Realtime;

/// <summary>
/// Live topics on the lobby hub. Broadcasts that used to go to every connected player (presence, the live leaderboards, the clan board)
/// now go only to the connections watching that topic: a page joins its topic when it mounts (<c>LobbyHub.Watch</c>) and leaves when it
/// unmounts (<c>LobbyHub.Unwatch</c>). Each topic is a SignalR group; this registry also counts the watchers so a publisher can skip the
/// work entirely when nobody is looking.
/// </summary>
public sealed class LiveTopics
{
    public const string Presence = "presence";
    public const string ClanBoard = "clanboard";

    /// <summary>Batched "these people just came online" popups (Social/ArrivalsService).</summary>
    public const string Arrivals = "arrivals";
    public const string LeaderboardPrefix = "leaderboard:";

    /// <summary>The Lagos Life tournament page: its chat and "the standings changed" (Game/Tournaments.cs). One tournament runs at a time.</summary>
    public const string Tournament = "tournament";

    /// <summary>Every topic a client may watch.</summary>
    public static readonly IReadOnlySet<string> Known = new HashSet<string>(StringComparer.Ordinal)
    {
        Presence,
        ClanBoard,
        Arrivals,
        Tournament,
        LeaderboardPrefix + "weekly",
        LeaderboardPrefix + "season",
        LeaderboardPrefix + "all-time",
    };

    private readonly ConcurrentDictionary<string, ConcurrentDictionary<string, byte>> _byConnection = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, int> _watchers = new(StringComparer.Ordinal);

    /// <param name="sharedAcrossInstances">
    /// With the Redis backplane, watchers may be connected to another API instance this registry cannot see, so publishers must always
    /// publish; on a single instance (the default) the local count is exact.
    /// </param>
    public LiveTopics(bool sharedAcrossInstances = false)
    {
        SharedAcrossInstances = sharedAcrossInstances;
    }

    public bool SharedAcrossInstances { get; }

    public static string Leaderboard(string scope) => LeaderboardPrefix + scope;

    /// <summary>The SignalR group behind a topic.</summary>
    public static string Group(string topic) => "topic:" + topic;

    /// <summary>True when somebody (possibly on another instance, with the backplane) may be watching.</summary>
    public bool HasWatchers(string topic) => SharedAcrossInstances || Watchers(topic) > 0;

    /// <summary>Connections on this instance watching the topic.</summary>
    public int Watchers(string topic) => _watchers.GetValueOrDefault(topic);

    /// <summary>Records that a connection watches a topic. False when it already did.</summary>
    public bool Add(string connectionId, string topic)
    {
        var topics = _byConnection.GetOrAdd(connectionId, _ => new ConcurrentDictionary<string, byte>(StringComparer.Ordinal));
        if (!topics.TryAdd(topic, 0))
        {
            return false;
        }

        _watchers.AddOrUpdate(topic, 1, (_, n) => n + 1);
        return true;
    }

    /// <summary>Records that a connection stopped watching a topic. False when it was not watching it.</summary>
    public bool Remove(string connectionId, string topic)
    {
        if (!_byConnection.TryGetValue(connectionId, out var topics) || !topics.TryRemove(topic, out _))
        {
            return false;
        }

        _watchers.AddOrUpdate(topic, 0, (_, n) => Math.Max(0, n - 1));
        return true;
    }

    /// <summary>A connection closed: SignalR drops its groups; this drops its counts.</summary>
    public void RemoveConnection(string connectionId)
    {
        if (!_byConnection.TryRemove(connectionId, out var topics))
        {
            return;
        }

        foreach (var topic in topics.Keys)
        {
            _watchers.AddOrUpdate(topic, 0, (_, n) => Math.Max(0, n - 1));
        }
    }

    public IReadOnlyDictionary<string, int> Snapshot() => _watchers.Where(kv => kv.Value > 0).ToDictionary(kv => kv.Key, kv => kv.Value);
}
