using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

/// <summary>Stands in for Expo's push service: records every request and answers "ok" for each message.</summary>
public sealed class FakeExpoPush : HttpMessageHandler
{
    public ConcurrentQueue<string> Sent { get; } = new();

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        Sent.Enqueue(await request.Content!.ReadAsStringAsync(ct));
        return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"data\":[{\"status\":\"ok\",\"id\":\"x\"}]}", Encoding.UTF8, "application/json") };
    }
}

public sealed class PushFactory : AppFactory
{
    public FakeExpoPush Expo { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(s => s.AddHttpClient("expo-push").ConfigurePrimaryHttpMessageHandler(() => Expo));
    }
}

public class PushTests : IClassFixture<PushFactory>
{
    private readonly PushFactory _factory;

    public PushTests(PushFactory factory) => _factory = factory;

    private static string Token() => $"ExponentPushToken[{Guid.NewGuid():N}]";

    private async Task<bool> SentContaining(string text)
    {
        for (var i = 0; i < 40; i++)
        {
            if (_factory.Expo.Sent.Any(s => s.Contains(text)))
            {
                return true;
            }

            await Task.Delay(50);
        }

        return false;
    }

    [Fact]
    public async Task A_challenge_to_an_away_player_is_pushed_once_per_quiet_period()
    {
        var (challenger, _) = await _factory.PlayerAsync("Pusher");
        var (target, targetId) = await _factory.PlayerAsync("Away Friend");
        var token = Token();
        Assert.Equal(HttpStatusCode.NoContent, (await target.PostAsJsonAsync("/api/v1/me/push-devices", new { token, platform = "android", challenges = true, friends = true })).StatusCode);

        (await challenger.PostAsJsonAsync("/api/v1/challenges", new { challengedPlayerId = targetId })).EnsureSuccessStatusCode();
        Assert.True(await SentContaining(token));
        Assert.Contains(_factory.Expo.Sent, s => s.Contains("Pusher challenged you!"));

        // A second challenge straight away is not pushed again.
        var before = _factory.Expo.Sent.Count(s => s.Contains(token));
        (await challenger.PostAsJsonAsync("/api/v1/challenges", new { challengedPlayerId = targetId })).EnsureSuccessStatusCode();
        await Task.Delay(300);
        Assert.Equal(before, _factory.Expo.Sent.Count(s => s.Contains(token)));
    }

    [Fact]
    public async Task Turning_challenge_pushes_off_or_signing_out_stops_them()
    {
        var (challenger, _) = await _factory.PlayerAsync("Quiet Pusher");
        var (target, targetId) = await _factory.PlayerAsync("Do Not Disturb");
        var token = Token();
        (await target.PostAsJsonAsync("/api/v1/me/push-devices", new { token, challenges = false, friends = true })).EnsureSuccessStatusCode();
        (await challenger.PostAsJsonAsync("/api/v1/challenges", new { challengedPlayerId = targetId })).EnsureSuccessStatusCode();
        Assert.False(await SentContaining(token));

        Assert.Equal("INVALID_PUSH_TOKEN", await TestAuth.CodeOf(await target.PostAsJsonAsync("/api/v1/me/push-devices", new { token = "not-a-token" })));
        Assert.Equal(HttpStatusCode.NoContent, (await target.DeleteAsync($"/api/v1/me/push-devices?token={Uri.EscapeDataString(token)}")).StatusCode);
    }

    [Fact]
    public async Task Admins_can_send_news_to_players_who_allow_it()
    {
        var (fan, fanId) = await _factory.PlayerAsync("News Fan");
        var (quiet, quietId) = await _factory.PlayerAsync("No News");
        var fanToken = Token();
        var quietToken = Token();
        (await fan.PostAsJsonAsync("/api/v1/me/push-devices", new { token = fanToken })).EnsureSuccessStatusCode();
        (await quiet.PostAsJsonAsync("/api/v1/me/push-devices", new { token = quietToken, announcements = false })).EnsureSuccessStatusCode();

        var admin = await _factory.AdminAsync();
        var one = await (await admin.PostAsJsonAsync("/api/v1/admin/push", new { title = "Double coins tonight", body = "Every win pays double until midnight.", link = "/play", playerId = fanId }))
            .Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
        Assert.Equal(1, one.GetProperty("devices").GetInt32());
        Assert.True(await SentContaining(fanToken));
        Assert.Contains(_factory.Expo.Sent, s => s.Contains("Double coins tonight") && s.Contains("\"news\""));

        // A player who turned news off is never in the audience.
        var none = await (await admin.GetAsync($"/api/v1/admin/push/audience?playerId={quietId}")).Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
        Assert.Equal(0, none.GetProperty("audience").GetProperty("devices").GetInt32());

        // Bad input and non-admins are refused.
        Assert.Equal("INVALID_PUSH", await TestAuth.CodeOf(await admin.PostAsJsonAsync("/api/v1/admin/push", new { title = "x", body = "y", link = "https://evil.example" })));
        Assert.NotEqual(HttpStatusCode.OK, (await fan.PostAsJsonAsync("/api/v1/admin/push", new { title = "x", body = "y", link = "/" })).StatusCode);
    }
}
