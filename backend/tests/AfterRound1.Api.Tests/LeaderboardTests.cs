using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Game;
using AfterRound1.Api.Leaderboards;
using AfterRound1.Api.Persistence;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

public sealed class LeaderboardFactory : AppFactory
{
}

/// <summary>Leaderboards are Redis sorted sets fed by Round Point credits, rebuilt from the Postgres ledger when missing.</summary>
public class LeaderboardTests : IClassFixture<LeaderboardFactory>
{
    private readonly LeaderboardFactory _factory;

    public LeaderboardTests(LeaderboardFactory factory)
    {
        _factory = factory;
    }

    private void Earn(string playerId, long points, string key) =>
        _factory.Services.GetRequiredService<EconomyService>().Post(playerId, Currency.RoundPoints, points, "reward_round_hit", "match", "test", key);

    private static IReadOnlyList<(string Id, long Points, int Rank)> Rows(JsonElement view) =>
        view.GetProperty("rows").EnumerateArray().Select(r => (r.GetProperty("playerId").GetString()!, r.GetProperty("roundPoints").GetInt64(), r.GetProperty("rank").GetInt32())).ToList();

    [Fact]
    public async Task Boards_rank_people_and_bots_from_redis_and_report_the_callers_rank()
    {
        var (top, topId) = await _factory.PlayerAsync("Top Dog");
        var (mid, midId) = await _factory.PlayerAsync("Middle");
        var (none, _) = await _factory.PlayerAsync("No Points");
        const string bot = "bot_char-tunde-rockz";
        Earn(topId, 900, "lb1:top");
        Earn(bot, 700, "lb1:bot");
        Earn(midId, 400, "lb1:mid");
        Earn(midId, 100, "lb1:mid2");
        Earn(midId, 100, "lb1:mid2"); // duplicate key: counted once

        foreach (var scope in new[] { "weekly", "season", "all-time" })
        {
            var view = await mid.GetFromJsonAsync<JsonElement>($"/api/v1/leaderboards?scope={scope}");
            var rows = Rows(view);
            var i = rows.ToList().FindIndex(r => r.Id == topId);
            Assert.True(i >= 0);
            Assert.Equal((topId, 900L), (rows[i].Id, rows[i].Points));
            Assert.Equal((bot, 700L), (rows[i + 1].Id, rows[i + 1].Points));
            Assert.Equal((midId, 500L), (rows[i + 2].Id, rows[i + 2].Points));
            Assert.True(view.GetProperty("rows")[i + 1].GetProperty("isBot").GetBoolean());
            Assert.Equal("Tunde Rockz", view.GetProperty("rows")[i + 1].GetProperty("displayName").GetString());
            var me = view.GetProperty("me");
            Assert.Equal(midId, me.GetProperty("playerId").GetString());
            Assert.Equal(rows[i + 2].Rank, me.GetProperty("rank").GetInt32());
            Assert.Equal(500, me.GetProperty("roundPoints").GetInt64());
        }

        Assert.Equal(JsonValueKind.Null, (await none.GetFromJsonAsync<JsonElement>("/api/v1/leaderboards?scope=weekly")).TryGetProperty("me", out var m) ? m.ValueKind : JsonValueKind.Null);
        var weeklyPeriod = (await top.GetFromJsonAsync<JsonElement>("/api/v1/leaderboards?scope=weekly")).GetProperty("period").GetString();
        Assert.Matches(@"^\d{4}-W\d{2}$", weeklyPeriod);

        // The scores really are in Redis, under the class's key prefix, with an expiry on the weekly set.
        var redis = TestServers.RedisDatabase(out var mux);
        using (mux)
        {
            var key = $"{_factory.RedisPrefix}lb:players:weekly:{weeklyPeriod}";
            Assert.Equal(900, redis.SortedSetScore(key, topId));
            Assert.Equal(500, redis.SortedSetScore(key, midId));
            Assert.NotNull(redis.KeyTimeToLive(key));
            Assert.Null(redis.KeyTimeToLive($"{_factory.RedisPrefix}lb:players:all-time:all"));
        }
    }

    [Fact]
    public async Task A_flushed_redis_is_rebuilt_from_the_postgres_ledger()
    {
        var (client, id) = await _factory.PlayerAsync("Rebuilt");
        Earn(id, 12345, "lb2:big");
        var before = await client.GetFromJsonAsync<JsonElement>("/api/v1/leaderboards?scope=all-time");
        Assert.Equal(12345, before.GetProperty("me").GetProperty("roundPoints").GetInt64());

        TestServers.DeleteRedisKeys(_factory.RedisPrefix);
        var redis = TestServers.RedisDatabase(out var mux);
        using (mux)
        {
            Assert.False(redis.KeyExists($"{_factory.RedisPrefix}lb:players:all-time:all"));
            var after = await client.GetFromJsonAsync<JsonElement>("/api/v1/leaderboards?scope=all-time");
            Assert.Equal(12345, after.GetProperty("me").GetProperty("roundPoints").GetInt64());
            Assert.Equal(1, after.GetProperty("me").GetProperty("rank").GetInt32());
            Assert.Equal(12345, redis.SortedSetScore($"{_factory.RedisPrefix}lb:players:all-time:all", id));

            // New credits keep flowing in after the rebuild (ZADD GT never lowers or double counts).
            Earn(id, 5, "lb2:small");
            var later = await client.GetFromJsonAsync<JsonElement>("/api/v1/leaderboards?scope=all-time");
            Assert.Equal(12350, later.GetProperty("me").GetProperty("roundPoints").GetInt64());
        }
    }

    [Fact]
    public async Task Live_leaderboard_push_carries_the_board()
    {
        var (client, id) = await _factory.PlayerAsync("Listener");
        Earn(id, 77, "lb3:pts");
        var token = client.DefaultRequestHeaders.Authorization!.Parameter!;
        var connection = new HubConnectionBuilder()
            .WithUrl(new Uri(_factory.Server.BaseAddress, "/hubs/lobby"), o =>
            {
                o.HttpMessageHandlerFactory = _ => _factory.Server.CreateHandler();
                o.AccessTokenProvider = () => Task.FromResult<string?>(token);
            })
            .Build();
        var pushed = new TaskCompletionSource<JsonElement>();
        connection.On<JsonElement>("LobbyEvent", e =>
        {
            if (e.GetProperty("type").GetString() == "LeaderboardUpdated" && e.GetProperty("payload").GetProperty("scope").GetString() == "all-time")
            {
                pushed.TrySetResult(e.GetProperty("payload"));
            }
        });
        await connection.StartAsync();
        // Pushes go only to connections watching that scope (the leaderboard page, on that tab).
        await connection.InvokeAsync("Watch", "leaderboard:all-time");
        await _factory.Services.GetRequiredService<LeaderboardPublisher>().MatchEndedAsync();
        var board = await pushed.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Contains(board.GetProperty("rows").EnumerateArray(), r => r.GetProperty("playerId").GetString() == id && r.GetProperty("roundPoints").GetInt64() == 77);
        await connection.DisposeAsync();
    }

    [Fact]
    public void Other_boards_use_the_same_helper()
    {
        var boards = _factory.Services.GetRequiredService<LeaderboardStore>();
        var db = _factory.Services.GetRequiredService<Db>();
        db.Tx(_ =>
        {
            boards.AddScore("clans", "clan-ogun", 40, DateTimeOffset.UtcNow);
            boards.AddScore("clans", "clan-sango", 90, DateTimeOffset.UtcNow);
        });
        db.Tx(_ => boards.AddScore("clans", "clan-ogun", 60, DateTimeOffset.UtcNow));

        var page = boards.Read("clans", "weekly", 10, "clan-ogun");
        Assert.Equal(new[] { ("clan-ogun", 100L), ("clan-sango", 90L) }, page.Top.Select(e => (e.Member, e.Score)));
        Assert.Equal(1, page.Member!.Rank);

        // Rolled-back scores never reach Redis or PostgreSQL.
        Assert.ThrowsAny<Exception>(() => db.Tx(_ =>
        {
            boards.AddScore("clans", "clan-sango", 1000, DateTimeOffset.UtcNow);
            throw new InvalidOperationException("rollback");
        }));
        Assert.Equal(90, boards.Read("clans", "all-time", 10, "clan-sango").Member!.Score);

        TestServers.DeleteRedisKeys(_factory.RedisPrefix + "lb:clans");
        Assert.Equal(100, boards.Read("clans", "season", 10, "clan-ogun").Member!.Score);
    }
}
