using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Infrastructure;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using StackExchange.Redis;

namespace AfterRound1.Api.Tests;

/// <summary>
/// Where the integration tests find PostgreSQL and Redis. Defaults to the docker compose ports; override with
/// <c>TEST_POSTGRES</c> (connection string or postgres:// URL, without a database) and <c>TEST_REDIS</c> (host:port or redis:// URL).
/// </summary>
public static class TestServers
{
    public static string Postgres => ConnectionSettings.NormalizePostgres(
        Environment.GetEnvironmentVariable("TEST_POSTGRES") is { Length: > 0 } pg ? pg : "Host=localhost;Port=5432;Username=afterround1;Password=afterround1");

    public static string Redis => ConnectionSettings.NormalizeRedis(Environment.GetEnvironmentVariable("TEST_REDIS") is { Length: > 0 } r ? r : "localhost:6379");

    public static string PostgresFor(string database) => new NpgsqlConnectionStringBuilder(Postgres) { Database = database, Pooling = true, MaxPoolSize = 40 }.ConnectionString;

    public static void DropDatabase(string database)
    {
        NpgsqlConnection.ClearAllPools();
        using var conn = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(Postgres) { Database = "postgres", Pooling = false }.ConnectionString);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = $"DROP DATABASE IF EXISTS \"{database}\" WITH (FORCE)";
        cmd.ExecuteNonQuery();
    }

    public static void DeleteRedisKeys(string prefix)
    {
        using var mux = ConnectionMultiplexer.Connect(Redis);
        var db = mux.GetDatabase();
        foreach (var endpoint in mux.GetEndPoints())
        {
            var server = mux.GetServer(endpoint);
            foreach (var key in server.Keys(pattern: prefix + "*", pageSize: 500))
            {
                db.KeyDelete(key);
            }
        }
    }

    public static IDatabase RedisDatabase(out IConnectionMultiplexer mux)
    {
        mux = ConnectionMultiplexer.Connect(Redis);
        return mux.GetDatabase();
    }
}

/// <summary>
/// One API host per test class, on its own PostgreSQL database and Redis key prefix, so classes run in parallel. The database is created
/// (and migrated) by the app at startup and dropped when the fixture is disposed, unless <see cref="KeepData"/> is set (restart tests).
/// A bootstrap admin is created from <see cref="AdminEmail"/> / <see cref="AdminPassword"/>.
/// </summary>
public class AppFactory : WebApplicationFactory<Program>
{
    public const string AdminEmail = "boss@test.local";
    public const string AdminPassword = "test-admin-pass-1";
    public const string Password = "longenough1";

    public AppFactory() : this(null, null)
    {
    }

    public AppFactory(string? database, string? redisPrefix)
    {
        DatabaseName = database ?? $"ar1_test_{GetType().Name.ToLowerInvariant()}_{Guid.NewGuid():N}"[..48];
        RedisPrefix = redisPrefix ?? $"test:{Guid.NewGuid():N}:";
    }

    public string DatabaseName { get; }
    public string RedisPrefix { get; }

    /// <summary>Keep the database and Redis keys on dispose (for tests that start a second host on the same data).</summary>
    public bool KeepData { get; set; }

    /// <summary>Extra configuration for a subclass (seeds, timings, Bachs settings).</summary>
    protected virtual IEnumerable<KeyValuePair<string, string?>> Settings() => Array.Empty<KeyValuePair<string, string?>>();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");
        builder.ConfigureAppConfiguration((_, cfg) =>
        {
            var settings = new Dictionary<string, string?>
            {
                ["ConnectionStrings:Postgres"] = TestServers.PostgresFor(DatabaseName),
                ["ConnectionStrings:Redis"] = TestServers.Redis,
                ["Redis:KeyPrefix"] = RedisPrefix,
                ["Admin:Email"] = AdminEmail,
                ["Admin:Password"] = AdminPassword,
                ["Admin:Username"] = "admin",
                ["Auth:PermitPerMinute"] = "100000",
                ["RateLimits:PerMinute"] = "1000000",
                // Cheap hashing keeps the suite fast and timing tests stable (production always uses PasswordHasher.ProductionIterations).
                ["Auth:PasswordIterations"] = "10000",
                ["RateLimits:CreatePerMinute"] = "1000000",
                ["RateLimits:HubCallsPerSecond"] = "100000",
                ["Auth:LoginPermitPerMinutePerAccount"] = "100000",
                // Directory reads see presence changes at once (production reuses a 2 s snapshot; RealtimeScaleTests cover it).
                ["Presence:DirectoryCacheMs"] = "0",
                ["Bachs:UseFake"] = "true",
                // The chest's coin mechanics stay covered (production has them off; DailyChestOffTests covers that).
                ["Rewards:DailyChestCoins"] = "true",
                ["Bachs:WebhookSecret"] = "test-secret",
                ["Content:UploadsPath"] = Path.Combine(Path.GetTempPath(), "ar1-uploads-" + DatabaseName),
                ["Logging:LogLevel:Default"] = "Warning",
                // Accounts (AccountSecurityTests cover these): most tests buy things with fresh, unverified accounts and don't wait on
                // the padded forgot/reset responses. Emails go to the log sink (no SMTP host).
                ["Accounts:RequireVerifiedForPurchases"] = "false",
                ["Accounts:MinResponseMs"] = "0",
                ["Email:Smtp:Host"] = "",
                // Bot games on a timer would move the leaderboards under the tests (BotLeagueTests plays them on demand).
                ["BotLeague:Enabled"] = "false",
                // Gbedu Hour would add bonus lines to games played in the evening (GbeduTests switch it on from the admin page).
                ["GbeduHour:Enabled"] = "false",
            };
            foreach (var (k, v) in Settings())
            {
                settings[k] = v;
            }

            cfg.AddInMemoryCollection(settings);
        });
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        if (disposing && !KeepData)
        {
            DropData();
        }
    }

    public override async ValueTask DisposeAsync()
    {
        await base.DisposeAsync();
        if (!KeepData)
        {
            DropData();
        }
    }

    public void DropData()
    {
        try
        {
            TestServers.DropDatabase(DatabaseName);
            TestServers.DeleteRedisKeys(RedisPrefix);
        }
        catch
        {
            // Best effort: a leftover test database is harmless.
        }
    }
}

public static class TestAuth
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } };

    public static string UniqueUsername(string prefix = "p") => $"{prefix}_{Guid.NewGuid():N}"[..Math.Min(20, prefix.Length + 15)];

    /// <summary>Signs up a new account (email + password) and returns a client carrying its access token.</summary>
    public static async Task<(HttpClient Client, string PlayerId)> PlayerAsync(this WebApplicationFactory<Program> factory, string displayName, string? username = null, string? email = null)
    {
        var (client, doc) = await RegisterAsync(factory, displayName, username, email);
        return (client, doc.GetProperty("player").GetProperty("id").GetString()!);
    }

    public static async Task<(HttpClient Client, JsonElement Session)> RegisterAsync(this WebApplicationFactory<Program> factory, string displayName, string? username = null, string? email = null)
    {
        var client = factory.CreateClient();
        username ??= UniqueUsername();
        email ??= $"{username.Replace(".", "")}@test.local";
        var res = await client.PostAsJsonAsync("/api/v1/auth/register", new { email, password = AppFactory.Password, username, displayName, acceptTerms = true });
        if (!res.IsSuccessStatusCode)
        {
            throw new InvalidOperationException($"Sign-up failed: {(int)res.StatusCode} {await res.Content.ReadAsStringAsync()}");
        }

        var doc = await res.Content.ReadFromJsonAsync<JsonElement>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", doc.GetProperty("accessToken").GetString());
        return (client, doc);
    }

    /// <summary>Marks the player's email as proved (what a verify code does) and promotes it if it is a listed admin address.</summary>
    public static void ProveEmail(this WebApplicationFactory<Program> factory, string playerId)
    {
        var services = factory.Services;
        var p = services.GetRequiredService<AfterRound1.Api.Game.PlayerService>().Require(playerId);
        services.GetRequiredService<AfterRound1.Api.Persistence.PlayerRepository>().Update(p, x => x.EmailVerifiedAt ??= DateTimeOffset.UtcNow);
        services.GetRequiredService<AfterRound1.Api.Auth.AccountSecurity>().PromoteIfListedAdmin(p);
    }

    public static async Task<JsonElement> LoginAsync(this WebApplicationFactory<Program> factory, string email, string password)
    {
        var res = await factory.CreateClient().PostAsJsonAsync("/api/v1/auth/login", new { email, password });
        res.EnsureSuccessStatusCode();
        return await res.Content.ReadFromJsonAsync<JsonElement>();
    }

    /// <summary>A client signed in as the bootstrap admin (same email + password sign-in as everyone).</summary>
    public static async Task<HttpClient> AdminAsync(this WebApplicationFactory<Program> factory)
    {
        var session = await factory.LoginAsync(AppFactory.AdminEmail, AppFactory.AdminPassword);
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", session.GetProperty("accessToken").GetString());
        return client;
    }

    public static async Task<string> CodeOf(HttpResponseMessage res) =>
        (await res.Content.ReadFromJsonAsync<JsonElement>()).TryGetProperty("code", out var c) ? c.GetString()! : "";
}
