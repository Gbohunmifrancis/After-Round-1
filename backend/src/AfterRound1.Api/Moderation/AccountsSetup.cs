using AfterRound1.Api.Auth;
using AfterRound1.Api.Email;
using AfterRound1.Api.Infrastructure;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Moderation;

/// <summary>Registers account security, branded email and moderation (docs/accounts-email.md). Program.cs calls <see cref="AddAccounts"/>.</summary>
public static class AccountsSetup
{
    public static void AddAccounts(this WebApplicationBuilder builder)
    {
        var services = builder.Services;

        // Email: section "Email" plus the plain names used as GitHub / host secrets.
        services.AddOptions<EmailOptions>().Configure<IConfiguration>((o, cfg) =>
        {
            cfg.GetSection(EmailOptions.Section).Bind(o);
            if (cfg["SMTP_HOST"] is { Length: > 0 } host) o.Smtp.Host = host;
            if (int.TryParse(cfg["SMTP_PORT"], out var port) && port > 0) o.Smtp.Port = port;
            if (cfg["SMTP_USER"] is { Length: > 0 } user) o.Smtp.User = user;
            if (cfg["SMTP_PASSWORD"] is { Length: > 0 } password) o.Smtp.Password = password;
            if (bool.TryParse(cfg["SMTP_STARTTLS"], out var startTls)) o.Smtp.UseStartTls = startTls;
            if (cfg["EMAIL_FROM"] is { Length: > 0 } from) o.From = from;
            if (cfg["EMAIL_REPLY_TO"] is { Length: > 0 } replyTo) o.ReplyTo = replyTo;
            if (cfg["RESEND_API_KEY"] is { Length: > 0 } resendKey) o.Resend.ApiKey = resendKey;
        });
        services.AddOptions<AccountOptions>().Bind(builder.Configuration.GetSection(AccountOptions.Section));

        services.AddSingleton<SmtpEmailTransport>();
        services.AddSingleton<LogEmailTransport>();
        services.AddHttpClient<ResendEmailTransport>((sp, http) =>
                http.Timeout = TimeSpan.FromSeconds(Math.Max(5, sp.GetRequiredService<IOptions<EmailOptions>>().Value.Resend.TimeoutSeconds)))
            // The transport lives in a singleton, so recycle pooled connections to pick up DNS changes.
            .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(5) });
        // Resend's HTTPS API when RESEND_API_KEY is set, else SMTP when SMTP_HOST is set, else the log.
        services.AddSingleton<IEmailTransport>(sp =>
        {
            var email = sp.GetRequiredService<IOptions<EmailOptions>>().Value;
            return email.ResendConfigured ? sp.GetRequiredService<ResendEmailTransport>()
                : email.SmtpConfigured ? sp.GetRequiredService<SmtpEmailTransport>()
                : sp.GetRequiredService<LogEmailTransport>();
        });
        services.AddSingleton<EmailOutbox>();
        services.AddSingleton<EmailService>();
        services.AddSingleton<FeatureUpdateService>();
        services.AddHostedService<EmailOutboxWorker>();

        services.AddSingleton<AuthThrottles>();
        services.AddSingleton<LoginBackoff>();
        services.AddSingleton<OtpService>();
        services.AddSingleton<AccountSecurity>();
        services.AddSingleton<AccountGuard>();

        services.AddSingleton<HubConnections>();
        services.AddSingleton<SuspensionHubFilter>();
        services.AddSingleton<ModerationService>();
        services.AddHostedService<AccountMaintenance>();
        services.Configure<HubOptions>(o => o.AddFilter<SuspensionHubFilter>());

        // A suspended player's access token stops working at once (REST and hubs), not when it expires: the cached player is checked
        // after the signature. The client then refreshes, and the refresh answers 403 ACCOUNT_SUSPENDED with the end date.
        services.PostConfigure<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme, o =>
        {
            o.Events ??= new JwtBearerEvents();
            var previous = o.Events.OnTokenValidated;
            o.Events.OnTokenValidated = async ctx =>
            {
                await previous(ctx);
                if (ctx.Principal is { } principal && AuthClaims.PlayerId(principal) is { } id)
                {
                    var store = ctx.HttpContext.RequestServices.GetRequiredService<InMemoryStore>();
                    var clock = ctx.HttpContext.RequestServices.GetRequiredService<ISystemClock>();
                    if (store.Players.TryGetValue(id, out var p) && p.IsSuspendedAt(clock.UtcNow))
                    {
                        ctx.Fail(ModerationService.SuspendedCode);
                    }
                }
            };
        });
    }
}
