using System.Collections.Concurrent;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Moderation;

public sealed record BanView(string Id, string Kind, string Value, string Reason, string? PlayerId, string? CreatedBy, DateTimeOffset CreatedAt);

/// <summary>
/// Permanent server bans on client addresses and devices. A signed-in account without the admin role that touches the admin area (opens
/// the dashboard, calls any <c>/api/v1/admin</c> endpoint) is suspended indefinitely and its address and device are banned
/// (<see cref="BanAdminProbe"/>); <see cref="BanGateMiddleware"/> then refuses every request from them.
///
/// <para>Admins are never locked out: requests carrying an admin token always pass, sign-in and token refresh stay open (so an admin who
/// shares a banned carrier address can still sign in), and addresses or devices an admin was seen on are never banned.</para>
///
/// <para>The ban list is small and read on every request, so it is held in memory (loaded once from PostgreSQL, then kept in step).</para>
/// </summary>
public sealed class BanService
{
    public const string BannedCode = "BANNED";
    public const string ProbeReason = "Tried to open the admin area without admin rights.";

    private readonly Db _db;
    private readonly InMemoryStore _store;
    private readonly ISystemClock _clock;
    private readonly IServiceProvider _services;
    private readonly ILogger<BanService> _log;
    private readonly ConcurrentDictionary<string, BanView> _bans = new();
    /// <summary>
    /// Trusted addresses and devices ("ip:…" / "device:…"): never banned, never blocked. From config (<c>Moderation:TrustedIps</c>,
    /// <c>Moderation:TrustedDevices</c>, comma-separated) plus every address and device an admin has worked from (saved, so it lasts).
    /// </summary>
    private readonly ConcurrentDictionary<string, DateTimeOffset> _trusted = new();
    private const string TrustedSettingKey = "moderation.trusted";
    private const int MaxSavedTrusted = 200;
    private readonly object _loadGate = new();
    private volatile bool _loaded;

    private readonly IConfiguration _config;

    public BanService(Db db, InMemoryStore store, ISystemClock clock, IServiceProvider services, ILogger<BanService> log, IConfiguration config)
    {
        _config = config;
        _db = db;
        _store = store;
        _clock = clock;
        _services = services;
        _log = log;
    }

    private static string Key(string kind, string value) => $"{kind}:{value}";

    private void EnsureLoaded()
    {
        if (_loaded)
        {
            return;
        }

        lock (_loadGate)
        {
            if (_loaded)
            {
                return;
            }

            LoadTrusted();
            foreach (var b in _db.Read(ctx => ctx.Bans.AsNoTracking().ToList()))
            {
                _bans[Key(b.Kind, b.Value)] = ToView(b);
            }

            // A trusted address or device that got banned anyway (before it was trusted) is let back in.
            var lifted = _bans.Where(b => _trusted.ContainsKey(b.Key)).Select(b => b.Value).ToList();
            foreach (var ban in lifted)
            {
                _db.Tx(ctx => ctx.Bans.Where(x => x.Id == ban.Id).ExecuteDelete());
                _bans.TryRemove(Key(ban.Kind, ban.Value), out _);
                _log.LogWarning("Lifted the {Kind} ban on {Value}: it is trusted (an admin's address or device)", ban.Kind, ban.Value);
            }

            _loaded = true;
        }
    }

    public bool IsTrusted(ClientInfo client)
    {
        EnsureLoaded();
        return (client.Ip is { } ip && _trusted.ContainsKey(Key("ip", ip))) || (client.DeviceId is { } d && _trusted.ContainsKey(Key("device", d)));
    }

    public bool IsBanned(ClientInfo client)
    {
        EnsureLoaded();
        if (_bans.IsEmpty || IsTrusted(client))
        {
            return false;
        }

        return (client.Ip is { } ip && _bans.ContainsKey(Key("ip", ip))) || (client.DeviceId is { } d && _bans.ContainsKey(Key("device", d)));
    }

    /// <summary>Trusts (and saves) the address and device an admin works from: they are never banned, and any ban on them is lifted.</summary>
    public void AdminSeen(ClientInfo client)
    {
        EnsureLoaded();
        var now = _clock.UtcNow;
        var added = false;
        foreach (var key in new[] { client.Ip is { } ip ? Key("ip", ip) : null, client.DeviceId is { } d ? Key("device", d) : null }.OfType<string>())
        {
            added |= _trusted.TryAdd(key, now);
            if (_bans.TryRemove(key, out var ban))
            {
                _db.Tx(ctx => ctx.Bans.Where(x => x.Id == ban.Id).ExecuteDelete());
                _log.LogWarning("Lifted the {Kind} ban on {Value}: an admin signed in from it", ban.Kind, ban.Value);
            }
        }

        if (added)
        {
            SaveTrusted();
        }
    }

    private void LoadTrusted()
    {
        var now = _clock.UtcNow;
        foreach (var (kind, setting) in new[] { ("ip", "Moderation:TrustedIps"), ("device", "Moderation:TrustedDevices") })
        {
            foreach (var value in (_config[setting] ?? "").Split([',', ';', ' '], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                _trusted[Key(kind, value)] = now;
            }
        }

        try
        {
            var saved = _services.GetRequiredService<SettingsRepository>().Get(TrustedSettingKey);
            foreach (var key in saved is null ? [] : System.Text.Json.JsonSerializer.Deserialize<List<string>>(saved) ?? [])
            {
                _trusted.TryAdd(key, now);
            }
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "Could not read the saved trusted admin addresses");
        }
    }

    private void SaveTrusted()
    {
        try
        {
            var configured = new HashSet<string>(
                (_config["Moderation:TrustedIps"] ?? "").Split([',', ';', ' '], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(v => Key("ip", v))
                .Concat((_config["Moderation:TrustedDevices"] ?? "").Split([',', ';', ' '], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(v => Key("device", v))));
            var keep = _trusted.Where(t => !configured.Contains(t.Key)).OrderByDescending(t => t.Value).Take(MaxSavedTrusted).Select(t => t.Key).ToList();
            _services.GetRequiredService<SettingsRepository>().Set(TrustedSettingKey, System.Text.Json.JsonSerializer.Serialize(keep));
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "Could not save the trusted admin addresses");
        }
    }

    /// <summary>
    /// Bans the address and device of a request (never trusted ones). Used once an account's fraud score reaches the suspension line
    /// (Moderation/FraudService); a single admin-area probe no longer bans anybody by itself.
    /// </summary>
    /// <param name="includeIp">Also ban the IP address. The automatic fraud suspension doesn't: mobile carriers put many players behind one
    /// address, so an automatic IP ban would lock out bystanders. Admins can still ban an address by hand.</param>
    public int BanClient(HttpContext http, string? playerId, string reason, bool includeIp = true)
    {
        var client = ClientInfo.From(http);
        reason += $" ({http.Request.Method} {http.Request.Path})";
        var added = 0;
        if (includeIp && client.Ip is { } ip)
        {
            added += Add("ip", ip, reason, playerId, "system") ? 1 : 0;
        }

        if (client.DeviceId is { } d)
        {
            added += Add("device", d, reason, playerId, "system") ? 1 : 0;
        }

        _log.LogWarning("Banned {Added} address/device(s) of {PlayerId} from {Ip} (device {Device}): {Reason}", added, playerId ?? "-", client.Ip ?? "-", client.DeviceId ?? "-", reason);
        return added;
    }

    /// <summary>Old behaviour, kept for the moderation tests: suspend and ban at once. The live admin filter goes through the fraud score.</summary>
    public bool BanAdminProbe(HttpContext http, string? playerId)
    {
        var player = playerId is not null && _store.Players.TryGetValue(playerId, out var p) ? p : null;
        if (player is { IsAdmin: true })
        {
            return false;
        }

        var client = ClientInfo.From(http);
        var reason = ProbeReason + $" ({http.Request.Method} {http.Request.Path})";
        if (player is not null)
        {
            try
            {
                _services.GetRequiredService<ModerationService>().SuspendBySystem(player, ProbeReason);
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "Could not suspend {PlayerId} after an admin probe", player.Id);
            }
        }

        var added = 0;
        if (client.Ip is { } ip)
        {
            added += Add("ip", ip, reason, player?.Id, "system") ? 1 : 0;
        }

        if (client.DeviceId is { } d)
        {
            added += Add("device", d, reason, player?.Id, "system") ? 1 : 0;
        }

        _log.LogWarning("Admin probe by {PlayerId} from {Ip} (device {Device}) at {Path}: account suspended, {Added} ban(s) added",
            player?.Id ?? "-", client.Ip ?? "-", client.DeviceId ?? "-", http.Request.Path.Value, added);
        return true;
    }

    private bool Add(string kind, string value, string reason, string? playerId, string createdBy)
    {
        EnsureLoaded();
        var key = Key(kind, value);
        if (_trusted.ContainsKey(key))
        {
            _log.LogWarning("Not banning {Kind} {Value}: it is trusted (an admin's address or device)", kind, value);
            return false;
        }

        if (_bans.ContainsKey(key))
        {
            return false;
        }

        var row = new BanRow { Id = Ids.New("ban"), Kind = kind, Value = value, Reason = reason.Length > 300 ? reason[..300] : reason, PlayerId = playerId, CreatedBy = createdBy, CreatedAt = _clock.UtcNow };
        try
        {
            _db.Tx(ctx => ctx.Bans.Add(row));
        }
        catch (DbUpdateException)
        {
            // Another request banned the same value first; reload it below.
            _loaded = false;
            EnsureLoaded();
            return false;
        }

        _bans[key] = ToView(row);
        return true;
    }

    public IReadOnlyList<BanView> List()
    {
        EnsureLoaded();
        return _bans.Values.OrderByDescending(b => b.CreatedAt).ToList();
    }

    public void Lift(string id)
    {
        EnsureLoaded();
        var ban = _bans.Values.FirstOrDefault(b => b.Id == id) ?? throw ApiException.NotFound("Ban");
        _db.Tx(ctx => ctx.Bans.Where(b => b.Id == id).ExecuteDelete());
        _bans.TryRemove(Key(ban.Kind, ban.Value), out _);
    }

    private static BanView ToView(BanRow b) => new(b.Id, b.Kind, b.Value, b.Reason, b.PlayerId, b.CreatedBy, b.CreatedAt);
}

/// <summary>Refuses every request from a banned address or device (403 BANNED), except admins, sign-in, token refresh and health.</summary>
public sealed class BanGateMiddleware(RequestDelegate next)
{
    private static readonly string[] OpenPaths = ["/health", "/api/v1/auth/login", "/api/v1/auth/refresh", "/api/v1/webhooks/"];

    public async Task InvokeAsync(HttpContext http, BanService bans)
    {
        var path = http.Request.Path.Value ?? "";
        if (HttpMethods.IsOptions(http.Request.Method) || OpenPaths.Any(p => path.StartsWith(p, StringComparison.OrdinalIgnoreCase)))
        {
            await next(http);
            return;
        }

        if (http.User.IsInRole(Roles.Admin) && AfterRound1.Api.Endpoints.GameContentEndpoints.AdminActor(http) is not null)
        {
            await next(http);
            return;
        }

        if (bans.IsBanned(ClientInfo.From(http)))
        {
            http.Response.StatusCode = StatusCodes.Status403Forbidden;
            await http.Response.WriteAsJsonAsync(new { code = BanService.BannedCode, message = "This device has been banned from After Round 1." });
            return;
        }

        // A suspended account's access token stops working at once (not when it expires); sign-in explains the suspension.
        if (AuthClaims.PlayerId(http.User) is { } suspendedId && !path.StartsWith("/api/v1/auth/", StringComparison.OrdinalIgnoreCase)
            && http.RequestServices.GetRequiredService<InMemoryStore>().Players.TryGetValue(suspendedId, out var suspended) && suspended.IsSuspendedAt(DateTimeOffset.UtcNow)
            && !suspended.IsAdmin)
        {
            var e = ModerationService.Suspended(suspended);
            http.Response.StatusCode = StatusCodes.Status403Forbidden;
            await http.Response.WriteAsJsonAsync(new { code = e.Code, message = e.Message, suspendedUntil = suspended.SuspendedUntil });
            return;
        }

        // A session that was valid until the account needed an identity check (FraudService) stops here: sign in again and answer.
        if (AuthClaims.PlayerId(http.User) is { } playerId && !path.StartsWith("/api/v1/auth/", StringComparison.OrdinalIgnoreCase)
            && http.RequestServices.GetRequiredService<InMemoryStore>().Players.TryGetValue(playerId, out var player) && player.IdentityCheckRequired && !player.IsAdmin)
        {
            http.Response.StatusCode = StatusCodes.Status401Unauthorized;
            await http.Response.WriteAsJsonAsync(new { code = FraudService.IdentityCheckCode, message = "Sign in again and answer your secret question to keep playing." });
            return;
        }

        await next(http);
    }
}
