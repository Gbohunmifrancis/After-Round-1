using AfterRound1.Api.Contracts;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;

namespace AfterRound1.Api.Game;

public enum MatchPhase
{
    Lobby,
    TargetSelection,
    FingerSelection,
    Reveal,
    /// <summary>End of match: the winner slaps each loser, one duel at a time; everyone else watches.</summary>
    SlapDuel,
    Completed,
    Abandoned,
}

public sealed class MatchPlayer
{
    public required string PlayerId { get; init; }
    public required string DisplayName { get; init; }
    public required string AvatarId { get; init; }
    public required string HandSkin { get; init; }
    public bool IsBot { get; init; }
    public BotDifficulty? Difficulty { get; init; }
    public bool HubConnected { get; set; }

    /// <summary>The live hub connections of this player at the table (one per tab or device).</summary>
    public HashSet<string> Connections { get; } = new();

    /// <summary>Opened this table at least once (the match hub, or a fetch of the match): the lobby waits for everybody to have joined.</summary>
    public bool Joined { get; set; }
    public DateTimeOffset LastSeenAt { get; set; }
    public bool Active { get; set; } = true;
    public int? LastFingerValue { get; set; }

    /// <summary>Elimination: this player hit their number, left the table and now spectates.</summary>
    public bool Escaped { get; set; }

    /// <summary>Final position (1 = champion), set as players escape and when the match ends.</summary>
    public int? Placement { get; set; }

    public bool Abandoned { get; set; }

    /// <summary>Never played a round: didn't turn up, or left before the first round was decided. Doesn't count as an opponent beaten.</summary>
    public bool SatOut { get; set; }

    public string? CharacterId { get; set; }
    public decimal HandPower { get; set; } = 1m;
    public decimal HandGuard { get; set; } = 1m;
    /// <summary>Slap-duel needle sweep time from this player's hand (cheaper hands are faster).</summary>
    public int HandNeedleMs { get; set; } = 900;

    /// <summary>Remaining uses of each diabolical power this match (empty when powers are off).</summary>
    public Dictionary<PowerKind, int> PowerUses { get; } = new();

    public bool CanUse(PowerKind kind) => PowerUses.GetValueOrDefault(kind) > 0;
}

/// <summary>One end-of-match slap: the champion (slapper) against one loser (defender).</summary>
public sealed class DuelRecord
{
    public required string DuelId { get; init; }
    public required int Index { get; init; }
    public required string SlapperId { get; init; }
    public required string DefenderId { get; init; }
    public long StartsAtMs { get; set; }
    public double ZoneCenter { get; set; }
    public IReadOnlyList<PowerKind> SlapperPowers { get; set; } = Array.Empty<PowerKind>();
    public IReadOnlyList<PowerKind> DefenderPowers { get; set; } = Array.Empty<PowerKind>();
    public long? SlapperPressMs { get; set; }
    public long? DefenderPressMs { get; set; }
    public long? BotSlapperAtMs { get; set; }
    public long? BotDefenderAtMs { get; set; }
    /// <summary>Pending, Live, Resolved.</summary>
    public string Status { get; set; } = "Pending";
    public DuelResult? Result { get; set; }
    public DuelDebit? Debit { get; set; }
    public bool Stakes { get; set; }
    public long CoinsMoved { get; set; }
    public DuelSpec? Spec { get; set; }
}

public sealed class BidRecord
{
    public required string BidId { get; init; }
    public required string PlayerId { get; init; }
    public required long Amount { get; init; }
    public required long Sequence { get; init; }
    public required DateTimeOffset PlacedAt { get; init; }
}

public sealed class AuctionRecord
{
    public required string AuctionId { get; init; }
    public required int Target { get; init; }
    public required long OpeningPrice { get; init; }
    public required long MinIncrement { get; init; }
    public required string ReasonCode { get; init; }
    public required string DemandLabel { get; init; }
    public required string Explanation { get; init; }
    public required string FormulaVersion { get; init; }
    public required double Probability { get; init; }
    public required DateTimeOffset OpenedAt { get; init; }
    public required DateTimeOffset ClosesAt { get; init; }
    public List<BidRecord> Bids { get; } = new();
    /// <summary>Hold ids per bidder, so a raise only holds the delta and settlement can capture or release everything.</summary>
    public Dictionary<string, List<string>> HoldsByPlayer { get; } = new();
    public string Status { get; set; } = "Open";
    public string? WinnerPlayerId { get; set; }
    public long WinningAmount { get; set; }

    public AuctionState ToRulesState() => new(AuctionId, 0, Target, OpeningPrice, MinIncrement, Status == "Open");
    public IReadOnlyList<Bid> RuleBids() => Bids.Select(b => new Bid(b.BidId, b.PlayerId, b.Amount, b.Sequence)).ToList();
}

public sealed class BotAction
{
    public required string PlayerId { get; init; }
    public required MatchPhase Phase { get; init; }
    public required int RoundIndex { get; init; }
    public required DateTimeOffset DueAt { get; set; }
}

public sealed class RoundState
{
    public required int Index { get; init; }
    public required DateTimeOffset StartedAt { get; init; }
    public Dictionary<string, int> Targets { get; } = new();
    public HashSet<string> TargetLocked { get; } = new();
    public HashSet<string> AutoTarget { get; } = new();
    public Dictionary<string, int> Fingers { get; } = new();
    public HashSet<string> FingerLocked { get; } = new();
    public HashSet<string> AutoFinger { get; } = new();
    public Dictionary<int, string> Reserved { get; } = new();
    public Dictionary<string, AuctionRecord> Auctions { get; } = new();
    public RuleSnapshot? Snapshot { get; set; }
    public RoundResult? Result { get; set; }
    public DateTimeOffset? LockClosedAt { get; set; }
    public DateTimeOffset? RevealedAt { get; set; }
    public List<PlayerRoundInput> Inputs { get; } = new();

    /// <summary>Third Eye peeks: peeker → (target → finger).</summary>
    public Dictionary<string, Dictionary<string, int>> Peeks { get; } = new();

    /// <summary>Shapeshift changes applied this round: player → (from, to).</summary>
    public Dictionary<string, (int From, int To)> Shapeshifts { get; } = new();

    public HashSet<int> TargetsInAuction() => Auctions.Values.Where(a => a.Status == "Open" && a.Bids.Count > 0).Select(a => a.Target).ToHashSet();
}

public sealed class MatchState
{
    public required string MatchId { get; init; }
    public string? RoomId { get; init; }
    public required Ruleset Ruleset { get; init; }
    public required bool VsComputer { get; init; }
    public BotDifficulty? Difficulty { get; init; }
    public required List<MatchPlayer> Players { get; init; }
    public required Random Rng { get; init; }
    public required int Seed { get; init; }
    public string? PriorMatchId { get; init; }
    public string? RematchMatchId { get; set; }
    public HashSet<string> RematchRequestedBy { get; } = new();
    public MatchPhase Phase
    {
        get => _phase;
        set
        {
            PreviousPhase = _phase;
            _phase = value;
        }
    }

    private MatchPhase _phase = MatchPhase.Lobby;

    /// <summary>The phase before the last change: shown instead of the end while the match is <see cref="Finalizing"/>.</summary>
    public MatchPhase PreviousPhase { get; private set; } = MatchPhase.Lobby;
    public int RoundIndex { get; set; }
    public RoundState? Round { get; set; }
    public List<RoundState> Rounds { get; } = new();
    public MatchScoreState Score { get; set; } = null!;
    public DateTimeOffset? PhaseDeadline { get; set; }
    public long Sequence;
    public int SnapshotVersion;
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset? StartedAt { get; set; }

    /// <summary>The entry reward went out (after the first round was played).</summary>
    public bool EntryRewardsPaid { get; set; }

    /// <summary>Coins earned during the match (entry, round hits), paid at the end only to those who didn't leave.</summary>
    public Dictionary<string, List<PendingCoins>> PendingCoins { get; } = new();
    public DateTimeOffset? EndedAt { get; set; }
    public string? AbandonedBy { get; set; }
    public bool AuctionEnabled { get; set; }
    public List<BotAction> BotActions { get; } = new();
    public Dictionary<string, List<RewardLine>> Rewards { get; } = new();
    public Dictionary<string, (long Spent, long Refunded)> AuctionLedger { get; } = new();
    public List<(long Sequence, string Type, DateTimeOffset At, object Payload)> EventLog { get; } = new();

    /// <summary>Ticks in a row that threw (MatchOrchestrator calls the match off past a limit). Not part of the match's state.</summary>
    public int TickFailures;
    public object Lock { get; } = new();

    /// <summary>
    /// Events waiting to go out, queued under <see cref="Lock"/> so they leave in the order the match changed (two actions finishing
    /// at once could otherwise publish their events the wrong way round). Drained by whoever holds <see cref="PublishGate"/>.
    /// </summary>
    public System.Collections.Concurrent.ConcurrentQueue<AfterRound1.Api.Realtime.GameEvent> Outbox { get; } = new();
    public SemaphoreSlim PublishGate { get; } = new(1, 1);

    /// <summary>
    /// Database work a change needs (rewards, history, refunds) queued under <see cref="Lock"/> and run just after it is released, in
    /// order, before the change's events go out: a slow write then never holds the match lock (and every action waiting on it).
    /// </summary>
    public System.Collections.Concurrent.ConcurrentQueue<Action> Effects { get; } = new();

    /// <summary>The match is over but its rewards and history are still being written: its result isn't shown until they are.</summary>
    public volatile bool Finalizing;

    /// <summary>1 while the ticker is advancing this match (a slow one is skipped by the next pass instead of holding it up).</summary>
    public int Ticking;

    public List<DuelRecord> Duels { get; } = new();
    public int DuelIndex { get; set; } = -1;
    public DuelRecord? CurrentDuel => DuelIndex >= 0 && DuelIndex < Duels.Count ? Duels[DuelIndex] : null;

    /// <summary>Power uses announced to the table: (round, player, power, detail).</summary>
    public List<(int Round, string PlayerId, PowerKind Power, string Detail)> PowerLog { get; } = new();

    /// <summary>Story Mode: the level this match plays and the minds behind its bot seats (null for every other match).</summary>
    public StoryMatch? Story { get; init; }

    /// <summary>
    /// A Lagos Life staked match (Payments/LagosStakedMatches.cs): set once, before the match starts. Its result goes to Vatar, which
    /// pays the pot; no auction or coin slap runs alongside.
    /// </summary>
    public LagosStakedMatch? LagosStake { get; set; }

    /// <summary>How fast this table plays (soft clocks, reveal time, the chant's tempo on the clients).</summary>
    public MatchPace Pace { get; init; } = MatchPace.Normal;

    /// <summary>The soft clock of the current pick ran out: the players still choosing are nudged, and forfeit when the AFK limit passes.</summary>
    public bool Overtime { get; set; }

    /// <summary>The lobby waits for everybody to open the table, at most until this time; then no-shows are taken off it.</summary>
    public DateTimeOffset? LobbyWaitUntil { get; set; }

    /// <summary>Drops in a row that nobody hit (a redrop loop). From <see cref="MatchOrchestrator.LoopOfferAt"/> the table offers fresh numbers.</summary>
    public int MissStreak { get; set; }

    /// <summary>Players who accepted the offer to pick fresh numbers (computer players always agree).</summary>
    public HashSet<string> FreshNumberVotes { get; } = new();

    /// <summary>Set when the match was called off before it started (somebody never showed up). Nobody wins or loses anything.</summary>
    public string? CancelReason { get; set; }

    /// <summary>The match clock runs out at this time (set when the first round starts, for a ruleset with a time limit).</summary>
    public DateTimeOffset? EndsAt { get; set; }

    /// <summary>The match stands still since this time (<see cref="MatchOrchestrator.PauseAsync"/>); null while it runs.</summary>
    public DateTimeOffset? PausedAt { get; set; }

    /// <summary>The match clock ran out: the leader won, or <see cref="SharedDraw"/> drew and shared the win prize.</summary>
    public bool TimeUp { get; set; }

    /// <summary>Time ran out with these players level at the top: a draw, the win prize split equally between them, no slap duel.</summary>
    public IReadOnlyList<string> SharedDraw { get; set; } = Array.Empty<string>();

    /// <summary>A tournament game (Game/Tournaments.cs): its result goes on the tournament's standings; no rematch.</summary>
    public string? TournamentId { get; set; }

    /// <summary>A Lagos Life welcome game (LagosLifeOptions.WelcomeGames): an easy bot that calls its number after the player has.</summary>
    public bool Welcome { get; set; }

    /// <summary>Players who turned the Oracle's Whisper on (non-ranked, non-story matches).</summary>
    public HashSet<string> WhisperOn { get; } = new();

    public bool IsActive => Phase is MatchPhase.TargetSelection or MatchPhase.FingerSelection or MatchPhase.Reveal or MatchPhase.Lobby or MatchPhase.SlapDuel;
    public string RoundId => $"{MatchId}:{RoundIndex}";
    public MatchPlayer? FindPlayer(string playerId) => Players.FirstOrDefault(p => p.PlayerId == playerId);
    public IEnumerable<MatchPlayer> ActivePlayers => Players.Where(p => p.Active);
}

/// <param name="VatarIdByPlayer">Our player id → the per-game Vatar player id the result names.</param>
public sealed record LagosStakedMatch(string VatarMatchId, string Mode, long Stake, long Pot, IReadOnlyDictionary<string, string> VatarIdByPlayer)
{
    /// <summary>Vatar keeps 5% of the pot.</summary>
    public long WinnerTakes => Pot - (long)Math.Floor(Pot * 0.05);
}

public sealed record MatchSpec(
    Ruleset Ruleset,
    IReadOnlyList<MatchPlayer> Players,
    bool VsComputer,
    BotDifficulty? Difficulty,
    string? RoomId,
    string? PriorMatchId,
    int? Seed,
    StoryMatch? Story = null,
    MatchPace? Pace = null);

/// <summary>A coin reward earned mid-match, held until the match ends (a player who leaves forfeits it).</summary>
public sealed record PendingCoins(string Label, long Amount, string Reason, string IdempotencyKey);
