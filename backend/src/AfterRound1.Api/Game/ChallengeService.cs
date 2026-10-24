using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Realtime;
using AfterRound1.Rules;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Game;

public sealed record CreateChallengeRequest(string? ChallengedPlayerId, int? ScoreTarget, bool? Ranked, bool? UseAuction);
public sealed record ChallengeView(string Id, string ChallengerId, string ChallengerName, string? ChallengedId, string? ChallengedName, int ScoreTarget, bool Ranked, bool UseAuction, string Status, string? MatchId, string? Token, DateTimeOffset ExpiresAt, string? ChallengerAvatarId = null);

public sealed class ChallengeService
{
    private readonly InMemoryStore _store;
    private readonly PlayerService _players;
    private readonly MatchOrchestrator _orchestrator;
    private readonly IGameEventPublisher _publisher;
    private readonly AfterRound1.Api.Social.PushService? _push;
    private readonly ISystemClock _clock;
    private readonly GameOptions _game;

    public ChallengeService(InMemoryStore store, PlayerService players, MatchOrchestrator orchestrator, IGameEventPublisher publisher, ISystemClock clock, IOptions<GameOptions> game, AfterRound1.Api.Social.PushService? push = null)
    {
        _push = push;
        _store = store;
        _players = players;
        _orchestrator = orchestrator;
        _publisher = publisher;
        _clock = clock;
        _game = game.Value;
    }

    public async Task<Challenge> CreateAsync(Player challenger, CreateChallengeRequest req, GameSpeed speed = GameSpeed.Normal)
    {
        if (req.ChallengedPlayerId is not null)
        {
            var target = _players.Require(req.ChallengedPlayerId);
            if (target.IsBot || target.Id == challenger.Id)
            {
                throw new ApiException("INVALID_TARGET", "Pick a human rival other than yourself.");
            }

            if (_orchestrator.ActiveMatchFor(target.Id) is not null)
            {
                throw new ApiException("PLAYER_IN_GAME", $"{target.DisplayName} is in a game right now. Challenge them when it's over.", 409);
            }
        }

        var ranked = req.Ranked ?? false;
        var challenge = new Challenge
        {
            Id = Ids.New("chal"),
            ChallengerId = challenger.Id,
            ChallengedId = req.ChallengedPlayerId,
            Token = Ids.Token(),
            ScoreTarget = Math.Clamp(req.ScoreTarget ?? 5, 1, 10),
            Ranked = ranked,
            UseAuction = !ranked && (req.UseAuction ?? true),
            Speed = speed,
            CreatedAt = _clock.UtcNow,
            ExpiresAt = _clock.UtcNow.AddMinutes(_game.ChallengeExpiryMinutes),
        };
        // One open challenge per rival: a new one replaces what this challenger already sent them, so repeated taps don't stack cards
        // on their home screen.
        var replaced = challenge.ChallengedId is null ? [] : _store.Challenges.Values
            .Where(c => c.ChallengerId == challenger.Id && c.ChallengedId == challenge.ChallengedId && c.Status == ChallengeStatus.Pending)
            .ToList();
        foreach (var old in replaced)
        {
            lock (old)
            {
                if (old.Status == ChallengeStatus.Pending)
                {
                    old.Status = ChallengeStatus.Cancelled;
                }
            }
        }

        _store.Challenges[challenge.Id] = challenge;
        _store.ChallengeIdByToken[challenge.Token] = challenge.Id;
        foreach (var old in replaced.Where(c => c.Status == ChallengeStatus.Cancelled))
        {
            await Withdrawn(old);
        }

        if (challenge.ChallengedId is not null)
        {
            await _publisher.PublishToPlayerAsync(challenge.ChallengedId, "ChallengeReceived", View(challenge, includeToken: true));
            _push?.ChallengeReceived(challenger, challenge.ChallengedId, challenge.Id, challenge.Token);
        }

        return challenge;
    }

    public Challenge Require(string id) => _store.Challenges.GetValueOrDefault(id) ?? throw ApiException.NotFound("Challenge");

    public Challenge RequireByToken(string token) =>
        _store.ChallengeIdByToken.TryGetValue(token, out var id) ? _store.Challenges[id] : throw ApiException.NotFound("Challenge");

    public async Task<MatchState> AcceptAsync(Player acceptor, Challenge challenge, GameSpeed speed = GameSpeed.Normal)
    {
        MatchState match;
        lock (challenge)
        {
            Expire(challenge);
            if (challenge.Status != ChallengeStatus.Pending)
            {
                throw new ApiException("CHALLENGE_NOT_PENDING", $"This challenge is {challenge.Status.ToString().ToLowerInvariant()}.");
            }

            if (challenge.ChallengerId == acceptor.Id)
            {
                throw new ApiException("INVALID_TARGET", "You cannot accept your own challenge.");
            }

            if (challenge.ChallengedId is not null && challenge.ChallengedId != acceptor.Id)
            {
                throw ApiException.Forbidden("This challenge was sent to someone else.");
            }

            // One match at a time for both players (a second tab or device can't seat them twice).
            if (_orchestrator.ActiveMatchFor(acceptor.Id) is { } playing)
            {
                throw new ApiException("ALREADY_IN_MATCH", "Finish (or leave) your current match first.", 409).With("matchId", playing.MatchId);
            }

            if (_orchestrator.ActiveMatchFor(challenge.ChallengerId) is not null)
            {
                throw new ApiException("CHALLENGER_BUSY", "They're in another match right now. Try again in a minute.", 409);
            }

            var challenger = _players.Require(challenge.ChallengerId);
            // Games against people run on the match clock, as room games do (ahead when it runs out wins; level shares the prize).
            var ruleset = Rulesets.OneVsOne(challenge.ScoreTarget, challenge.Ranked) with { TimeLimitSeconds = RoomService.DefaultTimeLimitMinutes * 60 };
            if (!challenge.UseAuction)
            {
                ruleset = ruleset with { Reservation = ReservationPolicy.Disabled };
            }

            match = _orchestrator.Create(new MatchSpec(ruleset, new[] { PlayerService.ToMatchPlayer(challenger), PlayerService.ToMatchPlayer(acceptor) }, false, null, null, null, null, Pace: MatchPace.Slowest(challenge.Speed, speed)));
            challenge.Status = ChallengeStatus.Accepted;
            challenge.MatchId = match.MatchId;
        }

        await _orchestrator.StartAsync(match.MatchId);
        await _publisher.PublishToPlayerAsync(challenge.ChallengerId, "ChallengeAccepted", new { challengeId = challenge.Id, matchId = match.MatchId });
        return match;
    }

    public async Task DeclineAsync(Player player, Challenge challenge)
    {
        if (!IsParty(challenge, player.Id))
        {
            throw ApiException.NotFound("Challenge");
        }

        lock (challenge)
        {
            if (challenge.Status == ChallengeStatus.Pending)
            {
                challenge.Status = challenge.ChallengerId == player.Id ? ChallengeStatus.Cancelled : ChallengeStatus.Declined;
            }
        }

        await _publisher.PublishToPlayerAsync(challenge.ChallengerId, "ChallengeDeclined", new { challengeId = challenge.Id, status = challenge.Status.ToString() });
        if (challenge.Status == ChallengeStatus.Cancelled)
        {
            await Withdrawn(challenge);
        }
    }

    /// <summary>Tells the rival a challenge is off (cancelled or replaced), so its card leaves their screen.</summary>
    private Task Withdrawn(Challenge c) => c.ChallengedId is null
        ? Task.CompletedTask
        : _publisher.PublishToPlayerAsync(c.ChallengedId, "ChallengeWithdrawn", new { challengeId = c.Id });

    /// <summary>The challenger, or the player it was sent to. An open link challenge has no second party until someone accepts it.</summary>
    public static bool IsParty(Challenge c, string playerId) => c.ChallengerId == playerId || c.ChallengedId == playerId;

    public IReadOnlyList<ChallengeView> Incoming(string playerId) =>
        _store.Challenges.Values.Where(c => c.ChallengedId == playerId).Select(c => { Expire(c); return c; })
            .Where(c => c.Status == ChallengeStatus.Pending).OrderByDescending(c => c.CreatedAt).Select(c => View(c, true)).ToList();

    public ChallengeView View(Challenge c, bool includeToken)
    {
        Expire(c);
        var challenger = _store.Players.GetValueOrDefault(c.ChallengerId);
        var challenged = c.ChallengedId is null ? null : _store.Players.GetValueOrDefault(c.ChallengedId);
        return new ChallengeView(c.Id, c.ChallengerId, challenger?.DisplayName ?? "?", c.ChallengedId, challenged?.DisplayName, c.ScoreTarget, c.Ranked, c.UseAuction, c.Status.ToString(), c.MatchId, includeToken ? c.Token : null, c.ExpiresAt, challenger?.AvatarId);
    }

    private void Expire(Challenge c)
    {
        if (c.Status == ChallengeStatus.Pending && c.ExpiresAt <= _clock.UtcNow)
        {
            c.Status = ChallengeStatus.Expired;
        }
    }
}
