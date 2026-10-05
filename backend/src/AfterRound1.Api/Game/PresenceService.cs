using System.Collections.Concurrent;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Realtime;

namespace AfterRound1.Api.Game;

public enum PresenceStatus
{
    Offline,
    Online,
    InMatch,
    Spectating,
}

public sealed record PresenceView(string PlayerId, string DisplayName, string? Username, string AvatarId, bool IsBot, string Status, string? MatchId, DateTimeOffset LastSeenAt,
    int Level, int Wins, int Losses, int MatchesPlayed, string? CharacterId, string? BotDifficulty);

public sealed record PlayerDirectoryView(IReadOnlyList<PresenceView> Players, int Total, int Online);

/// <summary>
/// Who is around. Every connected hub connection counts; a player is Online while connected (or seen in the last
/// 90 s), InMatch while seated in a live match, Spectating once they have escaped an elimination table. Bots are always
/// available. Changes are pushed to everyone on the lobby hub as "PresenceChanged".
/// </summary>
public sealed class PresenceService
{
    private readonly ConcurrentDictionary<string, int> _connections = new();
    private readonly InMemoryStore _store;
    private readonly ISystemClock _clock;
    private readonly MatchOrchestrator _matches;
    private readonly EconomyService _economy;
    private readonly IGameEventPublisher _publisher;
    private readonly AfterRound1.Api.Persistence.PlayerRepository _players;

    public PresenceService(InMemoryStore store, ISystemClock clock, MatchOrchestrator matches, EconomyService economy, IGameEventPublisher publisher,
        AfterRound1.Api.Persistence.PlayerRepository players)
    {
        _players = players;
        _store = store;
        _clock = clock;
        _matches = matches;
        _economy = economy;
        _publisher = publisher;
    }

    public async Task ConnectedAsync(string playerId)
    {
        var n = _connections.AddOrUpdate(playerId, 1, (_, c) => c + 1);
        Touch(playerId);
        if (n == 1)
        {
            await BroadcastAsync(playerId);
        }
    }

    public async Task DisconnectedAsync(string playerId)
    {
        var n = _connections.AddOrUpdate(playerId, 0, (_, c) => Math.Max(0, c - 1));
        if (n == 0)
        {
            _connections.TryRemove(new KeyValuePair<string, int>(playerId, 0));
            await BroadcastAsync(playerId);
        }
    }

    public void Touch(string playerId)
    {
        if (_store.Players.TryGetValue(playerId, out var p))
        {
            _players.Touch(p);
        }
    }

    private bool IsStoryBot(Player p) => p.IsBot && p.CharacterId is { } c && _store.Catalog.TryGetValue(c, out var item) && item.StoryOnly;

    public Task BroadcastAsync(string playerId) =>
        _store.Players.TryGetValue(playerId, out var p) ? _publisher.PublishToAllAsync("PresenceChanged", View(p)) : Task.CompletedTask;

    public (PresenceStatus Status, string? MatchId) StatusOf(Player p)
    {
        var match = _matches.All().FirstOrDefault(m => m.IsActive && m.Players.Any(x => x.PlayerId == p.Id && (x.Active || x.Escaped)));
        if (match is not null && !p.IsBot)
        {
            var seat = match.FindPlayer(p.Id)!;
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
        var level = Progression.For(_economy.GetBalance(p.Id).RoundPoints).Level;
        return new PresenceView(p.Id, p.DisplayName, p.Username, p.AvatarId, p.IsBot, status.ToString(), matchId, p.LastSeenAt, level, p.Wins, p.Losses, p.MatchesPlayed,
            p.CharacterId ?? p.EquippedCharacter, p.BotDifficulty?.ToString());
    }

    /// <summary>
    /// Everyone (people and bots), online first, then by most recently seen. Filter by status or name. Story bots (gods and heralds) are
    /// only met in Story Mode, so they are left out unless <paramref name="includeStoryBots"/> (admin).
    /// </summary>
    public PlayerDirectoryView Directory(string? query, string? status, int skip, int take, string? exceptId, bool includeStoryBots = false)
    {
        var all = _store.Players.Values.Where(p => p.Id != exceptId && (includeStoryBots || !IsStoryBot(p))).Select(View).ToList();
        if (!string.IsNullOrWhiteSpace(query))
        {
            var q = query.Trim().TrimStart('@');
            all = all.Where(v => v.DisplayName.Contains(q, StringComparison.OrdinalIgnoreCase) || (v.Username?.Contains(q, StringComparison.OrdinalIgnoreCase) ?? false)).ToList();
        }

        if (!string.IsNullOrWhiteSpace(status) && !string.Equals(status, "all", StringComparison.OrdinalIgnoreCase))
        {
            all = string.Equals(status, "online", StringComparison.OrdinalIgnoreCase)
                ? all.Where(v => v.Status != nameof(PresenceStatus.Offline)).ToList()
                : all.Where(v => string.Equals(v.Status, status, StringComparison.OrdinalIgnoreCase)).ToList();
        }

        var ordered = all
            .OrderBy(v => v.Status == nameof(PresenceStatus.Offline) ? 1 : 0)
            .ThenBy(v => v.IsBot ? 1 : 0)
            .ThenByDescending(v => v.LastSeenAt)
            .ToList();
        return new PlayerDirectoryView(ordered.Skip(Math.Max(0, skip)).Take(Math.Clamp(take, 1, 100)).ToList(), ordered.Count, ordered.Count(v => v.Status != nameof(PresenceStatus.Offline)));
    }
}

/// <summary>
/// Pushes the leaderboards (weekly, season, all-time: the full LeaderboardView, read from the Redis sorted sets) to everyone on the lobby
/// hub as "LeaderboardUpdated" when they change (after a match ends), at most every couple of seconds. With the Redis backplane every
/// API instance's clients receive it.
/// </summary>
public sealed class LeaderboardPublisher
{
    private readonly LeaderboardService _leaderboards;
    private readonly IGameEventPublisher _publisher;
    private readonly ISystemClock _clock;
    private DateTimeOffset _last = DateTimeOffset.MinValue;
    private int _pending;

    public LeaderboardPublisher(LeaderboardService leaderboards, IGameEventPublisher publisher, ISystemClock clock)
    {
        _leaderboards = leaderboards;
        _publisher = publisher;
        _clock = clock;
    }

    public async Task MatchEndedAsync()
    {
        if (Interlocked.Exchange(ref _pending, 1) == 1)
        {
            return;
        }

        var wait = TimeSpan.FromSeconds(2) - (_clock.UtcNow - _last);
        if (wait > TimeSpan.Zero)
        {
            await Task.Delay(wait);
        }

        Interlocked.Exchange(ref _pending, 0);
        _last = _clock.UtcNow;
        foreach (var scope in new[] { "weekly", "season", "all-time" })
        {
            await _publisher.PublishToAllAsync("LeaderboardUpdated", _leaderboards.Get(scope, null, 100));
        }
    }
}
