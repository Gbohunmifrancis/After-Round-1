using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace AfterRound1.Api.Tests;

/// <summary>Real (low) limits, unlike the other test hosts.</summary>
public sealed class LimitedFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["RateLimits:CreatePerMinute"] = "3",
    };
}

/// <summary>Security headers, what /health tells strangers, and the creation rate limit.</summary>
public class SecurityTests : IClassFixture<LimitedFactory>
{
    private readonly LimitedFactory _factory;

    public SecurityTests(LimitedFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Responses_carry_security_headers()
    {
        var res = await _factory.CreateClient().GetAsync("/health");
        Assert.Equal("nosniff", res.Headers.GetValues("X-Content-Type-Options").Single());
        Assert.Equal("DENY", res.Headers.GetValues("X-Frame-Options").Single());
        Assert.Equal("no-referrer", res.Headers.GetValues("Referrer-Policy").Single());
    }

    [Fact]
    public async Task Health_shows_payment_mode_and_flags_to_admins_only()
    {
        var anon = await _factory.CreateClient().GetFromJsonAsync<JsonElement>("/health");
        Assert.Equal("ok", anon.GetProperty("status").GetString());
        Assert.False(anon.TryGetProperty("bachs", out _));
        Assert.False(anon.TryGetProperty("flags", out _));

        var admin = await (await _factory.AdminAsync()).GetFromJsonAsync<JsonElement>("/health");
        Assert.True(admin.TryGetProperty("bachs", out _));
        Assert.True(admin.TryGetProperty("flags", out _));
    }

    [Fact]
    public async Task Creating_rooms_is_rate_limited_per_player()
    {
        var (c, _) = await _factory.PlayerAsync("Spammer");
        var codes = new List<HttpStatusCode>();
        for (var i = 0; i < 5; i++)
        {
            codes.Add((await c.PostAsJsonAsync("/api/v1/rooms", new { mode = "group", maxPlayers = 4 })).StatusCode);
        }

        Assert.Equal(3, codes.Count(s => s == HttpStatusCode.OK));
        Assert.Equal(2, codes.Count(s => s == HttpStatusCode.TooManyRequests));

        // Another player is not affected.
        var (other, _) = await _factory.PlayerAsync("Bystander");
        Assert.Equal(HttpStatusCode.OK, (await other.PostAsJsonAsync("/api/v1/rooms", new { mode = "group", maxPlayers = 4 })).StatusCode);
    }
}
