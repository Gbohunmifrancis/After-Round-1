using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Analytics;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

/// <summary>A clock tests can stop and move (null = real time). Tokens are issued with it too, so HTTP calls keep the real time.</summary>
public sealed class TestClock : ISystemClock
{
    public DateTimeOffset? Fixed { get; set; }
    public DateTimeOffset UtcNow => Fixed ?? DateTimeOffset.UtcNow;

    public void Advance(TimeSpan by) => Fixed = UtcNow + by;
}

/// <summary>An API host whose clock the test controls (daily rewards, streaks, analytics days).</summary>
public class ClockFactory : AppFactory
{
    public TestClock Clock { get; } = new();

    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Analytics:ReportCacheSeconds"] = "0",
        // The tests flush by hand; keep the background worker out of the way.
        ["Analytics:FlushIntervalSeconds"] = "3600",
    };

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(s => s.AddSingleton<ISystemClock>(Clock));
    }
}

public sealed class AnalyticsFactory : ClockFactory;

/// <summary>
/// Analytics are exact counts: one person is one player id, counted once per calendar day (Africa/Lagos) however many sessions, tabs or
/// devices; bots never count and admins only when asked; a guest who signs up stays one person. Each test works on its own dates.
/// </summary>
public class AnalyticsTests : IClassFixture<AnalyticsFactory>
{
    private readonly AnalyticsFactory _factory;

    public AnalyticsTests(AnalyticsFactory factory) => _factory = factory;

    private T S<T>() where T : notnull => _factory.Services.GetRequiredService<T>();

    private static DateTimeOffset Lagos(int y, int m, int d, int h = 12, int min = 0) => new(y, m, d, h, min, 0, TimeSpan.FromHours(1));

    private Player Account(string name)
    {
        var u = TestAuth.UniqueUsername("an");
        return S<AccountService>().Register(new RegisterRequest(Email: $"{u}@test.local", Password: AppFactory.Password, Username: u, DisplayName: name, AvatarId: null, AcceptTerms: true));
    }

    private void Flush()
    {
        S<ActivityTracker>().FlushDays();
        S<ActivityTracker>().FlushSessions();
    }

    private AnalyticsReport Report(DateTimeOffset from, DateTimeOffset to, bool admins = false) =>
        S<AnalyticsReportService>().Report(DateOnly.FromDateTime(from.DateTime), DateOnly.FromDateTime(to.DateTime), admins, fresh: true);


    /// <summary>Vatar forbids tracking its players: they are counted from the matches they finished, and no log of their days, sittings or devices is kept.</summary>
    [Fact]
    public void Lagos_Life_players_are_their_own_platform_counted_from_their_matches_alone()
    {
        var clock = _factory.Clock;
        clock.Fixed = Lagos(2034, 3, 7, 10);
        var lagos = S<AccountService>().VatarSignIn(new AfterRound1.Api.Payments.VatarPlayer($"t_{Guid.NewGuid():N}"[..14], "Lagos Analyst", "test"));
        var web = Account("Web Analyst");
        var tracker = S<ActivityTracker>();
        // A sitting of the Lagos Life player's, with one finished match.
        S<PresenceService>().Connected(lagos.Id);
        S<PlayerRepository>().Touch(lagos);
        tracker.SeenOn(lagos.Id, ClientPlatform.LagosLife);
        tracker.PlayedOn("m-lagos", lagos.Id, ClientPlatform.LagosLife);
        S<PresenceService>().Disconnected(lagos.Id);
        S<Db>().Tx(ctx =>
        {
            ctx.Matches.Add(new MatchRecord
            {
                Id = "m-lagos", RulesetId = "test", Mode = "OneVsOne", Phase = "Completed", Outcome = "Won",
                PlayersJson = "[]", ResultJson = "{}", RoundsJson = "[]", DuelsJson = "[]", CreatedAt = clock.UtcNow, EndedAt = clock.UtcNow,
            });
            ctx.MatchParticipants.Add(new MatchParticipant { MatchId = "m-lagos", PlayerId = lagos.Id, DisplayName = lagos.DisplayName, Won = true, EndedAt = clock.UtcNow });
        });
        tracker.PlayedOn("m-web", web.Id, ClientPlatform.Web);
        tracker.FlushPlatforms();
        Flush();
        Assert.Equal(0, S<Db>().Read(ctx => ctx.ActivityDays.Count(d => d.PlayerId == lagos.Id) + ctx.Sessions.Count(s => s.PlayerId == lagos.Id)
            + ctx.PlatformDays.Count(d => d.PlayerId == lagos.Id) + ctx.MatchPlatforms.Count(m => m.PlayerId == lagos.Id)));

        var r = Report(Lagos(2034, 3, 7), Lagos(2034, 3, 7));
        var lagosTotal = r.Platforms.Totals.Single(t => t.Platform == ClientPlatform.LagosLife);
        var webTotal = r.Platforms.Totals.Single(t => t.Platform == ClientPlatform.Web);
        Assert.Equal((1, 1, 1), (lagosTotal.Active, lagosTotal.Played, lagosTotal.Matches));
        Assert.Equal((1, 1, 1), (webTotal.Active, webTotal.Played, webTotal.Matches));
        Assert.Equal((1L, 1L, 0L), (r.Platforms.LagosLife, r.Platforms.WebOnly, r.Platforms.Both));
        Assert.Equal((1L, 1L), (r.Kpis.NewLagosLife, r.Kpis.ActiveLagosLife));
        Assert.Equal((2L, 2L), (r.Kpis.ActiveUsers, r.Active.Single().Dau));
        Assert.Equal(1, r.TopPlayers.Single(t => t.PlayerId == lagos.Id).ActiveDays);
        Assert.Equal(1, r.Signups.Single().LagosLife);
        Assert.Equal(2, r.Signups.Single().Accounts);

        // The admin Players list: a Lagos Life badge and filter, not web.
        var index = S<AfterRound1.Api.Analytics.PlatformIndex>();
        index.Invalidate();
        var apps = index.Current();
        Assert.Equal([ClientPlatform.LagosLife], apps[lagos.Id].Platforms);
        Assert.True(AfterRound1.Api.Analytics.PlatformIndex.Matches(apps[lagos.Id], "lagoslife"));
        Assert.False(AfterRound1.Api.Analytics.PlatformIndex.Matches(apps[lagos.Id], "web"));
        Assert.False(AfterRound1.Api.Analytics.PlatformIndex.Matches(apps[web.Id], "lagoslife"));
    }

    [Fact]
    public void Web_and_mobile_are_counted_per_app_and_people_on_both_once_each()
    {
        var clock = _factory.Clock;
        clock.Fixed = Lagos(2033, 6, 10, 9);
        var both = Account("Web And Phone");
        var webOnly = Account("Laptop Only");
        var tracker = S<ActivityTracker>();
        tracker.SeenOn(both.Id, ClientPlatform.Web);
        tracker.SeenOn(both.Id, ClientPlatform.Web); // the same app again that day is one row
        tracker.PlayedOn("m-web", both.Id, ClientPlatform.Web);
        tracker.PlayedOn("m-web", webOnly.Id, ClientPlatform.Web);
        tracker.PlayedOn("m-web", webOnly.Id, ClientPlatform.Android); // a reconnect from another app keeps the first
        clock.Advance(TimeSpan.FromHours(3));
        tracker.PlayedOn("m-phone", both.Id, ClientPlatform.Android);
        tracker.SeenOn(webOnly.Id, ClientPlatform.Unknown); // not told apart: not recorded
        tracker.FlushPlatforms();

        var r = Report(Lagos(2033, 6, 10), Lagos(2033, 6, 10)).Platforms;
        var web = r.Totals.Single(t => t.Platform == ClientPlatform.Web);
        var android = r.Totals.Single(t => t.Platform == ClientPlatform.Android);
        Assert.Equal((2, 2, 1), (web.Active, web.Played, web.Matches));
        Assert.Equal((1, 1, 1), (android.Active, android.Played, android.Matches));
        Assert.Equal((1, 0, 1), (r.WebOnly, r.MobileOnly, r.Both));
        Assert.Equal(2, r.Days.Count);
    }

    [Theory]
    [InlineData("android", null, null, "android")]
    [InlineData(null, "ios", null, "ios")]
    [InlineData(null, null, "okhttp/4.12.0", "android")]
    [InlineData(null, null, "Mozilla/5.0 (Windows NT 10.0)", "web")]
    [InlineData("tv", null, "curl/8", "unknown")]
    public void The_app_is_told_by_header_then_hub_query_then_user_agent(string? header, string? query, string? userAgent, string expected)
    {
        var http = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        if (header is not null) http.Request.Headers[ClientPlatform.Header] = header;
        if (query is not null) http.Request.QueryString = new($"?client={query}");
        if (userAgent is not null) http.Request.Headers.UserAgent = userAgent;
        Assert.Equal(expected, ClientPlatform.From(http));
    }

    [Fact]
    public void A_player_with_five_sessions_on_two_devices_counts_once_that_day()
    {
        var clock = _factory.Clock;
        clock.Fixed = Lagos(2030, 1, 10, 8);
        var p = Account("Two Phones");
        var presence = S<PresenceService>();
        var players = S<PlayerRepository>();
        for (var session = 0; session < 5; session++)
        {
            // Phone and laptop at once (two connections), both closed, the phone back 20 s later (a reload or a network blip), closed
            // again; the next session 40 minutes later.
            presence.Connected(p.Id);
            presence.Connected(p.Id);
            players.Touch(p);
            clock.Advance(TimeSpan.FromMinutes(3));
            presence.Disconnected(p.Id);
            presence.Disconnected(p.Id);
            clock.Advance(TimeSpan.FromSeconds(20));
            presence.Connected(p.Id);
            players.Touch(p);
            clock.Advance(TimeSpan.FromMinutes(10));
            presence.Disconnected(p.Id);
            clock.Advance(TimeSpan.FromMinutes(40));
        }

        Flush();
        var day = DateOnly.FromDateTime(Lagos(2030, 1, 10).DateTime);
        Assert.Equal(1, S<Db>().Read(ctx => ctx.ActivityDays.Count(x => x.PlayerId == p.Id && x.Day == day)));
        // The reload 20 s later continued the session; each 40-minute gap started a new one.
        Assert.Equal(5, S<Db>().Read(ctx => ctx.Sessions.Count(x => x.PlayerId == p.Id)));

        var r = Report(Lagos(2030, 1, 10), Lagos(2030, 1, 10));
        Assert.Equal(1, r.Kpis.ActiveUsers);
        Assert.Equal(1, r.Active.Single().Dau);
        Assert.Equal(1, r.Active.Single().Wau);
        Assert.Equal(1, r.Active.Single().Mau);
        Assert.Equal(1, r.Kpis.NewAccounts);
        Assert.Equal(0, r.Kpis.NewGuests);
        Assert.Equal(5, r.Kpis.Sessions);
        // Each session: 3 min + 20 s + 10 min.
        Assert.Equal(13 * 60 + 20, r.Kpis.AvgSessionSeconds, 0);
        Assert.Equal(1, r.Sessions.Single().Players);
    }

    [Fact]
    public void Bots_never_count_and_admins_only_when_asked()
    {
        _factory.Clock.Fixed = Lagos(2030, 2, 10, 9);
        var p = Account("Plain Player");
        var a = Account("Crew Member");
        S<PlayerRepository>().Update(a, x => x.Role = Roles.Admin);
        var bot = S<InMemoryStore>().Players.Values.First(x => x.IsBot);
        var players = S<PlayerRepository>();
        _factory.Clock.Advance(TimeSpan.FromDays(1));
        foreach (var x in new[] { p, a, bot })
        {
            players.Touch(x);
            S<PresenceService>().Connected(x.Id);
        }

        Flush();
        Assert.Equal(0, S<Db>().Read(ctx => ctx.ActivityDays.Count(x => x.PlayerId == bot.Id)));
        Assert.Equal(0, S<Db>().Read(ctx => ctx.Sessions.Count(x => x.PlayerId == bot.Id)));
        var (online, _) = S<AnalyticsWorker>().CountOnline();
        Assert.True(online >= 1);

        var r = Report(Lagos(2030, 2, 10), Lagos(2030, 2, 11));
        Assert.Equal(1, r.Kpis.ActiveUsers);
        Assert.Equal(new long[] { 1, 1 }, r.Active.Select(d => d.Dau));
        Assert.Equal(1, r.Kpis.NewAccounts);
        var withAdmins = Report(Lagos(2030, 2, 10), Lagos(2030, 2, 11), admins: true);
        Assert.Equal(2, withAdmins.Kpis.ActiveUsers);
        Assert.Equal(2, withAdmins.Kpis.NewAccounts);

        foreach (var x in new[] { p, a, bot })
        {
            S<PresenceService>().Disconnected(x.Id);
        }
    }

    [Fact]
    public void A_guest_who_signs_up_is_one_person_counted_once()
    {
        _factory.Clock.Fixed = Lagos(2030, 3, 10, 10);
        var accounts = S<AccountService>();
        var guest = accounts.CreateGuest(new GuestRequest(null, null));
        S<PlayerRepository>().Touch(guest);
        _factory.Clock.Advance(TimeSpan.FromHours(2));
        var u = TestAuth.UniqueUsername("up");
        var upgraded = accounts.Register(new RegisterRequest(Email: $"{u}@test.local", Password: AppFactory.Password, Username: u, DisplayName: "Was A Guest", AvatarId: null, AcceptTerms: true), guest.Id);
        Assert.Equal(guest.Id, upgraded.Id);
        S<PlayerRepository>().Touch(upgraded);
        _factory.Clock.Advance(TimeSpan.FromDays(1));
        S<PlayerRepository>().Touch(upgraded);
        Flush();

        var r = Report(Lagos(2030, 3, 10), Lagos(2030, 3, 11));
        Assert.Equal(1, r.Kpis.ActiveUsers);
        Assert.Equal(1, r.Kpis.NewGuests);
        Assert.Equal(0, r.Kpis.NewAccounts);
        Assert.Equal(1, r.Kpis.Conversions);
        Assert.Equal(1.0, r.Kpis.ConversionRate);
        Assert.Equal(new long[] { 1, 1 }, r.Active.Select(d => d.Dau));
        Assert.Equal(1, r.Active.Last().Wau);
        var cohort = r.Retention.Single();
        Assert.Equal(1, cohort.Size);
        Assert.Equal(1, cohort.D1);

        // The sweeper deleting a guest doesn't erase the history: a removed guest still counted on the days they played.
        _factory.Clock.Fixed = Lagos(2030, 3, 20, 10);
        var gone = accounts.CreateGuest(new GuestRequest(null, null));
        S<Db>().Tx(ctx => ctx.Players.Where(x => x.Id == gone.Id).ExecuteDelete());
        var later = Report(Lagos(2030, 3, 20), Lagos(2030, 3, 20));
        Assert.Equal(1, later.Kpis.NewGuests);
        Assert.Equal(1, later.Kpis.ActiveUsers);
    }

    [Fact]
    public void Days_follow_the_lagos_calendar_not_utc()
    {
        var calendar = S<GameCalendar>();
        Assert.Equal("Africa/Lagos", calendar.ZoneId);
        Assert.Equal(new DateTimeOffset(2030, 4, 10, 23, 0, 0, TimeSpan.Zero), calendar.StartOf(new DateOnly(2030, 4, 11)));

        // 23:30 UTC on the 10th is 00:30 on the 11th in Lagos.
        _factory.Clock.Fixed = new DateTimeOffset(2030, 4, 10, 23, 30, 0, TimeSpan.Zero);
        var p = Account("Night Owl");
        S<PlayerRepository>().Touch(p);
        // 22:59 UTC on the 11th is still the 11th in Lagos; 23:00 UTC is the 12th.
        _factory.Clock.Fixed = new DateTimeOffset(2030, 4, 11, 22, 59, 0, TimeSpan.Zero);
        S<PlayerRepository>().Touch(p);
        _factory.Clock.Fixed = new DateTimeOffset(2030, 4, 11, 23, 0, 0, TimeSpan.Zero);
        S<PlayerRepository>().Touch(p);
        Flush();

        var r = Report(Lagos(2030, 4, 10), Lagos(2030, 4, 12));
        Assert.Equal(new long[] { 0, 1, 1 }, r.Active.Select(d => d.Dau));
        Assert.Equal(new long[] { 0, 1, 0 }, r.Signups.Select(d => d.Accounts));
        Assert.Equal(1, r.Kpis.ActiveUsers);
    }

    [Fact]
    public void Wau_and_mau_equal_a_naive_distinct_count()
    {
        // 40 players with random activity over 75 days, written straight into the table, then the report against a brute-force count.
        var rng = new Random(42);
        var start = new DateOnly(2031, 1, 1);
        var rows = new HashSet<(string, DateOnly)>();
        var ids = Enumerable.Range(0, 40).Select(i => $"plr_naive{i:00}").ToList();
        foreach (var id in ids)
        {
            var rate = rng.NextDouble() * 0.5;
            for (var d = 0; d < 75; d++)
            {
                if (rng.NextDouble() < rate)
                {
                    rows.Add((id, start.AddDays(d)));
                }
            }
        }

        S<Db>().Tx(ctx =>
        {
            ctx.ActivityDays.AddRange(rows.Select(r => new PlayerActivityDay { PlayerId = r.Item1, Day = r.Item2, FirstSeenAt = DateTimeOffset.UtcNow }));
        });

        _factory.Clock.Fixed = Lagos(2031, 6, 1);
        var from = start.AddDays(35);
        var to = start.AddDays(74);
        var r = S<AnalyticsReportService>().Report(from, to, fresh: true);
        Assert.Equal(40, r.Active.Count);
        foreach (var day in r.Active)
        {
            long Distinct(int window) => rows.Where(x => x.Item2 > day.Day.AddDays(-window) && x.Item2 <= day.Day).Select(x => x.Item1).Distinct().LongCount();
            Assert.Equal(Distinct(1), day.Dau);
            Assert.Equal(Distinct(7), day.Wau);
            Assert.Equal(Distinct(30), day.Mau);
        }

        Assert.Equal(rows.Where(x => x.Item2 >= from && x.Item2 <= to).Select(x => x.Item1).Distinct().LongCount(), r.Kpis.ActiveUsers);
    }

    [Fact]
    public void Retention_counts_return_days_and_online_peaks_come_from_minute_samples()
    {
        _factory.Clock.Fixed = Lagos(2030, 5, 1, 10);
        var p = Account("Returner");
        var q = Account("One Day Wonder");
        foreach (var plus in new[] { 1, 7 })
        {
            _factory.Clock.Fixed = Lagos(2030, 5, 1 + plus, 10);
            S<PlayerRepository>().Touch(p);
        }

        Flush();
        _factory.Clock.Fixed = Lagos(2030, 7, 1);
        var r = Report(Lagos(2030, 5, 1), Lagos(2030, 5, 1));
        var cohort = r.Retention.Single();
        Assert.Equal((2L, 1L, 1L, 0L), (cohort.Size, cohort.D1!.Value, cohort.D7!.Value, cohort.D30!.Value));

        // Three people online at 10:00, two at 10:01 (one of them in a match is counted by the live view only).
        var tracker = S<ActivityTracker>();
        tracker.Sample(Lagos(2030, 5, 2, 10, 0), 3, 1);
        tracker.Sample(Lagos(2030, 5, 2, 10, 1), 2, 0);
        tracker.Sample(Lagos(2030, 5, 2, 10, 1).AddSeconds(30), 9, 9); // same minute: ignored
        var online = Report(Lagos(2030, 5, 2), Lagos(2030, 5, 2));
        Assert.Equal(3, online.Kpis.PeakOnline);
        Assert.Equal(new OnlineDay(new DateOnly(2030, 5, 2), 3, 1, 2), online.Online.Single());
        _ = q;
    }

    [Fact]
    public async Task Report_endpoint_is_admin_only_and_returns_the_range()
    {
        _factory.Clock.Fixed = null;
        var (player, _) = await _factory.PlayerAsync("Curious");
        Assert.Equal(System.Net.HttpStatusCode.Forbidden, (await player.GetAsync("/api/v1/admin/analytics/report")).StatusCode);
        var admin = await _factory.AdminAsync();
        var res = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/analytics/report?from=2030-01-01&to=2030-01-31");
        Assert.Equal("Africa/Lagos", res.GetProperty("timeZone").GetString());
        Assert.Equal(31, res.GetProperty("active").GetArrayLength());
        Assert.Equal(16, res.GetProperty("storyFunnel").GetArrayLength());
        Assert.Equal("INVALID_DATE", await TestAuth.CodeOf(await admin.GetAsync("/api/v1/admin/analytics/report?from=yesterday")));
    }
}
