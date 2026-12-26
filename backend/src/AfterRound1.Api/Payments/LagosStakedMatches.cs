using System.Collections.Concurrent;
using System.Text.Json;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Payments;
using AfterRound1.Api.Persistence;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Persistence
{
    /// <summary>
    /// One Lagos Life staked match (Payments/LagosStakedMatches.cs): which game of ours plays it, the nonce its result is signed with, the
    /// result once the game is over, and where posting it to Vatar stands. Written before the result is posted, so a restart never
    /// loses a payout.
    /// </summary>
    public sealed class VatarMatchRow
    {
        public required string VatarMatchId { get; init; }
        public required string Mode { get; init; }
        public required string MatchId { get; init; }
        public required string Nonce { get; init; }
        public long Stake { get; init; }
        public long Pot { get; init; }

        /// <summary>Our player id → Vatar player id, as JSON.</summary>
        public required string PlayersJson { get; init; }

        /// <summary>playing → settling → settled | settled_other | not_playing | rejected | expired.</summary>
        public string Status { get; set; } = LagosMatchRowStatus.Playing;

        /// <summary>The Vatar player id that won, or "draw".</summary>
        public string? Winner { get; set; }
        public int Attempts { get; set; }
        public string? LastError { get; set; }
        public DateTimeOffset CreatedAt { get; init; }
        public DateTimeOffset? ResultAt { get; set; }
        public DateTimeOffset? NextAttemptAt { get; set; }
        public DateTimeOffset? SettledAt { get; set; }
    }

    public static class LagosMatchRowStatus
    {
        public const string Playing = "playing";
        public const string Settling = "settling";
        public const string Settled = "settled";
        public const string SettledOther = "settled_other";
        public const string NotPlaying = "not_playing";
        public const string Rejected = "rejected";
        public const string Expired = "expired";
    }
}

namespace AfterRound1.Api.Payments
{
    public sealed record LagosPlayResult(string MatchId);

    /// <summary>
    /// Lagos Life staked matches (Vatar docs, "Multiplayer matches"). Players stake the world's game money through <c>Vatar.match</c> in
    /// the game; Vatar holds the pot. When Vatar says the match is playing, each player's game asks us to play it (<see cref="PlayAsync"/>):
    /// we check the match with Vatar, seat the same players in one game of ours, and when it ends post the result, signed with the
    /// results secret. The winner is the one our game says; anything else (called off before a round, a draw, our game lost to a
    /// restart) is posted as a draw, which gives every stake back. Off until the mode's results secret is set.
    /// </summary>
    public sealed class LagosStakedMatches
    {
        /// <summary>Vatar refunds every stake when no result has arrived this long after the start; we stop trying then.</summary>
        public static readonly TimeSpan ResultWindow = TimeSpan.FromHours(2);

        private static readonly TimeSpan[] Backoff = [TimeSpan.FromSeconds(15), TimeSpan.FromSeconds(30), TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(2), TimeSpan.FromMinutes(5), TimeSpan.FromMinutes(10)];

        private readonly IVatarMatchApi _api;
        private readonly InMemoryStore _store;
        private readonly MatchOrchestrator _orchestrator;
        private readonly PlayerService _players;
        private readonly Db _db;
        private readonly ISystemClock _clock;
        private readonly ILogger<LagosStakedMatches> _log;
        private readonly ConcurrentDictionary<string, SemaphoreSlim> _starting = new();
        private readonly ConcurrentDictionary<string, SemaphoreSlim> _settling = new();

        public LagosStakedMatches(IVatarMatchApi api, InMemoryStore store, MatchOrchestrator orchestrator, PlayerService players, Db db, ISystemClock clock, ILogger<LagosStakedMatches> log)
        {
            _api = api;
            _store = store;
            _orchestrator = orchestrator;
            _players = players;
            _db = db;
            _clock = clock;
            _log = log;
        }

        /// <summary>
        /// In the sandbox, Vatar's test bot can take a seat, and it never opens our game: this long after the start the computer plays
        /// for whoever hasn't. Never in a live match, where a real player's game money is at stake.
        /// </summary>
        public static readonly TimeSpan TestBotGrace = TimeSpan.FromSeconds(8);

        /// <summary>First to this many round wins in a 1v1; 3–4 players play an elimination table.</summary>
        public const int OneVsOneTarget = 3;

        public bool EnabledFor(Player player) => player.VatarId is { } key && _api.Enabled(VatarMode.Split(key).Mode);

        /// <summary>
        /// Our game for a playing Vatar match, made once (every player's game calls this; they all get the same one). The caller must be a
        /// Lagos Life player seated in it.
        /// </summary>
        public async Task<LagosPlayResult> PlayAsync(Player caller, string vatarMatchId, CancellationToken ct = default)
        {
            if (caller.VatarId is not { } key || caller.IsBot)
            {
                throw ApiException.Forbidden("Staked matches aren't open to this account.");
            }

            var (mode, vatarPlayerId) = VatarMode.Split(key);
            if (!_api.Enabled(mode))
            {
                throw new ApiException("STAKED_MATCHES_OFF", "Staked matches aren't switched on yet.", 503);
            }

            if (!VatarMatchClient.IdPattern().IsMatch(vatarMatchId))
            {
                throw ApiException.NotFound("Match");
            }

            if (Existing(vatarMatchId) is { } known)
            {
                return Seated(known, caller);
            }

            var gate = _starting.GetOrAdd(vatarMatchId, _ => new SemaphoreSlim(1, 1));
            await gate.WaitAsync(ct);
            try
            {
                if (Existing(vatarMatchId) is { } again)
                {
                    return Seated(again, caller);
                }

                var match = await _api.GetAsync(mode, vatarMatchId, ct) ?? throw ApiException.NotFound("Match");
                if (match.Mode != mode)
                {
                    throw ApiException.NotFound("Match");
                }

                if (match.Status != VatarMatchStatus.Playing)
                {
                    throw new ApiException("LAGOS_MATCH_NOT_PLAYING", match.Status == VatarMatchStatus.Open ? "Waiting for the table to fill." : "This match is over.", 409);
                }

                if (match.Players.All(p => p.PlayerId != vatarPlayerId))
                {
                    throw ApiException.Forbidden("You're not seated in this match.");
                }

                if (string.IsNullOrEmpty(match.Nonce) || match.Players.Count is < 2 or > 4)
                {
                    _log.LogError("Lagos Life match {MatchId} has no nonce or {Count} players: not played", vatarMatchId, match.Players.Count);
                    throw new ApiException("LAGOS_MATCH_UNPLAYABLE", "We can't play that match. Every stake comes back when it times out.", 409);
                }

                // Everyone seated must have opened the game once (that's how their Lagos Life player gets an account here).
                var seated = new List<Player>();
                foreach (var p in match.Players)
                {
                    var account = _store.PlayerByVatarId(VatarMode.Key(mode, p.PlayerId));
                    if (account is null && mode == VatarMode.Test && _clock.UtcNow - match.StartedAt >= TestBotGrace)
                    {
                        account = _players.CreateBot(0, BotDifficulty.Chill, seated.Where(s => s.IsBot).Select(s => s.CharacterId!).ToHashSet());
                    }

                    seated.Add(account ?? throw new ApiException("LAGOS_PLAYER_NOT_READY", $"Waiting for {p.Name} to open the game.", 409));
                }

                var ruleset = seated.Count == 2
                    ? Rulesets.OneVsOne(OneVsOneTarget)
                    : Rulesets.Group(seated.Count, format: GroupFormat.Elimination);
                // The pot is the stake: no coin auction, and the slap duel moves no coins.
                ruleset = ruleset with { Reservation = ReservationPolicy.Disabled, SlapDuel = SlapDuelMode.Practice, TimeLimitSeconds = RoomService.DefaultTimeLimitMinutes * 60 };
                var state = _orchestrator.Create(new MatchSpec(ruleset, seated.Select(p => PlayerService.ToMatchPlayer(p)).ToList(), false, null, null, null, null));
                var byPlayer = seated.Zip(match.Players).ToDictionary(x => x.First.Id, x => x.Second.PlayerId);
                state.LagosStake = new LagosStakedMatch(vatarMatchId, mode, match.Stake, match.Pot, byPlayer);
                var now = _clock.UtcNow;
                _db.Tx(ctx =>
                {
                    ctx.VatarMatches.Add(new VatarMatchRow
                    {
                        VatarMatchId = vatarMatchId,
                        Mode = mode,
                        MatchId = state.MatchId,
                        Nonce = match.Nonce!,
                        Stake = match.Stake,
                        Pot = match.Pot,
                        PlayersJson = JsonSerializer.Serialize(byPlayer),
                        CreatedAt = now,
                    });
                    ctx.SaveChanges();
                });
                await _orchestrator.StartAsync(state.MatchId);
                _log.LogInformation("Lagos Life match {VatarMatchId} ({Mode}, stake {Stake}) is our match {MatchId}", vatarMatchId, mode, match.Stake, state.MatchId);
                return new LagosPlayResult(state.MatchId);
            }
            finally
            {
                gate.Release();
            }
        }

        private VatarMatchRow? Existing(string vatarMatchId) => _db.Read(ctx => ctx.VatarMatches.AsNoTracking().FirstOrDefault(r => r.VatarMatchId == vatarMatchId));

        private static LagosPlayResult Seated(VatarMatchRow row, Player caller)
        {
            var players = JsonSerializer.Deserialize<Dictionary<string, string>>(row.PlayersJson) ?? new();
            return players.ContainsKey(caller.Id) ? new LagosPlayResult(row.MatchId) : throw ApiException.Forbidden("You're not seated in this match.");
        }

        /// <summary>
        /// The result of a finished game (MatchOrchestrator.LagosStakeEnded): the single winner, or a draw for anything else. Recorded,
        /// then posted in the background.
        /// </summary>
        public void Ended(MatchState s)
        {
            if (s.LagosStake is not { } stake)
            {
                return;
            }

            var played = s.Rounds.Any(r => r.Result is not null);
            var winner = played && s.Score.Outcome == AfterRound1.Rules.MatchOutcome.Won && s.Score.Winners.Count == 1 && stake.VatarIdByPlayer.TryGetValue(s.Score.Winners[0], out var vid)
                ? vid
                : "draw";
            RecordResult(stake.VatarMatchId, winner);
        }

        private void RecordResult(string vatarMatchId, string winner)
        {
            var now = _clock.UtcNow;
            var updated = _db.Tx(ctx => ctx.VatarMatches.Where(r => r.VatarMatchId == vatarMatchId && r.Status == LagosMatchRowStatus.Playing)
                .ExecuteUpdate(u => u.SetProperty(r => r.Winner, winner).SetProperty(r => r.ResultAt, now).SetProperty(r => r.Status, LagosMatchRowStatus.Settling).SetProperty(r => r.NextAttemptAt, now)));
            if (updated > 0)
            {
                _log.LogInformation("Lagos Life match {VatarMatchId}: result {Winner}", vatarMatchId, winner);
                _ = Task.Run(() => SettleAsync(vatarMatchId));
            }
        }

        /// <summary>Posts a recorded result to Vatar once; on trouble, schedules another try until Vatar's own window closes.</summary>
        public async Task SettleAsync(string vatarMatchId, CancellationToken ct = default)
        {
            var gate = _settling.GetOrAdd(vatarMatchId, _ => new SemaphoreSlim(1, 1));
            if (!await gate.WaitAsync(0, ct))
            {
                return;
            }

            try
            {
                var row = Existing(vatarMatchId);
                if (row is null || row.Status != LagosMatchRowStatus.Settling || row.Winner is null)
                {
                    return;
                }

                var now = _clock.UtcNow;
                if (now - row.CreatedAt > ResultWindow)
                {
                    Finish(row, LagosMatchRowStatus.Expired, "past Vatar's result window: every stake was refunded");
                    _log.LogWarning("Lagos Life match {VatarMatchId}: result window passed before the result was accepted; Vatar refunds every stake", vatarMatchId);
                    return;
                }

                var (outcome, error) = await _api.PostResultAsync(row.Mode, row.VatarMatchId, row.Nonce, row.Winner, ct);
                switch (outcome)
                {
                    case VatarResultOutcome.Settled:
                        Finish(row, LagosMatchRowStatus.Settled, null);
                        _log.LogInformation("Lagos Life match {VatarMatchId} settled: {Winner}", vatarMatchId, row.Winner);
                        break;
                    case VatarResultOutcome.AlreadySettled:
                        Finish(row, LagosMatchRowStatus.SettledOther, error);
                        _log.LogWarning("Lagos Life match {VatarMatchId} was already settled with another result", vatarMatchId);
                        break;
                    case VatarResultOutcome.NotPlaying:
                        Finish(row, LagosMatchRowStatus.NotPlaying, error);
                        _log.LogWarning("Lagos Life match {VatarMatchId} isn't playing any more ({Error})", vatarMatchId, error);
                        break;
                    case VatarResultOutcome.Rejected:
                        Finish(row, LagosMatchRowStatus.Rejected, error);
                        _log.LogError("Lagos Life refused the result of {VatarMatchId}: {Error}. Check VATAR_RESULTS_SECRET / VATAR_TEST_RESULTS_SECRET", vatarMatchId, error);
                        break;
                    default:
                        var attempts = row.Attempts + 1;
                        var next = now + Backoff[Math.Min(attempts - 1, Backoff.Length - 1)];
                        _db.Tx(ctx => ctx.VatarMatches.Where(r => r.VatarMatchId == vatarMatchId)
                            .ExecuteUpdate(u => u.SetProperty(r => r.Attempts, attempts).SetProperty(r => r.LastError, Short(error)).SetProperty(r => r.NextAttemptAt, next)));
                        _log.LogWarning("Lagos Life match {VatarMatchId}: result not accepted yet ({Error}); retrying at {Next}", vatarMatchId, error, next);
                        break;
                }
            }
            finally
            {
                gate.Release();
            }
        }

        private void Finish(VatarMatchRow row, string status, string? error)
        {
            var now = _clock.UtcNow;
            _db.Tx(ctx => ctx.VatarMatches.Where(r => r.VatarMatchId == row.VatarMatchId)
                .ExecuteUpdate(u => u.SetProperty(r => r.Status, status).SetProperty(r => r.LastError, Short(error)).SetProperty(r => r.SettledAt, now).SetProperty(r => r.Attempts, row.Attempts + 1)));
        }

        private static string? Short(string? error) => error is { Length: > 500 } ? error[..500] : error;

        /// <summary>
        /// The worker's pass: retries results that are due, and turns matches whose game is gone (the server restarted mid-match) into a
        /// draw, so every stake comes back now instead of after Vatar's two hours.
        /// </summary>
        public async Task SweepAsync(CancellationToken ct = default)
        {
            var now = _clock.UtcNow;
            var due = _db.Read(ctx => ctx.VatarMatches.AsNoTracking()
                .Where(r => r.Status == LagosMatchRowStatus.Settling && (r.NextAttemptAt == null || r.NextAttemptAt <= now))
                .Select(r => r.VatarMatchId).Take(50).ToList());
            foreach (var id in due)
            {
                await SettleAsync(id, ct);
            }

            var playing = _db.Read(ctx => ctx.VatarMatches.AsNoTracking().Where(r => r.Status == LagosMatchRowStatus.Playing).Select(r => new { r.VatarMatchId, r.MatchId }).Take(200).ToList());
            foreach (var r in playing)
            {
                if (_orchestrator.Find(r.MatchId) is null)
                {
                    _log.LogWarning("Lagos Life match {VatarMatchId}: our game {MatchId} is gone (restart?); posting a draw so every stake comes back", r.VatarMatchId, r.MatchId);
                    RecordResult(r.VatarMatchId, "draw");
                }
            }
        }
    }

    /// <summary>Retries Lagos Life results and refunds orphaned staked matches every 15 seconds.</summary>
    public sealed class LagosStakedMatchWorker : BackgroundService
    {
        private readonly LagosStakedMatches _matches;
        private readonly ILogger<LagosStakedMatchWorker> _log;

        public LagosStakedMatchWorker(LagosStakedMatches matches, ILogger<LagosStakedMatchWorker> log)
        {
            _matches = matches;
            _log = log;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(15));
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try
                {
                    await _matches.SweepAsync(stoppingToken);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    _log.LogError(ex, "Lagos Life staked-match sweep failed");
                }
            }
        }
    }
}
