using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using AfterRound1.Api.Admin;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Endpoints;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Payments;
using AfterRound1.Api.Realtime;
using AfterRound1.Rules;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;

var builder = WebApplication.CreateBuilder(args);

builder.Services.Configure<AuthOptions>(builder.Configuration.GetSection(AuthOptions.Section));
builder.Services.Configure<AdminOptions>(builder.Configuration.GetSection(AdminOptions.Section));
builder.Services.Configure<GameOptions>(builder.Configuration.GetSection(GameOptions.Section));
builder.Services.Configure<RewardOptions>(builder.Configuration.GetSection(RewardOptions.Section));
builder.Services.Configure<AuctionOptions>(builder.Configuration.GetSection(AuctionOptions.Section));

builder.Services.AddSingleton<ISystemClock, SystemClock>();
builder.Services.AddSingleton<InMemoryStore>();
builder.Services.AddSingleton<FeatureFlags>();
builder.Services.AddSingleton<TokenService>();
builder.Services.AddSingleton<AccountService>();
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
// Admin dashboard sign-in: comma-separated ADMIN_USERNAMES and plain ADMIN_API_KEY (GitHub secret names) also work.
builder.Services.PostConfigure<AdminOptions>(o =>
{
    if (Environment.GetEnvironmentVariable("ADMIN_USERNAMES") is { Length: > 0 } names)
    {
        o.AdminUsernames.AddRange(names.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));
    }

    if (Environment.GetEnvironmentVariable("ADMIN_API_KEY") is { Length: > 0 } key)
    {
        o.ApiKey = key;
    }
});
builder.Services.AddSingleton<MatchOrchestrator>();
builder.Services.AddSingleton<RoomService>();
builder.Services.AddSingleton<MatchmakingService>();
builder.Services.AddSingleton<ChallengeService>();
builder.Services.AddSingleton<AnalyticsService>();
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
builder.Services.AddSignalR().AddJsonProtocol(o =>
{
    o.PayloadSerializerOptions.Converters.Add(new JsonStringEnumConverter());
    o.PayloadSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
});

var auth = builder.Configuration.GetSection(AuthOptions.Section).Get<AuthOptions>() ?? new AuthOptions();
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o =>
{
    o.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuer = true,
        ValidIssuer = auth.Issuer,
        ValidateAudience = true,
        ValidAudience = auth.Audience,
        ValidateIssuerSigningKey = true,
        IssuerSigningKey = new SymmetricSecurityKey(System.Text.Encoding.UTF8.GetBytes(auth.Secret)),
        ClockSkew = TimeSpan.FromMinutes(2),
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
builder.Services.AddAuthorization();

var origins = builder.Configuration.GetSection("Cors:Origins").Get<string[]>() ?? new[] { "http://localhost:3000" };
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.WithOrigins(origins).AllowAnyHeader().AllowAnyMethod().AllowCredentials()));
builder.Services.AddOpenApi();

// Brute-force protection for sign-in and sign-up: per client IP, fixed window.
var authPermitPerMinute = builder.Configuration.GetValue("Auth:PermitPerMinute", 20);
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("auth", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = authPermitPerMinute, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    o.OnRejected = async (ctx, ct) =>
    {
        ctx.HttpContext.Response.ContentType = "application/problem+json";
        await ctx.HttpContext.Response.WriteAsync("{\"code\":\"TOO_MANY_ATTEMPTS\",\"detail\":\"Too many attempts. Wait a minute and try again.\",\"status\":429}", ct);
    };
});

var app = builder.Build();

// Live leaderboard and presence refresh whenever a match ends.
{
    var orchestrator = app.Services.GetRequiredService<MatchOrchestrator>();
    var leaderboard = app.Services.GetRequiredService<LeaderboardPublisher>();
    var presence = app.Services.GetRequiredService<PresenceService>();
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
app.MapOpenApi();
app.MapGet("/", () => Results.Ok(new { name = "After Round 1 API", version = "0.1.0", docs = "/openapi/v1.json", health = "/health" }));
app.MapGet("/health", (FeatureFlags flags, IOptions<BachsOptions> bachsOptions) => Results.Ok(new { status = "ok", time = DateTimeOffset.UtcNow, flags = flags.Snapshot(), bachs = bachsOptions.Value.Mode }));
app.MapHub<LobbyHub>("/hubs/lobby");
app.MapHub<MatchHub>("/hubs/match");
app.MapHub<AuctionHub>("/hubs/auction");
app.MapApi();
app.MapGameContent();

app.Run();

public partial class Program;
