using System.Collections.Concurrent;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Content;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Api.Realtime;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Game;

/// <summary>
/// Owns every match: phase transitions, server-timed deadlines, selections, auctions, bot turns, reconnects, abandonment, scoring and rewards.
/// All mutation happens under the match lock; events are published after the lock is released, in sequence order.
/// </summary>
public sealed partial class MatchOrchestrator
{
    private readonly ConcurrentDictionary<string, MatchState> _matches = new();

    /// <summary>Player id -> the matches they are seated in (people only), so presence and "already in a match" checks are O(1), not a scan of every match.</summary>
    private readonly ConcurrentDictionary<string, string[]> _matchesByPlayer = new();
    private readonly object _indexGate = new();
    private DateTimeOffset _lastEviction = DateTimeOffset.MinValue;
    private readonly InMemoryStore _store;
    private readonly ISystemClock _clock;
    private readonly IGameEventPublisher _publisher;
    private readonly EconomyService _economy;
    private readonly PricingService _pricing;
    private readonly FeatureFlags _flags;
    private readonly GameOptions _game;
    private readonly RewardOptions _rewards;
    private readonly AuctionOptions _auction;
    private readonly ILogger<MatchOrchestrator> _log;
    private readonly ContentService _content;
    private readonly Db _db;
    private readonly PlayerRepository _players;
    private readonly MatchHistoryService _history;
    private readonly StoryOptions _story;
    private readonly LagosLifeOptions _lagos;
    private readonly RuntimeStats _stats;

    public MatchOrchestrator(
        InMemoryStore store,
        ISystemClock clock,
        IGameEventPublisher publisher,
        EconomyService economy,
        PricingService pricing,
        FeatureFlags flags,
        IOptions<GameOptions> game,
        IOptions<RewardOptions> rewards,
        IOptions<AuctionOptions> auction,
        ILogger<MatchOrchestrator> log,
        ContentService content,
        Db db,
        PlayerRepository players,
        MatchHistoryService history,
        IOptions<StoryOptions> story,
        RuntimeStats stats,
        IOptions<LagosLifeOptions> lagos)
    {
        _lagos = lagos.Value;
        _stats = stats;
        _story = story.Value;
        _content = content;
        _db = db;
        _players = players;
        _history = history;
        _store = store;
        _clock = clock;
        _publisher = publisher;
        _economy = economy;
        _pricing = pricing;
        _flags = flags;
        _game = game.Value;
        _rewards = rewards.Value;
        _auction = auction.Value;
        _log = log;
    }

    public IEnumerable<MatchState> All() => _matches.Values;

    /// <summary>Live matches (lobby countdown through the slap duel).</summary>
    public int ActiveCount => _matches.Values.Count(m => m.IsActive);

    /// <summary>
    /// The live match <paramref name="playerId"/> is seated in (still playing, or escaped and spectating), or null. Reads the per-player
    /// index instead of scanning every match.
    /// </summary>
    public MatchState? ActiveMatchFor(string playerId)
    {
        if (!_matchesByPlayer.TryGetValue(playerId, out var ids))
        {
            return null;
        }

        foreach (var id in ids)
        {
            if (_matches.TryGetValue(id, out var m) && m.IsActive && m.FindPlayer(playerId) is { } seat && (seat.Active || seat.Escaped))
            {
                return m;
            }
        }

        return null;
    }

    public MatchState? Find(string matchId) => _matches.GetValueOrDefault(matchId);

    public MatchState Require(string matchId) => Find(matchId) ?? throw ApiException.NotFound("Match");

    // ------------------------------------------------------------------
    // Creation and start
    // ------------------------------------------------------------------

    public MatchState Create(MatchSpec spec)
    {
        var seed = spec.Seed ?? _game.FixedSeed ?? Random.Shared.Next();
        var now = _clock.UtcNow;
        var players = spec.Players.Select(p => new MatchPlayer
        {
            PlayerId = p.PlayerId,
            DisplayName = p.DisplayName,
            AvatarId = p.AvatarId,
            HandSkin = p.HandSkin,
            IsBot = p.IsBot,
            Difficulty = p.Difficulty,
            HubConnected = p.IsBot,
            Joined = p.IsBot,
            LastSeenAt = now,
        }).ToList();
        // The table's pace sets the soft clocks (a story level keeps its own longer ones when they are longer).
        var pace = spec.Pace ?? MatchPace.Normal;
        var ruleset = spec.Ruleset with
        {
            TargetSelectionSeconds = Math.Max(pace.TargetSeconds, spec.Story is null ? 0 : spec.Ruleset.TargetSelectionSeconds),
            FingerSelectionSeconds = Math.Max(pace.FingerSeconds, spec.Story is null ? 0 : spec.Ruleset.FingerSelectionSeconds),
        };
        var powersOn = ruleset.PowersEnabled && !ruleset.Ranked && _flags.PowersEnabled;
        foreach (var mp in players)
        {
            var stats = _content.HandStats(mp.HandSkin);
            (mp.HandPower, mp.HandGuard) = stats;
            mp.HandNeedleMs = _content.HandNeedleMs(mp.HandSkin);
            if (_store.Players.TryGetValue(mp.PlayerId, out var record))
            {
                mp.CharacterId = record.EquippedCharacter ?? record.CharacterId;
                if (powersOn && spec.Story is { } story && story.BotPowers.TryGetValue(mp.PlayerId, out var levelPowers))
                {
                    // Story opponents bring the level's powers, not their character's.
                    foreach (var (kind, uses) in levelPowers)
                    {
                        mp.PowerUses[kind] = uses;
                    }
                }
                else if (powersOn)
                {
                    foreach (var grant in _content.PowersFor(record))
                    {
                        mp.PowerUses[grant.Kind] = grant.UsesPerMatch;
                    }
                }
            }
        }

        var state = new MatchState
        {
            MatchId = Ids.New("match"),
            RoomId = spec.RoomId,
            Ruleset = ruleset,
            Pace = pace,
            VsComputer = spec.VsComputer,
            Difficulty = spec.Difficulty,
            Players = players,
            Rng = new Random(seed),
            Seed = seed,
            PriorMatchId = spec.PriorMatchId,
            CreatedAt = now,
            AuctionEnabled = ruleset.Reservation == ReservationPolicy.Auction && !ruleset.Ranked && _flags.AuctionEnabled,
            Story = spec.Story,
        };
        state.Score = MatchScoreState.Start(ruleset, players.Select(p => p.PlayerId));
        _matches[state.MatchId] = state;
        lock (_indexGate)
        {
            foreach (var p in players.Where(p => !p.IsBot))
            {
                // Keep only the player's matches that are still live, plus this one.
                var current = _matchesByPlayer.TryGetValue(p.PlayerId, out var ids) ? ids : Array.Empty<string>();
                _matchesByPlayer[p.PlayerId] = current.Where(id => _matches.TryGetValue(id, out var m) && m.IsActive).Append(state.MatchId).ToArray();
            }
        }

        return state;
    }

    public Task StartAsync(string matchId) => WithMatch(matchId, (s, events) =>
    {
        if (s.Phase != MatchPhase.Lobby || s.StartedAt is not null)
        {
            return 0;
        }

        s.StartedAt = _clock.UtcNow;
        s.PhaseDeadline = _clock.UtcNow.AddSeconds(_game.LobbyCountdownSeconds);
        // Nobody plays until everybody has opened the table (at most LobbyJoinWaitSeconds; then no-shows are taken off it).
        s.LobbyWaitUntil = _clock.UtcNow.AddSeconds(Math.Max(_game.LobbyCountdownSeconds, _game.LobbyJoinWaitSeconds));
        // The entry reward waits for the first round to be played (PayEntryRewards): paying it at the start let a script farm coins
        // and Round Points by starting matches and leaving at once.
        EmitState(s, events);
        return 0;
    });

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    /// <summary>
    /// Who may watch a match: its players, and anyone for matches that aren't from a private room (the players list's "Watch").
    /// A private room's table is for the people invited to it.
    /// </summary>
    public bool CanWatch(MatchState s, string? viewerId) =>
        (viewerId is not null && s.FindPlayer(viewerId) is not null)
        || s.RoomId is null
        || (_store.Rooms.TryGetValue(s.RoomId, out var room) && (room.IsPublic || (viewerId is not null && room.PlayerIds.Contains(viewerId))));

    public MatchEnvelope GetEnvelope(string matchId, string? viewerId)
    {
        var s = Require(matchId);
        if (!CanWatch(s, viewerId))
        {
            throw ApiException.NotFound("Match");
        }

        lock (s.Lock)
        {
            if (viewerId is not null && s.FindPlayer(viewerId) is { } mp)
            {
                mp.LastSeenAt = _clock.UtcNow;
                mp.Joined = true;
            }

            return new MatchEnvelope(BuildView(s), viewerId is null ? null : BuildPrivate(s, viewerId));
        }
    }

    public RuleSnapshot? GetSnapshot(string matchId)
    {
        var s = Require(matchId);
        lock (s.Lock)
        {
            return s.Round?.Snapshot;
        }
    }

    // ------------------------------------------------------------------
    // Player actions
    // ------------------------------------------------------------------

    public Task<ActionOutcome> SelectTargetAsync(string matchId, string playerId, int roundIndex, int target, string? clientActionId) =>
        WithMatch(matchId, (s, events) =>
        {
            var guard = GuardAction(s, playerId, roundIndex, MatchPhase.TargetSelection);
            if (guard is not null)
            {
                return Reject(s, events, playerId, guard, clientActionId);
            }

            var round = s.Round!;
            if (round.TargetLocked.Contains(playerId))
            {
                return Reject(s, events, playerId, ValidationResult.Fail(RuleErrorCodes.AlreadyLocked, "Your number is already locked."), clientActionId);
            }

            var check = RulesEngine.ValidateTargetSelection(new TargetSelection(playerId, target), BuildContext(s, round));
            if (!check.IsValid)
            {
                return Reject(s, events, playerId, check, clientActionId);
            }

            round.Targets[playerId] = target;
            RefreshSnapshot(s, round);
            Emit(s, events, EventTypes.TargetStateChanged, new { playerId, target, locked = false });
            EmitState(s, events);
            return Accept(s, playerId, clientActionId);
        });

    public Task<ActionOutcome> SelectFingerAsync(string matchId, string playerId, int roundIndex, int value, string? clientActionId) =>
        WithMatch(matchId, (s, events) =>
        {
            var guard = GuardAction(s, playerId, roundIndex, MatchPhase.FingerSelection);
            if (guard is not null)
            {
                return Reject(s, events, playerId, guard, clientActionId);
            }

            var round = s.Round!;
            if (round.FingerLocked.Contains(playerId))
            {
                return Reject(s, events, playerId, ValidationResult.Fail(RuleErrorCodes.AlreadyLocked, "Your fingers are already locked."), clientActionId);
            }

            var player = s.FindPlayer(playerId)!;
            var check = RulesEngine.ValidateFingerSelection(new FingerSelection(playerId, value), ToRoundState(player), s.Ruleset);
            if (!check.IsValid)
            {
                return Reject(s, events, playerId, check, clientActionId);
            }

            round.Fingers[playerId] = value;
            return Accept(s, playerId, clientActionId);
        });

    public Task<ActionOutcome> LockAsync(string matchId, string playerId, int roundIndex, string? clientActionId) =>
        WithMatch(matchId, (s, events) =>
        {
            var phase = s.Phase;
            var guard = GuardAction(s, playerId, roundIndex, phase is MatchPhase.TargetSelection or MatchPhase.FingerSelection ? phase : MatchPhase.TargetSelection);
            if (guard is not null)
            {
                return Reject(s, events, playerId, guard, clientActionId);
            }

            var round = s.Round!;
            if (phase == MatchPhase.TargetSelection)
            {
                if (!round.Targets.ContainsKey(playerId))
                {
                    return Reject(s, events, playerId, ValidationResult.Fail(RuleErrorCodes.TargetNotFeasible, "Pick a number first."), clientActionId);
                }

                round.TargetLocked.Add(playerId);
                Emit(s, events, EventTypes.TargetStateChanged, new { playerId, target = round.Targets[playerId], locked = true });
                if (s.ActivePlayers.All(p => round.TargetLocked.Contains(p.PlayerId)))
                {
                    EndTargetPhase(s, events);
                }
                else
                {
                    EmitState(s, events);
                }
            }
            else
            {
                if (!round.Fingers.ContainsKey(playerId))
                {
                    return Reject(s, events, playerId, ValidationResult.Fail(RuleErrorCodes.FingerOutOfRange, "Choose your fingers first."), clientActionId);
                }

                round.FingerLocked.Add(playerId);
                Emit(s, events, EventTypes.FingerSelectionLocked, new { playerId });
                if (s.ActivePlayers.All(p => round.FingerLocked.Contains(p.PlayerId)))
                {
                    EndFingerPhase(s, events);
                }
                else
                {
                    EmitState(s, events);
                }
            }

            return Accept(s, playerId, clientActionId);
        });

    public Task<ActionOutcome> PlaceBidAsync(string matchId, string playerId, string auctionId, long amount, string? clientActionId) =>
        WithMatch(matchId, (s, events) =>
        {
            var guard = GuardAction(s, playerId, s.RoundIndex, MatchPhase.TargetSelection);
            if (guard is not null)
            {
                return Reject(s, events, playerId, guard, clientActionId);
            }

            if (!s.AuctionEnabled || !_flags.AuctionEnabled)
            {
                return Reject(s, events, playerId, ValidationResult.Fail(RuleErrorCodes.AuctionDisabled, "Auction disabled in this match."), clientActionId);
            }

            // Bids spend Game Coins: guests sign up first (GuestPolicy).
            if (_store.Players.TryGetValue(playerId, out var bidder) && bidder.IsGuest)
            {
                return Reject(s, events, playerId, ValidationResult.Fail(GuestPolicy.AccountRequiredCode, GuestPolicy.AccountRequired("bid in the auction").Message), clientActionId);
            }

            var round = s.Round!;
            if (!round.Auctions.TryGetValue(auctionId, out var auction))
            {
                return Reject(s, events, playerId, ValidationResult.Fail("NOT_FOUND", "Auction not found."), clientActionId);
            }

            if (round.TargetLocked.Contains(playerId))
            {
                return Reject(s, events, playerId, ValidationResult.Fail(RuleErrorCodes.AlreadyLocked, "Your number is already locked."), clientActionId);
            }

            // Rule 14.6(4): no bidding on a number another player has selected or reserved.
            var takenByOther = round.Targets.Any(kv => kv.Value == auction.Target && kv.Key != playerId)
                               || (round.Reserved.TryGetValue(auction.Target, out var holder) && holder != playerId);
            if (takenByOther)
            {
                return Reject(s, events, playerId, ValidationResult.Fail(RuleErrorCodes.TargetAlreadySelected, "Taken by another player this round."), clientActionId);
            }

            var sequence = Interlocked.Increment(ref s.Sequence);
            var candidate = new Bid(Ids.New("bid"), playerId, amount, sequence);
            var check = RulesEngine.ValidateBid(auction.ToRulesState(), auction.RuleBids(), candidate, s.Ruleset);
            if (!check.IsValid)
            {
                return Reject(s, events, playerId, check, clientActionId);
            }

            var existing = auction.Bids.FirstOrDefault(b => b.PlayerId == playerId);
            var alreadyHeld = existing?.Amount ?? 0;
            var delta = amount - alreadyHeld;
            var heldThisRound = round.Auctions.Values.SelectMany(a => a.Bids).Where(b => b.PlayerId == playerId).Sum(b => b.Amount);
            if (heldThisRound + delta > _auction.PerRoundSpendCap)
            {
                return Reject(s, events, playerId, ValidationResult.Fail("SPEND_CAP_REACHED", $"You can hold at most {_auction.PerRoundSpendCap} credits in bids per round."), clientActionId);
            }

            try
            {
                var hold = _economy.Hold(playerId, delta, auction.AuctionId, $"hold:{candidate.BidId}");
                auction.HoldsByPlayer.TryAdd(playerId, new List<string>());
                auction.HoldsByPlayer[playerId].Add(hold.Id);
            }
            catch (ApiException ex)
            {
                return Reject(s, events, playerId, ValidationResult.Fail(ex.Code, ex.Message), clientActionId);
            }

            if (existing is not null)
            {
                auction.Bids.Remove(existing);
            }

            auction.Bids.Add(new BidRecord { BidId = candidate.BidId, PlayerId = playerId, Amount = amount, Sequence = sequence, PlacedAt = _clock.UtcNow });
            RefreshSnapshot(s, round);
            Emit(s, events, EventTypes.AuctionStateChanged, BuildAuctionView(s, auction));
            EmitState(s, events);
            return Accept(s, playerId, clientActionId);
        });

    public async Task<RematchOutcome> RequestRematchAsync(string matchId, string playerId)
    {
        var outcome = await RequestRematchCoreAsync(matchId, playerId);
        if (outcome.NewMatchId is { } newId && Find(newId) is { StartedAt: null })
        {
            await StartAsync(newId);
        }

        return outcome;
    }

    private Task<RematchOutcome> RequestRematchCoreAsync(string matchId, string playerId) =>
        WithMatch(matchId, (s, events) =>
        {
            if (s.Phase is not (MatchPhase.Completed or MatchPhase.Abandoned))
            {
                return new RematchOutcome(false, RuleErrorCodes.MatchNotActive, "The match is still running.", null);
            }

            if (s.FindPlayer(playerId) is null)
            {
                return new RematchOutcome(false, RuleErrorCodes.PlayerNotInRound, "You are not part of this match.", null);
            }

            if (s.LagosStake is not null)
            {
                return new RematchOutcome(false, "LAGOS_STAKE_NO_REMATCH", "A staked match is one game: start a new one from the staked matches.", null);
            }

            if (s.TournamentId is not null)
            {
                return new RematchOutcome(false, "TOURNAMENT_NO_REMATCH", "Tournament games are drawn at random: find your next game from the tournament.", null);
            }

            if (s.RematchMatchId is not null)
            {
                return new RematchOutcome(true, null, null, s.RematchMatchId);
            }

            if (s.Story is not null)
            {
                return new RematchOutcome(false, "STORY_REMATCH", "Replay story levels from the story map.", null);
            }

            s.RematchRequestedBy.Add(playerId);
            var humans = s.Players.Where(p => !p.IsBot).Select(p => p.PlayerId).ToList();
            if (humans.All(s.RematchRequestedBy.Contains))
            {
                var rematch = Create(new MatchSpec(s.Ruleset, s.Players.Select(p => new MatchPlayer
                {
                    PlayerId = p.PlayerId,
                    DisplayName = p.DisplayName,
                    AvatarId = p.AvatarId,
                    HandSkin = p.HandSkin,
                    IsBot = p.IsBot,
                    Difficulty = p.Difficulty,
                    LastSeenAt = _clock.UtcNow,
                }).ToList(), s.VsComputer, s.Difficulty, s.RoomId, s.MatchId, null, Pace: s.Pace));
                s.RematchMatchId = rematch.MatchId;
                Emit(s, events, EventTypes.RematchReady, new { matchId = rematch.MatchId });
                EmitState(s, events);
                return new RematchOutcome(true, null, null, rematch.MatchId);
            }

            Emit(s, events, EventTypes.RematchRequested, new { playerId });
            EmitState(s, events);
            return new RematchOutcome(true, null, null, null);
        });

    /// <param name="connectionId">The hub connection that joined or dropped: a player is connected while any of their connections
    /// (tabs, devices) is, so closing one of two tabs doesn't mark them away.</param>
    public Task SetConnectedAsync(string matchId, string playerId, bool connected, string? connectionId = null) => WithMatch(matchId, (s, events) =>
    {
        var p = s.FindPlayer(playerId);
        if (p is null)
        {
            return 0;
        }

        if (connectionId is not null)
        {
            if (connected)
            {
                p.Connections.Add(connectionId);
            }
            else if (p.Connections.Remove(connectionId) && p.Connections.Count > 0)
            {
                p.LastSeenAt = _clock.UtcNow;
                return 0; // one tab went away, another is still at the table
            }
        }

        p.HubConnected = connected;
        p.Joined |= connected;
        p.LastSeenAt = _clock.UtcNow;
        Emit(s, events, EventTypes.PlayerPresenceChanged, new { playerId, connected });
        EmitState(s, events);
        return 0;
    });

    public Task LeaveAsync(string matchId, string playerId) => WithMatch(matchId, (s, events) =>
    {
        if (!s.IsActive || s.FindPlayer(playerId) is not { IsBot: false, Abandoned: false } p)
        {
            return 0;
        }

        if (s.Phase == MatchPhase.SlapDuel)
        {
            // The match is decided; only the slaps are left. Leaving now changes no result and skips no slap: a loser who walks out is
            // still slapped (and pays, SettleDuel counts a quitter as present), and the duels carry on without the leaver.
            p.Abandoned = true;
            Emit(s, events, EventTypes.PlayerPresenceChanged, new { playerId, connected = false, abandoned = true });
            EmitState(s, events);
            return 0;
        }

        // Already out of play (escaped an elimination table, or never turned up): nothing left to forfeit.
        if (p.Active)
        {
            Abandon(s, events, playerId);
        }

        return 0;
    });

    // ------------------------------------------------------------------
    // Ticker
    // ------------------------------------------------------------------

    /// <summary>
    /// One pass over every live match: bot turns, slap-duel bots, reconnect grace and phase deadlines. Matches are advanced in parallel
    /// (<c>Game:TickParallelism</c>, default one per core), and a pass waits for them only briefly: a match waiting on the database
    /// carries on in the background while the next passes keep everyone else's deadlines. Finished matches are dropped from memory after <c>Game:FinishedMatchRetentionMinutes</c>.
    /// </summary>
    public async Task TickAsync(DateTimeOffset now)
    {
        var started = System.Diagnostics.Stopwatch.GetTimestamp();
        var live = new List<MatchState>();
        foreach (var m in _matches.Values)
        {
            if (m.IsActive)
            {
                live.Add(m);
            }
        }

        // Every match not already being advanced gets this pass. The pass waits for them only up to a budget: a match stuck on a slow
        // database write finishes in the background (and is skipped by the next passes until it has), so it can't make every other
        // match miss its deadlines.
        var ticks = new List<Task>();
        foreach (var s in live)
        {
            if (Interlocked.CompareExchange(ref s.Ticking, 1, 0) != 0)
            {
                continue;
            }

            ticks.Add(TickGated(s, now));
        }

        if (ticks.Count > 0)
        {
            var all = Task.WhenAll(ticks);
            await Task.WhenAny(all, Task.Delay(TickBudget));
        }

        if (now - _lastEviction > TimeSpan.FromSeconds(30))
        {
            _lastEviction = now;
            Evict(now);
        }

        _stats.Tick(System.Diagnostics.Stopwatch.GetElapsedTime(started));
    }

    /// <summary>How long one ticker pass waits for its matches before moving on (slow ones carry on in the background).</summary>
    private static readonly TimeSpan TickBudget = TimeSpan.FromMilliseconds(200);

    private SemaphoreSlim? _tickSlots;

    /// <summary>Advances one match, at most <c>Game:TickParallelism</c> at a time (default one per core).</summary>
    private async Task TickGated(MatchState s, DateTimeOffset now)
    {
        var slots = LazyInitializer.EnsureInitialized(ref _tickSlots, () => new SemaphoreSlim(Math.Max(1, _game.TickParallelism > 0 ? _game.TickParallelism : Environment.ProcessorCount)));
        await slots.WaitAsync();
        try
        {
            await TickOne(s, now);
        }
        finally
        {
            slots.Release();
            Volatile.Write(ref s.Ticking, 0);
        }
    }

    private async Task TickOne(MatchState s, DateTimeOffset now)
    {
        try
        {
            await WithMatch(s.MatchId, (state, events) =>
            {
                if (!state.IsActive)
                {
                    return 0;
                }

                if (state.PausedAt is { } since)
                {
                    if (now - since < MaxPause)
                    {
                        return 0;
                    }

                    Resume(state, events);
                }

                RunBots(state, events, now);
                RunDuelBots(state, events, now);
                CheckAbandonment(state, events, now);
                // The match clock ran out mid-pick: the match ends here (a reveal on screen is let finish first, see OnDeadline).
                if (state.IsActive && state.Phase is MatchPhase.TargetSelection or MatchPhase.FingerSelection && ClockOut(state, now))
                {
                    EndOnTime(state, events);
                    return 0;
                }

                if (state.IsActive && state.PhaseDeadline is { } deadline && now >= deadline)
                {
                    OnDeadline(state, events);
                }

                return 0;
            });
            s.TickFailures = 0;
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "Tick failed for match {MatchId}", s.MatchId);
            // A match whose every tick fails (a bad state) would stay "live" for ever and keep its players out of new matches: after
            // ten seconds of failures it is called off, with no winner and nothing lost.
            if (Interlocked.Increment(ref s.TickFailures) >= MaxTickFailures)
            {
                try
                {
                    await WithMatch(s.MatchId, (state, events) =>
                    {
                        if (state.IsActive)
                        {
                            CancelBeforeStart(state, events, "Something went wrong at this table, so the match was called off. Nobody won or lost anything.");
                        }

                        return 0;
                    });
                    _log.LogCritical("Match {MatchId} was called off after {Failures} failed ticks", s.MatchId, MaxTickFailures);
                }
                catch (Exception stop)
                {
                    _log.LogCritical(stop, "Could not call off broken match {MatchId}", s.MatchId);
                }
            }
        }
    }

    /// <summary>Consecutive failed ticks (4 a second) before a match is called off.</summary>
    private const int MaxTickFailures = 40;

    /// <summary>
    /// Drops finished matches older than the retention (and lobbies that never started within an hour) so memory stays proportional to
    /// the live matches, not to every match since startup.
    /// </summary>
    public int Evict(DateTimeOffset now)
    {
        var retention = TimeSpan.FromMinutes(Math.Max(0, _game.FinishedMatchRetentionMinutes));
        SweepRoomsAndChallenges(now, retention);
        var dropped = new List<MatchState>();
        foreach (var m in _matches.Values)
        {
            var finished = !m.IsActive && (m.EndedAt ?? m.CreatedAt) <= now - retention;
            var neverStarted = m.Phase == MatchPhase.Lobby && m.StartedAt is null && m.CreatedAt <= now - TimeSpan.FromHours(1);
            if ((finished || neverStarted) && _matches.TryRemove(m.MatchId, out _))
            {
                dropped.Add(m);
            }
        }

        if (dropped.Count == 0)
        {
            return 0;
        }

        lock (_indexGate)
        {
            foreach (var playerId in dropped.SelectMany(m => m.Players).Where(p => !p.IsBot).Select(p => p.PlayerId).Distinct())
            {
                if (_matchesByPlayer.TryGetValue(playerId, out var ids))
                {
                    var keep = ids.Where(_matches.ContainsKey).ToArray();
                    if (keep.Length == 0)
                    {
                        _matchesByPlayer.TryRemove(playerId, out _);
                    }
                    else
                    {
                        _matchesByPlayer[playerId] = keep;
                    }
                }
            }
        }

        return dropped.Count;
    }

    /// <summary>
    /// Rooms and challenges are kept in memory only while they can still matter: closed or expired ones go (with their code and link
    /// indexes) once the retention has passed, so memory and the room-code space don't fill up with every room ever made.
    /// </summary>
    private void SweepRoomsAndChallenges(DateTimeOffset now, TimeSpan retention)
    {
        var cutoff = now - retention;
        foreach (var room in _store.Rooms.Values)
        {
            var live = room.MatchId is { } id && _matches.TryGetValue(id, out var m) && m.IsActive;
            if (!live && (room.Status == RoomStatus.Closed || room.ExpiresAt <= cutoff) && room.ExpiresAt <= now && _store.Rooms.TryRemove(room.Id, out _))
            {
                _store.RoomIdByCode.TryRemove(new KeyValuePair<string, string>(room.Code, room.Id));
            }
        }

        foreach (var challenge in _store.Challenges.Values)
        {
            var settled = challenge.Status != ChallengeStatus.Pending ? challenge.CreatedAt : challenge.ExpiresAt;
            var done = challenge.Status != ChallengeStatus.Pending || challenge.ExpiresAt <= now;
            if (done && settled <= cutoff && challenge.ExpiresAt <= cutoff && _store.Challenges.TryRemove(challenge.Id, out _))
            {
                _store.ChallengeIdByToken.TryRemove(new KeyValuePair<string, string>(challenge.Token, challenge.Id));
            }
        }
    }

    private void OnDeadline(MatchState s, List<GameEvent> events)
    {
        switch (s.Phase)
        {
            case MatchPhase.Lobby:
                if (s.StartedAt is not null)
                {
                    StartWhenEverybodyIsIn(s, events);
                }

                break;
            case MatchPhase.TargetSelection:
            case MatchPhase.FingerSelection:
                OnPickClockOut(s, events);
                break;
            case MatchPhase.Reveal:
                if (s.Score.IsComplete)
                {
                    BeginSlapPhaseOrComplete(s, events);
                }
                else if (ClockOut(s, _clock.UtcNow))
                {
                    EndOnTime(s, events);
                }
                else if (!TryBeginRedrop(s, events))
                {
                    BeginRound(s, events, s.RoundIndex + 1);
                }

                break;
            case MatchPhase.SlapDuel:
                OnDuelDeadline(s, events);
                break;
        }
    }

    private static bool ClockOut(MatchState s, DateTimeOffset now) => s.EndsAt is { } end && now >= end;

    /// <summary>
    /// The match clock ran out. Elimination: the first to escape is the champion (as when the round cap is reached); nobody escaped is a
    /// draw between everyone still seated. Score formats: a single leader wins; players level at the top draw and share the win prize
    /// equally (<see cref="MatchState.SharedDraw"/>). A draw has no slap duel; a win runs the room's slap duel as usual. The unfinished
    /// round is dropped (open bids are given back). Out of time before any round was decided: called off, nobody wins or loses.
    /// </summary>
    private void EndOnTime(MatchState s, List<GameEvent> events)
    {
        s.TimeUp = true;
        if (!s.Rounds.Any(r => r.Result is not null))
        {
            CancelBeforeStart(s, events, "Time ran out before a round was decided, so the match was called off. Nobody won or lost anything.");
            return;
        }

        var seated = s.ActivePlayers.Select(p => p.PlayerId).ToList();
        var gone = s.Players.Where(p => !p.Active && !p.Escaped).Select(p => p.PlayerId).ToList();
        if (IsElimination(s))
        {
            var escaped = s.Score.EscapeOrder.ToList();
            var remaining = seated.Where(id => !escaped.Contains(id)).ToList();
            var standings = escaped.Concat(remaining).Concat(gone.Where(id => !escaped.Contains(id) && !remaining.Contains(id))).ToList();
            s.Score = escaped.Count == 0
                ? s.Score with { IsComplete = true, Outcome = MatchOutcome.Drawn, Winners = Array.Empty<string>(), Standings = standings }
                : s.Score with { IsComplete = true, Outcome = MatchOutcome.Won, Winners = new[] { escaped[0] }, LastLoser = remaining.Count == 1 ? remaining[0] : null, Standings = standings };
            if (escaped.Count == 0)
            {
                s.SharedDraw = remaining;
            }
        }
        else
        {
            var top = seated.Select(id => s.Score.Scores.GetValueOrDefault(id)).DefaultIfEmpty(0).Max();
            var leaders = seated.Where(id => s.Score.Scores.GetValueOrDefault(id) == top).OrderBy(id => id, StringComparer.Ordinal).ToList();
            var standings = seated.OrderByDescending(id => s.Score.Scores.GetValueOrDefault(id)).ThenBy(id => id, StringComparer.Ordinal).Concat(gone).ToList();
            if (leaders.Count == 1)
            {
                s.Score = s.Score with { IsComplete = true, Outcome = MatchOutcome.Won, Winners = leaders, Standings = standings };
            }
            else
            {
                s.Score = s.Score with { IsComplete = true, Outcome = MatchOutcome.Drawn, Winners = Array.Empty<string>(), Standings = standings };
                s.SharedDraw = leaders;
            }
        }

        BeginSlapPhaseOrComplete(s, events);
    }

    /// <summary>The people who haven't made this phase's move yet (the lobby: who hasn't opened the table).</summary>
    private static List<MatchPlayer> WaitingFor(MatchState s) => s.Phase switch
    {
        MatchPhase.Lobby => s.Players.Where(p => !p.IsBot && p.Active && !p.Joined).ToList(),
        MatchPhase.TargetSelection when s.Round is { } r => s.ActivePlayers.Where(p => !r.TargetLocked.Contains(p.PlayerId)).ToList(),
        MatchPhase.FingerSelection when s.Round is { } r => s.ActivePlayers.Where(p => !r.FingerLocked.Contains(p.PlayerId)).ToList(),
        _ => new List<MatchPlayer>(),
    };

    /// <summary>
    /// The lobby countdown ran out: start once everybody has opened the table. Until <see cref="MatchState.LobbyWaitUntil"/> it keeps
    /// waiting (re-checking every second); then anyone who never came is taken off the table without penalty, and if fewer than two
    /// players are left the match is called off (nobody wins or loses anything).
    /// </summary>
    private void StartWhenEverybodyIsIn(MatchState s, List<GameEvent> events)
    {
        var missing = WaitingFor(s);
        var now = _clock.UtcNow;
        if (missing.Count > 0 && now < (s.LobbyWaitUntil ?? now))
        {
            s.PhaseDeadline = now.AddSeconds(1);
            EmitState(s, events);
            return;
        }

        foreach (var p in missing)
        {
            p.Active = false;
            p.SatOut = true;
        }

        var seated = s.ActivePlayers.ToList();
        if (missing.Count > 0 && (seated.Count < 2 || seated.All(p => p.IsBot)))
        {
            var names = string.Join(", ", missing.Select(p => p.DisplayName));
            CancelBeforeStart(s, events, $"{names} didn't join the table, so the match was called off. Nobody lost anything.");
            return;
        }

        if (missing.Count > 0)
        {
            Emit(s, events, EventTypes.PlayerPresenceChanged, new { playerIds = missing.Select(p => p.PlayerId), noShow = true });
        }

        BeginRound(s, events, 1);
    }

    /// <summary>
    /// Called off before a round was played: no winner, no rewards, no record against anybody. <paramref name="leftBy"/>: a player walked
    /// out (the match is kept in their history as abandoned, and a story level counts as not won).
    /// </summary>
    private void CancelBeforeStart(MatchState s, List<GameEvent> events, string reason, string? leftBy = null)
    {
        s.CancelReason = reason;
        ReleaseOpenBids(s, "auction_refund_cancelled");

        s.Score = s.Score with { IsComplete = true, Outcome = MatchOutcome.Drawn, Winners = Array.Empty<string>(), Standings = Array.Empty<string>() };
        s.Phase = MatchPhase.Abandoned;
        s.PhaseDeadline = null;
        s.EndedAt = _clock.UtcNow;
        if (leftBy is not null)
        {
            s.AbandonedBy = leftBy;
            Finish(s, rewards: false, missions: false);
            return;
        }

        Emit(s, events, EventTypes.MatchCompleted, BuildResult(s));
        EmitState(s, events);
        CloseRoom(s);
        NotifyEnded(s);
    }

    /// <summary>
    /// A pick's soft clock ran out. Nobody is played for: the first time, everyone still choosing is nudged (the table sees who it is
    /// waiting for) and the clock extends by the pace's AFK limit; when that runs out too, whoever still hasn't moved forfeits and leaves
    /// the table, and the round goes on for the rest. Computer players simply make their move.
    /// </summary>
    private void OnPickClockOut(MatchState s, List<GameEvent> events)
    {
        var round = s.Round!;
        var phase = s.Phase;
        foreach (var bot in WaitingFor(s).Where(p => p.IsBot))
        {
            BotMoveNow(s, round, bot);
        }

        var humans = WaitingFor(s);
        if (humans.Count == 0)
        {
            AdvanceIfEveryoneLocked(s, events);
            return;
        }

        if (!s.Overtime)
        {
            s.Overtime = true;
            s.PhaseDeadline = _clock.UtcNow.AddSeconds(s.Pace.AfkSeconds);
            Emit(s, events, EventTypes.Nudge, new { phase = phase.ToString(), playerIds = humans.Select(p => p.PlayerId), forfeitAt = s.PhaseDeadline });
            EmitState(s, events);
            return;
        }

        foreach (var p in humans)
        {
            if (!s.IsActive || s.Phase != phase)
            {
                return;
            }

            _log.LogInformation("Player {PlayerId} did not move in {MatchId} and forfeits", p.PlayerId, s.MatchId);
            Abandon(s, events, p.PlayerId);
        }

        if (s.IsActive && s.Phase == phase)
        {
            AdvanceIfEveryoneLocked(s, events);
        }
    }

    private void AdvanceIfEveryoneLocked(MatchState s, List<GameEvent> events)
    {
        if (s.Round is not { } round)
        {
            return;
        }

        if (s.Phase == MatchPhase.TargetSelection && s.ActivePlayers.All(p => round.TargetLocked.Contains(p.PlayerId)))
        {
            EndTargetPhase(s, events);
        }
        else if (s.Phase == MatchPhase.FingerSelection && s.ActivePlayers.All(p => round.FingerLocked.Contains(p.PlayerId)))
        {
            EndFingerPhase(s, events);
        }
        else
        {
            EmitState(s, events);
        }
    }

    /// <summary>A computer player that hasn't moved yet moves at once (its own rule: a reachable number, then a random hand at most it).</summary>
    private void BotMoveNow(MatchState s, RoundState round, MatchPlayer bot)
    {
        if (s.Phase == MatchPhase.TargetSelection)
        {
            RefreshSnapshot(s, round);
            var available = round.Snapshot!.Targets.Where(t => t.Status == TargetStatus.Reachable).Select(t => t.Target).ToList();
            if (available.Count == 0)
            {
                available = round.Snapshot.FeasibleTargets.ToList();
            }

            round.Targets[bot.PlayerId] = available[s.Rng.Next(available.Count)];
            round.TargetLocked.Add(bot.PlayerId);
            RefreshSnapshot(s, round);
        }
        else if (s.Phase == MatchPhase.FingerSelection && round.Targets.TryGetValue(bot.PlayerId, out var target))
        {
            round.Fingers[bot.PlayerId] = BotBrain.ChooseFinger(ToRoundState(bot), target, s.ActivePlayers.Select(ToRoundState).ToList(), s.Ruleset, bot.Difficulty ?? BotDifficulty.Sharp, s.Rng, RecentHands(s, bot.PlayerId));
            round.FingerLocked.Add(bot.PlayerId);
        }
    }

    private void CheckAbandonment(MatchState s, List<GameEvent> events, DateTimeOffset now)
    {
        if (s.Phase == MatchPhase.Lobby)
        {
            return;
        }

        if (s.Phase == MatchPhase.SlapDuel)
        {
            return; // a missing loser just doesn't press (Frozen); a missing slapper doesn't slap
        }

        foreach (var p in s.Players.Where(p => !p.IsBot && p.Active && !p.HubConnected))
        {
            if ((now - p.LastSeenAt).TotalSeconds > _game.ReconnectGraceSeconds)
            {
                _log.LogInformation("Player {PlayerId} abandoned match {MatchId} after reconnect grace", p.PlayerId, s.MatchId);
                Abandon(s, events, p.PlayerId);
                return;
            }
        }
    }

    private void RunBots(MatchState s, List<GameEvent> events, DateTimeOffset now)
    {
        if (!_flags.BotsEnabled || s.Round is null)
        {
            return;
        }

        if (!s.BotActions.Exists(a => a.DueAt <= now && a.Phase == s.Phase && a.RoundIndex == s.RoundIndex))
        {
            return; // the common case on most ticks: nothing to allocate
        }

        var due = s.BotActions.Where(a => a.DueAt <= now && a.Phase == s.Phase && a.RoundIndex == s.RoundIndex).ToList();
        foreach (var action in due)
        {
            s.BotActions.Remove(action);
            var bot = s.FindPlayer(action.PlayerId);
            if (bot is null || !bot.Active)
            {
                continue;
            }

            var round = s.Round;
            var roster = s.ActivePlayers.Select(ToRoundState).ToList();
            if (action.Phase == MatchPhase.TargetSelection && !round.TargetLocked.Contains(bot.PlayerId))
            {
                // A welcome game: the bot calls after the player has (so they get first pick of the numbers). If they never call, the
                // pick clock moves the bot as usual.
                if (s.Welcome && s.ActivePlayers.Any(p => !p.IsBot && !round.TargetLocked.Contains(p.PlayerId)))
                {
                    s.BotActions.Add(new BotAction { PlayerId = bot.PlayerId, Phase = s.Phase, RoundIndex = s.RoundIndex, DueAt = now.AddMilliseconds(400) });
                    continue;
                }

                RefreshSnapshot(s, round);
                int target;
                if (MindFor(s, bot) is { } mind)
                {
                    if (MindTarget(s, round, bot, mind, roster) is not { } chosen)
                    {
                        continue; // nothing available: the deadline auto-selects, as for a person
                    }

                    target = chosen;
                }
                else
                {
                    var dist = TargetDistribution.Targets(roster, s.Ruleset);
                    target = BotBrain.ChooseTarget(round.Snapshot!, dist, bot.Difficulty ?? BotDifficulty.Sharp, s.Rng);
                }

                var check = RulesEngine.ValidateTargetSelection(new TargetSelection(bot.PlayerId, target), BuildContext(s, round));
                if (!check.IsValid)
                {
                    _log.LogWarning("Bot {Bot} produced invalid target {Target}: {Code}", bot.PlayerId, target, check.Code);
                    continue;
                }

                round.Targets[bot.PlayerId] = target;
                round.TargetLocked.Add(bot.PlayerId);
                RefreshSnapshot(s, round);
                Emit(s, events, EventTypes.TargetStateChanged, new { playerId = bot.PlayerId, target, locked = true });
                if (s.ActivePlayers.All(p => round.TargetLocked.Contains(p.PlayerId)))
                {
                    EndTargetPhase(s, events);
                    return;
                }

                EmitState(s, events);
            }
            else if (action.Phase == MatchPhase.FingerSelection && !round.FingerLocked.Contains(bot.PlayerId))
            {
                // Every bot (story characters included) lays a random hand, never above the number it called, and never peeks.
                var ownTarget = round.Targets[bot.PlayerId];
                var finger = BotBrain.ChooseFinger(ToRoundState(bot), ownTarget, roster, s.Ruleset, bot.Difficulty ?? BotDifficulty.Sharp, s.Rng, RecentHands(s, bot.PlayerId));
                var check = RulesEngine.ValidateFingerSelection(new FingerSelection(bot.PlayerId, finger), ToRoundState(bot), s.Ruleset);
                if (!check.IsValid)
                {
                    _log.LogWarning("Bot {Bot} produced invalid finger {Finger}: {Code}", bot.PlayerId, finger, check.Code);
                    continue;
                }

                round.Fingers[bot.PlayerId] = finger;
                round.FingerLocked.Add(bot.PlayerId);
                Emit(s, events, EventTypes.FingerSelectionLocked, new { playerId = bot.PlayerId });
                if (s.ActivePlayers.All(p => round.FingerLocked.Contains(p.PlayerId)))
                {
                    EndFingerPhase(s, events);
                    return;
                }

                EmitState(s, events);
            }
        }
    }

    private void ScheduleBots(MatchState s)
    {
        s.BotActions.RemoveAll(a => a.RoundIndex != s.RoundIndex || a.Phase != s.Phase);
        foreach (var bot in s.ActivePlayers.Where(p => p.IsBot))
        {
            if (MindFor(s, bot) is { } mind)
            {
                s.BotActions.Add(new BotAction { PlayerId = bot.PlayerId, Phase = s.Phase, RoundIndex = s.RoundIndex, DueAt = _clock.UtcNow.AddMilliseconds(MindDelayMs(s, mind)) });
                continue;
            }

            var (min, max) = bot.Difficulty switch
            {
                BotDifficulty.Chill => (2.5, 5.0),
                BotDifficulty.Oga => (0.8, 2.0),
                _ => (1.5, 3.5),
            };
            var delay = (min + s.Rng.NextDouble() * (max - min)) * s.Pace.BotDelayScale;
            s.BotActions.Add(new BotAction { PlayerId = bot.PlayerId, Phase = s.Phase, RoundIndex = s.RoundIndex, DueAt = _clock.UtcNow.AddSeconds(delay) });
        }
    }

    // ------------------------------------------------------------------
    // Phase transitions
    // ------------------------------------------------------------------

    private void BeginRound(MatchState s, List<GameEvent> events, int index)
    {
        var now = _clock.UtcNow;
        var round = new RoundState { Index = index, StartedAt = now };
        s.RoundIndex = index;
        s.Round = round;
        s.Rounds.Add(round);
        s.Phase = MatchPhase.TargetSelection;
        s.Overtime = false;
        s.MissStreak = 0;
        s.FreshNumberVotes.Clear();
        s.PhaseDeadline = now.AddSeconds(s.Ruleset.TargetSelectionSeconds);
        if (s.EndsAt is null && s.Ruleset.TimeLimitSeconds is { } limit)
        {
            s.EndsAt = now.AddSeconds(limit);
        }

        RefreshSnapshot(s, round);
        if (s.AuctionEnabled && _flags.AuctionEnabled)
        {
            OpenAuctions(s, round);
        }

        ScheduleBots(s);
        Emit(s, events, EventTypes.RuleSnapshotPublished, round.Snapshot!);
        foreach (var a in round.Auctions.Values)
        {
            Emit(s, events, EventTypes.AuctionStateChanged, BuildAuctionView(s, a));
        }

        EmitState(s, events);
    }

    /// <summary>After this many misses in a row the players are offered fresh numbers (both must agree); at <see cref="LoopBreakAt"/> the table re-picks by itself.</summary>
    public const int LoopOfferAt = 3;
    public const int LoopBreakAt = 8;

    /// <summary>
    /// The loop offer: a player agrees to drop their numbers and pick fresh ones. When every person at the table agreed (computer
    /// players always do), the redrop is abandoned and a new round starts with a fresh number pick.
    /// </summary>
    public Task<ActionOutcome> VoteFreshNumbersAsync(string matchId, string playerId) => WithMatch(matchId, (s, events) =>
    {
        var me = s.FindPlayer(playerId);
        if (me is null || !me.Active || me.IsBot)
        {
            return Reject(s, events, playerId, ValidationResult.Fail(RuleErrorCodes.PlayerNotInRound, "You are not at this table."), null);
        }

        if (s.Phase != MatchPhase.FingerSelection || s.MissStreak < LoopOfferAt)
        {
            return Reject(s, events, playerId, ValidationResult.Fail(RuleErrorCodes.WrongPhase, "Fresh numbers are offered after a few misses in a row."), null);
        }

        s.FreshNumberVotes.Add(playerId);
        Emit(s, events, EventTypes.FreshNumbersOffered, new { playerId, votes = s.FreshNumberVotes.ToList() });
        if (s.ActivePlayers.Where(p => !p.IsBot).All(p => s.FreshNumberVotes.Contains(p.PlayerId)))
        {
            BeginRound(s, events, s.RoundIndex + 1);
        }
        else
        {
            EmitState(s, events);
        }

        return Accept(s, playerId, null);
    });

    /// <summary>
    /// After a miss (nobody hit the total) the table drops again at once: a new round that keeps every player's number and goes straight to
    /// finger selection. Falls back to a normal round when the roster changed (someone left) or for story levels.
    /// </summary>
    private bool TryBeginRedrop(MatchState s, List<GameEvent> events)
    {
        var previous = s.Round;
        if (!_game.RedropOnMiss || s.Story is not null || previous?.Result is not { Winners.Count: 0 })
        {
            return false;
        }

        // Going round in circles: after LoopBreakAt misses the table picks fresh numbers by itself.
        if (s.MissStreak >= LoopBreakAt)
        {
            Emit(s, events, EventTypes.FreshNumbersOffered, new { forced = true, misses = s.MissStreak });
            return false;
        }

        var active = s.ActivePlayers.ToList();
        if (active.Count == 0 || active.Any(p => !previous.Targets.ContainsKey(p.PlayerId)))
        {
            return false;
        }

        // No-repeat can make a kept number impossible (0 after someone showed a fist, the top after someone showed 5): then
        // everyone picks again, as in a normal round.
        var feasible = RulesEngine.GetFeasibleTargets(active.Select(ToRoundState).ToList(), s.Ruleset).ToHashSet();
        if (active.Any(p => !feasible.Contains(previous.Targets[p.PlayerId])))
        {
            return false;
        }

        var now = _clock.UtcNow;
        var round = new RoundState { Index = s.RoundIndex + 1, StartedAt = now, LockClosedAt = now };
        foreach (var p in active)
        {
            round.Targets[p.PlayerId] = previous.Targets[p.PlayerId];
            round.TargetLocked.Add(p.PlayerId);
        }

        foreach (var (target, owner) in previous.Reserved.Where(r => round.Targets.GetValueOrDefault(r.Value, -1) == r.Key))
        {
            round.Reserved[target] = owner;
        }

        s.RoundIndex = round.Index;
        s.Round = round;
        s.Rounds.Add(round);
        s.Phase = MatchPhase.FingerSelection;
        s.Overtime = false;
        s.PhaseDeadline = now.AddSeconds(s.Ruleset.FingerSelectionSeconds);
        RefreshSnapshot(s, round);
        ScheduleBots(s);
        Emit(s, events, EventTypes.RuleSnapshotPublished, round.Snapshot!);
        Emit(s, events, EventTypes.RoundLockClosed, new { phase = "TargetSelection", targets = round.Targets.ToDictionary(), redrop = true });
        EmitState(s, events);
        return true;
    }

    private void OpenAuctions(MatchState s, RoundState round)
    {
        var roster = s.ActivePlayers.Select(ToRoundState).ToList();
        var dist = TargetDistribution.Targets(roster, s.Ruleset);
        var snapshot = round.Snapshot!;
        var closesAt = round.StartedAt.AddSeconds(Math.Min(s.Ruleset.AuctionSeconds, s.Ruleset.TargetSelectionSeconds));
        foreach (var t in snapshot.Targets.Where(t => t.Status == TargetStatus.Reachable))
        {
            var price = _pricing.Price(t.Target, dist.GetValueOrDefault(t.Target), snapshot.FeasibleTargets.Count, snapshot.PlayerCount, 0);
            var id = $"{s.MatchId}:{round.Index}:{t.Target}";
            round.Auctions[id] = new AuctionRecord
            {
                AuctionId = id,
                Target = t.Target,
                OpeningPrice = price.OpeningPrice,
                MinIncrement = price.MinIncrement,
                ReasonCode = price.ReasonCode,
                DemandLabel = price.DemandLabel,
                Explanation = price.Explanation,
                FormulaVersion = price.FormulaVersion,
                Probability = price.Probability,
                OpenedAt = round.StartedAt,
                ClosesAt = closesAt,
            };
        }
    }

    private void EndTargetPhase(MatchState s, List<GameEvent> events)
    {
        var round = s.Round!;
        round.LockClosedAt = _clock.UtcNow;

        // 1. Settle auctions: winners get the number for this round, losers are refunded.
        foreach (var auction in round.Auctions.Values.Where(a => a.Status == "Open"))
        {
            if (auction.Bids.Count == 0)
            {
                auction.Status = "NoBids";
                continue;
            }

            var resolution = RulesEngine.ResolveReservationAuction(auction.ToRulesState(), auction.RuleBids(), s.Ruleset);
            auction.WinnerPlayerId = resolution.WinnerPlayerId;
            auction.WinningAmount = resolution.WinningAmount;
            foreach (var (playerId, holds) in auction.HoldsByPlayer)
            {
                var won = playerId == resolution.WinnerPlayerId;
                var settle = holds.ToList();
                var auctionId = auction.AuctionId;
                Defer(s, () =>
                {
                    foreach (var holdId in settle)
                    {
                        if (won)
                        {
                            _economy.CaptureHold(holdId, "auction_charge", "auction", auctionId);
                        }
                        else
                        {
                            _economy.ReleaseHold(holdId, "auction_refund");
                        }
                    }
                });

                var amount = auction.Bids.Concat(Enumerable.Empty<BidRecord>()).Where(b => b.PlayerId == playerId).Sum(b => b.Amount);
                var current = s.AuctionLedger.GetValueOrDefault(playerId);
                s.AuctionLedger[playerId] = won ? (current.Spent + resolution.WinningAmount, current.Refunded) : (current.Spent, current.Refunded + amount);
            }

            // Marked settled only once every hold is captured or released: a failure part-way leaves it open, and its remaining holds
            // are released when the match ends (ReleaseOpenBids) instead of being stranded.
            auction.Status = "Settled";

            if (resolution.WinnerPlayerId is { } winner)
            {
                round.Reserved[auction.Target] = winner;
                round.Targets[winner] = auction.Target;
                round.TargetLocked.Add(winner);
            }

            Emit(s, events, EventTypes.AuctionSettled, BuildAuctionView(s, auction));
        }

        // 2. Anyone without a locked number gets their provisional pick, or a random reachable one, and we record it.
        foreach (var p in s.ActivePlayers)
        {
            if (round.TargetLocked.Contains(p.PlayerId))
            {
                continue;
            }

            if (!round.Targets.ContainsKey(p.PlayerId))
            {
                RefreshSnapshot(s, round);
                var available = round.Snapshot!.Targets.Where(t => t.Status == TargetStatus.Reachable).Select(t => t.Target).ToList();
                if (available.Count == 0)
                {
                    available = round.Snapshot.FeasibleTargets.ToList();
                }

                round.Targets[p.PlayerId] = available[s.Rng.Next(available.Count)];
                round.AutoTarget.Add(p.PlayerId);
            }

            round.TargetLocked.Add(p.PlayerId);
        }

        s.Phase = MatchPhase.FingerSelection;
        s.Overtime = false;
        s.PhaseDeadline = _clock.UtcNow.AddSeconds(s.Ruleset.FingerSelectionSeconds);
        RefreshSnapshot(s, round);
        ScheduleBots(s);
        Emit(s, events, EventTypes.RoundLockClosed, new { phase = "TargetSelection", targets = round.Targets.ToDictionary() });
        EmitState(s, events);
    }

    private void EndFingerPhase(MatchState s, List<GameEvent> events)
    {
        var round = s.Round!;
        foreach (var p in s.ActivePlayers)
        {
            if (!round.Fingers.ContainsKey(p.PlayerId))
            {
                // Out of time: a bot follows its own rule (random, at most its number); a person gets any legal value.
                var legal = RulesEngine.GetFeasibleFingerValues(ToRoundState(p), s.Ruleset).LegalValues;
                round.Fingers[p.PlayerId] = p.IsBot && round.Targets.TryGetValue(p.PlayerId, out var botTarget)
                    ? BotBrain.ChooseFinger(ToRoundState(p), botTarget, s.ActivePlayers.Select(ToRoundState).ToList(), s.Ruleset, p.Difficulty ?? BotDifficulty.Sharp, s.Rng, RecentHands(s, p.PlayerId))
                    : legal[s.Rng.Next(legal.Count)];
                round.AutoFinger.Add(p.PlayerId);
            }

            round.FingerLocked.Add(p.PlayerId);
        }

        ApplyShapeshift(s, round, events);

        var inputs = s.ActivePlayers.Select(p => new PlayerRoundInput(
            p.PlayerId,
            round.Targets[p.PlayerId],
            round.Fingers[p.PlayerId],
            p.LastFingerValue,
            p.IsBot,
            round.AutoTarget.Contains(p.PlayerId) || round.AutoFinger.Contains(p.PlayerId))).ToList();
        round.Inputs.AddRange(inputs);

        var result = RulesEngine.ResolveRound(new RoundInput(s.Ruleset, round.Index, inputs));
        round.Result = result;
        round.RevealedAt = _clock.UtcNow;
        s.MissStreak = result.Winners.Count == 0 ? s.MissStreak + 1 : 0;
        s.Score = RulesEngine.ResolveMatchScore(s.Score, result);

        // Minds learn from the reveal with the finger-phase view (everyone's previous finger still in place).
        ObserveStoryRound(s, round, result);

        foreach (var p in s.ActivePlayers)
        {
            p.LastFingerValue = round.Fingers[p.PlayerId];
        }

        PayEntryRewards(s);
        ApplyEscapes(s, result, events);

        foreach (var winner in result.Winners)
        {
            if (s.FindPlayer(winner) is { } hitter)
            {
                // Bots earn Round Points too, so they rank on the same leaderboard; they never earn coins.
                Reward(s, winner, $"Round {round.Index} hit", Currency.RoundPoints, _rewards.RoundHitRoundPoints, "reward_round_hit", $"{s.MatchId}:{round.Index}:hit:rp:{winner}");
                if (!hitter.IsBot)
                {
                    HoldCoins(s, winner, $"Round {round.Index} hit", _rewards.RoundHitGameCoins, "reward_round_hit", $"{s.MatchId}:{round.Index}:hit:gc:{winner}");
                }
            }
        }

        s.Phase = MatchPhase.Reveal;
        s.PhaseDeadline = _clock.UtcNow.AddSeconds(s.Pace.RevealSeconds);
        Emit(s, events, EventTypes.RevealStarted, new { fingers = round.Fingers.ToDictionary(), targets = round.Targets.ToDictionary() });
        Emit(s, events, EventTypes.RoundResolved, ToResultView(result));
        Emit(s, events, EventTypes.ScoreUpdated, new { scores = s.Score.Scores, roundsPlayed = s.Score.RoundsPlayed, isComplete = s.Score.IsComplete });
        EmitState(s, events);
    }

    /// <summary>Called (outside the match lock, on the thread pool) with the player ids when a match ends: live leaderboard and presence.</summary>
    public Action<IReadOnlyList<string>>? MatchEnded { get; set; }

    /// <summary>
    /// A match that ends while bids are still open (someone left during a number pick) gives every bidder's held coins back now,
    /// instead of leaving them held until the stale-hold sweeper runs.
    /// </summary>
    private void ReleaseOpenBids(MatchState s, string reasonCode)
    {
        if (s.Round is not { } round)
        {
            return;
        }

        foreach (var auction in round.Auctions.Values.Where(a => a.Status == "Open"))
        {
            var holds = auction.HoldsByPlayer.Values.SelectMany(h => h).ToList();
            Defer(s, () => holds.ForEach(h => _economy.ReleaseHold(h, reasonCode)));
            auction.HoldsByPlayer.Clear();
            auction.Status = "NoBids";
        }
    }

    private void Complete(MatchState s, List<GameEvent> events)
    {
        ReleaseOpenBids(s, "auction_refund_match_over");
        s.Phase = MatchPhase.Completed;
        s.PhaseDeadline = null;
        s.EndedAt = _clock.UtcNow;
        Finish(s, rewards: true);
    }

    /// <summary>
    /// The end of a match, in two steps. Under the lock (here): the match is over at once (nobody can act in it any more, its players are
    /// free for another, the room reopens). Just after the lock: rewards and stats, the story and missions, then the result goes out,
    /// then the history is written. Each player's rewards are their own transaction, so this used to hold the match lock for several
    /// database round trips.
    /// </summary>
    private void Finish(MatchState s, bool rewards, bool missions = true)
    {
        AssignPlacements(s);
        s.Finalizing = true;
        CloseRoom(s);
        Defer(s, () =>
        {
            if (rewards)
            {
                ApplyMatchEndRewardsAndStats(s);
            }

            FinishStory(s);
            if (missions)
            {
                FinishMissions(s);
            }

            MatchResultView result;
            List<RoundResultView> rounds;
            lock (s.Lock)
            {
                s.Finalizing = false;
                result = BuildResult(s);
                rounds = s.Rounds.Where(r => r.Result is not null).Select(r => ToResultView(r.Result!)).ToList();
                var events = new List<GameEvent>();
                Emit(s, events, EventTypes.MatchCompleted, result);
                EmitState(s, events);
                events.ForEach(s.Outbox.Enqueue);
            }

            _history.Record(s, result, rounds);
            NotifyEnded(s);
        });
    }

    /// <summary>Queues database work to run just after the match lock is released (see <see cref="MatchState.Effects"/>).</summary>
    private static void Defer(MatchState s, Action effect) => s.Effects.Enqueue(effect);

    /// <summary>Set at startup: a tournament game is over; its points go on the standings (Game/Tournaments.cs).</summary>
    public Action<MatchState>? TournamentEnded { get; set; }

    /// <summary>Whether the table's chat is open (Game/MatchChat.cs): games between people only.</summary>
    public Func<MatchState, bool>? ChatOpen { get; set; }

    /// <summary>Gbedu Hour: how many times its Round Points a match pays now (Game/GbeduHour.cs); unset or 1 means as usual.</summary>
    public Func<MatchState, int>? GbeduMultiplier { get; set; }

    /// <summary>Set at startup: a Lagos Life staked match is over; its result goes to Vatar (Payments/LagosStakedMatches.cs).</summary>
    public Action<MatchState>? LagosStakeEnded { get; set; }

    private void NotifyEnded(MatchState s)
    {
        if (s.TournamentId is not null && TournamentEnded is { } scored)
        {
            try
            {
                scored(s);
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "Recording tournament game {MatchId} failed", s.MatchId);
            }
        }

        if (s.LagosStake is not null && LagosStakeEnded is { } settle)
        {
            try
            {
                settle(s);
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "Settling Lagos Life match for {MatchId} failed", s.MatchId);
            }
        }

        if (MatchEnded is { } handler)
        {
            var ids = s.Players.Select(p => p.PlayerId).ToList();
            _ = Task.Run(() =>
            {
                try
                {
                    handler(ids);
                }
                catch (Exception ex)
                {
                    _log.LogError(ex, "After-match handler failed for {MatchId}", s.MatchId);
                }
            });
        }
    }

    private void Abandon(MatchState s, List<GameEvent> events, string playerId)
    {
        var quitter = s.FindPlayer(playerId)!;
        quitter.Active = false;
        quitter.Abandoned = true;
        if (_store.Players.TryGetValue(playerId, out var record))
        {
            Defer(s, () =>
            {
                try
                {
                    _players.Update(record, r => r.Abandonments++);
                }
                catch (Exception ex)
                {
                    _log.LogError(ex, "Could not record the abandonment of {PlayerId} in {MatchId}", playerId, s.MatchId);
                }
            });
        }

        // Release any open auction holds for the quitter so credits are never stranded.
        if (s.Round is { } round)
        {
            foreach (var auction in round.Auctions.Values.Where(a => a.Status == "Open"))
            {
                if (auction.HoldsByPlayer.Remove(playerId, out var holds))
                {
                    Defer(s, () => holds.ForEach(h => _economy.ReleaseHold(h, "auction_refund_abandon")));
                    auction.Bids.RemoveAll(b => b.PlayerId == playerId);
                }
            }
        }

        var remaining = s.ActivePlayers.ToList();
        var played = s.Rounds.Any(r => r.Result is not null);
        if (!played)
        {
            // Left before a single round was decided: they beat nobody and nobody beat them.
            quitter.SatOut = true;
            if (remaining.Count < 2 || remaining.All(p => p.IsBot) || s.Ruleset.Mode == GameMode.OneVsOne)
            {
                CancelBeforeStart(s, events, $"{quitter.DisplayName} left before the first round, so the match was called off. Nobody won or lost anything.", playerId);
                return;
            }
        }

        if (IsElimination(s) && remaining.Count < 2)
        {
            // The quitter is the last loser; whoever is still seated escapes after the earlier escapees.
            var order = s.Score.EscapeOrder.Concat(remaining.Select(p => p.PlayerId)).ToList();
            var standings = order.Concat(s.Players.Where(p => p.Abandoned && !order.Contains(p.PlayerId)).Select(p => p.PlayerId)).ToList();
            s.Score = s.Score with
            {
                IsComplete = true,
                Outcome = order.Count == 0 ? MatchOutcome.Drawn : MatchOutcome.Won,
                Winners = order.Count == 0 ? Array.Empty<string>() : new[] { order[0] },
                EscapeOrder = order,
                LastLoser = playerId,
                Standings = standings,
            };
            s.AbandonedBy = playerId;
            AssignPlacements(s);
            BeginSlapPhaseOrComplete(s, events);
            return;
        }

        if (remaining.Count == 1 && played)
        {
            // Leaving early is losing: the one still seated wins and the slap duel runs as usual (a quitter used to keep their stake
            // coins by leaving before the end).
            var winner = remaining[0].PlayerId;
            s.Score = s.Score with
            {
                IsComplete = true,
                Outcome = MatchOutcome.Won,
                Winners = new[] { winner },
                LastLoser = playerId,
                Standings = new[] { winner }.Concat(s.Players.Where(p => p.PlayerId != winner).Select(p => p.PlayerId)).ToList(),
            };
            s.AbandonedBy = playerId;
            AssignPlacements(s);
            BeginSlapPhaseOrComplete(s, events);
            return;
        }

        if (s.Ruleset.Mode == GameMode.OneVsOne || remaining.Count < 2)
        {
            s.Score = s.Score with
            {
                IsComplete = true,
                Outcome = remaining.Count == 0 ? MatchOutcome.Drawn : MatchOutcome.Won,
                Winners = remaining.Select(p => p.PlayerId).ToList(),
                Standings = remaining.Select(p => p.PlayerId).Concat(s.Players.Where(p => !p.Active).Select(p => p.PlayerId)).ToList(),
            };
            s.AbandonedBy = playerId;
            ReleaseOpenBids(s, "auction_refund_match_over");
            s.Phase = MatchPhase.Abandoned;
            s.PhaseDeadline = null;
            s.EndedAt = _clock.UtcNow;
            Finish(s, rewards: true);
            return;
        }

        if (s.Round is { } r)
        {
            r.Targets.Remove(playerId);
            r.TargetLocked.Remove(playerId);
            r.Fingers.Remove(playerId);
            r.FingerLocked.Remove(playerId);
            RefreshSnapshot(s, r);
        }

        Emit(s, events, EventTypes.PlayerPresenceChanged, new { playerId, connected = false, abandoned = true });
        EmitState(s, events);
    }

    private void CloseRoom(MatchState s)
    {
        if (s.RoomId is not null && _store.Rooms.TryGetValue(s.RoomId, out var room))
        {
            room.Status = RoomStatus.Open;
            room.MatchId = null;
        }
    }

    /// <summary>
    /// Room weight: the win prize grows with the number of opponents. Human opponents count 1, bots ½ (so filling a
    /// table with bots can't farm rewards), with a minimum of one opponent.
    /// </summary>
    private static double RoomWeight(MatchState s, string winnerId)
    {
        var opponents = s.Players.Where(p => p.PlayerId != winnerId && !p.SatOut).ToList();
        return Math.Max(1.0, opponents.Count(p => !p.IsBot) + 0.5 * opponents.Count(p => p.IsBot));
    }

    private void ApplyMatchEndRewardsAndStats(MatchState s)
    {
        foreach (var p in s.Players)
        {
            if (!_store.Players.TryGetValue(p.PlayerId, out var record))
            {
                continue;
            }

            try
            {
                // One transaction per player: their record and their match rewards commit together.
                _db.Tx(_ => ApplyEndOfMatch(s, p, record));
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "Recording the result of {MatchId} for {PlayerId} failed; nothing was applied for them", s.MatchId, p.PlayerId);
            }
        }
    }

    private void ApplyEndOfMatch(MatchState s, MatchPlayer p, Player record)
    {
        var won = s.Score.Winners.Contains(p.PlayerId);
        var drawn = s.Score.Outcome == MatchOutcome.Drawn;
        var escapedSafely = !won && p.Escaped;
        _players.Update(record, r =>
        {
            r.MatchesPlayed++;
            if (won)
            {
                r.Wins++;
                r.WinStreak++;
                r.BestWinStreak = Math.Max(r.BestWinStreak, r.WinStreak);
            }
            else if (drawn || escapedSafely)
            {
                // Escaping an elimination table is neither a win nor a loss.
                r.Draws++;
            }
            else
            {
                r.Losses++;
                r.WinStreak = 0;
            }
        });

        if (record.IsVatar && !p.Abandoned)
        {
            LagosWelcomeRewards(s, p, record, won, drawn);
        }

        // Coins earned along the way (entry, round hits) are paid now, and only to players who stayed to the end.
        if (!p.IsBot && !p.Abandoned && s.PendingCoins.TryGetValue(p.PlayerId, out var held))
        {
            foreach (var c in held)
            {
                Reward(s, p.PlayerId, c.Label, Currency.GameCoins, c.Amount, c.Reason, c.IdempotencyKey);
            }
        }

        if (!won && s.SharedDraw.Contains(p.PlayerId))
        {
            // Level at the top when the clock ran out: the win prize is shared equally between them (no streak, no Coin Boost).
            var share = 1.0 / s.SharedDraw.Count;
            var roomWeight = RoomWeight(s, p.PlayerId);
            Reward(s, p.PlayerId, "Draw on time (shared win)", Currency.RoundPoints, (long)Math.Round(_rewards.MatchWinRoundPoints * roomWeight * share), "reward_match_draw", $"{s.MatchId}:draw:rp:{p.PlayerId}");
            if (!p.IsBot && !p.Abandoned)
            {
                Reward(s, p.PlayerId, "Draw on time (shared win)", Currency.GameCoins, (long)Math.Round(_rewards.MatchWinGameCoins * roomWeight * share), "reward_match_draw", $"{s.MatchId}:draw:gc:{p.PlayerId}");
            }

            return;
        }

        if (!won)
        {
            // Group games pay the places too: 2nd half the win prize, 3rd a quarter (people who stayed, not bots).
            if (!p.IsBot && !p.Abandoned && s.Ruleset.Mode == GameMode.Group && p.Placement is 2 or 3)
            {
                var share = p.Placement == 2 ? 0.5 : 0.25;
                var prize = (long)Math.Round(_rewards.MatchWinGameCoins * RoomWeight(s, p.PlayerId) * share);
                Reward(s, p.PlayerId, p.Placement == 2 ? "2nd place" : "3rd place", Currency.GameCoins, prize, "reward_match_place", $"{s.MatchId}:place:gc:{p.PlayerId}");
            }

            return;
        }

        var weight = RoomWeight(s, p.PlayerId);
        var players = s.Players.Count;
        var label = players > 2 ? $"Match win ({players}-player room)" : "Match win";
        Reward(s, p.PlayerId, label, Currency.RoundPoints, (long)Math.Round(_rewards.MatchWinRoundPoints * weight), "reward_match_win", $"{s.MatchId}:win:rp:{p.PlayerId}");
        if (!p.IsBot)
        {
            var coins = (long)Math.Round(_rewards.MatchWinGameCoins * weight);
            Reward(s, p.PlayerId, label, Currency.GameCoins, coins, "reward_match_win", $"{s.MatchId}:win:gc:{p.PlayerId}");
            // The equipped character's Coin Boost: extra Game Coins only (never Round Points), inside the same computer-match cap.
            if (CharacterKits.Perk(_store.Catalog, record.EquippedCharacter, PerkKind.CoinBoost) is > 0 and var boost && coins > 0)
            {
                var name = _store.Catalog.GetValueOrDefault(record.EquippedCharacter!)?.Name ?? "Character";
                Reward(s, p.PlayerId, $"{name}'s Coin Boost (+{boost}%)", Currency.GameCoins, Math.Max(1, coins * boost / 100), "reward_perk_coins", $"{s.MatchId}:win:perk:{p.PlayerId}");
            }
        }

        if (record.WinStreak > 0 && record.WinStreak % _rewards.StreakLength == 0)
        {
            Reward(s, p.PlayerId, $"{record.WinStreak}-win streak", Currency.RoundPoints, _rewards.StreakBonusRoundPoints, "reward_streak", $"{s.MatchId}:streak:rp:{p.PlayerId}");
        }
    }

    /// <summary>
    /// Lagos Life: a player's first match win pays a one-time bonus (coins too, even against the computer, where Lagos Life matches pay
    /// none); losing a 1v1 by one point in one of the welcome games pays a small "good game". Neither counts on the Lagos Life board.
    /// </summary>
    private void LagosWelcomeRewards(MatchState s, MatchPlayer p, Player record, bool won, bool drawn)
    {
        if (won && record.Wins == 1)
        {
            Reward(s, p.PlayerId, "First win bonus!", Currency.RoundPoints, _lagos.FirstWinRoundPoints, "welcome_first_win", $"welcome:first-win:rp:{p.PlayerId}");
            Reward(s, p.PlayerId, "First win bonus!", Currency.GameCoins, _lagos.FirstWinGameCoins, "welcome_first_win", $"welcome:first-win:gc:{p.PlayerId}", faucet: false);
            return;
        }

        var mine = s.Score.Scores.GetValueOrDefault(p.PlayerId);
        var best = s.Score.Scores.Where(kv => kv.Key != p.PlayerId).Select(kv => kv.Value).DefaultIfEmpty(0).Max();
        if (!won && !drawn && s.Ruleset.Mode == GameMode.OneVsOne && record.MatchesPlayed <= _lagos.WelcomeGames && best - mine == 1)
        {
            Reward(s, p.PlayerId, "Good game: so close!", Currency.RoundPoints, _lagos.GoodGameRoundPoints, "welcome_good_game", $"{s.MatchId}:good-game:rp:{p.PlayerId}");
            Reward(s, p.PlayerId, "Good game: so close!", Currency.GameCoins, _lagos.GoodGameGameCoins, "welcome_good_game", $"{s.MatchId}:good-game:gc:{p.PlayerId}", faucet: false);
        }
    }

    private void AssignPlacements(MatchState s)
    {
        var standings = s.Score.Standings;
        for (var i = 0; i < standings.Count; i++)
        {
            if (s.FindPlayer(standings[i]) is { } p)
            {
                p.Placement = i + 1;
            }
        }
    }

    private static bool IsElimination(MatchState s) => s.Ruleset.Mode == GameMode.Group && s.Ruleset.GroupFormat == GroupFormat.Elimination;

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private ValidationResult? GuardAction(MatchState s, string playerId, int roundIndex, MatchPhase expected)
    {
        if (!_matches.ContainsKey(s.MatchId) || !s.IsActive || s.Phase == MatchPhase.Lobby)
        {
            return ValidationResult.Fail(RuleErrorCodes.MatchNotActive, "The match is not accepting actions right now.");
        }

        var player = s.FindPlayer(playerId);
        if (player is { Escaped: true })
        {
            return ValidationResult.Fail(RuleErrorCodes.PlayerNotInRound, "You escaped this table. Sit back and watch the others.");
        }

        if (player is null || !player.Active)
        {
            return ValidationResult.Fail(RuleErrorCodes.PlayerNotInRound, "You are not part of this round.");
        }

        if (roundIndex != s.RoundIndex)
        {
            return ValidationResult.Fail(RuleErrorCodes.StaleAction, $"Round {roundIndex} is over; the match is on round {s.RoundIndex}.");
        }

        if (s.Phase != expected)
        {
            return ValidationResult.Fail(RuleErrorCodes.WrongPhase, $"That action belongs to the {expected} phase; the match is in {s.Phase}.");
        }

        // A move says better than anything that the player is back.
        RunClocks(s);
        player.LastSeenAt = _clock.UtcNow;
        return null;
    }

    private static PlayerRoundState ToRoundState(MatchPlayer p) => new(p.PlayerId, p.LastFingerValue, p.Active, p.IsBot);

    /// <summary>A player's last three hands this match, newest first: a bot uses them to stay out of a pattern.</summary>
    private static List<int> RecentHands(MatchState s, string playerId)
    {
        var hands = new List<int>(3);
        for (var i = s.Rounds.Count - 1; i >= 0 && hands.Count < 3; i--)
        {
            if (s.Rounds[i] != s.Round && s.Rounds[i].Fingers.TryGetValue(playerId, out var f))
            {
                hands.Add(f);
            }
        }

        return hands;
    }

    private RoundContext BuildContext(MatchState s, RoundState round) => new(
        s.Ruleset,
        round.Index,
        s.ActivePlayers.Select(ToRoundState).ToList(),
        round.Targets,
        round.Reserved,
        round.TargetsInAuction(),
        s.SnapshotVersion);

    private void RefreshSnapshot(MatchState s, RoundState round)
    {
        s.SnapshotVersion++;
        round.Snapshot = RulesEngine.BuildRuleSnapshot(BuildContext(s, round)) with { AuctionEnabled = s.AuctionEnabled && _flags.AuctionEnabled };
    }

    /// <summary>The match entry reward, once per match, to every person who played the first round (keyed per player).</summary>
    private void PayEntryRewards(MatchState s)
    {
        if (s.EntryRewardsPaid)
        {
            return;
        }

        s.EntryRewardsPaid = true;
        foreach (var p in s.Players.Where(p => !p.IsBot && !p.Abandoned))
        {
            Reward(s, p.PlayerId, "Match entry", Currency.RoundPoints, _rewards.MatchEntryRoundPoints, "reward_match_entry", $"{s.MatchId}:entry:rp:{p.PlayerId}");
            HoldCoins(s, p.PlayerId, "Match entry", _rewards.MatchEntryGameCoins, "reward_match_entry", $"{s.MatchId}:entry:gc:{p.PlayerId}");
        }
    }

    /// <summary>A mid-match coin reward, held until the match ends: whoever leaves before then doesn't get it.</summary>
    private static void HoldCoins(MatchState s, string playerId, string label, long amount, string reason, string idempotencyKey)
    {
        if (amount <= 0)
        {
            return;
        }

        if (!s.PendingCoins.TryGetValue(playerId, out var list))
        {
            s.PendingCoins[playerId] = list = new List<PendingCoins>();
        }

        list.Add(new PendingCoins(label, amount, reason, idempotencyKey));
    }

    /// <summary>Set at startup: whether two accounts share a device or browser (stakes between them move no coins).</summary>
    public Func<string, string, bool>? AccountsLinked { get; set; }

    /// <param name="faucet">False for the Lagos Life welcome rewards: their coins are paid in full, even against the computer.</param>
    private void Reward(MatchState s, string playerId, string label, Currency currency, long amount, string reason, string idempotencyKey, bool faucet = true)
    {
        // Bots no longer earn Round Points (round hits, wins, streaks): their totals stay where they are, so the leaderboard is people's.
        if (currency == Currency.RoundPoints && s.FindPlayer(playerId) is { IsBot: true })
        {
            return;
        }

        if (currency == Currency.GameCoins && faucet)
        {
            // Lagos Life players: half coins against people, none from the computer (Economy/LagosLife.cs).
            amount = _economy.FaucetCoins(playerId, s.VsComputer ? LagosFaucet.ComputerMatch : LagosFaucet.HumanMatch, amount);
        }

        if (amount <= 0)
        {
            return;
        }

        if (s.VsComputer && reason.StartsWith("reward_", StringComparison.Ordinal))
        {
            // Matches against the computer pay the small extras (entry, round hits, perks) up to a daily cap (coins and Round Points
            // separately), so scripted bot matches can't farm the economy or the leaderboard. The prizes for beating the computer have
            // their own, larger daily cap. Their ledger codes are reward_cpu_* (still counted as rewards everywhere).
            var prize = reason is "reward_match_win" or "reward_match_place";
            reason = "reward_cpu_" + reason["reward_".Length..];
            var dayStart = new DateTimeOffset(_clock.UtcNow.UtcDateTime.Date, TimeSpan.Zero);
            long cap, used;
            if (prize)
            {
                cap = currency == Currency.GameCoins ? _rewards.ComputerDailyPrizeGameCoins : _rewards.ComputerDailyPrizeRoundPoints;
                used = cap > 0
                    ? _economy.CreditedSince(playerId, currency, "reward_cpu_match_win", dayStart) + _economy.CreditedSince(playerId, currency, "reward_cpu_match_place", dayStart)
                    : 0;
            }
            else
            {
                cap = currency == Currency.GameCoins ? _rewards.ComputerDailyGameCoins : _rewards.ComputerDailyRoundPoints;
                used = cap > 0 ? _economy.CreditedSince(playerId, currency, "reward_cpu_", dayStart) : 0;
            }

            if (cap > 0)
            {
                amount = Math.Min(amount, cap - used);
                if (amount <= 0)
                {
                    return;
                }
            }
        }

        try
        {
            _economy.Post(playerId, currency, amount, reason, "match", s.MatchId, idempotencyKey);
        }
        catch (Exception ex) when (!_db.InTransaction)
        {
            // A round reward that could not be written must not stall the match; it is simply not granted (nor shown).
            _log.LogError(ex, "Reward {Key} could not be written", idempotencyKey);
            return;
        }

        // Shown in the result only once it is durable.
        _db.AfterCommit(() =>
        {
            lock (s.Lock)
            {
                s.Rewards.TryAdd(playerId, new List<RewardLine>());
                s.Rewards[playerId].Add(new RewardLine(label, currency.ToString(), amount));
            }
        });

        // Gbedu Hour (Lagos Life, Game/GbeduHour.cs): Round Points from a game against people pay again, as their own line.
        if (currency == Currency.RoundPoints && reason != GbeduService.Reason && reason.StartsWith("reward_", StringComparison.Ordinal)
            && GbeduMultiplier?.Invoke(s) is > 1 and var times && _store.Players.TryGetValue(playerId, out var who) && who.IsVatar && !who.IsBot)
        {
            Reward(s, playerId, $"Gbedu Hour ×{times}", Currency.RoundPoints, amount * (times - 1), GbeduService.Reason, $"{idempotencyKey}:gbedu");
        }
    }

    private ActionOutcome Accept(MatchState s, string playerId, string? clientActionId) => new(true, null, null, clientActionId, BuildPrivate(s, playerId));

    private ActionOutcome Reject(MatchState s, List<GameEvent> events, string playerId, ValidationResult check, string? clientActionId)
    {
        // Logged for the replay only for players at the table, and within the log's cap: anyone can send actions at any match id.
        if (s.FindPlayer(playerId) is not null && s.EventLog.Count < MaxEventLog)
        {
            var payload = new { playerId, code = check.Code, message = check.Message, clientActionId };
            s.EventLog.Add((s.Sequence, EventTypes.ActionRejected, _clock.UtcNow, payload));
        }

        return new ActionOutcome(false, check.Code, check.Message, clientActionId, s.FindPlayer(playerId) is null ? null : BuildPrivate(s, playerId));
    }

    private void Emit(MatchState s, List<GameEvent> events, string type, object payload)
    {
        var seq = Interlocked.Increment(ref s.Sequence);
        var evt = new GameEvent(type, seq, _clock.UtcNow, s.MatchId, s.RoundIndex, s.Ruleset.RulesetId, s.Ruleset.Version, payload);
        events.Add(evt);
        // Full state snapshots aren't kept (each one repeats the whole match; the replay never shows them).
        if (s.EventLog.Count < MaxEventLog && type != EventTypes.StateChanged)
        {
            s.EventLog.Add((seq, type, evt.ServerTime, payload));
        }
    }

    private const int MaxEventLog = 2000;

    private void EmitState(MatchState s, List<GameEvent> events) => Emit(s, events, EventTypes.StateChanged, BuildView(s));

    private async Task<T> WithMatch<T>(string matchId, Func<MatchState, List<GameEvent>, T> mutate)
    {
        var s = Require(matchId);
        var events = new List<GameEvent>();
        T result;
        lock (s.Lock)
        {
            result = mutate(s, events);
            foreach (var evt in events)
            {
                s.Outbox.Enqueue(evt);
            }
        }

        if (events.Count > 0 || !s.Effects.IsEmpty)
        {
            await s.PublishGate.WaitAsync();
            try
            {
                // The change's database work first (outside the match lock), then its events, both in the order they were queued.
                while (s.Effects.TryDequeue(out var effect))
                {
                    try
                    {
                        effect();
                    }
                    catch (Exception e)
                    {
                        _log.LogError(e, "Deferred work for match {MatchId} failed", s.MatchId);
                    }
                }

                while (s.Outbox.TryDequeue(out var evt))
                {
                    try
                    {
                        await _publisher.PublishMatchAsync(s.MatchId, evt);
                    }
                    catch (Exception e)
                    {
                        // One undeliverable event mustn't hold back the rest (clients resync from the snapshot).
                        _log.LogWarning(e, "Could not publish {Type} for match {MatchId}", evt.Type, s.MatchId);
                    }
                }
            }
            finally
            {
                s.PublishGate.Release();
            }
        }

        return result;
    }

    public MatchView BuildView(MatchState s)
    {
        var round = s.Round;
        var now = _clock.UtcNow;
        var ruleChips = new List<string>
        {
            IsElimination(s) ? "Winners leave the table" : s.Ruleset.Mode == GameMode.Group ? $"{s.Ruleset.MaxRounds} rounds" : $"First to {s.Ruleset.ScoreTarget}",
            $"Numbers 0–{s.Ruleset.TargetMax(Math.Max(2, s.ActivePlayers.Count()))}",
            s.Ruleset.ZeroAllowed ? "Zero allowed" : "No zero",
            s.Ruleset.NoRepeatFingers ? "No repeat fingers" : "Repeats allowed",
            s.Ruleset.DuplicateTargets == DuplicateTargetPolicy.Unique ? "Unique targets" : "Shared targets",
            "Server timed",
        };

        return new MatchView(
            s.MatchId,
            s.RoomId,
            s.Ruleset.Mode.ToString(),
            s.VsComputer,
            s.Difficulty?.ToString(),
            s.Ruleset.RulesetId,
            s.Ruleset.Version,
            s.Ruleset.ScoreTarget == int.MaxValue ? 0 : s.Ruleset.ScoreTarget,
            s.Ruleset.MaxRounds,
            s.Ruleset.Ranked,
            // Until its result is written, a finished match still shows the phase it ended from: it is over the moment the result
            // arrives with it, as before.
            (s.Finalizing ? s.PreviousPhase : s.Phase).ToString(),
            s.RoundIndex,
            round is null ? null : s.RoundId,
            s.PhaseDeadline,
            now,
            s.Sequence,
            s.Players.Select(p => new MatchPlayerView(
                p.PlayerId, p.DisplayName, p.AvatarId, p.IsBot,
                p.HubConnected || (now - p.LastSeenAt).TotalSeconds < 12,
                s.Score.Scores.GetValueOrDefault(p.PlayerId), p.LastFingerValue, p.HandSkin, p.Active,
                p.Escaped, p.Escaped && s.IsActive, p.Placement, p.Abandoned, p.HandPower, p.HandGuard,
                p.PowerUses.Select(kv => new PowerStateView(kv.Key.ToString(), Powers.DisplayName(kv.Key), Powers.Description(kv.Key), kv.Value)).ToList(),
                p.CharacterId)).ToList(),
            round?.Snapshot,
            round is null ? new Dictionary<string, int>() : new Dictionary<string, int>(round.Targets),
            round?.TargetLocked.ToList() ?? new List<string>(),
            round?.FingerLocked.ToList() ?? new List<string>(),
            round?.Result is null ? null : ToResultView(round.Result),
            s.Rounds.Where(r => r.Result is not null).Select(r => ToResultView(r.Result!)).ToList(),
            (s.Phase is MatchPhase.Completed or MatchPhase.Abandoned) && !s.Finalizing ? BuildResult(s) : null,
            round?.Auctions.Values.OrderBy(a => a.Target).Select(a => BuildAuctionView(s, a)).ToList() ?? new List<AuctionView>(),
            s.AuctionEnabled && _flags.AuctionEnabled,
            s.PriorMatchId,
            s.RematchMatchId,
            s.RematchRequestedBy.ToList(),
            ruleChips,
            s.Ruleset.Mode == GameMode.Group ? s.Ruleset.GroupFormat.ToString() : null,
            round?.Snapshot?.TargetMin ?? s.Ruleset.TargetMin,
            round?.Snapshot?.TargetMax ?? s.Ruleset.TargetMax(s.ActivePlayers.Count()),
            s.CurrentDuel is { } d ? BuildDuelView(s, d) : null,
            s.Score.EscapeOrder,
            s.Players.Any(p => p.PowerUses.Count > 0),
            s.PowerLog.Select(x => new PowerUseView(x.Round, x.PlayerId, x.Power.ToString(), Powers.DisplayName(x.Power), x.Detail)).ToList(),
            SlapModeFor(s).ToString(),
            s.Story?.Info(),
            s.Pace.Speed.ToString(),
            s.Pace.RevealSeconds,
            s.Pace.Bpm,
            s.Overtime,
            WaitingFor(s).Select(p => p.PlayerId).ToList(),
            s.CancelReason,
            s.MissStreak,
            s.FreshNumberVotes.ToList(),
            s.LagosStake is { } stake ? new LagosStakeView(stake.Stake, stake.Pot, stake.WinnerTakes, stake.Mode) : null,
            s.EndsAt,
            s.Welcome,
            s.TournamentId,
            ChatOpen?.Invoke(s) ?? false,
            s.IsActive && s.PausedAt is not null);
    }

    private PrivateSelectionView BuildPrivate(MatchState s, string playerId)
    {
        var round = s.Round;
        var bids = new List<BidView>();
        long held = 0;
        if (round is not null)
        {
            foreach (var a in round.Auctions.Values)
            {
                var mine = a.Bids.FirstOrDefault(b => b.PlayerId == playerId);
                if (mine is null)
                {
                    continue;
                }

                var leading = a.Bids.OrderByDescending(b => b.Amount).ThenBy(b => b.Sequence).First().PlayerId == playerId;
                bids.Add(new BidView(a.AuctionId, a.Target, mine.Amount, leading));
                if (a.Status == "Open")
                {
                    held += mine.Amount;
                }
            }
        }

        return new PrivateSelectionView(
            round is not null && round.Targets.TryGetValue(playerId, out var t) ? t : null,
            round?.TargetLocked.Contains(playerId) ?? false,
            round is not null && round.Fingers.TryGetValue(playerId, out var f) ? f : null,
            round?.FingerLocked.Contains(playerId) ?? false,
            bids,
            held,
            round?.AutoTarget.Contains(playerId) ?? false,
            round?.AutoFinger.Contains(playerId) ?? false,
            round is not null && round.Peeks.TryGetValue(playerId, out var peeks) ? peeks.ToDictionary() : null,
            s.FindPlayer(playerId) is { Escaped: true },
            BuildWhisper(s, playerId));
    }

    private AuctionView BuildAuctionView(MatchState s, AuctionRecord a)
    {
        var top = a.Bids.OrderByDescending(b => b.Amount).ThenBy(b => b.Sequence).FirstOrDefault();
        var live = _pricing.Price(a.Target, a.Probability, s.Round?.Snapshot?.FeasibleTargets.Count ?? 10, s.Round?.Snapshot?.PlayerCount ?? s.Players.Count, a.Bids.Count);
        return new AuctionView(
            a.AuctionId,
            a.Target,
            a.OpeningPrice,
            top?.Amount ?? 0,
            top?.PlayerId,
            RulesEngine.MinimumNextBid(a.ToRulesState(), a.RuleBids()),
            a.Bids.Count,
            live.DemandLabel,
            live.ReasonCode,
            live.Explanation,
            a.Status,
            a.WinnerPlayerId,
            a.WinningAmount,
            a.ClosesAt,
            true);
    }

    private MatchResultView BuildResult(MatchState s)
    {
        var rewards = s.Players.Where(p => !p.IsBot).ToDictionary(p => p.PlayerId, p =>
        {
            var lines = s.Rewards.GetValueOrDefault(p.PlayerId) ?? new List<RewardLine>();
            var auction = s.AuctionLedger.GetValueOrDefault(p.PlayerId);
            var streak = _store.Players.TryGetValue(p.PlayerId, out var rec) ? rec.WinStreak : 0;
            return new RewardSummary(lines, lines.Where(l => l.Currency == "RoundPoints").Sum(l => l.Amount), lines.Where(l => l.Currency == "GameCoins").Sum(l => l.Amount), auction.Spent, auction.Refunded, streak);
        });

        return new MatchResultView(s.Score.Outcome.ToString(), s.Score.Winners, s.Score.Scores, rewards, s.AbandonedBy,
            s.Score.Standings, s.Score.LastLoser, s.Duels.Where(d => d.Status == "Resolved").Select(d => BuildDuelView(s, d)).ToList(), s.Story?.Result,
            s.TimeUp, s.SharedDraw);
    }

    private static RoundResultView ToResultView(RoundResult r) => new(r.RoundIndex, r.RawTotal, r.TransformedTotal, r.Winners, r.Players, r.Exceptions, r.ResultHash);
}
