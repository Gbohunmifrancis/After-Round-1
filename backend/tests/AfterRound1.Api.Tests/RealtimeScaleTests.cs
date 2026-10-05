using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

public sealed class RealtimeFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        // The tests flush presence themselves (PresenceBroadcaster.FlushAsync), so the background round never interferes.
        ["Presence:BroadcastIntervalMs"] = "600000",
        ["Leaderboard:PushIntervalMs"] = "0",
        ["Health:Stats"] = "true",
    };
}

/// <summary>
/// The 10k-player broadcasts: presence, leaderboards and the clan board go only to the lobby connections watching their topic, coalesced
/// and only when changed; the directory snapshot, the match index and eviction, last-seen batching and the health stats.
/// </summary>
public class RealtimeScaleTests : IClassFixture<RealtimeFactory>
{
    private readonly RealtimeFactory _factory;

    public RealtimeScaleTests(RealtimeFactory factory)
    {
        _factory = factory;
    }

    /// <summary>A lobby connection that records every LobbyEvent it receives.</summary>
    private sealed class Lobby : IAsyncDisposable
    {
        public HubConnection Connection { get; private init; } = null!;
        public ConcurrentQueue<(string Type, JsonElement Payload)> Events { get; } = new();

        public static async Task<Lobby> ConnectAsync(RealtimeFactory factory, HttpClient client)
        {
            var token = client.DefaultRequestHeaders.Authorization!.Parameter!;
            var lobby = new Lobby
            {
                Connection = new HubConnectionBuilder()
                    .WithUrl(new Uri(factory.Server.BaseAddress, "/hubs/lobby"), o =>
                    {
                        o.HttpMessageHandlerFactory = _ => factory.Server.CreateHandler();
                        o.AccessTokenProvider = () => Task.FromResult<string?>(token);
                    })
                    .Build(),
            };
            lobby.Connection.On<JsonElement>("LobbyEvent", e => lobby.Events.Enqueue((e.GetProperty("type").GetString()!, e.GetProperty("payload").Clone())));
            await lobby.Connection.StartAsync();
            return lobby;
        }

        public IEnumerable<JsonElement> Of(string type) => Events.Where(e => e.Type == type).Select(e => e.Payload);

        public async Task<JsonElement> WaitFor(string type, Func<JsonElement, bool> match, TimeSpan? timeout = null)
        {
            var until = DateTime.UtcNow + (timeout ?? TimeSpan.FromSeconds(10));
            while (DateTime.UtcNow < until)
            {
                if (Of(type).FirstOrDefault(match) is { ValueKind: not JsonValueKind.Undefined } found)
                {
                    return found;
                }

                await Task.Delay(50);
            }

            throw new TimeoutException($"No {type} event matched within the timeout.");
        }

        public ValueTask DisposeAsync() => Connection.DisposeAsync();
    }

    private static bool Lists(JsonElement batch, string playerId) =>
        batch.GetProperty("players").EnumerateArray().Any(p => p.GetProperty("playerId").GetString() == playerId);

    [Fact]
    public async Task Presence_changes_go_only_to_watchers_as_coalesced_batches()
    {
        var broadcaster = _factory.Services.GetRequiredService<PresenceBroadcaster>();
        var (watcherClient, _) = await _factory.PlayerAsync("Watcher");
        var (bystanderClient, _) = await _factory.PlayerAsync("Bystander");
        await using var watcher = await Lobby.ConnectAsync(_factory, watcherClient);
        await using var bystander = await Lobby.ConnectAsync(_factory, bystanderClient);
        await watcher.Connection.InvokeAsync("Watch", "presence");
        await bystander.Connection.InvokeAsync("Heartbeat"); // runs after OnConnectedAsync
        await broadcaster.FlushAsync();
        await Task.Delay(200);
        watcher.Events.Clear();

        // Three players arrive: one flush sends them all in one batch, with the online count.
        var arrivals = new List<(HttpClient Client, string Id)>();
        var lobbies = new List<Lobby>();
        for (var i = 0; i < 3; i++)
        {
            arrivals.Add(await _factory.PlayerAsync($"Arrival {i}"));
            var lobby = await Lobby.ConnectAsync(_factory, arrivals[^1].Client);
            await lobby.Connection.InvokeAsync("Heartbeat"); // runs after OnConnectedAsync
            lobbies.Add(lobby);
        }

        await broadcaster.FlushAsync();
        var batch = await watcher.WaitFor("PresenceBatch", _ => true);
        Assert.Single(watcher.Of("PresenceBatch"));
        Assert.All(arrivals, a => Assert.True(Lists(batch, a.Id)));
        Assert.All(batch.GetProperty("players").EnumerateArray().Where(p => arrivals.Any(a => a.Id == p.GetProperty("playerId").GetString())),
            p => Assert.Equal("Online", p.GetProperty("status").GetString()));
        Assert.True(batch.GetProperty("online").GetInt32() >= 5);

        // Nothing changed: nothing is sent. Someone not looking at "who's around" never gets any of it.
        await broadcaster.FlushAsync();
        await Task.Delay(300);
        Assert.Single(watcher.Of("PresenceBatch"));
        Assert.Empty(bystander.Of("PresenceBatch"));

        // After unwatching, no more batches for the old watcher; the new watcher sees the departure.
        await watcher.Connection.InvokeAsync("Unwatch", "presence");
        await bystander.Connection.InvokeAsync("Watch", "presence");
        await lobbies[0].DisposeAsync();
        var until = DateTime.UtcNow.AddSeconds(10);
        while (DateTime.UtcNow < until && !bystander.Of("PresenceBatch").Any(b => Lists(b, arrivals[0].Id)))
        {
            await broadcaster.FlushAsync();
            await Task.Delay(100);
        }

        Assert.Contains(bystander.Of("PresenceBatch"), b => Lists(b, arrivals[0].Id));
        Assert.Single(watcher.Of("PresenceBatch"));
        foreach (var l in lobbies.Skip(1))
        {
            await l.DisposeAsync();
        }
    }

    [Fact]
    public async Task Leaderboard_pushes_go_only_to_watchers_of_that_scope_and_only_when_changed()
    {
        var (weeklyClient, weeklyId) = await _factory.PlayerAsync("Weekly Fan");
        var (seasonClient, _) = await _factory.PlayerAsync("Season Fan");
        var (idleClient, _) = await _factory.PlayerAsync("Not Looking");
        await using var weekly = await Lobby.ConnectAsync(_factory, weeklyClient);
        await using var season = await Lobby.ConnectAsync(_factory, seasonClient);
        await using var idle = await Lobby.ConnectAsync(_factory, idleClient);
        await weekly.Connection.InvokeAsync("Watch", "leaderboard:weekly");
        await season.Connection.InvokeAsync("Watch", "leaderboard:season");

        _factory.Services.GetRequiredService<EconomyService>().Post(weeklyId, Currency.RoundPoints, 4321, "reward_round_hit", "match", "test", "rt:lb:1");
        var publisher = _factory.Services.GetRequiredService<LeaderboardPublisher>();
        await publisher.MatchEndedAsync();
        var board = await weekly.WaitFor("LeaderboardUpdated", b => b.GetProperty("scope").GetString() == "weekly");
        Assert.Contains(board.GetProperty("rows").EnumerateArray(), r => r.GetProperty("playerId").GetString() == weeklyId && r.GetProperty("roundPoints").GetInt64() == 4321);
        await season.WaitFor("LeaderboardUpdated", b => b.GetProperty("scope").GetString() == "season");
        Assert.All(weekly.Of("LeaderboardUpdated"), b => Assert.Equal("weekly", b.GetProperty("scope").GetString()));
        Assert.All(season.Of("LeaderboardUpdated"), b => Assert.Equal("season", b.GetProperty("scope").GetString()));
        Assert.Empty(idle.Of("LeaderboardUpdated"));

        // Nothing changed: nothing is sent again.
        var before = weekly.Of("LeaderboardUpdated").Count();
        await publisher.MatchEndedAsync();
        await Task.Delay(400);
        Assert.Equal(before, weekly.Of("LeaderboardUpdated").Count());

        // A change is sent.
        _factory.Services.GetRequiredService<EconomyService>().Post(weeklyId, Currency.RoundPoints, 1, "reward_round_hit", "match", "test", "rt:lb:2");
        await publisher.MatchEndedAsync();
        await weekly.WaitFor("LeaderboardUpdated", b => b.GetProperty("rows").EnumerateArray().Any(r => r.GetProperty("playerId").GetString() == weeklyId && r.GetProperty("roundPoints").GetInt64() == 4322));
        Assert.Empty(idle.Of("LeaderboardUpdated"));
    }

    [Fact]
    public async Task Clan_board_pushes_go_only_to_its_watchers()
    {
        var (watchClient, _) = await _factory.PlayerAsync("Clan Watcher");
        var (idleClient, _) = await _factory.PlayerAsync("Clan Idle");
        await using var watching = await Lobby.ConnectAsync(_factory, watchClient);
        await using var idle = await Lobby.ConnectAsync(_factory, idleClient);
        await watching.Connection.InvokeAsync("Watch", "clanboard");

        await _factory.Services.GetRequiredService<AfterRound1.Api.Story.StoryService>().PushClanBoardAsync();
        var board = await watching.WaitFor("ClanBoardUpdated", _ => true);
        Assert.Equal("weekly", board.GetProperty("period").GetString());
        Assert.Empty(idle.Of("ClanBoardUpdated"));
    }

    [Fact]
    public async Task Unknown_topics_are_refused()
    {
        var (client, _) = await _factory.PlayerAsync("Curious");
        await using var lobby = await Lobby.ConnectAsync(_factory, client);
        await Assert.ThrowsAsync<HubException>(() => lobby.Connection.InvokeAsync("Watch", "everyone"));
        await lobby.Connection.InvokeAsync("Watch", "presence");
        await lobby.Connection.InvokeAsync("Watch", "presence"); // idempotent
        await lobby.Connection.InvokeAsync("Unwatch", "presence");
        await lobby.Connection.InvokeAsync("Unwatch", "presence");
    }

    [Fact]
    public async Task Match_status_comes_from_the_player_index_and_finished_matches_are_evicted()
    {
        var (client, me) = await _factory.PlayerAsync("Indexed");
        var orchestrator = _factory.Services.GetRequiredService<MatchOrchestrator>();
        var presence = _factory.Services.GetRequiredService<PresenceService>();
        var env = await (await client.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 1, auction = false })).Content.ReadFromJsonAsync<JsonElement>();
        var matchId = env.GetProperty("match").GetProperty("matchId").GetString()!;

        Assert.Equal(matchId, orchestrator.ActiveMatchFor(me)?.MatchId);
        var dir = await client.GetFromJsonAsync<JsonElement>("/api/v1/players/directory?status=InMatch&take=100");
        Assert.DoesNotContain(dir.GetProperty("players").EnumerateArray(), p => p.GetProperty("playerId").GetString() == me); // the directory leaves the caller out
        var (other, _) = await _factory.PlayerAsync("Looker");
        dir = await other.GetFromJsonAsync<JsonElement>("/api/v1/players/directory?status=InMatch&take=100");
        Assert.Contains(dir.GetProperty("players").EnumerateArray(), p => p.GetProperty("playerId").GetString() == me && p.GetProperty("matchId").GetString() == matchId);

        (await client.PostAsync($"/api/v1/matches/{matchId}/leave", null)).EnsureSuccessStatusCode();
        Assert.Null(orchestrator.ActiveMatchFor(me));
        Assert.NotEqual(PresenceStatus.InMatch, presence.StatusOf(_factory.Services.GetRequiredService<PlayerService>().Require(me)).Status);

        // Still there for the result screen; gone once the retention has passed (the durable record stays).
        Assert.Equal(0, orchestrator.Evict(DateTimeOffset.UtcNow));
        Assert.NotNull(orchestrator.Find(matchId));
        Assert.True(orchestrator.Evict(DateTimeOffset.UtcNow.AddMinutes(11)) >= 1);
        Assert.Null(orchestrator.Find(matchId));
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync($"/api/v1/matches/{matchId}/record")).StatusCode);
    }

    [Fact]
    public async Task Directory_snapshot_is_reused_within_its_lifetime()
    {
        var options = Microsoft.Extensions.Options.Options.Create(new PresenceOptions { DirectoryCacheMs = 60_000 });
        var sp = _factory.Services;
        var presence = new PresenceService(sp.GetRequiredService<InMemoryStore>(), sp.GetRequiredService<ISystemClock>(), sp.GetRequiredService<MatchOrchestrator>(),
            sp.GetRequiredService<EconomyService>(), sp.GetRequiredService<PlayerRepository>(), options);
        var total = presence.Directory(null, "all", 0, 100, null).Total;
        var (_, newcomer) = await _factory.PlayerAsync("Newcomer");
        // Within the snapshot's lifetime the new player is not listed yet; the live service (no cache in tests) lists them at once.
        Assert.Equal(total, presence.Directory(null, "all", 0, 100, null).Total);
        Assert.Contains(sp.GetRequiredService<PresenceService>().Directory("Newcomer", "all", 0, 100, null).Players, p => p.PlayerId == newcomer);
    }

    [Fact]
    public async Task Last_seen_is_written_in_batches()
    {
        var (_, id) = await _factory.PlayerAsync("Seen Later");
        var repo = _factory.Services.GetRequiredService<PlayerRepository>();
        var player = _factory.Services.GetRequiredService<PlayerService>().Require(id);
        var old = DateTimeOffset.UtcNow.AddDays(-3);
        var db = _factory.Services.GetRequiredService<Db>();
        db.Tx(ctx => ctx.Players.Where(p => p.Id == id).ExecuteUpdate(s => s.SetProperty(p => p.LastSeenAt, old)));

        repo.Touch(player);
        repo.FlushLastSeen();
        var stored = db.Read(ctx => ctx.Players.AsNoTracking().Where(p => p.Id == id).Select(p => p.LastSeenAt).First());
        Assert.True(stored > DateTimeOffset.UtcNow.AddMinutes(-1));
    }

    [Fact]
    public async Task Health_reports_load_stats_when_enabled()
    {
        var anon = _factory.CreateClient();
        var plain = await anon.GetFromJsonAsync<JsonElement>("/health");
        Assert.Equal("ok", plain.GetProperty("status").GetString());
        Assert.False(plain.TryGetProperty("stats", out _));
        var stats = (await anon.GetFromJsonAsync<JsonElement>("/health?stats=true")).GetProperty("stats");
        Assert.True(stats.GetProperty("threadPoolMin").GetInt32() >= 256);
        Assert.True(stats.TryGetProperty("hubConnections", out _));
        Assert.True(stats.TryGetProperty("tickMs", out _));
    }

    [Theory]
    [InlineData("203.0.113.7", "203.0.113.7")]
    [InlineData("::ffff:203.0.113.7", "203.0.113.7")]
    [InlineData("2001:db8:aa:bb:1:2:3:4", "2001:db8:aa:bb::/64")]
    [InlineData("2001:db8:aa:bb:ffff:ffff:ffff:ffff", "2001:db8:aa:bb::/64")]
    public void Rate_limit_partitions_group_ipv6_by_64(string address, string key) =>
        Assert.Equal(key, AuthRateLimits.ClientKey(IPAddress.Parse(address)));
}

public sealed class TightIpLimitFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?> { ["Auth:PermitPerMinute"] = "3" };
}

public sealed class TightAccountLimitFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?> { ["Auth:LoginPermitPerMinutePerAccount"] = "3" };
}

/// <summary>Auth limits: per client address (configurable, generous by default for CGNAT) and per account for sign-in.</summary>
public class AuthRateLimitTests
{
    [Fact]
    public void Defaults_suit_carrier_grade_nat()
    {
        var o = new AuthOptions();
        Assert.Equal(120, o.PermitPerMinute);
        Assert.Equal(10, o.LoginPermitPerMinutePerAccount);
    }

    [Fact]
    public async Task The_per_address_limit_applies_to_guest_creation()
    {
        await using var factory = new TightIpLimitFactory();
        var client = factory.CreateClient();
        for (var i = 0; i < 3; i++)
        {
            (await client.PostAsJsonAsync("/api/v1/auth/guest", new { })).EnsureSuccessStatusCode();
        }

        var limited = await client.PostAsJsonAsync("/api/v1/auth/guest", new { });
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.Equal("TOO_MANY_ATTEMPTS", await TestAuth.CodeOf(limited));
    }

    [Fact]
    public async Task Sign_in_is_limited_per_account_from_any_address()
    {
        await using var factory = new TightAccountLimitFactory();
        var (_, session) = await factory.RegisterAsync("Target", email: "target@test.local");
        var (_, _) = await factory.RegisterAsync("Bystander", email: "bystander@test.local");
        var client = factory.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/v1/auth/login", new { email = "target@test.local", password = AppFactory.Password })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync("/api/v1/auth/login", new { email = "target@test.local", password = "wrong-password" })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync("/api/v1/auth/login", new { email = "TARGET@test.local", password = "wrong-password" })).StatusCode);

        // Fourth attempt on this account within the minute, right password or not.
        var limited = await client.PostAsJsonAsync("/api/v1/auth/login", new { email = "target@test.local", password = AppFactory.Password });
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.Equal(AuthRateLimits.TooManyCode, await TestAuth.CodeOf(limited));

        // Other accounts are unaffected.
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/v1/auth/login", new { email = "bystander@test.local", password = AppFactory.Password })).StatusCode);
        Assert.True(session.GetProperty("player").TryGetProperty("id", out _));
    }
}
