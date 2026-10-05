using System.Text.Json;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Moderation;

public sealed record AllowEntry(string Value, string? Note, string? AddedBy, DateTimeOffset AddedAt);

/// <summary>
/// The multiple-accounts policy (defaults from the "AccountGuard" config section, then edited by admins and stored in app_settings).
/// It stops casual abuse (one person making many accounts to farm coins), not a determined one: a new browser, cleared storage or a VPN
/// gets around it. Address limits are soft on purpose: Nigerian mobile networks put many people behind one address.
/// </summary>
public sealed class AccountGuardPolicy
{
    public const string Section = "AccountGuard";

    public bool Enabled { get; set; } = true;

    /// <summary>Accounts (guests included) created on one device (the web app's persistent device id). 0 = no limit.</summary>
    public int MaxAccountsPerDevice { get; set; } = 1;

    /// <summary>New accounts from one address (IPv4 address or IPv6 /64) in 24 hours. 0 = no limit.</summary>
    public int MaxAccountsPerIpPerDay { get; set; } = 3;

    /// <summary>
    /// New accounts in 24 hours with the same browser fingerprint on the same network (/24 or /64): the combined device + address
    /// check, which catches cleared storage. Popular phones share fingerprints, so keep it above 1. 0 = no limit.
    /// </summary>
    public int MaxAccountsPerFingerprintPerNetworkPerDay { get; set; } = 2;

    public List<AllowEntry> AllowedDevices { get; set; } = new();

    /// <summary>Addresses or networks ("102.89.34.7", "102.89.34.0/24", "2c0f:f5c0:1:2::/64") that skip the address checks.</summary>
    public List<AllowEntry> AllowedIps { get; set; } = new();
}

public sealed record LinkedAccount(string PlayerId, string DisplayName, string? Username, string? Email, string Role, bool Suspended, DateTimeOffset CreatedAt,
    DateTimeOffset LastSeenAt, IReadOnlyList<string> Shared);

public sealed record AccountCluster(string By, string Value, int Accounts, DateTimeOffset LastSeen, bool Allowlisted, IReadOnlyList<LinkedAccount> Players);

public sealed record SightingView(string Kind, string? DeviceId, string? Fingerprint, string? Ip, string? IpPrefix, string Device, DateTimeOffset At);

/// <summary>
/// Records where accounts are created and used (device_sightings) and enforces the multiple-accounts policy at sign-up and guest
/// creation. Upgrading your own guest to an account is never limited and doesn't count as a new account.
/// </summary>
public sealed class AccountGuard
{
    public const string SettingsKey = "account-guard";
    public const string Signup = "signup";
    public const string Guest = "guest";
    public const string Upgrade = "upgrade";
    public const string Login = "login";
    private static readonly string[] Created = { Signup, Guest };

    private readonly Db _db;
    private readonly ISystemClock _clock;
    private readonly SettingsRepository _settings;
    private readonly InMemoryStore _store;
    private readonly IConfiguration _config;
    private sealed record CachedPolicy(DateTimeOffset At, AccountGuardPolicy Policy);

    private volatile CachedPolicy? _cached;

    public AccountGuard(Db db, ISystemClock clock, SettingsRepository settings, InMemoryStore store, IConfiguration config)
    {
        _db = db;
        _clock = clock;
        _settings = settings;
        _store = store;
        _config = config;
    }

    public AccountGuardPolicy Policy()
    {
        if (_cached is { } c && _clock.UtcNow - c.At < TimeSpan.FromSeconds(15))
        {
            return c.Policy;
        }

        AccountGuardPolicy policy;
        if (_settings.Get(SettingsKey) is { } json)
        {
            policy = JsonSerializer.Deserialize<AccountGuardPolicy>(json, GameDbContext.Json) ?? new AccountGuardPolicy();
        }
        else
        {
            policy = new AccountGuardPolicy();
            _config.GetSection(AccountGuardPolicy.Section).Bind(policy);
        }

        _cached = new CachedPolicy(_clock.UtcNow, policy);
        return policy;
    }

    public AccountGuardPolicy SavePolicy(AccountGuardPolicy policy)
    {
        policy.MaxAccountsPerDevice = Math.Clamp(policy.MaxAccountsPerDevice, 0, 100);
        policy.MaxAccountsPerIpPerDay = Math.Clamp(policy.MaxAccountsPerIpPerDay, 0, 10_000);
        policy.MaxAccountsPerFingerprintPerNetworkPerDay = Math.Clamp(policy.MaxAccountsPerFingerprintPerNetworkPerDay, 0, 10_000);
        policy.AllowedDevices = policy.AllowedDevices.Where(e => !string.IsNullOrWhiteSpace(e.Value)).DistinctBy(e => e.Value.Trim()).Take(500)
            .Select(e => e with { Value = e.Value.Trim(), Note = Short(e.Note) }).ToList();
        policy.AllowedIps = policy.AllowedIps.Where(e => !string.IsNullOrWhiteSpace(e.Value)).DistinctBy(e => e.Value.Trim().ToLowerInvariant()).Take(500)
            .Select(e => e with { Value = e.Value.Trim().ToLowerInvariant(), Note = Short(e.Note) }).ToList();
        _settings.Set(SettingsKey, JsonSerializer.Serialize(policy, GameDbContext.Json));
        _cached = null;
        return Policy();
    }

    private static string? Short(string? s) => s is null ? null : s.Trim()[..Math.Min(200, s.Trim().Length)];

    public static bool DeviceAllowed(AccountGuardPolicy policy, string? deviceId) =>
        deviceId is not null && policy.AllowedDevices.Any(e => e.Value == deviceId);

    public static bool AddressAllowed(AccountGuardPolicy policy, ClientInfo c) =>
        policy.AllowedIps.Any(e => e.Value == c.Ip?.ToLowerInvariant() || e.Value == c.IpKey?.ToLowerInvariant() || e.Value == c.IpPrefix?.ToLowerInvariant());

    /// <summary>
    /// Throws 409 with a friendly message when this device or network has made too many accounts. On a device, only real
    /// accounts count against a new account (a guest someone abandoned there must not lock the device out until it is swept);
    /// a new guest counts real accounts plus guests made there in the last 24 hours, so guests can't be spammed either.
    /// </summary>
    public void EnsureCanCreate(ClientInfo c, bool guest = false)
    {
        var policy = Policy();
        if (!policy.Enabled)
        {
            return;
        }

        var since = _clock.UtcNow.AddDays(-1);
        var deviceOk = DeviceAllowed(policy, c.DeviceId);
        var addressOk = AddressAllowed(policy, c);
        _db.Read(ctx =>
        {
            var live = ctx.DeviceSightings.AsNoTracking().Where(s => Created.Contains(s.Kind) && ctx.Players.Any(p => p.Id == s.PlayerId));
            if (!deviceOk && c.DeviceId is { } device && policy.MaxAccountsPerDevice > 0
                && live.Where(s => s.DeviceId == device
                        && (ctx.Players.Any(p => p.Id == s.PlayerId && p.Role != Roles.Guest) || (guest && s.At >= since)))
                    .Select(s => s.PlayerId).Distinct().Count() >= policy.MaxAccountsPerDevice)
            {
                throw new ApiException("DEVICE_ACCOUNT_LIMIT", "This device already has an account. Sign in instead (or reset your password if you forgot it).", 409);
            }

            if (!deviceOk && !addressOk && c.Fingerprint is { } fp && c.IpPrefix is { } net && policy.MaxAccountsPerFingerprintPerNetworkPerDay > 0
                && live.Where(s => s.Fingerprint == fp && s.IpPrefix == net && s.At >= since).Select(s => s.PlayerId).Distinct().Count() >= policy.MaxAccountsPerFingerprintPerNetworkPerDay)
            {
                throw new ApiException("DEVICE_ACCOUNT_LIMIT", "This device already has an account. Sign in instead (or reset your password if you forgot it).", 409);
            }

            if (!addressOk && c.IpKey is { } key && policy.MaxAccountsPerIpPerDay > 0
                && live.Where(s => s.IpKey == key && s.At >= since).Select(s => s.PlayerId).Distinct().Count() >= policy.MaxAccountsPerIpPerDay)
            {
                throw new ApiException("NETWORK_ACCOUNT_LIMIT", "A lot of new accounts were made from this network today. Sign in instead, or try again tomorrow.", 409);
            }

            return 0;
        });
    }

    /// <summary>Records a sighting (joins the open transaction).</summary>
    public void Record(string playerId, ClientInfo c, string kind) => _db.Tx(ctx => ctx.DeviceSightings.Add(new DeviceSighting
    {
        PlayerId = playerId,
        Kind = kind,
        DeviceId = c.DeviceId,
        Fingerprint = c.Fingerprint,
        Ip = c.Ip,
        IpKey = c.IpKey,
        IpPrefix = c.IpPrefix,
        UserAgent = c.UserAgent,
        At = _clock.UtcNow,
    }));

    /// <summary>
    /// Records a sign-in (at most one row per player, device and address a day). Returns true when the account has been used before
    /// but never from this device: the caller sends the new-device email.
    /// </summary>
    public bool RecordLogin(Player p, ClientInfo c)
    {
        var since = _clock.UtcNow.AddDays(-1);
        var (known, any, recent) = _db.Read(ctx =>
        {
            var mine = ctx.DeviceSightings.AsNoTracking().Where(s => s.PlayerId == p.Id);
            return (c.DeviceId is null || mine.Any(s => s.DeviceId == c.DeviceId), mine.Any(s => s.DeviceId != null),
                mine.Any(s => s.Kind == Login && s.DeviceId == c.DeviceId && s.IpKey == c.IpKey && s.At >= since));
        });
        if (!recent)
        {
            Record(p.Id, c, Login);
        }

        return !known && any;
    }

    public IReadOnlyList<SightingView> Sightings(string playerId, int take = 50) => _db.Read(ctx => ctx.DeviceSightings.AsNoTracking()
        .Where(s => s.PlayerId == playerId).OrderByDescending(s => s.At).Take(Math.Clamp(take, 1, 500)).AsEnumerable()
        .Select(s => new SightingView(s.Kind, s.DeviceId, s.Fingerprint, s.Ip, s.IpPrefix, ClientInfo.DescribeAgent(s.UserAgent), s.At)).ToList());

    private LinkedAccount? Linked(string id, IReadOnlyList<string> shared)
    {
        if (!_store.Players.TryGetValue(id, out var p) || p.IsBot)
        {
            return null;
        }

        return new LinkedAccount(p.Id, p.DisplayName, p.Username, p.Email, Roles.Of(p), p.IsSuspendedAt(_clock.UtcNow), p.CreatedAt, p.LastSeenAt, shared);
    }

    /// <summary>Other accounts that share a device, a fingerprint on the same network, or a network with this player.</summary>
    public IReadOnlyList<LinkedAccount> LinkedTo(string playerId)
    {
        var rows = _db.Read(ctx =>
        {
            var mine = ctx.DeviceSightings.AsNoTracking().Where(s => s.PlayerId == playerId);
            var devices = mine.Where(s => s.DeviceId != null).Select(s => s.DeviceId!).Distinct().ToList();
            var prints = mine.Where(s => s.Fingerprint != null && s.IpPrefix != null).Select(s => new { s.Fingerprint, s.IpPrefix }).Distinct().ToList();
            var nets = mine.Where(s => s.IpPrefix != null).Select(s => s.IpPrefix!).Distinct().ToList();
            var byDevice = ctx.DeviceSightings.AsNoTracking().Where(s => s.PlayerId != playerId && s.DeviceId != null && devices.Contains(s.DeviceId!))
                .Select(s => new { s.PlayerId, Why = "device" }).Distinct().ToList();
            var fpKeys = prints.Select(x => x.Fingerprint + "|" + x.IpPrefix).ToList();
            var byPrint = ctx.DeviceSightings.AsNoTracking().Where(s => s.PlayerId != playerId && s.Fingerprint != null && s.IpPrefix != null && fpKeys.Contains(s.Fingerprint + "|" + s.IpPrefix))
                .Select(s => new { s.PlayerId, Why = "fingerprint" }).Distinct().ToList();
            var byNet = ctx.DeviceSightings.AsNoTracking().Where(s => s.PlayerId != playerId && s.IpPrefix != null && nets.Contains(s.IpPrefix!))
                .Select(s => new { s.PlayerId, Why = "network" }).Distinct().Take(500).ToList();
            return byDevice.Concat(byPrint).Concat(byNet).ToList();
        });
        return rows.GroupBy(r => r.PlayerId)
            .Select(g => Linked(g.Key, g.Select(x => x.Why).Distinct().OrderBy(w => w == "device" ? 0 : w == "fingerprint" ? 1 : 2).ToList()))
            .OfType<LinkedAccount>()
            .OrderBy(a => a.Shared[0] == "device" ? 0 : a.Shared[0] == "fingerprint" ? 1 : 2).ThenByDescending(a => a.LastSeenAt)
            .Take(100).ToList();
    }

    /// <summary>Devices, fingerprints-on-a-network or networks that several accounts used in the last <paramref name="days"/> days.</summary>
    public IReadOnlyList<AccountCluster> Clusters(string by, int days = 30, int minAccounts = 2, int take = 50)
    {
        var since = _clock.UtcNow.AddDays(-Math.Clamp(days, 1, 365));
        var policy = Policy();
        var groups = _db.Read(ctx =>
        {
            var q = ctx.DeviceSightings.AsNoTracking().Where(s => s.At >= since && ctx.Players.Any(p => p.Id == s.PlayerId && !p.IsBot));
            var keyed = by switch
            {
                "network" => q.Where(s => s.IpPrefix != null).Select(s => new { Key = s.IpPrefix!, s.PlayerId, s.At }),
                "fingerprint" => q.Where(s => s.Fingerprint != null && s.IpPrefix != null).Select(s => new { Key = s.Fingerprint! + " @ " + s.IpPrefix!, s.PlayerId, s.At }),
                _ => q.Where(s => s.DeviceId != null).Select(s => new { Key = s.DeviceId!, s.PlayerId, s.At }),
            };
            var top = keyed.GroupBy(x => x.Key)
                .Select(g => new { g.Key, Accounts = g.Select(x => x.PlayerId).Distinct().Count(), Last = g.Max(x => x.At) })
                .Where(g => g.Accounts >= Math.Max(2, minAccounts))
                .OrderByDescending(g => g.Accounts).ThenByDescending(g => g.Last).Take(Math.Clamp(take, 1, 200)).ToList();
            var keys = top.Select(t => t.Key).ToList();
            var members = keyed.Where(x => keys.Contains(x.Key)).Select(x => new { x.Key, x.PlayerId }).Distinct().ToList();
            return top.Select(t => (t.Key, t.Accounts, t.Last, Players: members.Where(m => m.Key == t.Key).Select(m => m.PlayerId).ToList())).ToList();
        });
        var label = by is "network" or "fingerprint" ? by : "device";
        return groups.Select(g => new AccountCluster(label, g.Key, g.Accounts, g.Last,
                label == "device" ? policy.AllowedDevices.Any(e => e.Value == g.Key) : policy.AllowedIps.Any(e => g.Key.EndsWith(e.Value, StringComparison.OrdinalIgnoreCase)),
                g.Players.Select(id => Linked(id, new[] { label })).OfType<LinkedAccount>().OrderByDescending(a => a.CreatedAt).ToList()))
            .Where(c => c.Players.Count >= 2).ToList();
    }

    /// <summary>Deletes sightings older than <paramref name="days"/> days (maintenance).</summary>
    public int Prune(int days)
    {
        var before = _clock.UtcNow.AddDays(-Math.Max(30, days));
        return _db.Tx(ctx => ctx.DeviceSightings.Where(s => s.At < before).ExecuteDelete());
    }
}
