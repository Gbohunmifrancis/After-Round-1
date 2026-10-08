using System.Collections.Concurrent;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Realtime;

namespace AfterRound1.Api.Social;

public sealed record ArrivalView(string PlayerId, string DisplayName, string? Username, string AvatarId);

/// <summary>Who came online in the last few seconds (the first <see cref="ArrivalsService.MaxNames"/>, and how many more).</summary>
public sealed record ArrivalsBatch(IReadOnlyList<ArrivalView> Players, int More);

/// <summary>
/// "<i>Name</i> is online" for everybody, not only friends: every account that opens the game is queued, and every few seconds one
/// batch goes to the <c>arrivals</c> topic (the app watches it on every page unless the player muted the popups). Batching keeps the cost
/// at one broadcast per interval however many people arrive; a reconnect within the quiet period is not a new arrival. Guests and
/// computer players are never announced.
/// </summary>
public sealed class ArrivalsService : IDisposable
{
    public const string Event = "PlayersOnline";
    public const int MaxNames = 4;
    private static readonly TimeSpan Interval = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan Quiet = TimeSpan.FromMinutes(10);

    private readonly InMemoryStore _store;
    private readonly IGameEventPublisher _publisher;
    private readonly LiveTopics _topics;
    private readonly ISystemClock _clock;
    private readonly ILogger<ArrivalsService> _log;
    private readonly ConcurrentQueue<string> _pending = new();
    private readonly ConcurrentDictionary<string, DateTimeOffset> _lastAnnounced = new();
    private readonly Timer _timer;

    public ArrivalsService(InMemoryStore store, PresenceService presence, IGameEventPublisher publisher, LiveTopics topics, ISystemClock clock, ILogger<ArrivalsService> log)
    {
        _store = store;
        _publisher = publisher;
        _topics = topics;
        _clock = clock;
        _log = log;
        presence.CameOnline += OnCameOnline;
        _timer = new Timer(_ => _ = FlushAsync(), null, Interval, Interval);
    }

    private void OnCameOnline(string playerId)
    {
        if (!_store.Players.TryGetValue(playerId, out var p) || p.IsBot || p.IsGuest)
        {
            return;
        }

        var now = _clock.UtcNow;
        if (_lastAnnounced.TryGetValue(playerId, out var last) && now - last < Quiet)
        {
            return;
        }

        _lastAnnounced[playerId] = now;
        _pending.Enqueue(playerId);
    }

    /// <summary>Sends what arrived since the last flush (nothing when nobody arrived or nobody is watching). Public for tests.</summary>
    public async Task<ArrivalsBatch?> FlushAsync()
    {
        var ids = new List<string>();
        while (_pending.TryDequeue(out var id))
        {
            if (!ids.Contains(id))
            {
                ids.Add(id);
            }
        }

        if (ids.Count == 0 || !_topics.HasWatchers(LiveTopics.Arrivals))
        {
            return null;
        }

        var people = ids.Select(id => _store.Players.GetValueOrDefault(id)).OfType<Domain.Player>().ToList();
        var batch = new ArrivalsBatch(people.Take(MaxNames).Select(p => new ArrivalView(p.Id, p.DisplayName, p.Username, p.AvatarId)).ToList(), Math.Max(0, people.Count - MaxNames));
        try
        {
            await _publisher.PublishToTopicAsync(LiveTopics.Arrivals, Event, batch);
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "Could not announce {Count} arrivals", people.Count);
        }

        return batch;
    }

    public void Dispose() => _timer.Dispose();
}
