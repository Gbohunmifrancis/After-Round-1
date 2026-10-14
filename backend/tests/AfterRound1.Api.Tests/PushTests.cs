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
        Assert.Contains(_factory.Expo.Sent, s => s.Contains("Pusher challenged you!") && s.Contains("\"channelId\":\"invites\"") && s.Contains("\"priority\":\"high\""));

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
    public async Task Signing_an_account_out_everywhere_forgets_its_phones()
    {
        var (player, playerId) = await _factory.PlayerAsync("Reset Everywhere");
        var token = Token();
        (await player.PostAsJsonAsync("/api/v1/me/push-devices", new { token })).EnsureSuccessStatusCode();
        var db = _factory.Services.GetRequiredService<AfterRound1.Api.Persistence.Db>();
        Assert.Equal(1, db.Read(ctx => ctx.PushDevices.Count(d => d.Token == token)));

        _factory.Services.GetRequiredService<AfterRound1.Api.Auth.TokenService>().RevokeAllFor(playerId, "test");

        Assert.Equal(0, db.Read(ctx => ctx.PushDevices.Count(d => d.Token == token)));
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

    [Fact]
    public async Task Admins_can_send_to_a_chosen_list_of_players()
    {
        var (a, aId) = await _factory.PlayerAsync("Chosen One");
        var (b, bId) = await _factory.PlayerAsync("Chosen Two");
        var (_, leftOutId) = await _factory.PlayerAsync("Left Out");
        var aToken = Token();
        var bToken = Token();
        (await a.PostAsJsonAsync("/api/v1/me/push-devices", new { token = aToken })).EnsureSuccessStatusCode();
        (await b.PostAsJsonAsync("/api/v1/me/push-devices", new { token = bToken })).EnsureSuccessStatusCode();

        var admin = await _factory.AdminAsync();
        var reach = await (await admin.GetAsync($"/api/v1/admin/push/audience?playerIds={aId},{bId},{leftOutId}")).Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
        Assert.Equal(2, reach.GetProperty("audience").GetProperty("devices").GetInt32());

        var sent = await (await admin.PostAsJsonAsync("/api/v1/admin/push", new { title = "Tournament tonight", body = "You're on the list for the 8pm table.", link = "/play", playerIds = new[] { aId, bId } }))
            .Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
        Assert.Equal(2, sent.GetProperty("players").GetInt32());
        Assert.True(await SentContaining(aToken));
        Assert.True(await SentContaining(bToken));
        Assert.Contains(_factory.Expo.Sent, s => s.Contains("Tournament tonight") && s.Contains("\"channelId\":\"announcements\""));

        // Not a broadcast: a second chosen send straight away is fine, and an unknown player is refused.
        (await admin.PostAsJsonAsync("/api/v1/admin/push", new { title = "Reminder", body = "Starting in 10 minutes.", link = "/play", playerIds = new[] { aId } })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.NotFound, (await admin.PostAsJsonAsync("/api/v1/admin/push", new { title = "x", body = "y", link = "/", playerIds = new[] { "plr_nobody" } })).StatusCode);
    }
}
