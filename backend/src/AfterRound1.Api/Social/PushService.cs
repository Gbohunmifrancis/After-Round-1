using System.Collections.Concurrent;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Social;

/// <summary>A phone that gets push notifications: its Expo push token, whose it is, and which kinds its owner wants.</summary>
public sealed class PushDeviceRow
{
    public required string Token { get; set; }
    public required string PlayerId { get; set; }
    public string Platform { get; set; } = "android";
    public bool Challenges { get; set; } = true;
    public bool Friends { get; set; } = true;
    public bool Announcements { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset LastSeenAt { get; set; }
}

public sealed record PushDeviceRequest(string? Token, string? Platform, bool? Challenges, bool? Friends, bool? Announcements = null);

/// <summary>
/// An admin's notification: to everyone who allows news, to one player, or to a chosen list of players (<c>PlayerIds</c>, up to
/// <see cref="PushService.MaxSelected"/>). <c>Link</c> is the app screen it opens.
/// </summary>
public sealed record PushBroadcastRequest(string? Title, string? Body, string? Link, string? PlayerId, IReadOnlyList<string>? PlayerIds = null);

public sealed record PushAudienceView(int Devices, int Players);

public sealed class PushOptions
{
    /// <summary>Expo push endpoint (the Expo service forwards to FCM using the project's FCM credentials uploaded to EAS).</summary>
    public string Endpoint { get; set; } = "https://exp.host/--/api/v2/push/send";

    /// <summary>Optional Expo access token (env EXPO_ACCESS_TOKEN) when "enhanced push security" is on for the project.</summary>
    public string? AccessToken { get; set; }

    public bool Enabled { get; set; } = true;
}

/// <summary>
/// Push notifications to the mobile app, kept rare on purpose:
/// <list type="bullet">
/// <item>a challenge or a room invite, at once and as a heads-up alert (at most one per sender every 2 minutes; in the app the live popup
/// shows it instead);</item>
/// <item>a friend came online, only when you are away, at most one every 3 hours and never in the quiet hours (22:00–08:00 game time);</item>
/// <item>the daily reminder is scheduled on the phone itself, not sent from here;</item>
/// <item>news from the admin dashboard, to the players who allow it (at most one broadcast to everyone every 10 minutes).</item>
/// </list>
/// Each device says which kinds it wants (the app's notification settings). Tokens Expo reports as gone are deleted. Sending never
/// blocks or fails the request that triggered it.
/// </summary>
public sealed partial class PushService
{
    private static readonly TimeSpan ChallengeQuiet = TimeSpan.FromMinutes(2);
    /// <summary>Android notification channels (the app creates them): invites pop up as heads-up alerts, news too, friends quietly.</summary>
    public const string InvitesChannel = "invites";
    public const string FriendsChannel = "friends";
    public const string NewsChannel = "announcements";
    public const int MaxSelected = 500;
    private static readonly TimeSpan FriendQuiet = TimeSpan.FromHours(3);
    private const int QuietFromHour = 22;
    private const int QuietToHour = 8;
    public const int MaxDevicesPerPlayer = 5;
    public const int MaxTitle = 65;
    public const int MaxBody = 240;
    public static readonly TimeSpan BroadcastQuiet = TimeSpan.FromMinutes(10);
    public static readonly string[] Links = ["/", "/play", "/shop", "/story", "/leaderboard", "/players", "/challenge"];

    private readonly Db _db;
    private readonly PresenceService _presence;
    private readonly InMemoryStore _store;
    private readonly GameCalendar _calendar;
    private readonly ISystemClock _clock;
    private readonly IHttpClientFactory _http;
    private readonly PushOptions _options;
    private readonly ILogger<PushService> _log;
    private readonly ConcurrentDictionary<string, DateTimeOffset> _lastSent = new();

    public PushService(Db db, PresenceService presence, InMemoryStore store, GameCalendar calendar, ISystemClock clock, IHttpClientFactory http, IOptions<PushOptions> options, ILogger<PushService> log)
    {
        _db = db;
        _presence = presence;
        _store = store;
        _calendar = calendar;
        _clock = clock;
        _http = http;
        _options = options.Value;
        _log = log;
    }

    [GeneratedRegex(@"^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$")]
    private static partial Regex TokenPattern();

    public void Register(Player player, PushDeviceRequest req)
    {
        var token = req.Token?.Trim() ?? "";
        if (!TokenPattern().IsMatch(token))
        {
            throw ApiException.BadRequest("INVALID_PUSH_TOKEN", "That isn't a push token.");
        }

        if (player.IsBot)
        {
            throw ApiException.Forbidden("Bots don't get notifications.");
        }

        var now = _clock.UtcNow;
        _db.Tx(ctx =>
        {
            var row = ctx.PushDevices.FirstOrDefault(d => d.Token == token);
            if (row is null)
            {
                row = new PushDeviceRow { Token = token, PlayerId = player.Id, CreatedAt = now };
                ctx.PushDevices.Add(row);
            }

            // A phone belongs to whoever signed in on it last.
            row.PlayerId = player.Id;
            row.Platform = req.Platform is "ios" ? "ios" : "android";
            row.Challenges = req.Challenges ?? true;
            row.Friends = req.Friends ?? true;
            row.Announcements = req.Announcements ?? true;
            row.LastSeenAt = now;
            ctx.SaveChanges();

            // Keep the newest few devices per player.
            var stale = ctx.PushDevices.Where(d => d.PlayerId == player.Id).OrderByDescending(d => d.LastSeenAt).Skip(MaxDevicesPerPlayer).ToList();
            ctx.PushDevices.RemoveRange(stale);
        });
    }

    public void Unregister(Player player, string token) =>
        _db.Tx(ctx => ctx.PushDevices.Where(d => d.Token == token && d.PlayerId == player.Id).ExecuteDelete());

    /// <summary>"<i>Name</i> challenged you": straight away, as an alert (the app shows its own popup instead while it is open).</summary>
    public void ChallengeReceived(Player challenger, string challengedId, string challengeId, string? token)
    {
        if (!Throttle($"chal:{challenger.Id}:{challengedId}", ChallengeQuiet))
        {
            return;
        }

        Send(challengedId, d => d.Challenges, new PushMessage(
            $"{challenger.DisplayName} challenged you!",
            "Tap to accept before it expires.",
            new { type = "challenge", challengeId, token }), InvitesChannel, "high");
    }

    /// <summary>"<i>Name</i> invited you to their room": straight away, as an alert.</summary>
    public void RoomInvited(Player from, string toId, string roomCode, string roomName)
    {
        if (!Throttle($"room:{from.Id}:{toId}", ChallengeQuiet))
        {
            return;
        }

        Send(toId, d => d.Challenges, new PushMessage(
            $"{from.DisplayName} invited you to play",
            $"Join {roomName} (code {roomCode}) before the game starts.",
            new { type = "room", roomCode }), InvitesChannel, "high");
    }

    /// <summary>"<i>Name</i> is online": only to friends who are away, rarely, and never at night.</summary>
    public void FriendOnline(Player friend, IEnumerable<string> recipients)
    {
        if (InQuietHours())
        {
            return;
        }

        foreach (var id in recipients)
        {
            if (_presence.IsConnected(id) || !Throttle($"friend:{id}", FriendQuiet))
            {
                continue;
            }

            Send(id, d => d.Friends, new PushMessage(
                $"{friend.DisplayName} is online",
                "Your friend just opened the game. Fancy a round?",
                new { type = "friend", playerId = friend.Id }), FriendsChannel, "normal");
        }
    }

    /// <summary>How many phones (and players) an admin notification would reach: everyone, one player, or the chosen players.</summary>
    public PushAudienceView Audience(string? playerId, IReadOnlyList<string>? playerIds = null) => _db.Read(ctx =>
    {
        var q = ctx.PushDevices.AsNoTracking().Where(d => d.Announcements);
        var ids = Targets(playerId, playerIds);
        if (ids is not null)
        {
            q = q.Where(d => ids.Contains(d.PlayerId));
        }

        return new PushAudienceView(q.Count(), q.Select(d => d.PlayerId).Distinct().Count());
    });

    /// <summary>The players an admin notification is for (null = everyone).</summary>
    private static List<string>? Targets(string? playerId, IReadOnlyList<string>? playerIds)
    {
        if (playerIds is { Count: > 0 })
        {
            return playerIds.Where(id => !string.IsNullOrWhiteSpace(id)).Select(id => id.Trim()).Distinct().ToList();
        }

        return string.IsNullOrWhiteSpace(playerId) ? null : [playerId.Trim()];
    }

    /// <summary>Sends an admin's notification in the background; returns the audience it is going to.</summary>
    public PushAudienceView Broadcast(PushBroadcastRequest req)
    {
        var title = req.Title?.Trim() ?? "";
        var body = req.Body?.Trim() ?? "";
        var link = string.IsNullOrWhiteSpace(req.Link) ? "/" : req.Link.Trim();
        var targets = Targets(req.PlayerId, req.PlayerIds);
        if (title.Length is 0 or > MaxTitle)
        {
            throw ApiException.BadRequest("INVALID_PUSH", $"Give it a title of up to {MaxTitle} characters.");
        }

        if (body.Length is 0 or > MaxBody)
        {
            throw ApiException.BadRequest("INVALID_PUSH", $"Write a message of up to {MaxBody} characters.");
        }

        if (!Links.Contains(link))
        {
            throw ApiException.BadRequest("INVALID_PUSH", "Pick one of the app screens to open.");
        }

        if (!_options.Enabled)
        {
            throw new ApiException("PUSH_DISABLED", "Push notifications are turned off on the server.", 503);
        }

        if (targets is { Count: > MaxSelected })
        {
            throw ApiException.BadRequest("INVALID_PUSH", $"Pick at most {MaxSelected} players (or send to everyone).");
        }

        if (targets is not null && targets.Any(id => !_store.Players.TryGetValue(id, out var p) || p.IsBot))
        {
            throw ApiException.NotFound("Player");
        }

        if (targets is null && !Throttle("broadcast", BroadcastQuiet))
        {
            throw new ApiException("TOO_SOON", "A notification just went to everyone. Wait 10 minutes before sending another.", 429);
        }

        var audience = Audience(null, targets);
        var message = new PushMessage(title, body, new { type = "news", link });
        _ = Task.Run(async () =>
        {
            try
            {
                // Page through the tokens so a large audience never sits in memory at once.
                string? after = null;
                while (true)
                {
                    var page = _db.Read(ctx =>
                    {
                        var q = ctx.PushDevices.AsNoTracking().Where(d => d.Announcements);
                        if (targets is not null)
                        {
                            q = q.Where(d => targets.Contains(d.PlayerId));
                        }

                        if (after is not null)
                        {
                            q = q.Where(d => string.Compare(d.Token, after) > 0);
                        }

                        return q.OrderBy(d => d.Token).Select(d => d.Token).Take(1000).ToList();
                    });
                    if (page.Count == 0)
                    {
                        break;
                    }

                    await SendTokensAsync(page, message, NewsChannel, 60 * 60 * 6, "high");
                    after = page[^1];
                }
            }
            catch (Exception ex)
            {
                _log.LogWarning(ex, "Admin push failed");
            }
        });
        return audience;
    }

    private bool InQuietHours()
    {
        var hour = TimeZoneInfo.ConvertTime(_clock.UtcNow, _calendar.Zone).Hour;
        return hour >= QuietFromHour || hour < QuietToHour;
    }

    private bool Throttle(string key, TimeSpan quiet)
    {
        var now = _clock.UtcNow;
        var ok = true;
        _lastSent.AddOrUpdate(key, now, (_, last) =>
        {
            if (now - last < quiet)
            {
                ok = false;
                return last;
            }

            return now;
        });
        return ok;
    }

    private sealed record PushMessage(string Title, string Body, object Data);

    private void Send(string playerId, Func<PushDeviceRow, bool> wants, PushMessage message, string channel, string priority)
    {
        if (!_options.Enabled || !_store.Players.TryGetValue(playerId, out var p) || p.IsBot || p.IsGuest)
        {
            return;
        }

        _ = Task.Run(async () =>
        {
            try
            {
                var tokens = _db.Read(ctx => ctx.PushDevices.AsNoTracking().Where(d => d.PlayerId == playerId).ToList()).Where(wants).Select(d => d.Token).ToList();
                if (tokens.Count == 0)
                {
                    return;
                }

                await SendTokensAsync(tokens, message, channel, 60 * 30, priority);
            }
            catch (Exception ex)
            {
                _log.LogWarning(ex, "Push to {PlayerId} failed", playerId);
            }
        });
    }

    /// <summary>Sends one message to these tokens, 100 per request (Expo's limit), and forgets tokens that are gone.</summary>
    private async Task SendTokensAsync(IReadOnlyList<string> tokens, PushMessage message, string channel, int ttlSeconds, string priority)
    {
        foreach (var batch in tokens.Chunk(100))
        {
            var payload = batch.Select(t => new
            {
                to = t,
                title = message.Title,
                body = message.Body,
                data = message.Data,
                sound = "default",
                channelId = channel,
                priority,
                ttl = ttlSeconds,
            }).ToList();

            using var req = new HttpRequestMessage(HttpMethod.Post, _options.Endpoint) { Content = JsonContent.Create(payload) };
            if (!string.IsNullOrWhiteSpace(_options.AccessToken))
            {
                req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.AccessToken);
            }

            using var res = await _http.CreateClient("expo-push").SendAsync(req);
            var body = await res.Content.ReadAsStringAsync();
            if (!res.IsSuccessStatusCode)
            {
                _log.LogWarning("Expo push failed {Status}", (int)res.StatusCode);
                continue;
            }

            Forget(batch, body);
        }
    }

    /// <summary>Deletes tokens Expo says are no longer registered (the app was uninstalled or notifications turned off).</summary>
    private void Forget(IReadOnlyList<string> tokens, string body)
    {
        using var doc = JsonDocument.Parse(body);
        if (!doc.RootElement.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Array)
        {
            return;
        }

        var gone = new List<string>();
        var i = 0;
        foreach (var ticket in data.EnumerateArray())
        {
            if (i < tokens.Count && ticket.TryGetProperty("details", out var details) && details.TryGetProperty("error", out var error))
            {
                if (error.GetString() == "DeviceNotRegistered")
                {
                    gone.Add(tokens[i]);
                }
                else
                {
                    // e.g. InvalidCredentials: the project's FCM key isn't on EAS, so Android phones get nothing.
                    _log.LogWarning("Expo push ticket error {Error}: {Message}", error.GetString(), ticket.TryGetProperty("message", out var m) ? m.GetString() : null);
                }
            }

            i++;
        }

        if (gone.Count > 0)
        {
            _db.Tx(ctx => ctx.PushDevices.Where(d => gone.Contains(d.Token)).ExecuteDelete());
        }
    }
}
