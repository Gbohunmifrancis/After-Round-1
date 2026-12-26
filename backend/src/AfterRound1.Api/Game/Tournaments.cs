using System.Collections.Concurrent;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Api.Realtime;
using AfterRound1.Rules;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Persistence
{
    /// <summary>A tournament (Game/Tournaments.cs). Entries and prizes are written here, so a restart never loses anyone's place.</summary>
    public sealed class TournamentRow
    {
        public required string Id { get; init; }
        public required string Name { get; set; }
        public DateTimeOffset OpensAt { get; set; }
        public DateTimeOffset StartsAt { get; set; }
        public DateTimeOffset EndsAt { get; set; }

        /// <summary>What entry cost before it became free (see <see cref="AfterRound1.Api.Game.TournamentService"/>); 0 since.</summary>
        public long EntryFee { get; set; }

        /// <summary>The Game Coins the organisers put up: the pot, shared by the top three.</summary>
        public long BonusPrize { get; set; }
        public int MinPlayers { get; set; }
        public string? PrizeCharacterId { get; set; }

        /// <summary>Scheduled → Running → Finishing → Finished, or Cancelled.</summary>
        public string Status { get; set; } = TournamentStatus.Scheduled;

        /// <summary>The daily one (made by the server), not an admin's.</summary>
        public bool Auto { get; init; }
        public string? CreatedBy { get; init; }
        public DateTimeOffset CreatedAt { get; init; }
        public DateTimeOffset? FinishedAt { get; set; }
        public string? CancelReason { get; set; }
    }

    public sealed class TournamentEntryRow
    {
        public required string TournamentId { get; init; }
        public required string PlayerId { get; init; }
        public int Points { get; set; }
        public int Wins { get; set; }
        public int Draws { get; set; }
        public int Losses { get; set; }
        public int Played { get; set; }

        /// <summary>Coins taken at entry and not given back yet; 0 since entry is free.</summary>
        public long FeePaid { get; init; }
        public DateTimeOffset JoinedAt { get; init; }

        /// <summary>Set when the tournament finishes: 1, 2, 3… for everyone who played at least one game.</summary>
        public int? Place { get; set; }
        public long Prize { get; set; }
    }

    public static class TournamentStatus
    {
        public const string Scheduled = "Scheduled";
        public const string Running = "Running";
        public const string Finishing = "Finishing";
        public const string Finished = "Finished";
        public const string Cancelled = "Cancelled";
    }
}

namespace AfterRound1.Api.Game
{
    /// <summary>Tournament settings (Tournament__*). Lagos Life players only.</summary>
    public sealed class TournamentOptions
    {
        public const string Section = "Tournament";

        public bool Enabled { get; set; } = true;

        /// <summary>One runs automatically every day at this Lagos time (UTC+1), unless an admin's overlaps it.</summary>
        public bool DailyEnabled { get; set; } = true;
        public string DailyStartLagos { get; set; } = "20:00";
        public int DailyMinutes { get; set; } = 20;

        /// <summary>The Game Coins the organisers put up, unless an admin chooses another pot.</summary>
        public long DailyBonusPrize { get; set; } = 500;

        /// <summary>The character the daily's winner gets (a catalog character id); none when empty.</summary>
        public string? DailyPrizeCharacterId { get; set; }

        /// <summary>Entries open this long before the start.</summary>
        public int RegistrationOpensMinutesBefore { get; set; } = 120;

        /// <summary>Fewer entrants than this at the start: called off.</summary>
        public int MinPlayers { get; set; } = 4;

        /// <summary>Late entries close this long before the end.</summary>
        public int LateEntryClosesMinutesBeforeEnd { get; set; } = 5;

        /// <summary>The pot is shared by the top three, in these percentages.</summary>
        public int[] PrizeSplit { get; set; } = [50, 30, 20];

        /// <summary>Round Points for the top three, on top of their games' (they count on the Lagos Life leaderboard).</summary>
        public long[] LeaderboardBonus { get; set; } = [300, 200, 100];

        public int WinPoints { get; set; } = 3;
        public int DrawPoints { get; set; } = 1;

        /// <summary>Tournament games: first to this, on this match clock.</summary>
        public int ScoreTarget { get; set; } = 3;
        public int MatchMinutes { get; set; } = 3;

        /// <summary>A player waiting for a game who hasn't had the tournament open this long leaves the queue.</summary>
        public int ReadyStaleSeconds { get; set; } = 25;

        /// <summary>A finished tournament stays on the page this long (its result), then the next one shows.</summary>
        public int ShowFinishedHours { get; set; } = 6;
    }

    public sealed record TournamentPrizeCharacterView(string Id, string Name, string? AssetUrl, string Description);

    /// <param name="MatchId">The tournament game they're playing right now (anyone can watch it), or null.</param>
    public sealed record TournamentStandingView(int Rank, string PlayerId, string DisplayName, string AvatarId, int Points, int Wins, int Draws, int Losses, int Played, int? Place, long Prize, bool InMatch,
        string? MatchId = null);

    /// <param name="ChatAvailableAt">When this player may send their next chat message.</param>
    public sealed record TournamentMeView(bool Entered, int Points, int Wins, int Draws, int Losses, int Played, int? Rank, bool Ready, string? MatchId, int? Place, long Prize,
        bool CanJoin, string? CannotJoinReason, bool CanChat, DateTimeOffset? ChatAvailableAt);

    /// <param name="Phase">upcoming (entries not open yet), registration, running, finished or cancelled.</param>
    public sealed record TournamentView(string Id, string Name, string Phase, DateTimeOffset OpensAt, DateTimeOffset StartsAt, DateTimeOffset EndsAt, long EntryFee,
        int Entrants, int MinPlayers, long Pot, IReadOnlyList<long> Prizes, IReadOnlyList<long> LeaderboardBonus, TournamentPrizeCharacterView? PrizeCharacter,
        TournamentMeView? Me, IReadOnlyList<TournamentStandingView> Standings, IReadOnlyList<TournamentChatMessage> Chat, int ChatCooldownSeconds, int ChatTtlSeconds,
        int ChatMaxLength, string? CancelReason, int WinPoints, int DrawPoints, int ScoreTarget, int MatchMinutes, DateTimeOffset ServerTime, long BonusPrize = 0);

    public sealed record TournamentAdminView(string Id, string Name, string Status, bool Auto, DateTimeOffset OpensAt, DateTimeOffset StartsAt, DateTimeOffset EndsAt, long EntryFee,
        int MinPlayers, string? PrizeCharacterId, int Entrants, long Pot, string? CancelReason, long BonusPrize = 0);

    /// <param name="EntryFee">Refused above 0: entry is free.</param>
    public sealed record CreateTournamentRequest(string? Name, DateTimeOffset? StartsAt, int? Minutes, long? EntryFee, string? PrizeCharacterId, int? MinPlayers, long? BonusPrize = null);

    /// <summary>
    /// Changes to a tournament. Before it starts: anything (its start and length only while nobody has entered). While it runs: the
    /// name, the prize character, and the prize money upwards.
    /// </summary>
    /// <param name="EntryFee">Refused above 0: entry is free.</param>
    public sealed record UpdateTournamentRequest(string? Name, string? PrizeCharacterId, long? EntryFee, int? Minutes, int? MinPlayers, long? BonusPrize = null, DateTimeOffset? StartsAt = null);

    /// <summary>The daily tournament, as set on the admin page (stored in app settings; the Tournament__Daily* settings are the defaults).</summary>
    /// <param name="StartLagos">"HH:mm", Lagos time (UTC+1).</param>
    /// <param name="BonusPrize">The pot: what the organisers put up.</param>
    /// <param name="EntryFee">Only in settings saved before entry became free; always 0 from <see cref="TournamentService.Daily"/>, refused above 0.</param>
    public sealed record TournamentDailySettings(bool Enabled, string StartLagos, int Minutes, string? PrizeCharacterId, int MinPlayers, long BonusPrize = 0, long EntryFee = 0);

    /// <summary>
    /// Short Lagos Life tournaments, arena style: for the tournament's minutes, any entrant who taps "find my next game" is paired at random
    /// with another waiting entrant (not the one they just played, when there's a choice) for a quick 1v1. A win is <see cref="TournamentOptions.WinPoints"/>,
    /// a draw <see cref="TournamentOptions.DrawPoints"/>; most points at the end wins. The organisers put up the pot, which the top three share
    /// (50/30/20 by default), the winner also gets the tournament's prize character, and the top three get Round Points for the leaderboard.
    /// Entry is free, always: an entry fee would make the pot a stake between players, and Vatar allows stakes only in its world's own
    /// money, through its own matches (Payments/LagosStakedMatches.cs).
    /// One tournament at a time: a daily one, and any an admin schedules (they may not overlap).
    /// Entries and payouts are in the database (idempotent ledger keys); who is waiting and which games are live are in memory, so a
    /// restart only costs the games being played at that moment.
    /// </summary>
    public sealed class TournamentService
    {
        private static readonly TimeSpan Lagos = TimeSpan.FromHours(1);

        private readonly Db _db;
        private readonly InMemoryStore _store;
        private readonly EconomyService _economy;
        private readonly ShopService _shop;
        private readonly NoticeService _notices;
        private readonly MatchOrchestrator _orchestrator;
        private readonly IGameEventPublisher _publisher;
        private readonly TournamentChat _chat;
        private readonly ISystemClock _clock;
        private readonly TournamentOptions _o;
        private readonly ILogger<TournamentService> _log;
        private readonly SettingsRepository _settings;

        public const string DailySettingsKey = "tournament:daily";

        /// <summary>Entrants waiting for their next game: player id → when their tournament page last checked in.</summary>
        private readonly ConcurrentDictionary<string, DateTimeOffset> _ready = new();

        /// <summary>Tournament games being played: match id → tournament id.</summary>
        private readonly ConcurrentDictionary<string, string> _live = new();

        /// <summary>Who each player last played (paired again only when nobody else is waiting).</summary>
        private readonly ConcurrentDictionary<string, string> _lastOpponent = new();

        private readonly SemaphoreSlim _gate = new(1, 1);

        public TournamentService(Db db, InMemoryStore store, EconomyService economy, ShopService shop, NoticeService notices, MatchOrchestrator orchestrator,
            IGameEventPublisher publisher, TournamentChat chat, ISystemClock clock, IOptions<TournamentOptions> options, ILogger<TournamentService> log, SettingsRepository settings)
        {
            _settings = settings;
            _db = db;
            _store = store;
            _economy = economy;
            _shop = shop;
            _notices = notices;
            _orchestrator = orchestrator;
            _publisher = publisher;
            _chat = chat;
            _clock = clock;
            _o = options.Value;
            _log = log;
        }

        public TournamentOptions Options => _o;

        public static bool Eligible(Player p) => p.IsVatar && !p.IsBot;

        // ------------------------------------------------------------------
        // Reading
        // ------------------------------------------------------------------

        /// <summary>The tournament to show: the running one, else the next, else the one that just finished (or was called off, whenever it was planned for).</summary>
        public TournamentRow? Current()
        {
            var now = _clock.UtcNow;
            var shownSince = now.AddHours(-Math.Max(0, _o.ShowFinishedHours));
            return _db.Read(ctx =>
            {
                var q = ctx.Tournaments.AsNoTracking();
                return q.Where(t => t.Status == TournamentStatus.Running || t.Status == TournamentStatus.Finishing).OrderBy(t => t.StartsAt).FirstOrDefault()
                    ?? q.Where(t => t.Status == TournamentStatus.Scheduled).OrderBy(t => t.StartsAt).FirstOrDefault()
                    ?? q.Where(t => (t.Status == TournamentStatus.Finished || t.Status == TournamentStatus.Cancelled) && (t.FinishedAt ?? t.EndsAt) >= shownSince).OrderByDescending(t => t.FinishedAt ?? t.EndsAt).FirstOrDefault();
            });
        }

        public TournamentRow Require(string id) =>
            _db.Read(ctx => ctx.Tournaments.AsNoTracking().FirstOrDefault(t => t.Id == id)) ?? throw ApiException.NotFound("Tournament");

        private List<TournamentEntryRow> Entries(string id) => _db.Read(ctx => ctx.TournamentEntries.AsNoTracking().Where(e => e.TournamentId == id).ToList());

        private string Phase(TournamentRow t, DateTimeOffset now) => t.Status switch
        {
            TournamentStatus.Cancelled => "cancelled",
            TournamentStatus.Finished or TournamentStatus.Finishing => "finished",
            TournamentStatus.Running => now >= t.EndsAt ? "finishing" : "running",
            _ => now < t.OpensAt ? "upcoming" : "registration",
        };

        /// <summary>What the organisers put up (and the fees of a tournament that finished when there still were any).</summary>
        public static long PotOf(TournamentRow t, int entrants) => t.EntryFee * entrants + Math.Max(0, t.BonusPrize);

        /// <summary>The top three's shares of a pot (the rounding goes to first).</summary>
        public IReadOnlyList<long> Prizes(long pot)
        {
            var split = _o.PrizeSplit.Length > 0 ? _o.PrizeSplit : [100];
            var shares = split.Select(p => pot * Math.Clamp(p, 0, 100) / 100).ToList();
            shares[0] += Math.Max(0, pot - shares.Sum());
            return shares;
        }

        /// <summary>Standings, best first: everyone who has played above those who haven't, then points, wins, fewest losses, who joined first.</summary>
        private static List<TournamentEntryRow> Ranked(IEnumerable<TournamentEntryRow> entries) =>
            entries.OrderByDescending(e => e.Played > 0).ThenByDescending(e => e.Points).ThenByDescending(e => e.Wins).ThenBy(e => e.Losses).ThenBy(e => e.JoinedAt).ThenBy(e => e.PlayerId, StringComparer.Ordinal).ToList();

        public TournamentView View(TournamentRow t, Player? viewer)
        {
            var now = _clock.UtcNow;
            var entries = Entries(t.Id);
            var ranked = Ranked(entries);
            var pot = PotOf(t, entries.Count);
            if (viewer is not null && _ready.ContainsKey(viewer.Id))
            {
                _ready[viewer.Id] = now; // their page is open: they're still waiting
            }

            var standings = ranked.Take(30).Select((e, i) =>
            {
                var p = _store.Players.GetValueOrDefault(e.PlayerId);
                var live = _orchestrator.ActiveMatchFor(e.PlayerId) is { TournamentId: { } tid } m && tid == t.Id ? m.MatchId : null;
                return new TournamentStandingView(i + 1, e.PlayerId, p?.DisplayName ?? "Player", p?.AvatarId ?? "avatar-1", e.Points, e.Wins, e.Draws, e.Losses, e.Played, e.Place, e.Prize,
                    live is not null, live);
            }).ToList();

            TournamentMeView? me = null;
            if (viewer is not null)
            {
                var mine = entries.FirstOrDefault(e => e.PlayerId == viewer.Id);
                var rank = mine is null ? (int?)null : ranked.IndexOf(mine) + 1;
                var cannot = JoinBlocker(t, viewer, mine is not null, now);
                var match = _orchestrator.ActiveMatchFor(viewer.Id);
                me = new TournamentMeView(mine is not null, mine?.Points ?? 0, mine?.Wins ?? 0, mine?.Draws ?? 0, mine?.Losses ?? 0, mine?.Played ?? 0, rank,
                    _ready.ContainsKey(viewer.Id), match?.MatchId, mine?.Place, mine?.Prize ?? 0, cannot is null, cannot,
                    mine is not null && _chat.IsOpen(t, now), mine is null ? null : _chat.AvailableAt(t.Id, viewer.Id));
            }

            var prize = t.PrizeCharacterId is { } cid && _store.Catalog.TryGetValue(cid, out var c) ? new TournamentPrizeCharacterView(c.Id, c.Name, c.AssetUrl, c.Description) : null;
            return new TournamentView(t.Id, t.Name, Phase(t, now), t.OpensAt, t.StartsAt, t.EndsAt, t.EntryFee, entries.Count, t.MinPlayers, pot, Prizes(pot), _o.LeaderboardBonus,
                prize, me, standings, _chat.Recent(t.Id), _chat.Options.CooldownSeconds, _chat.Options.TtlSeconds, _chat.Options.MaxLength, t.CancelReason,
                _o.WinPoints, _o.DrawPoints, _o.ScoreTarget, _o.MatchMinutes, now, t.BonusPrize);
        }

        /// <summary>Why this player can't enter right now (null: they can).</summary>
        private string? JoinBlocker(TournamentRow t, Player p, bool entered, DateTimeOffset now)
        {
            if (entered)
            {
                return "You're in.";
            }

            if (!Eligible(p))
            {
                return "Tournaments aren't open to this account.";
            }

            return Phase(t, now) switch
            {
                "upcoming" => "Entries aren't open yet.",
                "registration" => null,
                "running" when now < t.EndsAt.AddMinutes(-_o.LateEntryClosesMinutesBeforeEnd) => null,
                "running" => "Entries are closed: it's nearly over.",
                _ => "This tournament is over.",
            };
        }

        // ------------------------------------------------------------------
        // Players
        // ------------------------------------------------------------------

        /// <summary>Enters, for free. Entering twice is a no-op.</summary>
        public TournamentRow Join(Player p, string id)
        {
            var t = Require(id);
            var now = _clock.UtcNow;
            var existing = _db.Read(ctx => ctx.TournamentEntries.AsNoTracking().Any(e => e.TournamentId == id && e.PlayerId == p.Id));
            if (existing)
            {
                return t;
            }

            if (JoinBlocker(t, p, false, now) is { } why)
            {
                throw new ApiException("TOURNAMENT_CLOSED", why, 409);
            }

            try
            {
                _db.Tx(ctx =>
                {
                    if (ctx.TournamentEntries.AsNoTracking().Any(e => e.TournamentId == id && e.PlayerId == p.Id))
                    {
                        return;
                    }

                    ctx.TournamentEntries.Add(new TournamentEntryRow { TournamentId = id, PlayerId = p.Id, JoinedAt = now });
                    ctx.SaveChanges();
                });
            }
            catch (DbUpdateException)
            {
                // Entered at the same moment from another tab: one entry.
            }

            _chat.System(t.Id, $"{p.DisplayName} joined the tournament");
            Changed(t.Id);
            return t;
        }

        /// <summary>Ready for the next game: paired at random with another waiting entrant on the next pass.</summary>
        public void Ready(Player p, string id, bool ready)
        {
            var t = Require(id);
            if (!ready)
            {
                _ready.TryRemove(p.Id, out _);
                return;
            }

            if (Phase(t, _clock.UtcNow) != "running")
            {
                throw new ApiException("TOURNAMENT_NOT_RUNNING", "Games start when the tournament does.", 409);
            }

            if (!_db.Read(ctx => ctx.TournamentEntries.AsNoTracking().Any(e => e.TournamentId == id && e.PlayerId == p.Id)))
            {
                throw new ApiException("TOURNAMENT_NOT_ENTERED", "Enter the tournament first.", 409);
            }

            if (_orchestrator.ActiveMatchFor(p.Id) is { } busy)
            {
                throw new ApiException("ALREADY_IN_MATCH", "Finish (or leave) your current match first.", 409).With("matchId", busy.MatchId);
            }

            _ready[p.Id] = _clock.UtcNow;
        }

        public TournamentChatMessage Chat(Player p, string id, string text)
        {
            var t = Require(id);
            var entered = _db.Read(ctx => ctx.TournamentEntries.AsNoTracking().Any(e => e.TournamentId == id && e.PlayerId == p.Id));
            if (!entered && !p.IsAdmin)
            {
                throw new ApiException("CHAT_ENTRANTS_ONLY", "Enter the tournament to chat.", 403);
            }

            if (!_chat.IsOpen(t, _clock.UtcNow))
            {
                throw new ApiException("CHAT_CLOSED", "The chat is closed.", 409);
            }

            return _chat.Post(t.Id, p, text);
        }

        // ------------------------------------------------------------------
        // Admin
        // ------------------------------------------------------------------

        public IReadOnlyList<TournamentAdminView> List(int take = 30)
        {
            var rows = _db.Read(ctx => ctx.Tournaments.AsNoTracking().OrderByDescending(t => t.StartsAt).Take(take).ToList());
            var counts = _db.Read(ctx => ctx.TournamentEntries.AsNoTracking().GroupBy(e => e.TournamentId).Select(g => new { g.Key, N = g.Count() }).ToDictionary(x => x.Key, x => x.N));
            return rows.Select(t => AdminView(t, counts.GetValueOrDefault(t.Id))).ToList();
        }

        private TournamentAdminView AdminView(TournamentRow t, int entrants) =>
            new(t.Id, t.Name, t.Status, t.Auto, t.OpensAt, t.StartsAt, t.EndsAt, t.EntryFee, t.MinPlayers, t.PrizeCharacterId, entrants, PotOf(t, entrants), t.CancelReason, t.BonusPrize);

        public TournamentAdminView Create(CreateTournamentRequest req, Player admin)
        {
            var now = _clock.UtcNow;
            var starts = req.StartsAt ?? throw new ApiException("STARTS_AT_REQUIRED", "When does it start?");
            if (starts < now.AddMinutes(1))
            {
                throw new ApiException("STARTS_IN_PAST", "Pick a start at least a minute from now.");
            }

            var minutes = Math.Clamp(req.Minutes ?? 20, 5, 120);
            RefuseFee(req.EntryFee);
            ValidPrize(req.PrizeCharacterId);

            var t = NewRow(string.IsNullOrWhiteSpace(req.Name) ? "Lagos Arena" : req.Name.Trim()[..Math.Min(60, req.Name.Trim().Length)], starts, minutes,
                req.PrizeCharacterId is { Length: > 0 } ? req.PrizeCharacterId : null, Math.Clamp(req.MinPlayers ?? _o.MinPlayers, 2, 64), auto: false, admin.Id,
                Math.Clamp(req.BonusPrize ?? _o.DailyBonusPrize, 0, MaxBonus));
            if (Overlapping(t) is { } other)
            {
                throw new ApiException("TOURNAMENT_OVERLAP", $"\"{other.Name}\" runs then. One tournament at a time.", 409);
            }

            _db.Tx(ctx =>
            {
                ctx.Tournaments.Add(t);
                ctx.SaveChanges();
            });
            return AdminView(t, 0);
        }

        /// <summary>The daily tournament's settings: what an admin saved, else the Tournament__Daily* defaults.</summary>
        public TournamentDailySettings Daily()
        {
            var fallback = new TournamentDailySettings(_o.DailyEnabled, _o.DailyStartLagos, _o.DailyMinutes, _o.DailyPrizeCharacterId is { Length: > 0 } p ? p : null, _o.MinPlayers, _o.DailyBonusPrize);
            try
            {
                var saved = _settings.Get(DailySettingsKey) is { Length: > 0 } raw ? System.Text.Json.JsonSerializer.Deserialize<TournamentDailySettings>(raw) ?? fallback : fallback;
                // Saved when the entrants' fees made the pot: entry is free now, and the organisers put one up.
                return saved.EntryFee > 0 ? saved with { EntryFee = 0, BonusPrize = saved.BonusPrize > 0 ? saved.BonusPrize : _o.DailyBonusPrize } : saved;
            }
            catch (System.Text.Json.JsonException)
            {
                return fallback;
            }
        }

        /// <summary>
        /// Saves the daily settings. The next daily, if nobody has entered it yet, is remade with them (its prize character changes either
        /// way); with entrants, its start and length stay as they were advertised.
        /// </summary>
        public TournamentDailySettings SetDaily(TournamentDailySettings s)
        {
            if (!TimeSpan.TryParseExact(s.StartLagos, @"hh\:mm", System.Globalization.CultureInfo.InvariantCulture, out var at) || at >= TimeSpan.FromDays(1))
            {
                throw new ApiException("BAD_START_TIME", "Start time is HH:mm, Lagos time (for example 20:00).");
            }

            RefuseFee(s.EntryFee);
            ValidPrize(s.PrizeCharacterId);
            var saved = s with
            {
                Minutes = Math.Clamp(s.Minutes, 5, 120),
                EntryFee = 0,
                MinPlayers = Math.Clamp(s.MinPlayers, 2, 64),
                BonusPrize = Math.Clamp(s.BonusPrize, 0, MaxBonus),
                PrizeCharacterId = s.PrizeCharacterId is { Length: > 0 } ? s.PrizeCharacterId : null,
            };
            _settings.Set(DailySettingsKey, System.Text.Json.JsonSerializer.Serialize(saved));

            // Under the clock's gate, so a pass running now can't make a second daily alongside this one.
            _gate.Wait();
            try
            {
                RemakeNextDaily(saved);
            }
            finally
            {
                _gate.Release();
            }

            return saved;
        }

        private void RemakeNextDaily(TournamentDailySettings saved)
        {
            var next = _db.Read(ctx => ctx.Tournaments.AsNoTracking().Where(t => t.Auto && t.Status == TournamentStatus.Scheduled).OrderBy(t => t.StartsAt).FirstOrDefault());
            if (next is not null)
            {
                var entrants = _db.Read(ctx => ctx.TournamentEntries.Count(e => e.TournamentId == next.Id));
                if (entrants == 0)
                {
                    // Nobody has entered it: made again from the new settings (or not at all, if the daily is now off).
                    _db.Tx(ctx => ctx.Tournaments.Where(t => t.Id == next.Id).ExecuteDelete());
                    EnsureDaily(_clock.UtcNow);
                }
                else
                {
                    // People entered on its terms: only the prize character changes, and the prize money only goes up.
                    _db.Tx(ctx => ctx.Tournaments.Where(t => t.Id == next.Id).ExecuteUpdate(u => u.SetProperty(t => t.PrizeCharacterId, saved.PrizeCharacterId)
                        .SetProperty(t => t.BonusPrize, Math.Max(next.BonusPrize, saved.BonusPrize))));
                }

                Changed(next.Id);
            }
            else
            {
                EnsureDaily(_clock.UtcNow);
            }
        }

        public TournamentAdminView Update(string id, UpdateTournamentRequest req)
        {
            var t = Require(id);
            var running = t.Status == TournamentStatus.Running;
            if (t.Status != TournamentStatus.Scheduled && !running)
            {
                throw new ApiException("TOURNAMENT_OVER", "That tournament is over: it can't be changed.", 409);
            }

            RefuseFee(req.EntryFee);
            ValidPrize(req.PrizeCharacterId);
            var entrants = _db.Read(ctx => ctx.TournamentEntries.Count(e => e.TournamentId == id));
            var minutes = (int)Math.Round((t.EndsAt - t.StartsAt).TotalMinutes);
            var lengthChange = req.Minutes is { } m && m != minutes;
            var startChange = req.StartsAt is { } s && s != t.StartsAt;
            var bonus = Math.Clamp(req.BonusPrize ?? t.BonusPrize, 0, MaxBonus);
            if (running && (lengthChange || startChange || (req.MinPlayers is { } mp && mp != t.MinPlayers)))
            {
                throw new ApiException("TOURNAMENT_STARTED", "It's running: only the name, the prize character and the prize money (upwards) can change.", 409);
            }

            if (running && bonus < t.BonusPrize)
            {
                throw new ApiException("BONUS_ONLY_UP", "It's running: the prize money can only go up.", 409);
            }

            if (entrants > 0 && (lengthChange || startChange))
            {
                throw new ApiException("TOURNAMENT_HAS_ENTRANTS", "People entered for this start and length: those stay. The name, prize character, prize money and minimum players can still change.", 409);
            }

            var starts = req.StartsAt ?? t.StartsAt;
            if (startChange && starts < _clock.UtcNow.AddMinutes(1))
            {
                throw new ApiException("STARTS_IN_PAST", "Pick a start at least a minute from now.");
            }

            var name = string.IsNullOrWhiteSpace(req.Name) ? t.Name : req.Name.Trim()[..Math.Min(60, req.Name.Trim().Length)];
            var prize = req.PrizeCharacterId is null ? t.PrizeCharacterId : req.PrizeCharacterId.Length > 0 ? req.PrizeCharacterId : null;
            var ends = starts.AddMinutes(Math.Clamp(req.Minutes ?? minutes, 5, 120));
            var opens = starts.AddMinutes(-Math.Max(0, _o.RegistrationOpensMinutesBefore));
            opens = startChange ? (opens < _clock.UtcNow ? _clock.UtcNow : opens) : t.OpensAt;
            var min = Math.Clamp(req.MinPlayers ?? t.MinPlayers, 2, 64);
            if ((startChange || lengthChange) && Overlapping(new TournamentRow { Id = t.Id, Name = t.Name, OpensAt = opens, StartsAt = starts, EndsAt = ends }) is { } other)
            {
                throw new ApiException("TOURNAMENT_OVERLAP", $"\"{other.Name}\" runs then. One tournament at a time.", 409);
            }

            _db.Tx(ctx => ctx.Tournaments.Where(x => x.Id == id).ExecuteUpdate(u => u.SetProperty(x => x.Name, name).SetProperty(x => x.PrizeCharacterId, prize)
                .SetProperty(x => x.StartsAt, starts).SetProperty(x => x.OpensAt, opens).SetProperty(x => x.EndsAt, ends)
                .SetProperty(x => x.MinPlayers, min).SetProperty(x => x.BonusPrize, bonus)));
            if (bonus > t.BonusPrize)
            {
                _chat.System(id, $"💰 The organisers added {bonus - t.BonusPrize:N0} coins to the pot!");
            }

            Changed(id);
            return AdminView(Require(id), entrants);
        }

        private static void RefuseFee(long? fee)
        {
            if (fee > 0)
            {
                throw new ApiException("TOURNAMENT_ENTRY_FREE", "Entry is always free: Vatar's rules allow no stakes in our coins. Put up prize money instead.");
            }
        }

        private void ValidPrize(string? characterId)
        {
            if (characterId is { Length: > 0 } cid && !(_store.Catalog.TryGetValue(cid, out var c) && c.Category == CatalogCategory.Character))
            {
                throw new ApiException("PRIZE_NOT_A_CHARACTER", "The prize must be a character from the catalog.");
            }
        }

        public void Cancel(string id, string reason)
        {
            var t = Require(id);
            if (t.Status is TournamentStatus.Finished or TournamentStatus.Finishing or TournamentStatus.Cancelled)
            {
                throw new ApiException("TOURNAMENT_OVER", "That tournament is already over.", 409);
            }

            CallOff(t, reason);
        }

        /// <summary>The most an admin can add to a pot (a typo guard).</summary>
        public const long MaxBonus = 10_000_000;

        private TournamentRow NewRow(string name, DateTimeOffset starts, int minutes, string? prize, int minPlayers, bool auto, string? by, long bonus)
        {
            var opens = starts.AddMinutes(-Math.Max(0, _o.RegistrationOpensMinutesBefore));
            return new TournamentRow
            {
                Id = Ids.New("tourn"),
                Name = name,
                OpensAt = opens < _clock.UtcNow ? _clock.UtcNow : opens,
                StartsAt = starts,
                EndsAt = starts.AddMinutes(minutes),
                BonusPrize = bonus,
                MinPlayers = minPlayers,
                PrizeCharacterId = prize,
                Auto = auto,
                CreatedBy = by,
                CreatedAt = _clock.UtcNow,
            };
        }

        private TournamentRow? Overlapping(TournamentRow t) => _db.Read(ctx => ctx.Tournaments.AsNoTracking()
            .Where(o => o.Id != t.Id && o.Status != TournamentStatus.Cancelled && o.Status != TournamentStatus.Finished && o.OpensAt < t.EndsAt && t.OpensAt < o.EndsAt)
            .FirstOrDefault());

        // ------------------------------------------------------------------
        // The clock (TournamentWorker, every few seconds)
        // ------------------------------------------------------------------

        public async Task TickAsync(CancellationToken ct = default)
        {
            if (!_o.Enabled)
            {
                return;
            }

            // One pass at a time; a pass is short, so the next one waits for it rather than being skipped.
            await _gate.WaitAsync(ct);

            try
            {
                var now = _clock.UtcNow;
                EnsureDaily(now);
                var active = _db.Read(ctx => ctx.Tournaments.AsNoTracking()
                    .Where(t => t.Status == TournamentStatus.Scheduled || t.Status == TournamentStatus.Running || t.Status == TournamentStatus.Finishing).ToList());
                foreach (var found in active)
                {
                    // (One that's paying out already finishes on its old terms.)
                    var t = found.EntryFee > 0 && found.Status != TournamentStatus.Finishing ? MakeFree(found) : found;
                    if (t.Status == TournamentStatus.Scheduled && now >= t.StartsAt)
                    {
                        Start(t);
                    }
                    else if (t.Status == TournamentStatus.Running && now < t.EndsAt)
                    {
                        await PairAsync(t, now);
                    }
                    else if (t.Status == TournamentStatus.Running && !_live.Values.Contains(t.Id))
                    {
                        // Time's up and the last games are done (a restart forgets games in play: nothing to wait for).
                        Finish(t);
                    }
                    else if (t.Status == TournamentStatus.Finishing)
                    {
                        Finish(t); // payouts are idempotent: a run cut short is completed
                    }
                }
            }
            finally
            {
                _gate.Release();
            }
        }

        /// <summary>Makes sure the next daily tournament exists (the next one at <see cref="TournamentOptions.DailyStartLagos"/>).</summary>
        private void EnsureDaily(DateTimeOffset now)
        {
            var daily = Daily();
            if (!daily.Enabled || !TimeSpan.TryParse(daily.StartLagos, System.Globalization.CultureInfo.InvariantCulture, out var at))
            {
                return;
            }

            var lagosToday = new DateTimeOffset((now + Lagos).UtcDateTime.Date, TimeSpan.Zero) - Lagos;
            var next = lagosToday + at;
            if (next <= now)
            {
                next = next.AddDays(1);
            }

            if (_db.Read(ctx => ctx.Tournaments.AsNoTracking().Any(t => t.Auto && t.StartsAt == next)))
            {
                return;
            }

            var day = (next + Lagos).ToString("ddd d MMM", System.Globalization.CultureInfo.InvariantCulture);
            var t = NewRow($"Lagos Nights Arena · {day}", next, daily.Minutes, daily.PrizeCharacterId, daily.MinPlayers, auto: true, null, daily.BonusPrize);
            if (Overlapping(t) is not null)
            {
                return; // an admin's tournament runs then
            }

            try
            {
                _db.Tx(ctx =>
                {
                    ctx.Tournaments.Add(t);
                    ctx.SaveChanges();
                });
            }
            catch (DbUpdateException)
            {
                // Made by another pass at the same moment.
            }
        }

        private void Start(TournamentRow t)
        {
            var entrants = Entries(t.Id).Count;
            if (entrants < t.MinPlayers)
            {
                CallOff(t, $"Only {entrants} {(entrants == 1 ? "player" : "players")} entered (it needs {t.MinPlayers}), so it was called off.");
                return;
            }

            if (_db.Tx(ctx => ctx.Tournaments.Where(x => x.Id == t.Id && x.Status == TournamentStatus.Scheduled).ExecuteUpdate(u => u.SetProperty(x => x.Status, TournamentStatus.Running))) == 1)
            {
                _chat.System(t.Id, $"It's on! {entrants} players. Tap \"Find my next game\" to play.");
                _log.LogInformation("Tournament {Id} started with {N} players", t.Id, entrants);
                Changed(t.Id);
            }
        }

        private async Task PairAsync(TournamentRow t, DateTimeOffset now)
        {
            var stale = TimeSpan.FromSeconds(Math.Max(5, _o.ReadyStaleSeconds));
            foreach (var (id, seen) in _ready)
            {
                if (now - seen > stale || _orchestrator.ActiveMatchFor(id) is not null)
                {
                    _ready.TryRemove(id, out _);
                }
            }

            var waiting = _ready.Keys.OrderBy(_ => Random.Shared.Next()).ToList();
            while (waiting.Count >= 2)
            {
                var a = waiting[0];
                waiting.RemoveAt(0);
                // Someone other than the one they just played, when there's a choice.
                var b = waiting.FirstOrDefault(x => _lastOpponent.GetValueOrDefault(a) != x) ?? waiting[0];
                waiting.Remove(b);
                if (!_store.Players.TryGetValue(a, out var pa) || !_store.Players.TryGetValue(b, out var pb))
                {
                    continue;
                }

                _ready.TryRemove(a, out _);
                _ready.TryRemove(b, out _);
                await StartGameAsync(t, pa, pb);
            }
        }

        private async Task StartGameAsync(TournamentRow t, Player a, Player b)
        {
            var ruleset = Rulesets.OneVsOne(Math.Clamp(_o.ScoreTarget, 1, 10)) with
            {
                Reservation = ReservationPolicy.Disabled,
                SlapDuel = SlapDuelMode.Off,
                PowersEnabled = false,
                TimeLimitSeconds = Math.Max(1, _o.MatchMinutes) * 60,
            };
            var match = _orchestrator.Create(new MatchSpec(ruleset, [PlayerService.ToMatchPlayer(a), PlayerService.ToMatchPlayer(b)], false, null, null, null, null));
            match.TournamentId = t.Id;
            _live[match.MatchId] = t.Id;
            _lastOpponent[a.Id] = b.Id;
            _lastOpponent[b.Id] = a.Id;
            await _orchestrator.StartAsync(match.MatchId);
            foreach (var p in new[] { a, b })
            {
                await _publisher.PublishToPlayerAsync(p.Id, "MatchFound", new { matchId = match.MatchId, tournamentId = t.Id });
            }

            _chat.System(t.Id, $"⚔️ {a.DisplayName} vs {b.DisplayName}");
            Changed(t.Id);
        }

        /// <summary>A tournament game is over (MatchOrchestrator, outside the match lock): its points go on the board.</summary>
        public void Ended(MatchState s)
        {
            if (s.TournamentId is not { } tid)
            {
                return;
            }

            _live.TryRemove(s.MatchId, out _);
            var seated = s.Players.Where(p => !p.IsBot && !p.SatOut).Select(p => p.PlayerId).ToList();
            if (s.CancelReason is not null || seated.Count == 0)
            {
                return; // called off before a round: nobody played
            }

            var won = s.Score.Outcome == MatchOutcome.Won && s.Score.Winners.Count == 1 ? s.Score.Winners[0] : null;
            var names = s.Players.ToDictionary(p => p.PlayerId, p => p.DisplayName);
            var scores = s.Score.Scores;
            _ = Task.Run(() =>
            {
                try
                {
                    foreach (var id in seated)
                    {
                        var (pts, w, d, l) = won is null ? (_o.DrawPoints, 0, 1, 0) : id == won ? (_o.WinPoints, 1, 0, 0) : (0, 0, 0, 1);
                        _db.Tx(ctx => ctx.TournamentEntries.Where(e => e.TournamentId == tid && e.PlayerId == id).ExecuteUpdate(u => u
                            .SetProperty(e => e.Points, e => e.Points + pts).SetProperty(e => e.Wins, e => e.Wins + w).SetProperty(e => e.Draws, e => e.Draws + d)
                            .SetProperty(e => e.Losses, e => e.Losses + l).SetProperty(e => e.Played, e => e.Played + 1)));
                    }

                    var line = won is null
                        ? $"🤝 {string.Join(" and ", seated.Select(id => names[id]))} drew"
                        : $"🏆 {names[won]} beat {string.Join(", ", seated.Where(id => id != won).Select(id => names[id]))} {scores.GetValueOrDefault(won)}–{seated.Where(id => id != won).Select(id => scores.GetValueOrDefault(id)).DefaultIfEmpty(0).Max()}";
                    _chat.System(tid, line);
                    Changed(tid);
                }
                catch (Exception ex)
                {
                    _log.LogError(ex, "Recording tournament game {MatchId} for {TournamentId} failed", s.MatchId, tid);
                }
            });
        }

        /// <summary>
        /// The end: everyone who played gets a place; the top three share the pot and get leaderboard Round Points; the winner gets the
        /// prize character. Marked Finishing first, and every payment has its own key, so a run that is cut short is finished, never paid twice.
        /// Nobody played at all: it's called off.
        /// </summary>
        private void Finish(TournamentRow t)
        {
            if (t.Status == TournamentStatus.Running)
            {
                _db.Tx(ctx => ctx.Tournaments.Where(x => x.Id == t.Id && x.Status == TournamentStatus.Running).ExecuteUpdate(u => u.SetProperty(x => x.Status, TournamentStatus.Finishing)));
            }

            var entries = Entries(t.Id);
            var placed = Ranked(entries.Where(e => e.Played > 0)).ToList();
            if (placed.Count == 0)
            {
                CallOff(t, "Nobody played a game, so nobody won.");
                return;
            }

            var prizes = Prizes(PotOf(t, entries.Count)).Take(placed.Count).ToList();
            // Fewer players than prizes: what's left goes to first.
            prizes[0] += Prizes(PotOf(t, entries.Count)).Skip(placed.Count).Sum();
            for (var i = 0; i < placed.Count; i++)
            {
                var e = placed[i];
                var place = i + 1;
                var prize = i < prizes.Count ? prizes[i] : 0;
                var bonus = i < _o.LeaderboardBonus.Length ? _o.LeaderboardBonus[i] : 0;
                if (prize > 0)
                {
                    _economy.Post(e.PlayerId, Currency.GameCoins, prize, "tournament_prize", "tournament", t.Id, $"tournament:{t.Id}:prize:{e.PlayerId}");
                }

                if (bonus > 0)
                {
                    // reward_*: counts on the Lagos Life leaderboard, like the Round Points from games against people.
                    _economy.Post(e.PlayerId, Currency.RoundPoints, bonus, "reward_tournament_place", "tournament", t.Id, $"tournament:{t.Id}:rp:{e.PlayerId}");
                }

                _db.Tx(ctx => ctx.TournamentEntries.Where(x => x.TournamentId == t.Id && x.PlayerId == e.PlayerId)
                    .ExecuteUpdate(u => u.SetProperty(x => x.Place, place).SetProperty(x => x.Prize, prize)));
                // The character is granted once (its own key); the notices go out on the first run only.
                var award = place == 1 ? AwardCharacter(t, e.PlayerId) : null;
                if (place <= 3 && t.Status != TournamentStatus.Finishing)
                {
                    _notices.Add(e.PlayerId, "tournament", place == 1 ? $"You won {t.Name}!" : $"{(place == 2 ? "2nd" : "3rd")} place in {t.Name}",
                        $"{e.Points} points from {e.Played} games. {prize:N0} Game Coins{(bonus > 0 ? $" and {bonus:N0} Round Points" : "")} are yours.{award}", place == 1 ? t.PrizeCharacterId : null, prize);
                }
            }

            _db.Tx(ctx => ctx.Tournaments.Where(x => x.Id == t.Id).ExecuteUpdate(u => u.SetProperty(x => x.Status, TournamentStatus.Finished).SetProperty(x => x.FinishedAt, _clock.UtcNow)));
            var names = placed.Take(3).Select((e, i) => $"{i + 1}. {_store.Players.GetValueOrDefault(e.PlayerId)?.DisplayName ?? "Player"} ({e.Points})");
            _chat.System(t.Id, $"🏁 That's time! {string.Join(" · ", names)}");
            _ready.Clear();
            _log.LogInformation("Tournament {Id} finished: {Players} placed", t.Id, placed.Count);
            Changed(t.Id);
        }

        /// <summary>The winner's prize character (once; " Already yours" when they own it).</summary>
        private string AwardCharacter(TournamentRow t, string playerId)
        {
            if (t.PrizeCharacterId is not { } cid || !_store.Catalog.TryGetValue(cid, out var item))
            {
                return "";
            }

            if (_shop.Owns(playerId, item))
            {
                return $" You already have {item.Name}.";
            }

            var key = $"tournament:{t.Id}:char:{playerId}";
            _db.Tx(ctx =>
            {
                if (ctx.ItemGrants.AsNoTracking().Any(g => g.IdempotencyKey == key))
                {
                    return;
                }

                _shop.AddToInventory(new InventoryItem(playerId, item.Id, _clock.UtcNow, "tournament"));
                ctx.ItemGrants.Add(new ItemGrant
                {
                    PlayerId = playerId,
                    ItemId = item.Id,
                    Action = "grant",
                    Source = "tournament",
                    Reason = $"Won {t.Name}",
                    Actor = "system",
                    IdempotencyKey = key,
                    At = _clock.UtcNow,
                });
                ctx.SaveChanges();
            });
            return $" {item.Name} joins your crew: equip them from the shop's Characters tab.";
        }

        /// <summary>Called off, and the entrants are told.</summary>
        private void CallOff(TournamentRow t, string reason)
        {
            _db.Tx(ctx => ctx.Tournaments.Where(x => x.Id == t.Id).ExecuteUpdate(u => u.SetProperty(x => x.Status, TournamentStatus.Cancelled).SetProperty(x => x.CancelReason, reason)
                .SetProperty(x => x.FinishedAt, _clock.UtcNow)));
            foreach (var e in Entries(t.Id))
            {
                try
                {
                    GiveBack(t, e);
                    _notices.Add(e.PlayerId, "tournament", $"{t.Name} was called off", reason, null, e.FeePaid);
                }
                catch (Exception ex)
                {
                    _log.LogError(ex, "Telling {PlayerId} that tournament {Id} is off failed", e.PlayerId, t.Id);
                }
            }

            _chat.System(t.Id, reason);
            _ready.Clear();
            Changed(t.Id);
        }

        /// <summary>
        /// A tournament from when entry cost coins, not finished yet: everyone gets theirs back, and the organisers put up the pot as it stood
        /// (at least the usual one for a daily). The fee goes to 0 last, so a run cut short is done again; nobody is paid back twice.
        /// </summary>
        private TournamentRow MakeFree(TournamentRow t)
        {
            var entries = Entries(t.Id);
            foreach (var e in entries)
            {
                GiveBack(t, e);
            }

            var pot = Math.Max(t.BonusPrize + entries.Sum(e => e.FeePaid), t.Auto ? _o.DailyBonusPrize : 0);
            _db.Tx(ctx =>
            {
                ctx.TournamentEntries.Where(e => e.TournamentId == t.Id).ExecuteUpdate(u => u.SetProperty(e => e.FeePaid, 0));
                ctx.Tournaments.Where(x => x.Id == t.Id).ExecuteUpdate(u => u.SetProperty(x => x.EntryFee, 0).SetProperty(x => x.BonusPrize, pot));
            });
            _chat.System(t.Id, $"Entry is free now. Every entry fee has been given back, and {pot:N0} coins are still in the pot.");
            Changed(t.Id);
            return Require(t.Id);
        }

        /// <summary>The coins an entrant paid to enter, back once (the ledger key is the entrant's own).</summary>
        private void GiveBack(TournamentRow t, TournamentEntryRow e)
        {
            if (e.FeePaid > 0)
            {
                _economy.Post(e.PlayerId, Currency.GameCoins, e.FeePaid, "tournament_refund", "tournament", t.Id, $"tournament:{t.Id}:refund:{e.PlayerId}");
            }
        }

        /// <summary>Tells the tournament page something changed (it reloads; the chat has its own pushes).</summary>
        private void Changed(string id) => _ = _publisher.PublishToTopicAsync(LiveTopics.Tournament, "TournamentUpdated", new { tournamentId = id });
    }

    public sealed class TournamentWorker : BackgroundService
    {
        private readonly TournamentService _tournaments;
        private readonly ILogger<TournamentWorker> _log;

        public TournamentWorker(TournamentService tournaments, ILogger<TournamentWorker> log)
        {
            _tournaments = tournaments;
            _log = log;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(3));
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try
                {
                    await _tournaments.TickAsync(stoppingToken);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    _log.LogError(ex, "Tournament tick failed");
                }
            }
        }
    }
}
