using System.Collections.Concurrent;
using System.Text.RegularExpressions;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Realtime;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Game;

public sealed class MatchChatOptions
{
    public const string Section = "MatchChat";

    public bool Enabled { get; set; } = true;

    /// <summary>One message per player this often (quick phrases included).</summary>
    public double CooldownSeconds { get; set; } = 3;

    public int MaxLength { get; set; } = 80;

    /// <summary>The most messages kept per match (older ones go first).</summary>
    public int Keep { get; set; } = 40;

    /// <summary>The chat stays open this long after the match ends, for the "gg"s and the rematch banter.</summary>
    public int OpenMinutesAfterEnd { get; set; } = 3;
}

/// <summary>A chat line at the table.</summary>
public sealed record MatchChatMessage(string Id, string PlayerId, string DisplayName, string AvatarId, string Text, DateTimeOffset At);

/// <summary>
/// Chat at the table during a game between people: 1v1s, group games and tournament games. Not against the computer, and bots never
/// take part (a group table needs two people for it to open). In memory only, like the tournament chat: a few dozen short lines per
/// match, gone soon after it ends. Players at the table write; watchers can read. One message every few seconds per player, no
/// links, and strong language is starred out. Lines go to the match's own live connection (a "ChatMessage" event that doesn't move
/// the match's sequence), and GET /matches/{id}/chat catches up anyone on the polling fallback.
/// </summary>
public sealed partial class MatchChat
{
    private readonly ConcurrentDictionary<string, Room> _rooms = new();
    private readonly ConcurrentDictionary<(string Match, string Player), DateTimeOffset> _last = new();
    private readonly IGameEventPublisher _publisher;
    private readonly ISystemClock _clock;
    private readonly MatchChatOptions _o;

    private sealed class Room
    {
        public List<MatchChatMessage> Messages { get; } = new();
        public DateTimeOffset Touched { get; set; }
    }

    public MatchChat(IGameEventPublisher publisher, ISystemClock clock, IOptions<MatchChatOptions> options)
    {
        _publisher = publisher;
        _clock = clock;
        _o = options.Value;
    }

    public MatchChatOptions Options => _o;

    [GeneratedRegex(@"(https?://|www\.|\b[a-z0-9-]+\.(com|net|org|ng|io|app|me|link|xyz|co)\b|@\w{3,}|\b0\d{10}\b|\+?234\d{10})", RegexOptions.IgnoreCase)]
    private static partial Regex Contact();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    // Strong language only, as whole words (so names like Shitta or Fagbemi are left alone, and banter like "mumu" is the game).
    [GeneratedRegex(@"\b(f+u+c+k+\w*|motherf\w*|shit|shits|shitty|bullshit|bitch\w*|cunt\w*|puss(y|ies)|asshole\w*|whores?|sluts?|bastards?|nigg(a|as|er|ers)|ashawo|oloshi)\b", RegexOptions.IgnoreCase)]
    private static partial Regex Strong();

    /// <summary>Open for a game between at least two people (not the computer), until a little after it ends.</summary>
    public bool IsOpen(MatchState s)
    {
        lock (s.Lock)
        {
            if (!_o.Enabled || s.VsComputer || s.Players.Count(p => !p.IsBot) < 2)
            {
                return false;
            }

            return s.EndedAt is not { } ended || _clock.UtcNow <= ended.AddMinutes(_o.OpenMinutesAfterEnd);
        }
    }

    public IReadOnlyList<MatchChatMessage> Recent(string matchId)
    {
        if (!_rooms.TryGetValue(matchId, out var room))
        {
            return Array.Empty<MatchChatMessage>();
        }

        lock (room)
        {
            return room.Messages.ToList();
        }
    }

    /// <summary>When this player may post next (null: now).</summary>
    public DateTimeOffset? AvailableAt(string matchId, string playerId) =>
        _last.TryGetValue((matchId, playerId), out var at) && at.AddSeconds(_o.CooldownSeconds) > _clock.UtcNow ? at.AddSeconds(_o.CooldownSeconds) : null;

    public MatchChatMessage Post(MatchState s, string playerId, string? raw)
    {
        MatchPlayer? seat;
        lock (s.Lock)
        {
            seat = s.FindPlayer(playerId);
        }

        if (seat is null || seat.IsBot)
        {
            throw new ApiException("CHAT_PLAYERS_ONLY", "Only the players at this table can chat. Watchers can read.", 403);
        }

        if (!IsOpen(s))
        {
            throw new ApiException("CHAT_CLOSED", s.VsComputer ? "There's no chat in games against the computer." : "The chat for this game is closed.", 409);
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

        if (Contact().IsMatch(text))
        {
            throw new ApiException("CHAT_NO_LINKS", "No links, handles or phone numbers in the chat.");
        }

        text = Strong().Replace(text, m => new string('*', m.Length));

        var now = _clock.UtcNow;
        var key = (s.MatchId, playerId);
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
            var wait = Math.Max(1, (int)Math.Ceiling((_last[key].AddSeconds(_o.CooldownSeconds) - now).TotalSeconds));
            throw new ApiException("CHAT_SLOW_DOWN", $"Easy! One message every {_o.CooldownSeconds:0} seconds.", 429).With("retryAfterSeconds", wait);
        }

        var message = new MatchChatMessage(Ids.New("msg"), playerId, seat.DisplayName, seat.AvatarId, text, now);
        var room = _rooms.GetOrAdd(s.MatchId, _ => new Room());
        lock (room)
        {
            room.Touched = now;
            room.Messages.Add(message);
            if (room.Messages.Count > _o.Keep)
            {
                room.Messages.RemoveRange(0, room.Messages.Count - _o.Keep);
            }
        }

        Sweep(now);
        // Not a game state change: it carries the match's current sequence so it never makes clients skip a real update.
        var evt = new GameEvent("ChatMessage", Interlocked.Read(ref s.Sequence), now, s.MatchId, s.RoundIndex, s.Ruleset.RulesetId, s.Ruleset.Version, message);
        _ = _publisher.PublishMatchAsync(s.MatchId, evt);
        return message;
    }

    /// <summary>Drops the rooms (and cooldowns) of games nobody has written in for an hour, so memory stays flat.</summary>
    private void Sweep(DateTimeOffset now)
    {
        if (_rooms.Count < 200)
        {
            return;
        }

        foreach (var (id, room) in _rooms)
        {
            if (now - room.Touched > TimeSpan.FromHours(1) && _rooms.TryRemove(id, out _))
            {
                foreach (var k in _last.Keys.Where(k => k.Match == id).ToList())
                {
                    _last.TryRemove(k, out _);
                }
            }
        }
    }
}
