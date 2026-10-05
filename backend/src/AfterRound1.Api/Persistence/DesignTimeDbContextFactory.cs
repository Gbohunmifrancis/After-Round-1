using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace AfterRound1.Api.Persistence;

/// <summary>
/// Used by <c>dotnet ef</c> (migrations add / script / database update). Reads <c>ConnectionStrings__Postgres</c> or <c>DATABASE_URL</c>
/// from the environment, else the local docker compose database. Adding a migration does not connect.
/// </summary>
public sealed class DesignTimeDbContextFactory : IDesignTimeDbContextFactory<GameDbContext>
{
    public GameDbContext CreateDbContext(string[] args)
    {
        var raw = Environment.GetEnvironmentVariable("ConnectionStrings__Postgres") ?? Environment.GetEnvironmentVariable("DATABASE_URL")
                  ?? "Host=localhost;Port=5432;Database=afterround1;Username=afterround1;Password=afterround1";
        var options = new DbContextOptionsBuilder<GameDbContext>();
        GameDbContext.Configure(options, Infrastructure.ConnectionSettings.NormalizePostgres(raw));
        return new GameDbContext(options.Options);
    }
}
