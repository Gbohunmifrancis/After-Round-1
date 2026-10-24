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

    /// <summary>When each queued player last asked about their place (the app polls every couple of seconds while it searches).</summary>
    private readonly ConcurrentDictionary<string, DateTimeOffset> _seen = new();

    /// <summary>
    /// A ticket nobody has polled for this long belongs to a closed app: it is never matched (and is dropped). Long enough for a
    /// browser tab in the background, whose timers may run only once a minute.
    /// </summary>
    private static readonly TimeSpan TicketTimeout = TimeSpan.FromSeconds(75);
    private readonly object _lock = new();
    private readonly InMemoryStore _store;
    private readonly PlayerService _players;
    private readonly MatchOrchestrator _orchestrator;
    private readonly IGameEventPublisher _publisher;
    private readonly FeatureFlags _flags;
    private readonly ISystemClock _clock;
    private readonly GameOptions _game;
    private readonly AfterRound1.Api.Economy.LagosLifeOptions _lagos;

    public MatchmakingService(InMemoryStore store, PlayerService players, MatchOrchestrator orchestrator, IGameEventPublisher publisher, FeatureFlags flags, ISystemClock clock, IOptions<GameOptions> game,
        IOptions<AfterRound1.Api.Economy.LagosLifeOptions> lagos)
    {
        _lagos = lagos.Value;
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
        var now = _clock.UtcNow;
        Ticket? partner = null;
        MatchState? match = null;
        Player? other = null;
        lock (_lock)
        {
            if (_found.TryGetValue(player.Id, out var existing))
            {
                if (_orchestrator.Find(existing) is { IsActive: true })
                {
                    return new QueueStatus("matched", 0, false, existing, scoreTarget);
                }

                _found.TryRemove(player.Id, out _);
            }

            // One match at a time: someone already seated (another tab or device) isn't queued again.
            if (_orchestrator.ActiveMatchFor(player.Id) is { } playing)
            {
                throw new ApiException("ALREADY_IN_MATCH", "Finish (or leave) your current match first.", 409).With("matchId", playing.MatchId);
            }

            _seen[player.Id] = now;
            foreach (var stale in _queue.Values.Where(t => t.PlayerId != player.Id && !Fresh(t.PlayerId, now)).ToList())
            {
                Leave(stale.PlayerId);
            }

            partner = _queue.Values
                .Where(t => t.PlayerId != player.Id && t.ScoreTarget == scoreTarget && t.Ranked == ranked && _orchestrator.ActiveMatchFor(t.PlayerId) is null)
                .OrderBy(t => t.EnqueuedAt).FirstOrDefault();
            if (partner is not null)
            {
                Leave(partner.PlayerId);
                Leave(player.Id);
                // Created and recorded under the queue lock, so a second request from either player (another tab) sees this match
                // instead of being paired into a second one.
                other = _players.Require(partner.PlayerId);
                // Games against people run on the match clock, as room games do.
                match = _orchestrator.Create(new MatchSpec(Rulesets.OneVsOne(scoreTarget, ranked) with { TimeLimitSeconds = RoomService.DefaultTimeLimitMinutes * 60 }, new[] { PlayerService.ToMatchPlayer(player), PlayerService.ToMatchPlayer(other) },
                    false, null, null, null, null, Pace: MatchPace.Slowest(speed, partner.Speed)));
                _found[player.Id] = match.MatchId;
                _found[other.Id] = match.MatchId;
            }
            else
            {
                _queue.TryAdd(player.Id, new Ticket(player.Id, scoreTarget, ranked, now, speed));
            }
        }

        if (match is null || other is null)
        {
            return Status(player.Id);
        }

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

        _seen[playerId] = _clock.UtcNow;

        var waiting = (int)(_clock.UtcNow - ticket.EnqueuedAt).TotalSeconds;
        return new QueueStatus("searching", waiting, _flags.BotsEnabled && waiting >= _game.MatchmakingBotSuggestSeconds, null, ticket.ScoreTarget);
    }

    public void Leave(string playerId)
    {
        _queue.TryRemove(playerId, out _);
        _seen.TryRemove(playerId, out _);
    }

    private bool Fresh(string playerId, DateTimeOffset now) => _seen.TryGetValue(playerId, out var at) && now - at <= TicketTimeout;

    /// <param name="botPlayerId">Play a specific bot (for example one picked from the players list); otherwise one is dealt by difficulty.</param>
    /// <param name="characterId">Play this bot character at <paramref name="difficulty"/> (the Play page's opponent picker).</param>
    public async Task<MatchState> StartComputerMatchAsync(Player player, BotDifficulty difficulty, int scoreTarget, bool auction, string? botPlayerId = null, GameSpeed speed = GameSpeed.Normal,
        string? characterId = null)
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

        // Computer games run on the match clock too (ahead when it runs out wins; level shares the prize).
        var ruleset = Rulesets.OneVsOne(Math.Clamp(scoreTarget, 1, 10)) with { TimeLimitSeconds = RoomService.DefaultTimeLimitMinutes * 60 };
        if (!auction)
        {
            ruleset = ruleset with { Reservation = ReservationPolicy.Disabled };
        }

        // A bot picked by name plays at its own level; a dealt one (any bot) plays at the difficulty asked for.
        var picked = botPlayerId is not null && _players.Require(botPlayerId) is { IsBot: true } chosen ? chosen : null;
        Player bot;
        if (picked is not null)
        {
            bot = picked;
        }
        else if (characterId is { Length: > 0 })
        {
            // That character's bot (BotFor deals from everything but it), playing at the difficulty asked for.
            bot = _players.CreateBot(0, difficulty, _store.Catalog.Keys.Where(k => k != characterId).ToHashSet());
            if (bot.CharacterId != characterId)
            {
                throw new ApiException("NOT_A_BOT", "That character isn't a computer player.", 409);
            }
        }
        else
        {
            bot = _players.CreateBot(0, difficulty);
        }
        if (_store.Catalog.TryGetValue(bot.CharacterId ?? "", out var character) && character.StoryOnly)
        {
            throw new ApiException("STORY_ONLY", $"{bot.DisplayName} only plays in Story Mode.", 409);
        }

        difficulty = picked?.BotDifficulty ?? difficulty;
        // A new Lagos Life player's first games: an easy bot that waits for their call (MatchOrchestrator.RunBots).
        var welcome = player.IsVatar && player.MatchesPlayed < _lagos.WelcomeGames;
        if (welcome)
        {
            difficulty = BotDifficulty.Chill;
        }

        MatchState match;
        lock (_store.LockFor(player.Id))
        {
            if (_orchestrator.ActiveMatchFor(player.Id) is not null)
            {
                throw new ApiException("ALREADY_IN_MATCH", "Finish (or leave) your current match first.", 409);
            }

            match = _orchestrator.Create(new MatchSpec(ruleset, new[] { PlayerService.ToMatchPlayer(player), PlayerService.ToMatchPlayer(bot, difficulty) }, true, difficulty, null, null, null, Pace: MatchPace.For(speed)));
            match.Welcome = welcome;
        }

        await _orchestrator.StartAsync(match.MatchId);
        return match;
    }
}
