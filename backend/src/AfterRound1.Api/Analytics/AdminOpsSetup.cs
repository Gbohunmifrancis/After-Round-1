using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;

namespace AfterRound1.Api.Analytics;

/// <summary>Service registrations for analytics, gifts and take-backs, notices and the 7-day streak (kept out of Program.cs).</summary>
public static class AdminOpsSetup
{
    public static IServiceCollection AddAdminOps(this IServiceCollection services, IConfiguration config)
    {
        services.Configure<CalendarOptions>(config.GetSection(CalendarOptions.Section));
        services.Configure<AnalyticsOptions>(config.GetSection(AnalyticsOptions.Section));
        services.AddSingleton<GameCalendar>();
        services.AddSingleton<ActivityTracker>();
        services.AddSingleton<PlatformIndex>();
        services.AddSingleton<AnalyticsWorker>();
        services.AddHostedService(sp => sp.GetRequiredService<AnalyticsWorker>());
        services.AddSingleton<AnalyticsReportService>();
        services.AddSingleton<NoticeService>();
        services.AddSingleton<ItemGrantService>();
        services.AddSingleton<StreakRewards>();
        return services;
    }

    /// <summary>Startup, after migrations: close the sessions a previous process left open and remember the recent ones.</summary>
    public static void StartAdminOps(this IServiceProvider services) => services.GetRequiredService<ActivityTracker>().Recover();
}
