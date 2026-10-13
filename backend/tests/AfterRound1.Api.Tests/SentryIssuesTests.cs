using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using AfterRound1.Api.Infrastructure;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

/// <summary>Stands in for Sentry's API: the organisation's projects, and its open issues (Lagos Life ones when the query asks for them).</summary>
public sealed class FakeSentryApi : HttpMessageHandler
{
    public List<string> Requests { get; } = new();

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var url = request.RequestUri!.ToString();
        Requests.Add(url);
        if (request.Headers.Authorization?.Parameter != "test-read-token")
        {
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Unauthorized));
        }

        string body;
        if (url.Contains("/projects/"))
        {
            body = """[{"id":"11","slug":"ar1-api"},{"id":"12","slug":"ar1-web"},{"id":"13","slug":"ar1-app"}]""";
        }
        else if (Uri.UnescapeDataString(url).Contains("platform:lagoslife"))
        {
            body = """[{"id":"201","title":"TypeError: x is undefined","culprit":"/match","level":"error","count":"40","userCount":7,"firstSeen":"2020-01-01T00:00:00Z","lastSeen":"2030-01-01T00:00:00Z","permalink":"https://sentry.io/i/201","project":{"slug":"ar1-web"}}]""";
        }
        else
        {
            var recent = DateTimeOffset.UtcNow.AddMinutes(-30).ToString("O");
            body = $$$"""
                [{"id":"201","title":"TypeError: x is undefined","culprit":"/match","level":"error","count":"58","userCount":12,"firstSeen":"2020-01-01T00:00:00Z","lastSeen":"2030-01-01T00:00:00Z","permalink":"https://sentry.io/i/201","project":{"slug":"ar1-web"}},
                 {"id":"202","title":"NpgsqlException: Timeout","culprit":"EconomyService.Post","level":"error","count":"31","userCount":9,"firstSeen":"{{{recent}}}","lastSeen":"{{{recent}}}","permalink":"https://sentry.io/i/202","project":{"slug":"ar1-api"}}]
                """;
        }

        return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") });
    }
}

public sealed class SentryFactory : AppFactory
{
    public FakeSentryApi Sentry { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.UseSetting("SENTRY_API_TOKEN", "test-read-token");
        builder.UseSetting("SENTRY_ORG", "after-round-1");
        builder.UseSetting("SENTRY_PROJECT_API", "ar1-api");
        builder.UseSetting("SENTRY_PROJECT_WEB", "ar1-web");
        builder.UseSetting("SENTRY_PROJECT_APP", "ar1-app");
        builder.ConfigureTestServices(s => s.AddHttpClient("sentry").ConfigurePrimaryHttpMessageHandler(() => Sentry));
    }
}

/// <summary>An app with no Sentry settings.</summary>
public sealed class NoSentryFactory : AppFactory;

public class SentryIssuesTests : IClassFixture<SentryFactory>, IClassFixture<NoSentryFactory>
{
    private readonly SentryFactory _sentry;
    private readonly NoSentryFactory _plain;

    public SentryIssuesTests(SentryFactory sentry, NoSentryFactory plain)
    {
        _sentry = sentry;
        _plain = plain;
    }

    [Fact]
    public void The_scrambled_player_id_is_the_same_everywhere_and_says_nothing_about_the_player()
    {
        // The web (lib/telemetry.ts) and the app compute the same value: first 16 hex of SHA-256("ar1:" + playerId).
        Assert.Equal("25c0becdfc8c96c9", SentryPlayer.ScrambledId("plr_test123"));
        Assert.DoesNotContain("test123", SentryPlayer.ScrambledId("plr_test123"));
    }

    [Fact]
    public async Task Without_sentry_settings_the_page_lists_what_to_set()
    {
        var admin = await _plain.AdminAsync();
        var view = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/errors");
        Assert.False(view.GetProperty("configured").GetBoolean());
        var missing = view.GetProperty("missing").EnumerateArray().Select(x => x.GetString()).ToList();
        Assert.Contains("SENTRY_API_TOKEN", missing);
        Assert.Contains("SENTRY_ORG", missing);
    }

    [Fact]
    public async Task Open_problems_come_from_sentry_with_totals_new_ones_and_lagos_life()
    {
        var admin = await _sentry.AdminAsync();
        var view = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/errors?period=24h");
        Assert.True(view.GetProperty("configured").GetBoolean());
        var totals = view.GetProperty("totals");
        Assert.Equal(89, totals.GetProperty("events").GetInt64());
        Assert.Equal(21, totals.GetProperty("players").GetInt64());
        Assert.Equal(1, totals.GetProperty("newProblems").GetInt32());
        Assert.Equal(40, totals.GetProperty("lagosLifeEvents").GetInt64());
        var issues = view.GetProperty("issues").EnumerateArray().ToList();
        var web = issues.Single(i => i.GetProperty("id").GetString() == "201");
        Assert.Equal("web", web.GetProperty("source").GetString());
        Assert.True(web.GetProperty("lagosLife").GetBoolean());
        Assert.Equal("api", issues.Single(i => i.GetProperty("id").GetString() == "202").GetProperty("source").GetString());

        // Only the server: the issue search asks Sentry for that project alone.
        await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/errors?source=api&period=7d");
        Assert.Contains(_sentry.Sentry.Requests, u => u.Contains("project=11") && !u.Contains("project=12") && u.Contains("statsPeriod=7d"));

        // Players can't read it.
        var (player, _) = await _sentry.PlayerAsync("Curious");
        Assert.NotEqual(HttpStatusCode.OK, (await player.GetAsync("/api/v1/admin/errors")).StatusCode);
    }
}
