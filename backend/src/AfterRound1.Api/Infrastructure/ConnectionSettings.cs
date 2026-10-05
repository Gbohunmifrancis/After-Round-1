using Npgsql;
using StackExchange.Redis;

namespace AfterRound1.Api.Infrastructure;

/// <summary>
/// Connection strings. <c>ConnectionStrings:Postgres</c> (key=value or postgres:// URL) wins; otherwise <c>DATABASE_URL</c>.
/// <c>ConnectionStrings:Redis</c> (StackExchange.Redis "host:port,..." or redis:// URL) wins; otherwise <c>REDIS_URL</c>.
/// </summary>
public static class ConnectionSettings
{
    public static string? Postgres(IConfiguration cfg)
    {
        var raw = First(cfg.GetConnectionString("Postgres"), cfg["DATABASE_URL"]);
        return raw is null ? null : NormalizePostgres(raw);
    }

    public static string? Redis(IConfiguration cfg)
    {
        var raw = First(cfg.GetConnectionString("Redis"), cfg["REDIS_URL"]);
        return raw is null ? null : NormalizeRedis(raw);
    }

    /// <summary>Accepts an Npgsql connection string or a <c>postgres://user:pass@host:port/db?sslmode=require</c> URL.</summary>
    public static string NormalizePostgres(string raw)
    {
        raw = raw.Trim();
        if (!raw.StartsWith("postgres://", StringComparison.OrdinalIgnoreCase) && !raw.StartsWith("postgresql://", StringComparison.OrdinalIgnoreCase))
        {
            return raw;
        }

        var uri = new Uri(raw);
        var b = new NpgsqlConnectionStringBuilder
        {
            Host = uri.Host,
            Port = uri.IsDefaultPort || uri.Port <= 0 ? 5432 : uri.Port,
            Database = Uri.UnescapeDataString(uri.AbsolutePath.TrimStart('/')),
        };
        if (!string.IsNullOrEmpty(uri.UserInfo))
        {
            var parts = uri.UserInfo.Split(':', 2);
            b.Username = Uri.UnescapeDataString(parts[0]);
            if (parts.Length > 1)
            {
                b.Password = Uri.UnescapeDataString(parts[1]);
            }
        }

        foreach (var pair in uri.Query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var kv = pair.Split('=', 2);
            var key = Uri.UnescapeDataString(kv[0]);
            var value = kv.Length > 1 ? Uri.UnescapeDataString(kv[1]) : "";
            if (key.Equals("sslmode", StringComparison.OrdinalIgnoreCase) && Enum.TryParse<SslMode>(value.Replace("-", ""), true, out var mode))
            {
                b.SslMode = mode;
            }
        }

        return b.ConnectionString;
    }

    /// <summary>Accepts a StackExchange.Redis configuration string or a <c>redis://[:password@]host:port[/db]</c> (or rediss://) URL.</summary>
    public static string NormalizeRedis(string raw)
    {
        raw = raw.Trim();
        var tls = raw.StartsWith("rediss://", StringComparison.OrdinalIgnoreCase);
        ConfigurationOptions options;
        if (tls || raw.StartsWith("redis://", StringComparison.OrdinalIgnoreCase))
        {
            var uri = new Uri(raw);
            options = new ConfigurationOptions { Ssl = tls };
            options.EndPoints.Add(uri.Host, uri.IsDefaultPort || uri.Port <= 0 ? 6379 : uri.Port);
            if (!string.IsNullOrEmpty(uri.UserInfo))
            {
                var parts = uri.UserInfo.Split(':', 2);
                if (parts.Length == 2)
                {
                    if (parts[0].Length > 0)
                    {
                        options.User = Uri.UnescapeDataString(parts[0]);
                    }

                    options.Password = Uri.UnescapeDataString(parts[1]);
                }
                else
                {
                    options.Password = Uri.UnescapeDataString(parts[0]);
                }
            }

            if (int.TryParse(uri.AbsolutePath.Trim('/'), out var dbIndex))
            {
                options.DefaultDatabase = dbIndex;
            }
        }
        else
        {
            options = ConfigurationOptions.Parse(raw);
        }

        // Start (and keep retrying) even if Redis is briefly unavailable; the leaderboard falls back to PostgreSQL meanwhile.
        options.AbortOnConnectFail = false;
        return options.ToString(includePassword: true);
    }

    /// <summary>Sets <c>Maximum Pool Size</c> to <paramref name="maxPoolSize"/> unless the connection string already chooses one.</summary>
    public static string WithPoolDefaults(string connectionString, int maxPoolSize)
    {
        var raw = new System.Data.Common.DbConnectionStringBuilder { ConnectionString = connectionString };
        if (maxPoolSize <= 0 || raw.ContainsKey("Maximum Pool Size") || raw.ContainsKey("Max Pool Size") || raw.ContainsKey("MaxPoolSize"))
        {
            return connectionString;
        }

        return new NpgsqlConnectionStringBuilder(connectionString) { MaxPoolSize = maxPoolSize }.ConnectionString;
    }

    private static string? First(params string?[] values) => values.FirstOrDefault(v => !string.IsNullOrWhiteSpace(v));
}

public sealed class RedisOptions
{
    public const string Section = "Redis";

    /// <summary>Prefix for every key and the SignalR channel (tests use a unique prefix per class).</summary>
    public string KeyPrefix { get; set; } = "ar1:";
}

/// <summary>The shared Redis connection, or none when Redis is not configured.</summary>
public sealed class RedisConnection : IDisposable
{
    public RedisConnection(IConnectionMultiplexer? multiplexer, string keyPrefix)
    {
        Multiplexer = multiplexer;
        KeyPrefix = keyPrefix;
    }

    public IConnectionMultiplexer? Multiplexer { get; }
    public string KeyPrefix { get; }
    public bool Enabled => Multiplexer is not null;

    public IDatabase? Database => Multiplexer?.IsConnected == true ? Multiplexer.GetDatabase() : null;

    public RedisKey Key(string suffix) => KeyPrefix + suffix;

    public void Dispose() => Multiplexer?.Dispose();
}
