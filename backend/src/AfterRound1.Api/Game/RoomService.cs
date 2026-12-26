using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Game;

public sealed record CreateRoomRequest(string? Name, string? Mode, int? MaxPlayers, int? Rounds, int? ScoreTarget, bool? Auction, bool? Ranked, bool? IsPublic, string? Format = null, string? SlapDuel = null, bool? Powers = null, int? TimeLimitMinutes = null);
/// <summary><paramref name="Online"/>: has the game open right now (always true for bots); only online people are seated when the match starts.</summary>
public sealed record RoomPlayerView(string PlayerId, string DisplayName, string AvatarId, bool IsBot, string? Difficulty, bool IsHost, string? CharacterId = null, bool Online = true);
/// <summary>An invite as the room sees it. <paramref name="Status"/>: Pending, Accepted, Declined, or NoAnswer (pending too long).</summary>
public sealed record RoomInviteView(string PlayerId, string DisplayName, string AvatarId, string Status, DateTimeOffset At);
public sealed record RoomView(string Id, string Code, string Name, string HostId, string Mode, int MaxPlayers, int? Rounds, int ScoreTarget, bool AuctionEnabled, bool Ranked, bool IsPublic, string Status, string? MatchId, IReadOnlyList<RoomPlayerView> Players, DateTimeOffset ExpiresAt, IReadOnlyList<string> RuleChips,
    string Format = "Elimination", string SlapDuel = "Stakes", bool Powers = true, int TargetMin = 0, int TargetMax = 10, string Speed = "Normal", int TimeLimitMinutes = RoomService.DefaultTimeLimitMinutes,
    IReadOnlyList<RoomInviteView>? Invites = null);

public sealed class RoomService
{
    /// <summary>Every room game runs on a match clock: the host picks one of these lengths (minutes).</summary>
    public static readonly int[] TimeLimitMinutesOptions = [3, 5, 10];
    public const int DefaultTimeLimitMinutes = 5;

    private readonly InMemoryStore _store;
    private readonly PlayerService _players;
    private readonly MatchOrchestrator _orchestrator;
    private readonly FeatureFlags _flags;
    private readonly ISystemClock _clock;
    private readonly GameOptions _game;
    private readonly PresenceService? _presence;
    private readonly AfterRound1.Api.Realtime.IGameEventPublisher? _publisher;

    public RoomService(InMemoryStore store, PlayerService players, MatchOrchestrator orchestrator, FeatureFlags flags, ISystemClock clock, IOptions<GameOptions> game,
        PresenceService? presence = null, AfterRound1.Api.Realtime.IGameEventPublisher? publisher = null)
    {
        _presence = presence;
        _publisher = publisher;
        _store = store;
        _players = players;
        _orchestrator = orchestrator;
        _flags = flags;
        _clock = clock;
        _game = game.Value;
    }

    public Room Create(Player host, CreateRoomRequest req, GameSpeed speed = GameSpeed.Normal)
    {
        var mode = string.Equals(req.Mode, "1v1", StringComparison.OrdinalIgnoreCase) ? GameMode.OneVsOne : GameMode.Group;
        var ranked = req.Ranked ?? false;
        var ruleset = mode == GameMode.OneVsOne
            ? Rulesets.OneVsOne(Math.Clamp(req.ScoreTarget ?? 5, 1, 10), ranked)
            : string.Equals(req.Format, "rounds", StringComparison.OrdinalIgnoreCase)
                ? Rulesets.Group(Math.Clamp(req.MaxPlayers ?? 6, 2, 8), Math.Clamp(req.Rounds ?? 5, 1, 10), ranked, GroupFormat.FixedRounds)
                : Rulesets.Group(Math.Clamp(req.MaxPlayers ?? 6, 2, 8), Math.Clamp(req.Rounds ?? 120, 5, 200), ranked);
        if (req.SlapDuel is { } slap && Enum.TryParse<SlapDuelMode>(slap, true, out var slapMode))
        {
            ruleset = ruleset with { SlapDuel = slapMode };
        }

        if (host.NoCoinStakes && ruleset.SlapDuel == SlapDuelMode.Stakes)
        {
            ruleset = ruleset with { SlapDuel = SlapDuelMode.Practice };
        }

        var minutes = req.TimeLimitMinutes is { } m && TimeLimitMinutesOptions.Contains(m) ? m : DefaultTimeLimitMinutes;
        ruleset = ruleset with { TimeLimitSeconds = minutes * 60 };

        if (req.Powers == false || ranked)
        {
            ruleset = ruleset with { PowersEnabled = false };
        }

        if (req.Auction == false || ranked)
        {
            ruleset = ruleset with { Reservation = ReservationPolicy.Disabled };
        }

        var room = new Room
        {
            Id = Ids.New("room"),
            Code = UniqueCode(),
            HostId = host.Id,
            Name = string.IsNullOrWhiteSpace(req.Name) ? $"{host.DisplayName}'s room" : req.Name.Trim()[..Math.Min(40, req.Name.Trim().Length)],
            Ruleset = ruleset,
            IsPublic = req.IsPublic ?? true,
            CreatedAt = _clock.UtcNow,
            ExpiresAt = _clock.UtcNow.AddMinutes(_game.RoomExpiryMinutes),
            Speed = speed,
        };
        room.PlayerIds.Add(host.Id);
        _store.Rooms[room.Id] = room;
        _store.RoomIdByCode[room.Code] = room.Id;
        return room;
    }

    /// <summary>A person counts as here when their room screen asked for the room this recently (both apps ask every two seconds).</summary>
    private static readonly TimeSpan SeenWindow = TimeSpan.FromSeconds(10);

    /// <summary>
    /// Here right now: a lobby connection, or the room screen open (it polls the room). The lobby connection alone wasn't enough: the
    /// phone app's room screen doesn't open one, and one that dropped (a flaky network, the Lagos Life frame) showed a person who was
    /// sitting in the room as away, so Start took them off the table and two people in a room couldn't play.
    /// </summary>
    private bool Here(Room room, string playerId) =>
        _presence is null || _presence.IsConnected(playerId) || (room.SeenAt.TryGetValue(playerId, out var at) && _clock.UtcNow - at <= SeenWindow);

    /// <summary>An invite with no answer this long shows as NoAnswer (the invitee may have closed the game).</summary>
    private static readonly TimeSpan InviteAnswerWindow = TimeSpan.FromMinutes(2);

    /// <summary>Records an invite so the room can show the answer (a new invite to the same person starts over).</summary>
    public void Invited(Room room, Player from, Player to) =>
        room.Invites[to.Id] = new RoomInvite(to.Id, to.DisplayName, to.AvatarId, from.Id, "Pending", _clock.UtcNow);

    /// <summary>The invitee said not now: the room shows it.</summary>
    public Room DeclineInvite(Player player, string code)
    {
        var room = RequireByCode(code);
        if (room.Invites.TryGetValue(player.Id, out var invite) && invite.Status == "Pending")
        {
            room.Invites[player.Id] = invite with { Status = "Declined", At = _clock.UtcNow };
        }

        return room;
    }

    /// <summary>The room, as the viewer's room screen asks for it: a seated viewer is marked here.</summary>
    public Room Look(string code, string? viewerId)
    {
        var room = RequireByCode(code);
        if (viewerId is not null && room.PlayerIds.Contains(viewerId))
        {
            room.SeenAt[viewerId] = _clock.UtcNow;
        }

        return room;
    }

    public Room RequireByCode(string code)
    {
        var id = _store.RoomIdByCode.GetValueOrDefault(code.Trim().ToUpperInvariant()) ?? throw ApiException.NotFound("Room");
        return _store.Rooms[id];
    }

    public Room Join(Player player, string code)
    {
        var room = RequireByCode(code);
        lock (room)
        {
            if (room.Status == RoomStatus.Closed)
            {
                throw new ApiException("ROOM_CLOSED", "This room is closed.");
            }

            room.SeenAt[player.Id] = _clock.UtcNow;
            if (room.Invites.TryGetValue(player.Id, out var invite) && invite.Status != "Accepted")
            {
                room.Invites[player.Id] = invite with { Status = "Accepted", At = _clock.UtcNow };
            }

            if (room.PlayerIds.Contains(player.Id))
            {
                return room;
            }

            if (room.Status == RoomStatus.InMatch)
            {
                throw new ApiException("ROOM_IN_MATCH", "A match is running; wait for the next one.");
            }

            if (room.PlayerIds.Count >= room.Ruleset.MaxPlayers)
            {
                throw new ApiException("ROOM_FULL", "This room is full.");
            }

            room.PlayerIds.Add(player.Id);
            return room;
        }
    }

    public Room Leave(Player player, string code)
    {
        var room = RequireByCode(code);
        lock (room)
        {
            room.PlayerIds.Remove(player.Id);
            room.SeenAt.TryRemove(player.Id, out _);
            if (room.PlayerIds.Count(id => !_store.Players[id].IsBot) == 0)
            {
                room.Status = RoomStatus.Closed;
            }

            return room;
        }
    }

    public Room AddBot(Player host, string code, BotDifficulty difficulty, string? characterId = null)
    {
        var room = RequireByCode(code);
        lock (room)
        {
            if (room.HostId != host.Id)
            {
                throw ApiException.Forbidden("Only the host can add a computer player.");
            }

            if (!_flags.BotsEnabled)
            {
                throw new ApiException("BOTS_DISABLED", "Computer players are disabled right now.");
            }

            if (room.PlayerIds.Count >= room.Ruleset.MaxPlayers)
            {
                throw new ApiException("ROOM_FULL", "This room is full.");
            }

            if (characterId is not null && _store.Catalog.TryGetValue(characterId, out var character) && character.StoryOnly)
            {
                throw new ApiException("STORY_ONLY", $"{character.Name} only plays in Story Mode.", 409);
            }

            // Each bot character sits at most once per table.
            var seated = room.Bots.Keys.Select(id => _store.Players.TryGetValue(id, out var b) ? b.CharacterId : null).OfType<string>().ToHashSet();
            var exclude = characterId is null ? seated : _store.Catalog.Keys.Where(k => k != characterId).Concat(seated).ToHashSet();
            var bot = _players.CreateBot(room.Bots.Count, difficulty, exclude);
            if (room.PlayerIds.Contains(bot.Id))
            {
                throw new ApiException("NO_MORE_BOTS", "Every computer character is already at this table. Add more in the admin dashboard.", 409);
            }

            room.PlayerIds.Add(bot.Id);
            // A bot asked for by name plays at its own level; a dealt one (any bot) at the difficulty the host picked.
            room.Bots[bot.Id] = characterId is not null ? bot.BotDifficulty ?? difficulty : difficulty;
            return room;
        }
    }

    public async Task<MatchState> StartAsync(Player host, string code)
    {
        var room = RequireByCode(code);
        // A computer match somebody seated left running (another tab, the app in the background) is forfeited for this one, as starting
        // a new computer match does: being in it kept them out of the room's table, so the match waited for them and was called off.
        var people = room.PlayerIds.Where(id => !room.Bots.ContainsKey(id)).ToList();
        foreach (var id in people)
        {
            if (_orchestrator.ActiveMatchFor(id) is { VsComputer: true } solo && solo.RoomId != room.Id)
            {
                await _orchestrator.LeaveAsync(solo.MatchId, id);
            }
        }

        MatchState match;
        lock (room)
        {
            if (room.HostId != host.Id)
            {
                throw ApiException.Forbidden("Only the host can start the match.");
            }

            if (room.Status == RoomStatus.InMatch && room.MatchId is not null)
            {
                return _orchestrator.Require(room.MatchId);
            }

            // Only people who have the game open right now are seated: anyone who joined and went away is taken off the table, so
            // nobody is auto-played (and slapped) while they're not there.
            if (_orchestrator.ActiveMatchFor(host.Id) is { } hostBusy && hostBusy.RoomId != room.Id)
            {
                throw new ApiException("ALREADY_IN_MATCH", "Finish (or leave) your current match first.", 409).With("matchId", hostBusy.MatchId);
            }

            var away = room.PlayerIds.Where(id => id != host.Id && !room.Bots.ContainsKey(id) && !Here(room, id)).ToList();
            // Still playing another match against people: they can't sit at two tables.
            var busy = room.PlayerIds.Where(id => id != host.Id && !room.Bots.ContainsKey(id) && !away.Contains(id) && _orchestrator.ActiveMatchFor(id) is { } m && m.RoomId != room.Id).ToList();
            foreach (var id in away.Concat(busy))
            {
                room.PlayerIds.Remove(id);
            }

            if (room.PlayerIds.Count < room.Ruleset.MinPlayers)
            {
                string Names(IEnumerable<string> ids) => string.Join(", ", ids.Select(id => _store.Players.TryGetValue(id, out var p) ? p.DisplayName : id));
                var why = new List<string>();
                if (away.Count > 0)
                {
                    why.Add($"{Names(away)} {(away.Count == 1 ? "isn't" : "aren't")} in the room right now");
                }

                if (busy.Count > 0)
                {
                    why.Add($"{Names(busy)} {(busy.Count == 1 ? "is" : "are")} still in another match");
                }

                throw new ApiException("NOT_ENOUGH_PLAYERS", why.Count > 0
                    ? $"{string.Join(", and ", why)}, so they left the table. You need at least {room.Ruleset.MinPlayers} players."
                    : $"You need at least {room.Ruleset.MinPlayers} players.");
            }

            var players = room.PlayerIds.Select(id =>
            {
                var p = _store.Players[id];
                return PlayerService.ToMatchPlayer(p, room.Bots.TryGetValue(id, out var d) ? d : null);
            }).ToList();
            var vsComputer = players.Count(p => !p.IsBot) == 1 && players.Any(p => p.IsBot);
            var difficulty = room.Bots.Values.Cast<BotDifficulty?>().FirstOrDefault();
            match = _orchestrator.Create(new MatchSpec(room.Ruleset, players, vsComputer, difficulty, room.Id, null, null, Pace: MatchPace.For(room.Speed)));
            room.Status = RoomStatus.InMatch;
            room.MatchId = match.MatchId;
        }

        await _orchestrator.StartAsync(match.MatchId);
        // Everybody seated is taken to the table, wherever they are in the app (the match waits until they've all opened it).
        if (_publisher is not null)
        {
            foreach (var p in match.Players.Where(p => !p.IsBot && p.PlayerId != host.Id))
            {
                await _publisher.PublishToPlayerAsync(p.PlayerId, "MatchFound", new { matchId = match.MatchId });
            }
        }

        return match;
    }

    public IReadOnlyList<RoomView> PublicRooms() =>
        _store.Rooms.Values.Where(r => r.IsPublic && r.Status != RoomStatus.Closed && r.ExpiresAt > _clock.UtcNow)
            .OrderByDescending(r => r.CreatedAt).Take(20).Select(View).ToList();

    public RoomView View(Room r) => new(
        r.Id, r.Code, r.Name, r.HostId, r.Ruleset.Mode.ToString(), r.Ruleset.MaxPlayers, r.Ruleset.MaxRounds,
        r.Ruleset.ScoreTarget == int.MaxValue ? 0 : r.Ruleset.ScoreTarget,
        r.Ruleset.Reservation == ReservationPolicy.Auction && !r.Ruleset.Ranked && _flags.AuctionEnabled,
        r.Ruleset.Ranked, r.IsPublic, r.Status.ToString(), r.MatchId,
        r.PlayerIds.Select(id =>
        {
            var p = _store.Players[id];
            return new RoomPlayerView(p.Id, p.DisplayName, p.AvatarId, p.IsBot, r.Bots.TryGetValue(id, out var d) ? d.ToString() : null, id == r.HostId, p.CharacterId ?? p.EquippedCharacter,
                p.IsBot || Here(r, p.Id));
        }).ToList(),
        r.ExpiresAt,
        new[]
        {
            r.Ruleset.ZeroAllowed ? "Zero allowed" : "No zero",
            r.Ruleset.NoRepeatFingers ? "No repeat fingers" : "Repeats allowed",
            "Unique targets",
            "Server timed",
            $"{(r.Ruleset.TimeLimitSeconds ?? DefaultTimeLimitMinutes * 60) / 60}-minute clock",
        },
        r.Ruleset.Mode == GameMode.Group ? r.Ruleset.GroupFormat.ToString() : "FirstTo", r.Ruleset.SlapDuel.ToString(), r.Ruleset.PowersEnabled,
        r.Ruleset.ZeroAllowed ? 0 : Math.Max(1, r.PlayerIds.Count), 5 * Math.Max(1, r.PlayerIds.Count), r.Speed.ToString(),
        (r.Ruleset.TimeLimitSeconds ?? DefaultTimeLimitMinutes * 60) / 60,
        r.Invites.Values.OrderByDescending(i => i.At).Select(i => new RoomInviteView(i.PlayerId, i.DisplayName, i.AvatarId,
            i.Status == "Pending" && _clock.UtcNow - i.At > InviteAnswerWindow ? "NoAnswer" : i.Status, i.At)).ToList());

    private string UniqueCode()
    {
        for (var i = 0; i < 20; i++)
        {
            var code = Ids.RoomCode();
            if (!_store.RoomIdByCode.ContainsKey(code))
            {
                return code;
            }
        }

        throw new InvalidOperationException("Could not allocate a room code.");
    }
}
