using System.Collections;
using AfterRound1.Api.Infrastructure;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Payments;

/// <summary>Configuration and DI for the Bachs integration.</summary>
public static class BachsSetup
{
    /// <summary>Plain env var names people put in GitHub/host secrets, mapped onto the <c>Bachs</c> section.</summary>
    public static readonly IReadOnlyDictionary<string, string> SecretAliases = new Dictionary<string, string>
    {
        ["BACHS_API_KEY"] = "Bachs:ApiKey",
        ["BACHS_WEBHOOK_SECRET"] = "Bachs:WebhookSecret",
        ["BACHS_WEBHOOK_SECRET_PREVIOUS"] = "Bachs:WebhookSecretPrevious",
    };

    /// <summary>
    /// Maps <c>BACHS_API_KEY</c>, <c>BACHS_WEBHOOK_SECRET</c> and <c>BACHS_WEBHOOK_SECRET_PREVIOUS</c> onto <c>Bachs:*</c>. The plain names
    /// override appsettings, but an explicit <c>Bachs__X</c> env var (the standard ASP.NET mapping) still wins over its alias.
    /// </summary>
    public static Dictionary<string, string?> ResolveSecretAliases(IDictionary environment)
    {
        var env = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (DictionaryEntry e in environment)
        {
            if (e.Key is string k && e.Value is string v)
            {
                env[k] = v;
            }
        }

        var result = new Dictionary<string, string?>();
        foreach (var (alias, key) in SecretAliases)
        {
            var standard = key.Replace(":", "__");
            if (env.TryGetValue(alias, out var value) && !string.IsNullOrWhiteSpace(value) &&
                !(env.TryGetValue(standard, out var explicitValue) && !string.IsNullOrWhiteSpace(explicitValue)))
            {
                result[key] = value.Trim();
            }
        }

        return result;
    }

    public static WebApplicationBuilder AddBachs(this WebApplicationBuilder builder)
    {
        var aliases = ResolveSecretAliases(Environment.GetEnvironmentVariables());
        if (aliases.Count > 0)
        {
            builder.Configuration.AddInMemoryCollection(aliases);
        }

        var services = builder.Services;
        services.Configure<BachsOptions>(builder.Configuration.GetSection(BachsOptions.Section));
        var development = builder.Environment.IsDevelopment();
        services.PostConfigure<BachsOptions>(o => o.FakeAllowed = development || o.AllowFakeOutsideDevelopment);
        services.AddSingleton<BachsWebhookVerifier>();
        services.AddSingleton<FakeBachsClient>();
        services.AddHttpClient<HttpBachsClient>()
            // The client lives in a singleton, so recycle pooled connections to pick up DNS changes.
            .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(5) });
        // Resolved at runtime from the bound options: fake when no API key is configured (unless Bachs:UseFake says otherwise).
        services.AddSingleton<IBachsClient>(sp => sp.GetRequiredService<IOptions<BachsOptions>>().Value.IsFake
            ? sp.GetRequiredService<FakeBachsClient>()
            : sp.GetRequiredService<HttpBachsClient>());
        services.AddSingleton<PaymentService>();
        services.AddSingleton<CoinClawback>();
        services.AddHostedService<BachsReconciler>();
        return builder;
    }

    /// <summary>Logs the active mode (never the key) and refuses to start on a dangerous configuration.</summary>
    public static void ValidateBachs(this WebApplication app)
    {
        var options = app.Services.GetRequiredService<IOptions<BachsOptions>>().Value;
        var log = app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("Bachs");
        var errors = options.StartupErrors();
        if (errors.Count > 0)
        {
            foreach (var error in errors)
            {
                log.LogCritical("Bachs configuration error: {Error}", error);
            }

            throw new InvalidOperationException("Invalid Bachs configuration: " + string.Join(" ", errors));
        }

        if (options.IsFake && !options.FakeAllowed)
        {
            log.LogCritical("Bachs payments: no API key outside Development. Web coin purchases are switched off until BACHS_API_KEY is set.");
        }
        else if (options.IsFake)
        {
            log.LogInformation("Bachs payments: FAKE mode (no API key configured{Forced}); checkouts use the local /checkout/sandbox page", options.UseFake == true ? ", or Bachs:UseFake=true" : "");
        }
        else
        {
            log.LogInformation("Bachs payments: {Mode} mode against {BaseUrl}; webhook secrets configured: {SecretCount}; payment methods: {Methods}",
                options.Mode.ToUpperInvariant(), options.ResolvedBaseUrl, options.WebhookSecrets().Count, options.PaymentMethodTypes is { Length: > 0 } m ? m : "account default");
        }
    }
}

/// <summary>
/// Periodically refreshes open orders from GET checkout-session so abandoned checkouts become Expired even if a webhook is missed, and
/// warns when a completed checkout never produced a verified collection.succeeded. Never fulfils. Only runs with the real client.
/// </summary>
public sealed class BachsReconciler : BackgroundService
{
    private readonly PaymentService _payments;
    private readonly BachsOptions _options;
    private readonly ILogger<BachsReconciler> _log;

    public BachsReconciler(PaymentService payments, IOptions<BachsOptions> options, ILogger<BachsReconciler> log)
    {
        _payments = payments;
        _options = options.Value;
        _log = log;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (_options.IsFake || _options.ReconcileIntervalSeconds <= 0)
        {
            return;
        }

        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(_options.ReconcileIntervalSeconds));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await _payments.ReconcileOpenOrdersAsync(20, stoppingToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _log.LogError(ex, "Bachs reconciliation pass failed");
            }
        }
    }
}
