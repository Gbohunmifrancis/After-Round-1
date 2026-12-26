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

// Crash and error reports to Sentry, only when SENTRY_DSN is set (Railway). Nothing personal is sent: no IP addresses, account details or
// request bodies. Expected answers (ApiException: 4xx with a code) and cancelled requests aren't bugs, so they're dropped; ERROR logs
// (failed webhooks, settlement retries, background jobs) become events.
if (config["SENTRY_DSN"] is { Length: > 0 } sentryDsn)
{
    builder.WebHost.UseSentry(o =>
    {
        o.Dsn = sentryDsn;
        o.Environment = config["SENTRY_ENVIRONMENT"] ?? builder.Environment.EnvironmentName.ToLowerInvariant();
        if (config["RAILWAY_GIT_COMMIT_SHA"] is { Length: >= 12 } sha)
        {
            o.Release = $"afterround1-api@{sha[..12]}";
        }

        o.SendDefaultPii = false;
        o.MaxRequestBodySize = Sentry.Extensibility.RequestSize.None;
        o.TracesSampleRate = config.GetValue("Sentry:TracesSampleRate", 0.05);
        o.MinimumEventLevel = LogLevel.Error;
        o.AddExceptionFilterForType<ApiException>();
        o.AddExceptionFilterForType<OperationCanceledException>();
        // Realtime connections carry the access token in the URL (?access_token=, browsers can't set headers on a WebSocket): it never
        // goes into a report.
        o.SetBeforeSend(e =>
        {
            if (e.Request is { } r)
            {
                r.QueryString = ScrubToken(r.QueryString);
                r.Url = ScrubToken(r.Url);
            }

            return e;
        });
        o.SetBeforeSendTransaction(t =>
        {
            if (t.Request is { } r)
            {
                r.QueryString = ScrubToken(r.QueryString);
                r.Url = ScrubToken(r.Url);
            }

            return t;
        });
    });

    static string? ScrubToken(string? s) => s is null ? null
        : System.Text.RegularExpressions.Regex.Replace(s, "(access_token|token|refreshToken)=[^&#]*", "$1=[scrubbed]", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
}

// Money and account writes are synchronous database calls made under per-player locks (see Persistence/Db.cs). On Linux even a
// synchronous socket read is completed through the thread pool, so if every pool thread is blocked on PostgreSQL, nothing can complete
// their reads and the process stalls until command timeouts (measured: a 1,000-player burst froze for ~30 s with the old minimum of 64).
// Start with enough threads that the pool never has to "grow into" a burst: Threading:MinThreads, default max(256, 32 x cores).
{
    ThreadPool.GetMinThreads(out var workers, out var io);
    var min = Math.Max(workers, config.GetValue("Threading:MinThreads", Math.Max(256, 32 * Environment.ProcessorCount)));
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

    if (cfg["GOOGLE_CLIENT_IDS"] is { Length: > 0 } google)
    {
        o.GoogleClientIds = [.. google.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)];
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
    // Database:MaxPoolSize (default 90) unless the connection string sets Maximum Pool Size itself.
    GameDbContext.Configure(o, ConnectionSettings.WithPoolDefaults(postgres, sp.GetRequiredService<IOptions<DatabaseOptions>>().Value.MaxPoolSize));
});
builder.Services.Configure<DatabaseOptions>(config.GetSection(DatabaseOptions.Section));
builder.Services.AddSingleton<Db>();
builder.Services.AddSingleton<PlayerRepository>();
builder.Services.AddHostedService<LastSeenFlusher>();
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
builder.Services.Configure<PresenceOptions>(builder.Configuration.GetSection(PresenceOptions.Section));
builder.Services.Configure<LeaderboardOptions>(builder.Configuration.GetSection(LeaderboardOptions.Section));
builder.Services.Configure<RealtimeOptions>(builder.Configuration.GetSection(RealtimeOptions.Section));
var realtime = config.GetSection(RealtimeOptions.Section).Get<RealtimeOptions>() ?? new RealtimeOptions();
var backplane = realtime.RedisBackplane && ConnectionSettings.Redis(config) is not null;
builder.Services.AddSingleton<RuntimeStats>();
builder.Services.AddSingleton(new LiveTopics(sharedAcrossInstances: backplane));

builder.Services.AddSingleton<ISystemClock, SystemClock>();
builder.Services.AddSingleton<MatchHistoryService>();
builder.Services.AddSingleton<StaleHoldSweeper>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<StaleHoldSweeper>());
builder.Services.AddSingleton<InMemoryStore>();
builder.Services.AddSingleton<FeatureFlags>();
builder.Services.AddSingleton<TokenService>();
builder.Services.AddSingleton<AuthRateLimits>();
builder.Services.AddSingleton<AccountService>();
builder.Services.AddSingleton<IGoogleTokenValidator, GoogleTokenValidator>();
// Deletes guests inactive for Auth:GuestRetentionDays (default 30) unless they signed up.
builder.Services.AddSingleton<GuestSweeper>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<GuestSweeper>());
builder.Services.AddSingleton<DailyRewardService>();
// Analytics, gifts and take-backs, in-app notices, the calendar day and the 7-day streak reward (Analytics/AdminOpsSetup.cs).
AfterRound1.Api.Analytics.AdminOpsSetup.AddAdminOps(builder.Services, config);
builder.Services.AddSingleton<EconomyService>();
builder.Services.AddSingleton<PricingService>();
builder.Services.AddSingleton<ShopService>();
builder.Services.AddSingleton<LeaderboardService>();
builder.Services.AddSingleton<PlayerService>();
builder.Services.Configure<AfterRound1.Api.Content.ContentOptions>(builder.Configuration.GetSection(AfterRound1.Api.Content.ContentOptions.Section));
builder.Services.AddSingleton<AfterRound1.Api.Content.ContentService>();
builder.Services.AddSingleton<AfterRound1.Api.Content.AvatarService>();
builder.Services.AddSingleton<AfterRound1.Api.Content.UsernameService>();
builder.Services.AddSingleton<AfterRound1.Api.Content.AssetStorage>();
builder.Services.AddSingleton<PresenceService>();
builder.Services.AddSingleton<PresenceBroadcaster>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<PresenceBroadcaster>());
builder.Services.AddSingleton<LeaderboardPublisher>();
builder.Services.AddSingleton<MatchOrchestrator>();
builder.Services.AddSingleton<RoomService>();
builder.Services.AddSingleton<MatchmakingService>();
builder.Services.AddSingleton<ChallengeService>();
builder.Services.AddSingleton<AnalyticsService>();
builder.Services.AddSingleton<AfterRound1.Api.Story.StoryContentService>();
builder.Services.AddSingleton<AfterRound1.Api.Story.StoryService>();
builder.Services.AddSingleton<IGameEventPublisher, SignalRGameEventPublisher>();
builder.Services.AddSingleton<AfterRound1.Api.Moderation.BanService>();
builder.Services.AddSingleton<AfterRound1.Api.Moderation.FraudService>();
builder.Services.AddSingleton<AfterRound1.Api.Moderation.PlayerDeletionService>();
builder.Services.AddSingleton<AfterRound1.Api.Social.FriendService>();
builder.Services.AddSingleton<AfterRound1.Api.Social.ArrivalsService>();
builder.Services.AddSingleton<AfterRound1.Api.Social.PuzzleService>();
// Coin packs bought in the Android app through Google Play Billing (Payments/GooglePlayBilling.cs); off until a service account is set.
builder.Services.AddOptions<AfterRound1.Api.Payments.GooglePlayOptions>().Configure<IConfiguration>((o, cfg) =>
{
    cfg.GetSection(AfterRound1.Api.Payments.GooglePlayOptions.Section).Bind(o);
    if (cfg["GOOGLE_PLAY_SERVICE_ACCOUNT_JSON"] is { Length: > 0 } json)
    {
        o.ServiceAccountJson = json;
    }
});
builder.Services.AddHttpClient("google-play", c => c.Timeout = TimeSpan.FromSeconds(15));
builder.Services.AddSingleton<AfterRound1.Api.Payments.IGooglePlayVerifier, AfterRound1.Api.Payments.GooglePlayVerifier>();
builder.Services.AddSingleton<AfterRound1.Api.Payments.GooglePlayBilling>();
builder.Services.AddHostedService<AfterRound1.Api.Payments.GooglePlayVoidedSync>();
// Lagos Life (Vatar Games SDK): sign-in and coin packs inside its Games app (Payments/Vatar.cs); off until a Vatar secret is set.
builder.Services.AddOptions<AfterRound1.Api.Payments.VatarOptions>().Configure<IConfiguration>((o, cfg) =>
{
    cfg.GetSection(AfterRound1.Api.Payments.VatarOptions.Section).Bind(o);
    o.TestSecret = cfg["VATAR_TEST_SECRET"] is { Length: > 0 } ts ? ts : o.TestSecret;
    o.LiveSecret = cfg["VATAR_LIVE_SECRET"] is { Length: > 0 } ls ? ls : o.LiveSecret;
    o.TestWebhookSecret = cfg["VATAR_TEST_WEBHOOK_SECRET"] is { Length: > 0 } tw ? tw : o.TestWebhookSecret;
    o.LiveWebhookSecret = cfg["VATAR_LIVE_WEBHOOK_SECRET"] is { Length: > 0 } lw ? lw : o.LiveWebhookSecret;
    o.TestResultsSecret = cfg["VATAR_TEST_RESULTS_SECRET"] is { Length: > 0 } tr ? tr : o.TestResultsSecret;
    o.LiveResultsSecret = cfg["VATAR_RESULTS_SECRET"] is { Length: > 0 } lr ? lr : o.LiveResultsSecret;
});
builder.Services.AddHttpClient("vatar", c => c.Timeout = TimeSpan.FromSeconds(10));
// After Round 1 on Playgama (Payments/Playgama.cs): Playgama sign-in and coin packs through the Bridge.
builder.Services.Configure<AfterRound1.Api.Payments.PlaygamaOptions>(builder.Configuration.GetSection(AfterRound1.Api.Payments.PlaygamaOptions.Section));
builder.Services.AddHttpClient("playgama", c => c.Timeout = TimeSpan.FromSeconds(10));
builder.Services.AddSingleton<AfterRound1.Api.Payments.IPlaygamaClient, AfterRound1.Api.Payments.PlaygamaClient>();
builder.Services.AddSingleton<AfterRound1.Api.Payments.PlaygamaPayments>();
builder.Services.AddSingleton<AfterRound1.Api.Payments.IVatarClient, AfterRound1.Api.Payments.VatarClient>();
builder.Services.AddSingleton<AfterRound1.Api.Payments.VatarWebhookVerifier>();
builder.Services.AddSingleton<AfterRound1.Api.Payments.VatarBilling>();
// Lagos Life staked matches: Vatar holds the stakes, we play the match and post its signed result (Payments/VatarMatches.cs).
builder.Services.AddSingleton<AfterRound1.Api.Payments.IVatarMatchApi, AfterRound1.Api.Payments.VatarMatchClient>();
builder.Services.AddSingleton<AfterRound1.Api.Payments.LagosStakedMatches>();
builder.Services.AddHostedService<AfterRound1.Api.Payments.LagosStakedMatchWorker>();
builder.Services.Configure<AfterRound1.Api.Game.TournamentOptions>(builder.Configuration.GetSection(AfterRound1.Api.Game.TournamentOptions.Section));
builder.Services.Configure<AfterRound1.Api.Game.TournamentChatOptions>(builder.Configuration.GetSection(AfterRound1.Api.Game.TournamentChatOptions.Section));
builder.Services.AddSingleton<AfterRound1.Api.Game.TournamentChat>();
builder.Services.AddSingleton<AfterRound1.Api.Game.TournamentService>();
builder.Services.AddHostedService<AfterRound1.Api.Game.TournamentWorker>();
builder.Services.Configure<AfterRound1.Api.Game.GbeduOptions>(builder.Configuration.GetSection(AfterRound1.Api.Game.GbeduOptions.Section));
builder.Services.AddSingleton<AfterRound1.Api.Game.GbeduService>();
builder.Services.Configure<AfterRound1.Api.Game.MatchChatOptions>(builder.Configuration.GetSection(AfterRound1.Api.Game.MatchChatOptions.Section));
builder.Services.AddSingleton<AfterRound1.Api.Game.MatchChat>();
// Lagos Life players' economy (smaller free-coin faucets) and the weekly crown (Economy/LagosLife.cs).
builder.Services.Configure<AfterRound1.Api.Economy.LagosLifeOptions>(builder.Configuration.GetSection(AfterRound1.Api.Economy.LagosLifeOptions.Section));
builder.Services.AddSingleton<AfterRound1.Api.Economy.LagosLifeEconomy>();
// Lagos Life daily missions and weekly leagues (Economy/Missions.cs, Economy/Leagues.cs).
builder.Services.Configure<AfterRound1.Api.Economy.MissionOptions>(builder.Configuration.GetSection(AfterRound1.Api.Economy.MissionOptions.Section));
builder.Services.Configure<AfterRound1.Api.Economy.LeagueOptions>(builder.Configuration.GetSection(AfterRound1.Api.Economy.LeagueOptions.Section));
builder.Services.AddSingleton<AfterRound1.Api.Economy.LeagueService>();
// The menu's Feedback, read in the admin dashboard (Social/FeedbackService.cs).
builder.Services.AddSingleton<AfterRound1.Api.Social.FeedbackService>();
builder.Services.AddSingleton<AfterRound1.Api.Economy.MissionService>();
builder.Services.AddSingleton<AfterRound1.Api.Economy.LeagueSettlementService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<AfterRound1.Api.Economy.LeagueSettlementService>());
builder.Services.AddSingleton<AfterRound1.Api.Economy.LagosCrownService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<AfterRound1.Api.Economy.LagosCrownService>());
AfterRound1.Api.Payments.VatarBilling.ValidateProducts(AfterRound1.Api.Payments.VatarBilling.Products);
builder.Services.AddSingleton<AfterRound1.Api.Game.OfflineMatchService>();
// Push notifications to the mobile app through Expo's push service (Social/PushService.cs).
builder.Services.AddOptions<AfterRound1.Api.Social.PushOptions>().Configure<IConfiguration>((o, cfg) =>
{
    cfg.GetSection("Push").Bind(o);
    if (cfg["EXPO_ACCESS_TOKEN"] is { Length: > 0 } token)
    {
        o.AccessToken = token;
    }
});
builder.Services.AddHttpClient("expo-push", c => c.Timeout = TimeSpan.FromSeconds(15));
builder.Services.AddSingleton<AfterRound1.Api.Social.PushService>();
builder.Services.AddHostedService<MatchTickerService>();
// Bots play each other between real matches, so all of them move on the leaderboard (Game/BotLeague.cs).
builder.Services.Configure<BotLeagueOptions>(builder.Configuration.GetSection(BotLeagueOptions.Section));
builder.Services.AddSingleton<BotLeague>();
builder.Services.AddHostedService<BotLeagueWorker>();
builder.Services.AddHttpClient("self");
// The admin Errors page reads open problems from Sentry (Infrastructure/SentryIssues.cs).
builder.Services.AddHttpClient("sentry", c => c.Timeout = TimeSpan.FromSeconds(10));
builder.Services.AddSingleton<AfterRound1.Api.Infrastructure.SentryIssues>();

// Payments: Bachs__* env vars, plus the plain BACHS_API_KEY / BACHS_WEBHOOK_SECRET / BACHS_WEBHOOK_SECRET_PREVIOUS names used as GitHub
// secrets. Fake client when no API key is configured, real client otherwise.
builder.AddBachs();

// Password hashing cost: only Development (and the test hosts) may lower it, so production always uses the full strength.
if (builder.Environment.IsDevelopment() && builder.Configuration.GetValue<int?>("Auth:PasswordIterations") is { } rounds and > 0)
{
    PasswordHasher.Iterations = rounds;
}

// Account security, branded email (SMTP_* / EMAIL_FROM, outbox + worker) and moderation (suspensions, multi-account limits).
AfterRound1.Api.Moderation.AccountsSetup.AddAccounts(builder);

builder.Services.ConfigureHttpJsonOptions(o =>
{
    o.SerializerOptions.Converters.Add(new JsonStringEnumConverter());
    o.SerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
});
// Many long-lived connections: keep-alive and timeouts (SignalR:*), small client messages, one hub call in flight per connection.
builder.Services.AddSingleton<AfterRound1.Api.Realtime.HubRateLimitFilter>();
var signalR = builder.Services.AddSignalR(o => o.AddFilter<AfterRound1.Api.Realtime.HubRateLimitFilter>()).AddJsonProtocol(o =>
{
    o.PayloadSerializerOptions.Converters.Add(new JsonStringEnumConverter());
    o.PayloadSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
});
if (backplane)
{
    // Backplane (SignalR:RedisBackplane=true, several API instances): hub messages reach clients connected to any instance. Off on a
    // single instance, where it would only add a Redis round trip to every match event.
    signalR.AddStackExchangeRedis();
    builder.Services.AddOptions<Microsoft.AspNetCore.SignalR.StackExchangeRedis.RedisOptions>().Configure<RedisConnection>((o, rc) =>
    {
        o.ConnectionFactory = _ => Task.FromResult(rc.Multiplexer!);
        o.Configuration.ChannelPrefix = RedisChannel.Literal(rc.KeyPrefix + "signalr");
    });
}

builder.Services.AddOptions<HubOptions>().Configure<IOptions<RealtimeOptions>>((o, r) =>
{
    var keepAlive = Math.Max(5, r.Value.KeepAliveSeconds);
    o.KeepAliveInterval = TimeSpan.FromSeconds(keepAlive);
    o.ClientTimeoutInterval = TimeSpan.FromSeconds(Math.Max(2 * keepAlive, r.Value.ClientTimeoutSeconds));
    o.MaximumReceiveMessageSize = Math.Max(1, r.Value.MaximumReceiveMessageSizeKb) * 1024L;
    o.MaximumParallelInvocationsPerClient = Math.Max(1, r.Value.MaximumParallelInvocationsPerClient);
    o.EnableDetailedErrors = false;
});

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
// Every call from the web app is cross-origin with an Authorization header, so browsers send an OPTIONS preflight first: cached for two
// hours (Chrome's ceiling) instead of the 5-second default, which otherwise doubles the request count.
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.WithOrigins(origins).AllowAnyHeader().AllowAnyMethod().AllowCredentials().SetPreflightMaxAge(TimeSpan.FromHours(2))));
builder.Services.AddOpenApi();
// JSON compression in the app is off by default: Caddy compresses responses at the edge (deploy/Caddyfile `encode`). Turn it on with
// Http:ResponseCompression=true when the API is exposed without such a proxy.
var compress = config.GetValue("Http:ResponseCompression", false);
if (compress)
{
    builder.Services.AddResponseCompression(o =>
    {
        o.EnableForHttps = true;
        o.MimeTypes = new[] { "application/json", "application/problem+json" };
    });
}

// Brute-force protection for sign-in, sign-up, guest creation and refresh: per client address (IPv6 by /64), fixed window, generous
// for carrier-grade NAT (Auth:PermitPerMinute, default 120). Sign-in is also limited per account (AuthRateLimits) and slowed down
// progressively after wrong passwords (LoginBackoff).
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("auth", ctx => RateLimitPartition.GetFixedWindowLimiter(
        AuthRateLimits.ClientKey(ctx.Connection.RemoteIpAddress),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = Math.Max(1, ctx.RequestServices.GetRequiredService<IOptions<AuthOptions>>().Value.PermitPerMinute), Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    // Everything else, per player (or per address when signed out): generous for real play (SignalR carries the match, REST is the
    // fallback), but a script can't flood the single API process. Webhooks and health are never limited.
    o.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(ctx =>
    {
        var path = ctx.Request.Path.Value ?? "";
        if (path.StartsWith("/health", StringComparison.OrdinalIgnoreCase) || path.StartsWith("/api/v1/webhooks", StringComparison.OrdinalIgnoreCase)
            || path.Equals("/api/v1/auth/vatar", StringComparison.OrdinalIgnoreCase))
        {
            // Lagos Life sign-in has its own limiter ("vatar"): every call carries a session Vatar must vouch for.
            return RateLimitPartition.GetNoLimiter("open");
        }

        var limits = ctx.RequestServices.GetRequiredService<IOptions<RateLimitOptions>>().Value;
        var key = AuthClaims.PlayerId(ctx.User) is { } id ? "p:" + id : "ip:" + AuthRateLimits.ClientKey(ctx.Connection.RemoteIpAddress);
        return RateLimitPartition.GetFixedWindowLimiter(key, _ => new FixedWindowRateLimiterOptions { PermitLimit = Math.Max(1, limits.PerMinute), Window = TimeSpan.FromMinutes(1), QueueLimit = 0 });
    });
    // Lagos Life sign-in: per address, but sized for carrier-grade NAT (thousands of phones behind one mobile-network IP); each call is
    // checked with Vatar, so a forged flood costs us one HTTP call each and signs nobody in.
    o.AddPolicy("vatar", ctx => RateLimitPartition.GetFixedWindowLimiter(
        "vatar:" + AuthRateLimits.ClientKey(ctx.Connection.RemoteIpAddress),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = Math.Max(1, ctx.RequestServices.GetRequiredService<IOptions<RateLimitOptions>>().Value.VatarSignInPerMinute), Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    // Creating things (challenges, rooms, matches, friend requests, invites, queue joins): stops spam and memory abuse.
    o.AddPolicy("create", ctx => RateLimitPartition.GetFixedWindowLimiter(
        AuthClaims.PlayerId(ctx.User) ?? "ip:" + AuthRateLimits.ClientKey(ctx.Connection.RemoteIpAddress),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = Math.Max(1, ctx.RequestServices.GetRequiredService<IOptions<RateLimitOptions>>().Value.CreatePerMinute), Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    o.OnRejected = async (ctx, ct) =>
    {
        // A signed-in account hammering the API earns fraud points (a few a minute at most; nothing for anonymous sign-in attempts).
        if (AfterRound1.Api.Auth.AuthClaims.PlayerId(ctx.HttpContext.User) is { } who)
        {
            ctx.HttpContext.RequestServices.GetRequiredService<AfterRound1.Api.Moderation.FraudService>()
                .FlagThrottled(who, AfterRound1.Api.Moderation.FraudService.RateLimited, "rate_limited", ctx.HttpContext.Request.Path.Value);
        }

        ctx.HttpContext.Response.ContentType = "application/problem+json";
        await ctx.HttpContext.Response.WriteAsync("{\"code\":\"TOO_MANY_ATTEMPTS\",\"detail\":\"Too many attempts. Wait a minute and try again.\",\"status\":429}", ct);
    };
});
builder.Services.Configure<RateLimitOptions>(builder.Configuration.GetSection(RateLimitOptions.Section));

// Behind Railway's edge (ASPNETCORE_FORWARDEDHEADERS_ENABLED) the client address comes from X-Forwarded-For, and rate limits, login
// back-off and bans all key on it. Only the last hop is believed (the one the edge appends; anything a client wrote itself sits in
// front of it), and when Network:TrustedProxies lists the proxy's addresses (CIDR, comma-separated), only those may set it at all.
builder.Services.Configure<Microsoft.AspNetCore.Builder.ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedFor | Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedProto;
    o.ForwardLimit = 1;
    var trusted = (builder.Configuration["Network:TrustedProxies"] ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
    if (trusted.Length > 0)
    {
        o.KnownIPNetworks.Clear();
        o.KnownProxies.Clear();
        foreach (var cidr in trusted)
        {
            o.KnownIPNetworks.Add(System.Net.IPNetwork.Parse(cidr));
        }
    }
});

var app = builder.Build();
// Created up front: it listens for players coming online (friend popups).
app.Services.GetRequiredService<AfterRound1.Api.Social.FriendService>();
app.Services.GetRequiredService<AfterRound1.Api.Social.ArrivalsService>();
// Stakes duels between accounts on the same device or browser move no coins (alt accounts throwing duels to a main one).
{
    var guard = app.Services.GetRequiredService<AfterRound1.Api.Moderation.AccountGuard>();
    app.Services.GetRequiredService<MatchOrchestrator>().AccountsLinked = (a, b) =>
        guard.LinkedTo(a).Any(l => l.PlayerId == b && (l.Shared.Contains("device") || l.Shared.Contains("fingerprint")));
}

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
AfterRound1.Api.Analytics.AdminOpsSetup.StartAdminOps(app.Services);

// Live leaderboard and presence refresh whenever a match ends.
{
    var orchestrator = app.Services.GetRequiredService<MatchOrchestrator>();
    var leaderboard = app.Services.GetRequiredService<LeaderboardPublisher>();
    var presence = app.Services.GetRequiredService<PresenceService>();
    // Story Mode: a finished story match records the level result (progress, rewards, unlocks, clan board) before its result is built.
    var story = app.Services.GetRequiredService<AfterRound1.Api.Story.StoryService>();
    orchestrator.StoryFinished = story.OnMatchFinished;
    orchestrator.LagosStakeEnded = app.Services.GetRequiredService<AfterRound1.Api.Payments.LagosStakedMatches>().Ended;
    orchestrator.TournamentEnded = app.Services.GetRequiredService<AfterRound1.Api.Game.TournamentService>().Ended;
    orchestrator.GbeduMultiplier = app.Services.GetRequiredService<AfterRound1.Api.Game.GbeduService>().MultiplierFor;
    orchestrator.ChatOpen = app.Services.GetRequiredService<AfterRound1.Api.Game.MatchChat>().IsOpen;
    // Lagos Life daily missions: progress from every finished match against people.
    orchestrator.MissionsFinished = app.Services.GetRequiredService<AfterRound1.Api.Economy.MissionService>().OnMatchFinished;
    orchestrator.MatchEnded = ids =>
    {
        _ = leaderboard.MatchEndedAsync().ContinueWith(t => app.Logger.LogError(t.Exception, "Leaderboard refresh after a match failed"), TaskContinuationOptions.OnlyOnFaulted);
        foreach (var id in ids)
        {
            presence.Changed(id);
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
    var problem = new Dictionary<string, object?> { ["type"] = "about:blank", ["title"] = code, ["status"] = status, ["detail"] = message, ["code"] = code };
    if (ex is ApiException { Extensions.Count: > 0 } withExtras)
    {
        foreach (var (name, value) in withExtras.Extensions)
        {
            problem[name] = value;
        }

        if (withExtras.Extensions.TryGetValue("retryAfterSeconds", out var retry) && retry is int seconds)
        {
            ctx.Response.Headers.RetryAfter = seconds.ToString(System.Globalization.CultureInfo.InvariantCulture);
        }
    }

        await ctx.Response.WriteAsync(JsonSerializer.Serialize(problem, new JsonSerializerOptions(JsonSerializerDefaults.Web)));
    },
});

// Security headers on every response: no MIME sniffing, never framed, no referrer leaks, HTTPS only from now on.
app.Use((ctx, next) =>
{
    var h = ctx.Response.Headers;
    h["X-Content-Type-Options"] = "nosniff";
    h["X-Frame-Options"] = "DENY";
    h["Referrer-Policy"] = "no-referrer";
    if (ctx.Request.IsHttps)
    {
        h["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains";
    }

    return next(ctx);
});

if (compress)
{
    app.UseResponseCompression();
}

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
            // The web app proxies /uploads through Vercel (next.config.ts): cached at its edge, so visitors don't all download from here.
            ctx.Context.Response.Headers["CDN-Cache-Control"] = "public, max-age=31536000, immutable";
            ctx.Context.Response.Headers["Access-Control-Allow-Origin"] = "*";
        },
    });
}
app.UseAuthentication();
// Banned addresses and devices (admin probes) are refused here, before any endpoint or hub.
app.UseMiddleware<AfterRound1.Api.Moderation.BanGateMiddleware>();
app.UseAuthorization();
// Web vs mobile analytics: which app each signed-in player used today (O(1), deduplicated in memory, batched by the analytics worker).
app.Use((ctx, next) =>
{
    if (AfterRound1.Api.Auth.AuthClaims.PlayerId(ctx.User) is { } playerId)
    {
        var platform = AfterRound1.Api.Infrastructure.ClientPlatform.For(ctx, playerId);
        ctx.RequestServices.GetService<AfterRound1.Api.Analytics.ActivityTracker>()?.SeenOn(playerId, platform);
        // Crash reports carry only the app and a scrambled player id, so Sentry can count the players an error hit (no id for Lagos Life's).
        if (Sentry.SentrySdk.IsEnabled)
        {
            Sentry.SentrySdk.ConfigureScope(scope =>
            {
                scope.User = new Sentry.SentryUser { Id = AfterRound1.Api.Infrastructure.SentryPlayer.IdFor(playerId, platform) };
                scope.SetTag("platform", platform);
            });
        }
    }

    return next(ctx);
});
app.UseRateLimiter();
if (app.Environment.IsDevelopment())
{
    // The API description lists every route (admin ones included): only for development.
    app.MapOpenApi().AllowAnonymous();
}

app.MapGet("/", () => Results.Ok(new { name = "After Round 1 API", version = "0.2.0", health = "/health" })).AllowAnonymous();
// Health stays cheap under load: the database and Redis checks are cached for a few seconds, so a load balancer (or a load test) polling
// it never adds a query per call. With Health:Stats=true, /health?stats=true adds process and load figures (CPU, memory, connections,
// live matches, ticker cost); off by default because it reveals load.
var healthCache = new HealthCache();
app.MapGet("/health", (bool? stats, HttpContext http, FeatureFlags flags, IOptions<BachsOptions> bachsOptions, Db db, RedisConnection redisConnection, IConfiguration cfg,
    RuntimeStats runtime, MatchOrchestrator orchestrator, PresenceService presence, LiveTopics topics) =>
{
    var (database, cache) = healthCache.Get(() =>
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
        return (database, cache);
    });
    var body = new Dictionary<string, object?>
    {
        ["status"] = database == "ok" ? "ok" : "degraded",
        ["time"] = DateTimeOffset.UtcNow,
        ["database"] = database,
        ["redis"] = cache,
    };
    // Payment mode and feature flags are for admins only (they told anyone how the game is configured).
    if (AfterRound1.Api.Endpoints.GameContentEndpoints.AdminActor(http) is not null)
    {
        body["flags"] = flags.Snapshot();
        body["bachs"] = bachsOptions.Value.Mode;
    }
    if (stats == true && cfg.GetValue("Health:Stats", false))
    {
        body["stats"] = runtime.Snapshot(orchestrator.ActiveCount, presence.ConnectedPlayers, topics.Snapshot());
    }

    return Results.Json(body, statusCode: database == "ok" ? 200 : 503);
}).AllowAnonymous();
app.MapHub<LobbyHub>("/hubs/lobby");
app.MapHub<MatchHub>("/hubs/match");
app.MapHub<AuctionHub>("/hubs/auction");
app.MapApi();
app.MapGameContent();
app.MapStory();
app.MapAccounts();
app.MapAdminOps();
app.MapTournaments();
app.MapGbedu();
app.MapMatchChat();
app.MapPlaygama();

app.Run();

public partial class Program;

/// <summary>The /health dependency checks, reused for a few seconds.</summary>
internal sealed class HealthCache
{
    private readonly object _gate = new();
    private (string Database, string Redis) _value;
    private long _at;

    public (string Database, string Redis) Get(Func<(string Database, string Redis)> check)
    {
        lock (_gate)
        {
            if (_at != 0 && System.Diagnostics.Stopwatch.GetElapsedTime(_at) < TimeSpan.FromSeconds(_value.Database == "ok" ? 5 : 1))
            {
                return _value;
            }

            _value = check();
            _at = System.Diagnostics.Stopwatch.GetTimestamp();
            return _value;
        }
    }
}
