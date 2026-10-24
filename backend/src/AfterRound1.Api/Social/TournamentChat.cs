using System.Collections.Concurrent;
using System.Text.RegularExpressions;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Api.Realtime;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Game;

public sealed class TournamentChatOptions
{
    public const string Section = "TournamentChat";

    /// <summary>One message per player this often.</summary>
    public int CooldownSeconds { get; set; } = 30;

    /// <summary>Messages disappear after this long.</summary>
    public int TtlSeconds { get; set; } = 120;

    public int MaxLength { get; set; } = 140;

    /// <summary>The most messages kept per tournament (older ones go first).</summary>
    public int Keep { get; set; } = 40;

    /// <summary>The chat stays open this long after the tournament ends (for the "gg"s).</summary>
    public int OpenMinutesAfterEnd { get; set; } = 15;
}

/// <param name="Kind">"player" or "system" (joins, pairings, results).</param>
public sealed record TournamentChatMessage(string Id, string Kind, string? PlayerId, string? DisplayName, string? AvatarId, string Text, DateTimeOffset At, DateTimeOffset ExpiresAt);

/// <summary>
/// The tournament's chat room, kept light on purpose: in memory only (nothing written to the database), a few dozen short messages per
/// tournament that disappear after <see cref="TournamentChatOptions.TtlSeconds"/>, one message per player every
/// <see cref="TournamentChatOptions.CooldownSeconds"/>, entrants only, no links. New messages go out on the lobby hub's "tournament" topic,
/// so only people with the tournament open receive them. The server adds system lines (joins, pairings, results) so the room stays lively
/// without anyone needing to type. Admins can mute a player.
/// </summary>
public sealed partial class TournamentChat
{
    private readonly ConcurrentDictionary<string, List<TournamentChatMessage>> _rooms = new();
    private readonly ConcurrentDictionary<(string Tournament, string Player), DateTimeOffset> _last = new();
    private readonly ConcurrentDictionary<(string Tournament, string Player), byte> _muted = new();
    private readonly IGameEventPublisher _publisher;
    private readonly ISystemClock _clock;
    private readonly TournamentChatOptions _o;

    public TournamentChat(IGameEventPublisher publisher, ISystemClock clock, IOptions<TournamentChatOptions> options)
    {
        _publisher = publisher;
        _clock = clock;
        _o = options.Value;
    }

    public TournamentChatOptions Options => _o;

    [GeneratedRegex(@"(https?://|www\.|\b[a-z0-9-]+\.(com|net|org|ng|io|app|me|link|xyz)\b)", RegexOptions.IgnoreCase)]
    private static partial Regex Link();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    /// <summary>Open from when entries open until a while after the end (not for a called-off one).</summary>
    public bool IsOpen(TournamentRow t, DateTimeOffset now) =>
        t.Status != TournamentStatus.Cancelled && now >= t.OpensAt && now <= t.EndsAt.AddMinutes(_o.OpenMinutesAfterEnd);

    public IReadOnlyList<TournamentChatMessage> Recent(string tournamentId)
    {
        if (!_rooms.TryGetValue(tournamentId, out var room))
        {
            return Array.Empty<TournamentChatMessage>();
        }

        var now = _clock.UtcNow;
        lock (room)
        {
            room.RemoveAll(m => m.ExpiresAt <= now);
            return room.ToList();
        }
    }

    /// <summary>When this player may post next (null: now).</summary>
    public DateTimeOffset? AvailableAt(string tournamentId, string playerId) =>
        _last.TryGetValue((tournamentId, playerId), out var at) && at.AddSeconds(_o.CooldownSeconds) > _clock.UtcNow ? at.AddSeconds(_o.CooldownSeconds) : null;

    public TournamentChatMessage Post(string tournamentId, Player p, string? raw)
    {
        if (_muted.ContainsKey((tournamentId, p.Id)))
        {
            throw new ApiException("CHAT_MUTED", "You've been muted in this chat.", 403);
        }

        var text = Spaces().Replace(raw ?? "", " ").Trim();
        if (text.Length == 0)
        {
            throw new ApiException("CHAT_EMPTY", "Say something first.");
        }

        if (text.Length > _o.MaxLength)
        {
            throw new ApiException("CHAT_TOO_LONG", $"Keep it under {_o.MaxLength} characters.");
        }

        if (Link().IsMatch(text))
        {
            throw new ApiException("CHAT_NO_LINKS", "Links aren't allowed in the chat.");
        }

        var now = _clock.UtcNow;
        var key = (tournamentId, p.Id);
        // One message per cooldown, checked and stamped together (two taps at once send one).
        var allowed = true;
        _last.AddOrUpdate(key, now, (_, last) =>
        {
            if (last.AddSeconds(_o.CooldownSeconds) > now)
            {
                allowed = false;
                return last;
            }

            return now;
        });
        if (!allowed)
        {
            var wait = (int)Math.Ceiling((_last[key].AddSeconds(_o.CooldownSeconds) - now).TotalSeconds);
            throw new ApiException("CHAT_SLOW_DOWN", $"One message every {_o.CooldownSeconds} seconds. Try again in {wait}s.", 429).With("retryAfterSeconds", wait);
        }

        return Add(tournamentId, new TournamentChatMessage(Ids.New("msg"), "player", p.Id, p.DisplayName, p.AvatarId, text, now, now.AddSeconds(_o.TtlSeconds)));
    }

    /// <summary>A line from the game itself (joins, pairings, results): not rate limited, same lifetime.</summary>
    public void System(string tournamentId, string text)
    {
        var now = _clock.UtcNow;
        Add(tournamentId, new TournamentChatMessage(Ids.New("msg"), "system", null, null, null, text, now, now.AddSeconds(_o.TtlSeconds)));
    }

    public void Mute(string tournamentId, string playerId, bool muted)
    {
        if (muted)
        {
            _muted[(tournamentId, playerId)] = 0;
        }
        else
        {
            _muted.TryRemove((tournamentId, playerId), out _);
        }
    }

    private TournamentChatMessage Add(string tournamentId, TournamentChatMessage m)
    {
        var room = _rooms.GetOrAdd(tournamentId, _ => new List<TournamentChatMessage>());
        lock (room)
        {
            room.RemoveAll(x => x.ExpiresAt <= m.At);
            room.Add(m);
            if (room.Count > _o.Keep)
            {
                room.RemoveRange(0, room.Count - _o.Keep);
            }
        }

        _ = _publisher.PublishToTopicAsync(LiveTopics.Tournament, "TournamentChat", new { tournamentId, message = m });
        return m;
    }
}
