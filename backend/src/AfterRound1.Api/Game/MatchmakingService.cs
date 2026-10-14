using System.Collections.Concurrent;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Realtime;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Game;

public sealed record QueueStatus(string Status, int WaitingSeconds, bool SuggestComputer, string? MatchId, int ScoreTarget);

/// <summary>Pairs two humans who asked for the same score target; after a short wait the client is told a computer opponent is available.</summary>
public sealed class MatchmakingService
{
    private sealed record Ticket(string PlayerId, int ScoreTarget, bool Ranked, DateTimeOffset EnqueuedAt, GameSpeed Speed);

    private readonly ConcurrentDictionary<string, Ticket> _queue = new();
    private readonly ConcurrentDictionary<string, string> _found = new();
    private readonly object _lock = new();
    private readonly InMemoryStore _store;
    private readonly PlayerService _players;
    private readonly MatchOrchestrator _orchestrator;
    private readonly IGameEventPublisher _publisher;
    private readonly FeatureFlags _flags;
    private readonly ISystemClock _clock;
    private readonly GameOptions _game;

    public MatchmakingService(InMemoryStore store, PlayerService players, MatchOrchestrator orchestrator, IGameEventPublisher publisher, FeatureFlags flags, ISystemClock clock, IOptions<GameOptions> game)
    {
        _store = store;
        _players = players;
        _orchestrator = orchestrator;
        _publisher = publisher;
        _flags = flags;
        _clock = clock;
        _game = game.Value;
    }

    public async Task<QueueStatus> EnqueueAsync(Player player, int scoreTarget, bool ranked, GameSpeed speed = GameSpeed.Normal)
    {
        if (!_flags.OneVsOneEnabled)
        {
            throw new ApiException("MODE_DISABLED", "1v1 is disabled right now.");
        }

        scoreTarget = Math.Clamp(scoreTarget, 1, 10);
        Ticket? partner = null;
        lock (_lock)
        {
            if (_found.TryGetValue(player.Id, out var existing))
            {
                return new QueueStatus("matched", 0, false, existing, scoreTarget);
            }

            partner = _queue.Values.Where(t => t.PlayerId != player.Id && t.ScoreTarget == scoreTarget && t.Ranked == ranked).OrderBy(t => t.EnqueuedAt).FirstOrDefault();
            if (partner is not null)
            {
                _queue.TryRemove(partner.PlayerId, out _);
                _queue.TryRemove(player.Id, out _);
            }
            else
            {
                _queue.TryAdd(player.Id, new Ticket(player.Id, scoreTarget, ranked, _clock.UtcNow, speed));
            }
        }

        if (partner is null)
        {
            return Status(player.Id);
        }

        var other = _players.Require(partner.PlayerId);
        var match = _orchestrator.Create(new MatchSpec(Rulesets.OneVsOne(scoreTarget, ranked), new[] { PlayerService.ToMatchPlayer(player), PlayerService.ToMatchPlayer(other) }, false, null, null, null, null,
            Pace: MatchPace.Slowest(speed, partner.Speed)));
        _found[player.Id] = match.MatchId;
        _found[other.Id] = match.MatchId;
        await _orchestrator.StartAsync(match.MatchId);
        await _publisher.PublishToPlayerAsync(other.Id, "MatchFound", new { matchId = match.MatchId });
        await _publisher.PublishToPlayerAsync(player.Id, "MatchFound", new { matchId = match.MatchId });
        return new QueueStatus("matched", 0, false, match.MatchId, scoreTarget);
    }

    public QueueStatus Status(string playerId)
    {
        if (_found.TryRemove(playerId, out var matchId))
        {
            return new QueueStatus("matched", 0, false, matchId, 0);
        }

        if (!_queue.TryGetValue(playerId, out var ticket))
        {
            return new QueueStatus("idle", 0, false, null, 0);
        }

        var waiting = (int)(_clock.UtcNow - ticket.EnqueuedAt).TotalSeconds;
        return new QueueStatus("searching", waiting, _flags.BotsEnabled && waiting >= _game.MatchmakingBotSuggestSeconds, null, ticket.ScoreTarget);
    }

    public void Leave(string playerId) => _queue.TryRemove(playerId, out _);

    /// <param name="botPlayerId">Play a specific bot (for example one picked from the players list); otherwise one is dealt by difficulty.</param>
    public async Task<MatchState> StartComputerMatchAsync(Player player, BotDifficulty difficulty, int scoreTarget, bool auction, string? botPlayerId = null, GameSpeed speed = GameSpeed.Normal)
    {
        if (!_flags.BotsEnabled)
        {
            throw new ApiException("BOTS_DISABLED", "Computer players are disabled right now.");
        }

        Leave(player.Id);
        // One match at a time: a computer match left running (another tab, a refresh) is forfeited for the new one; a match against
        // people has to be finished or left first. Bots can't be farmed by running many matches side by side.
        if (_orchestrator.ActiveMatchFor(player.Id) is { VsComputer: true } previous)
        {
            await _orchestrator.LeaveAsync(previous.MatchId, player.Id);
        }

        var ruleset = Rulesets.OneVsOne(Math.Clamp(scoreTarget, 1, 10));
        if (!auction)
        {
            ruleset = ruleset with { Reservation = ReservationPolicy.Disabled };
        }

        var bot = botPlayerId is not null && _players.Require(botPlayerId) is { IsBot: true } chosen ? chosen : _players.CreateBot(0, difficulty);
        if (_store.Catalog.TryGetValue(bot.CharacterId ?? "", out var character) && character.StoryOnly)
        {
            throw new ApiException("STORY_ONLY", $"{bot.DisplayName} only plays in Story Mode.", 409);
        }

        difficulty = bot.BotDifficulty ?? difficulty;
        MatchState match;
        lock (_store.LockFor(player.Id))
        {
            if (_orchestrator.ActiveMatchFor(player.Id) is not null)
            {
                throw new ApiException("ALREADY_IN_MATCH", "Finish (or leave) your current match first.", 409);
            }

            match = _orchestrator.Create(new MatchSpec(ruleset, new[] { PlayerService.ToMatchPlayer(player), PlayerService.ToMatchPlayer(bot, difficulty) }, true, difficulty, null, null, null, Pace: MatchPace.For(speed)));
        }

        await _orchestrator.StartAsync(match.MatchId);
        return match;
    }
}
