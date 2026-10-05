using System.Text.Json;
using AfterRound1.Api.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Persistence;

/// <summary>Small durable key/value settings: admin feature flags and one-time seed markers.</summary>
public sealed class SettingsRepository
{
    public const string FeatureFlagsKey = "feature-flags";
    private readonly Db _db;
    private readonly ISystemClock _clock;

    public SettingsRepository(Db db, ISystemClock clock)
    {
        _db = db;
        _clock = clock;
    }

    public string? Get(string key) => _db.Read(ctx => ctx.Settings.AsNoTracking().Where(s => s.Key == key).Select(s => s.Value).FirstOrDefault());

    public void Set(string key, string value) => _db.Tx(ctx =>
    {
        var now = _clock.UtcNow.UtcDateTime;
        ctx.Database.ExecuteSql($"INSERT INTO app_settings (key, value, updated_at) VALUES ({key}, {value}, {now}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at");
    });

    /// <summary>Writes the current flags (call after an admin changes them).</summary>
    public void SaveFlags(FeatureFlags flags) => Set(FeatureFlagsKey, JsonSerializer.Serialize(flags.Snapshot()));

    /// <summary>Restores the flags saved by an admin, if any.</summary>
    public void LoadFlags(FeatureFlags flags)
    {
        if (Get(FeatureFlagsKey) is not { } json)
        {
            return;
        }

        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        bool? Read(string name) => root.TryGetProperty(name, out var v) && v.ValueKind is JsonValueKind.True or JsonValueKind.False ? v.GetBoolean() : null;
        if (Read("auctionEnabled") is { } a) flags.AuctionEnabled = a;
        if (Read("botsEnabled") is { } b) flags.BotsEnabled = b;
        if (Read("oneVsOneEnabled") is { } o) flags.OneVsOneEnabled = o;
        if (Read("paymentsEnabled") is { } p) flags.PaymentsEnabled = p;
        if (Read("powersEnabled") is { } pw) flags.PowersEnabled = pw;
        if (Read("slapDuelEnabled") is { } sd) flags.SlapDuelEnabled = sd;
    }
}
