using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using AfterRound1.Api.Admin;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Endpoints;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Leaderboards;
using AfterRound1.Api.Payments;
using AfterRound1.Api.Persistence;
using AfterRound1.Api.Realtime;
using AfterRound1.Rules;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using StackExchange.Redis;

var builder = WebApplication.CreateBuilder(args);
var config = builder.Configuration;

// Money and account writes are synchronous database calls made under per-player locks (see Persistence/Db.cs). Start with enough
// thread-pool threads that a burst of blocked requests cannot starve socket completions (Threading:MinThreads, default 64).
{
    ThreadPool.GetMinThreads(out var workers, out var io);
    var min = Math.Max(workers, config.GetValue("Threading:MinThreads", 64));
    ThreadPool.SetMinThreads(min, Math.Max(io, min));
}

// Configuration is read when services are resolved (after Build) so test hosts and environment overrides always apply.

// ---- Auth and admin options: appsettings / Auth__* / Admin__* plus the plain secret names (AUTH_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD,
// ADMIN_EMAILS, ADMIN_USERNAME) used as GitHub and host secrets.
builder.Services.AddOptions<AuthOptions>().Configure<IConfiguration>((o, cfg) =>
{
    cfg.GetSection(AuthOptions.Section).Bind(o);
    if (cfg["AUTH_SECRET"] is { Length: > 0 } secret)
    {
        o.Secret = secret;
    }
});
builder.Services.AddOptions<AdminOptions>().Configure<IConfiguration>((o, cfg) =>
{
    cfg.GetSection(AdminOptions.Section).Bind(o);
    if (cfg["ADMIN_EMAIL"] is { Length: > 0 } email) o.Email = email;
    if (cfg["ADMIN_PASSWORD"] is { Length: > 0 } password) o.Password = password;
    if (cfg["ADMIN_USERNAME"] is { Length: > 0 } username) o.Username = username;
    if (cfg["ADMIN_EMAILS"] is { Length: > 0 } emails)
    {
        o.Emails.AddRange(emails.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));
    }
});

// ---- PostgreSQL: the system of record. ConnectionStrings:Postgres or DATABASE_URL.
builder.Services.AddPooledDbContextFactory<GameDbContext>((sp, o) =>
{
    var postgres = ConnectionSettings.Postgres(sp.GetRequiredService<IConfiguration>())
        ?? throw new InvalidOperationException("No database configured. Set ConnectionStrings__Postgres or DATABASE_URL (see .env.example); `docker compose up -d postgres redis` starts one for development.");
    GameDbContext.Configure(o, postgres);
});
builder.Services.Configure<DatabaseOptions>(config.GetSection(DatabaseOptions.Section));
builder.Services.AddSingleton<Db>();
builder.Services.AddSingleton<PlayerRepository>();
builder.Services.AddSingleton<SettingsRepository>();
builder.Services.AddSingleton<DataBootstrapper>();

// ---- Redis: real-time leaderboards and the SignalR backplane. ConnectionStrings:Redis or REDIS_URL. Without it, leaderboards are read
// from PostgreSQL and SignalR stays in-process (fine for a single instance).
builder.Services.Configure<RedisOptions>(config.GetSection(RedisOptions.Section));
builder.Services.AddSingleton(sp =>
{
    var cfg = sp.GetRequiredService<IConfiguration>();
    var connection = ConnectionSettings.Redis(cfg);
    var prefix = sp.GetRequiredService<IOptions<RedisOptions>>().Value.KeyPrefix;
    if (connection is null)
    {
        sp.GetRequiredService<ILoggerFactory>().CreateLogger("Redis").LogWarning("Redis is not configured (ConnectionStrings__Redis or REDIS_URL): leaderboards are served from PostgreSQL and SignalR has no backplane.");
        return new RedisConnection(null, prefix);
    }

    return new RedisConnection(ConnectionMultiplexer.Connect(connection), prefix);
});
builder.Services.AddSingleton<LeaderboardStore>();

builder.Services.Configure<GameOptions>(builder.Configuration.GetSection(GameOptions.Section));
builder.Services.Configure<RewardOptions>(builder.Configuration.GetSection(RewardOptions.Section));
builder.Services.Configure<AuctionOptions>(builder.Configuration.GetSection(AuctionOptions.Section));
builder.Services.Configure<StoryOptions>(builder.Configuration.GetSection(StoryOptions.Section));

builder.Services.AddSingleton<ISystemClock, SystemClock>();
builder.Services.AddSingleton<MatchHistoryService>();
builder.Services.AddSingleton<StaleHoldSweeper>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<StaleHoldSweeper>());
builder.Services.AddSingleton<InMemoryStore>();
builder.Services.AddSingleton<FeatureFlags>();
builder.Services.AddSingleton<TokenService>();
builder.Services.AddSingleton<AccountService>();
// Deletes guests inactive for Auth:GuestRetentionDays (default 30) unless they signed up.
builder.Services.AddSingleton<GuestSweeper>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<GuestSweeper>());
builder.Services.AddSingleton<DailyRewardService>();
builder.Services.AddSingleton<EconomyService>();
builder.Services.AddSingleton<PricingService>();
builder.Services.AddSingleton<ShopService>();
builder.Services.AddSingleton<LeaderboardService>();
builder.Services.AddSingleton<PlayerService>();
builder.Services.Configure<AfterRound1.Api.Content.ContentOptions>(builder.Configuration.GetSection(AfterRound1.Api.Content.ContentOptions.Section));
builder.Services.AddSingleton<AfterRound1.Api.Content.ContentService>();
builder.Services.AddSingleton<AfterRound1.Api.Content.UsernameService>();
builder.Services.AddSingleton<AfterRound1.Api.Content.AssetStorage>();
builder.Services.AddSingleton<PresenceService>();
builder.Services.AddSingleton<LeaderboardPublisher>();
builder.Services.AddSingleton<MatchOrchestrator>();
builder.Services.AddSingleton<RoomService>();
builder.Services.AddSingleton<MatchmakingService>();
builder.Services.AddSingleton<ChallengeService>();
builder.Services.AddSingleton<AnalyticsService>();
builder.Services.AddSingleton<AfterRound1.Api.Story.StoryContentService>();
builder.Services.AddSingleton<AfterRound1.Api.Story.StoryService>();
builder.Services.AddSingleton<IGameEventPublisher, SignalRGameEventPublisher>();
builder.Services.AddHostedService<MatchTickerService>();
builder.Services.AddHttpClient("self");

// Payments: Bachs__* env vars, plus the plain BACHS_API_KEY / BACHS_WEBHOOK_SECRET / BACHS_WEBHOOK_SECRET_PREVIOUS names used as GitHub
// secrets. Fake client when no API key is configured, real client otherwise.
builder.AddBachs();

builder.Services.ConfigureHttpJsonOptions(o =>
{
    o.SerializerOptions.Converters.Add(new JsonStringEnumConverter());
    o.SerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
});
var signalR = builder.Services.AddSignalR().AddJsonProtocol(o =>
{
    o.PayloadSerializerOptions.Converters.Add(new JsonStringEnumConverter());
    o.PayloadSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
});
if (ConnectionSettings.Redis(config) is not null)
{
    // Backplane: hub messages (match events, presence, live leaderboard) reach clients connected to any API instance.
    signalR.AddStackExchangeRedis();
    builder.Services.AddOptions<Microsoft.AspNetCore.SignalR.StackExchangeRedis.RedisOptions>().Configure<RedisConnection>((o, rc) =>
    {
        o.ConnectionFactory = _ => Task.FromResult(rc.Multiplexer!);
        o.Configuration.ChannelPrefix = RedisChannel.Literal(rc.KeyPrefix + "signalr");
    });
}

builder.Services.AddSingleton<IUserIdProvider, SubjectUserIdProvider>();

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer();
builder.Services.AddOptions<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme).Configure<IOptions<AuthOptions>>((o, authOptions) =>
{
    var auth = authOptions.Value;
    // Claims keep their JWT names (sub, email, username, role).
    o.MapInboundClaims = false;
    o.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuer = true,
        ValidIssuer = auth.Issuer,
        ValidateAudience = true,
        ValidAudience = auth.Audience,
        ValidateIssuerSigningKey = true,
        IssuerSigningKey = TokenService.SigningKey(auth.Secret),
        ValidAlgorithms = new[] { SecurityAlgorithms.HmacSha256 },
        ValidateLifetime = true,
        RequireExpirationTime = true,
        ClockSkew = TimeSpan.FromSeconds(30),
        NameClaimType = AuthClaims.Username,
        RoleClaimType = AuthClaims.Role,
    };
    o.Events = new JwtBearerEvents
    {
        // SignalR (WebSockets / SSE) cannot set headers, so hubs accept the token as a query parameter.
        OnMessageReceived = ctx =>
        {
            var token = ctx.Request.Query["access_token"];
            if (!string.IsNullOrEmpty(token) && ctx.HttpContext.Request.Path.StartsWithSegments("/hubs"))
            {
                ctx.Token = token;
            }

            return Task.CompletedTask;
        },
    };
});
// Every endpoint and hub needs a valid access token unless it is explicitly marked AllowAnonymous
// (health, guest, register, login, refresh, webhooks, public content and username checks).
builder.Services.AddAuthorizationBuilder()
    .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build())
    .AddPolicy("admin", p => p.RequireAuthenticatedUser().RequireRole(Roles.Admin));

var origins = builder.Configuration.GetSection("Cors:Origins").Get<string[]>() ?? new[] { "http://localhost:3000" };
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.WithOrigins(origins).AllowAnyHeader().AllowAnyMethod().AllowCredentials()));
builder.Services.AddOpenApi();

// Brute-force protection for sign-in, sign-up, guest creation and refresh: per client IP, fixed window (accounts also lock after repeated failures).
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("auth", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = Math.Max(1, ctx.RequestServices.GetRequiredService<IOptions<AuthOptions>>().Value.PermitPerMinute), Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    o.OnRejected = async (ctx, ct) =>
    {
        ctx.HttpContext.Response.ContentType = "application/problem+json";
        await ctx.HttpContext.Response.WriteAsync("{\"code\":\"TOO_MANY_ATTEMPTS\",\"detail\":\"Too many attempts. Wait a minute and try again.\",\"status\":429}", ct);
    };
});

var app = builder.Build();

{
    var authOptions = app.Services.GetRequiredService<IOptions<AuthOptions>>().Value;
    if (Encoding.UTF8.GetByteCount(authOptions.Secret) < 32)
    {
        throw new InvalidOperationException("Auth:Secret (AUTH_SECRET) must be at least 32 characters.");
    }

    if (!app.Environment.IsDevelopment() && authOptions.Secret == AuthOptions.DevSecret)
    {
        throw new InvalidOperationException("Set AUTH_SECRET (or Auth__Secret) to a random value of at least 32 characters: the development signing key is refused outside Development.");
    }
}

// Migrate, seed and load the caches from PostgreSQL before anything is served.
app.Services.GetRequiredService<DataBootstrapper>().Run(app.Services.GetRequiredService<IOptions<DatabaseOptions>>().Value.MigrateOnStartup);

// Live leaderboard and presence refresh whenever a match ends.
{
    var orchestrator = app.Services.GetRequiredService<MatchOrchestrator>();
    var leaderboard = app.Services.GetRequiredService<LeaderboardPublisher>();
    var presence = app.Services.GetRequiredService<PresenceService>();
    // Story Mode: a finished story match records the level result (progress, rewards, unlocks, clan board) before its result is built.
    var story = app.Services.GetRequiredService<AfterRound1.Api.Story.StoryService>();
    orchestrator.StoryFinished = story.OnMatchFinished;
    orchestrator.MatchEnded = ids =>
    {
        _ = leaderboard.MatchEndedAsync();
        foreach (var id in ids)
        {
            _ = presence.BroadcastAsync(id);
        }
    };
}
app.ValidateBachs();

app.UseExceptionHandler(new ExceptionHandlerOptions
{
    SuppressDiagnosticsCallback = c => c.Exception is ApiException or RulesViolationException,
    ExceptionHandler = async ctx =>
    {
    var ex = ctx.Features.Get<IExceptionHandlerFeature>()?.Error;
    var (status, code, message) = ex switch
    {
        ApiException api => (api.Status, api.Code, api.Message),
        RulesViolationException rules => (409, rules.Code, rules.Message),
        BadHttpRequestException bad => (400, "BAD_REQUEST", bad.Message),
        _ => (500, "INTERNAL_ERROR", "Something went wrong."),
    };
    if (status == 500)
    {
        app.Logger.LogError(ex, "Unhandled error");
    }

    ctx.Response.StatusCode = status;
    ctx.Response.ContentType = "application/problem+json";
        await ctx.Response.WriteAsync(JsonSerializer.Serialize(new { type = "about:blank", title = code, status, detail = message, code }));
    },
});

app.UseCors();
// Admin uploads (images and audio only, type checked on upload). nosniff so a file is never treated as anything else.
{
    var storage = app.Services.GetRequiredService<AfterRound1.Api.Content.AssetStorage>();
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = new Microsoft.Extensions.FileProviders.PhysicalFileProvider(storage.Root),
        RequestPath = "/uploads",
        OnPrepareResponse = ctx =>
        {
            ctx.Context.Response.Headers["X-Content-Type-Options"] = "nosniff";
            ctx.Context.Response.Headers["Cache-Control"] = "public, max-age=31536000, immutable";
            ctx.Context.Response.Headers["Access-Control-Allow-Origin"] = "*";
        },
    });
}
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();
app.MapOpenApi().AllowAnonymous();
app.MapGet("/", () => Results.Ok(new { name = "After Round 1 API", version = "0.2.0", docs = "/openapi/v1.json", health = "/health" })).AllowAnonymous();
app.MapGet("/health", (FeatureFlags flags, IOptions<BachsOptions> bachsOptions, Db db, RedisConnection redisConnection) =>
{
    var database = "ok";
    try
    {
        db.Read(ctx => ctx.Database.ExecuteSqlRaw("SELECT 1"));
    }
    catch (Exception)
    {
        database = "unavailable";
    }

    var cache = !redisConnection.Enabled ? "not_configured" : redisConnection.Multiplexer!.IsConnected ? "ok" : "unavailable";
    return Results.Json(new { status = database == "ok" ? "ok" : "degraded", time = DateTimeOffset.UtcNow, database, redis = cache, flags = flags.Snapshot(), bachs = bachsOptions.Value.Mode },
        statusCode: database == "ok" ? 200 : 503);
}).AllowAnonymous();
app.MapHub<LobbyHub>("/hubs/lobby");
app.MapHub<MatchHub>("/hubs/match");
app.MapHub<AuctionHub>("/hubs/auction");
app.MapApi();
app.MapGameContent();
app.MapStory();

app.Run();

public partial class Program;
