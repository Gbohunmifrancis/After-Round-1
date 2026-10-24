using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Payments;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace AfterRound1.Api.Tests;

/// <summary>A host on a given database / Redis prefix (several hosts can share one, like API instances or a restart).</summary>
public sealed class SharedDataFactory : AppFactory
{
    public SharedDataFactory(string? database = null, string? redisPrefix = null) : base(database, redisPrefix)
    {
    }

    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Game:FixedSeed"] = "1234",
        ["Game:LobbyCountdownSeconds"] = "0",
        ["Game:RevealSeconds"] = "0",
        ["Game:ReconnectGraceSeconds"] = "600",
        ["Game:DuelIntroMs"] = "150",
        ["Game:DuelResolveMs"] = "100",
        ["Game:DuelGapMs"] = "50",
    };
}

/// <summary>PostgreSQL is the system of record: data survives restarts and money writes are exactly-once even across API instances.</summary>
public class PersistenceTests
{
    private static async Task<JsonElement> Get(HttpClient c, string path) => await c.GetFromJsonAsync<JsonElement>(path);

    private static async Task<MatchEnvelope> PlayComputerMatch(HttpClient c, string me)
    {
        var start = await c.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 1, auction = false });
        start.EnsureSuccessStatusCode();
        var matchId = (await start.Content.ReadFromJsonAsync<MatchEnvelope>(TestAuth.Json))!.Match.MatchId;
        var deadline = DateTime.UtcNow.AddSeconds(90);
        while (DateTime.UtcNow < deadline)
        {
            var e = (await c.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", TestAuth.Json))!;
            var m = e.Match;
            if (m.Phase is "Completed" or "Abandoned")
            {
                return e;
            }

            var seat = m.Players.First(p => p.PlayerId == me);
            if (seat.Active && m.Phase == "TargetSelection" && !(e.Mine?.TargetLocked ?? true) && m.Snapshot is { } snap
                && snap.Targets.FirstOrDefault(x => x.Status == AfterRound1.Rules.TargetStatus.Reachable) is { } t)
            {
                await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/target", new { target = t.Target });
                await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/lock", new { });
            }
            else if (seat.Active && m.Phase == "FingerSelection" && !(e.Mine?.FingerLocked ?? true) && m.Snapshot is { } s2)
            {
                await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/finger", new { value = s2.PlayerFingers[me].LegalValues[0] });
                await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/lock", new { });
            }

            await Task.Delay(120);
        }

        throw new TimeoutException("Match did not finish");
    }

    private static async Task<string> DeliverWebhook(HttpClient anonymous, object body)
    {
        var json = JsonSerializer.Serialize(body);
        var ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString();
        using var msg = new HttpRequestMessage(HttpMethod.Post, "/api/v1/webhooks/bachs") { Content = new StringContent(json, Encoding.UTF8, "application/json") };
        msg.Headers.Add(BachsWebhookVerifier.HeaderV2, BachsWebhookVerifier.SignatureV2(ts, json, "test-secret"));
        var res = await anonymous.SendAsync(msg);
        res.EnsureSuccessStatusCode();
        return (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("outcome").GetString()!;
    }

    [Fact]
    public async Task Everything_durable_survives_an_api_restart()
    {
        var first = new SharedDataFactory { KeepData = true };
        string playerId, email, matchId, orderId, refresh;
        long coins, roundPoints;
        int ledgerCount;
        try
        {
            var username = TestAuth.UniqueUsername("sv");
            email = $"{username}@test.local";
            var (client, session) = await first.RegisterAsync("Survivor", username, email);
            playerId = session.GetProperty("player").GetProperty("id").GetString()!;
            var admin = await first.AdminAsync();

            // Coins: daily reward, admin grant; inventory: buy and equip a hand; premium username; a catalog edit; a flag change.
            (await client.PostAsync("/api/v1/rewards/daily/claim", null)).EnsureSuccessStatusCode();
            (await admin.PostAsJsonAsync($"/api/v1/admin/players/{playerId}/coins", new { amount = 9000, reason = "restart test" })).EnsureSuccessStatusCode();
            (await client.PostAsJsonAsync("/api/v1/shop/purchase", new { itemId = "hand-chalk-dust", idempotencyKey = "buy-chalk" })).EnsureSuccessStatusCode();
            (await client.PostAsJsonAsync("/api/v1/shop/equip", new { itemId = "hand-chalk-dust" })).EnsureSuccessStatusCode();
            (await client.PostAsJsonAsync("/api/v1/usernames/premium", new { username = "wahala" })).EnsureSuccessStatusCode();
            (await admin.PutAsJsonAsync("/api/v1/admin/catalog/char-kechi", new { category = "Character", name = "Kechi Reloaded" })).EnsureSuccessStatusCode();
            (await admin.PutAsJsonAsync("/api/v1/admin/game-flags", new { powersEnabled = false, reason = "restart test" })).EnsureSuccessStatusCode();

            // A paid order, fulfilled by a verified webhook.
            var order = await (await client.PostAsJsonAsync("/api/v1/orders", new { productId = "coins-500", idempotencyKey = "order-1" })).Content.ReadFromJsonAsync<JsonElement>();
            orderId = order.GetProperty("id").GetString()!;
            Assert.Equal("fulfilled", await DeliverWebhook(first.CreateClient(), new
            {
                id = "evt_restart_1", type = "collection.succeeded", created_at = DateTimeOffset.UtcNow,
                data = new { charge_id = "ch_restart", checkout_id = order.GetProperty("checkoutId").GetString(), reference = orderId, status = "SUCCEEDED", amount = "500.00", currency = "NGN" },
            }));

            // A finished match.
            var done = await PlayComputerMatch(client, playerId);
            matchId = done.Match.MatchId;

            var me = await Get(client, "/api/v1/me");
            coins = me.GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64();
            roundPoints = me.GetProperty("balance").GetProperty("roundPoints").GetInt64();
            Assert.True(roundPoints >= 10);
            ledgerCount = (await Get(client, "/api/v1/me/ledger")).GetArrayLength();
            refresh = session.GetProperty("refreshToken").GetString()!;
        }
        finally
        {
            await first.DisposeAsync();
        }

        // Also lose Redis: the leaderboard must come back from PostgreSQL.
        TestServers.DeleteRedisKeys(first.RedisPrefix);

        var second = new SharedDataFactory(first.DatabaseName, first.RedisPrefix);
        try
        {
            var session = await second.LoginAsync(email, AppFactory.Password);
            Assert.Equal(playerId, session.GetProperty("player").GetProperty("id").GetString());
            var client = second.CreateClient();
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", session.GetProperty("accessToken").GetString());

            var me = await Get(client, "/api/v1/me");
            Assert.Equal(coins, me.GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64());
            Assert.Equal(roundPoints, me.GetProperty("balance").GetProperty("roundPoints").GetInt64());
            Assert.Equal("wahala", me.GetProperty("player").GetProperty("username").GetString());
            Assert.Equal("hand-chalk-dust", me.GetProperty("player").GetProperty("equippedHandSkin").GetString());
            Assert.Equal(1, me.GetProperty("player").GetProperty("matchesPlayed").GetInt32());

            var ledger = await Get(client, "/api/v1/me/ledger");
            Assert.Equal(ledgerCount, ledger.GetArrayLength());
            foreach (var reason in new[] { "starter_grant", "daily_reward", "admin_adjustment", "shop_purchase", "premium_username", "coin_purchase" })
            {
                Assert.Contains(ledger.EnumerateArray(), e => e.GetProperty("reasonCode").GetString() == reason);
            }

            // The computer match paid out, won (match_win) or lost (match_place): which one is down to the bots' dice.
            Assert.Contains(ledger.EnumerateArray(), e => e.GetProperty("reasonCode").GetString()!.StartsWith("reward_cpu_match_"));

            var shop = await Get(client, "/api/v1/shop/catalog");
            Assert.Contains(shop.EnumerateArray(), i => i.GetProperty("id").GetString() == "hand-chalk-dust" && i.GetProperty("owned").GetBoolean() && i.GetProperty("equipped").GetBoolean());

            var orders = await Get(client, "/api/v1/orders");
            Assert.Contains(orders.EnumerateArray(), o => o.GetProperty("id").GetString() == orderId && o.GetProperty("status").GetString() == "Fulfilled");

            // The webhook is still deduplicated after the restart: redelivery never grants twice.
            Assert.StartsWith("duplicate", await DeliverWebhook(second.CreateClient(), new
            {
                id = "evt_restart_1", type = "collection.succeeded",
                data = new { charge_id = "ch_restart", reference = orderId, status = "SUCCEEDED", amount = "500.00", currency = "NGN" },
            }));
            Assert.Equal(coins, (await Get(client, "/api/v1/me")).GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64());

            var characters = await second.CreateClient().GetFromJsonAsync<JsonElement>("/api/v1/content/characters");
            Assert.Contains(characters.EnumerateArray(), ch => ch.GetProperty("id").GetString() == "char-kechi" && ch.GetProperty("name").GetString() == "Kechi Reloaded");
            var kechiBot = await Get(client, "/api/v1/players/bot_char-kechi");
            Assert.Equal("Kechi Reloaded", kechiBot.GetProperty("displayName").GetString());

            var wahala = await Get(client, "/api/v1/usernames/check?username=wahala");
            Assert.True(wahala.GetProperty("available").GetBoolean()); // it is the caller's own name
            var taken = await second.CreateClient().GetFromJsonAsync<JsonElement>("/api/v1/usernames/check?username=wahala");
            Assert.Equal("USERNAME_TAKEN", taken.GetProperty("code").GetString());

            var history = await Get(client, "/api/v1/me/matches");
            var record = history.EnumerateArray().Single(m => m.GetProperty("matchId").GetString() == matchId);
            Assert.True(record.GetProperty("roundPoints").GetInt64() >= 10);
            Assert.Contains(record.GetProperty("players").EnumerateArray(), p => p.GetProperty("isBot").GetBoolean());
            var stored = await Get(client, $"/api/v1/matches/{matchId}/record");
            Assert.Equal(64, stored.GetProperty("rounds")[0].GetProperty("resultHash").GetString()!.Length);

            var board = await Get(client, "/api/v1/leaderboards?scope=all-time");
            Assert.Equal(roundPoints, board.GetProperty("me").GetProperty("roundPoints").GetInt64());

            // The refresh token issued before the restart still works (it lives in PostgreSQL).
            Assert.Equal(HttpStatusCode.OK, (await second.CreateClient().PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = refresh })).StatusCode);

            var admin = await second.AdminAsync();
            Assert.False((await Get(admin, "/api/v1/admin/flags")).GetProperty("powersEnabled").GetBoolean());
            var audit = await Get(admin, "/api/v1/admin/audit");
            Assert.Contains(audit.EnumerateArray(), a => a.GetProperty("action").GetString() == "coins.adjust" && a.GetProperty("target").GetString() == playerId);
            var replay = await Get(admin, $"/api/v1/admin/matches/{matchId}/replay");
            Assert.Equal("history", replay.GetProperty("source").GetString());
        }
        finally
        {
            await second.DisposeAsync();
        }
    }

    [Fact]
    public async Task Duplicate_ledger_posts_write_one_row_even_from_two_api_instances()
    {
        var a = new SharedDataFactory { KeepData = false };
        var b = new SharedDataFactory(a.DatabaseName, a.RedisPrefix) { KeepData = true };
        try
        {
            var (_, playerId) = await a.PlayerAsync("Racer");
            _ = b.Services; // start the second instance on the same database
            var economies = new[] { a.Services.GetRequiredService<EconomyService>(), b.Services.GetRequiredService<EconomyService>() };

            // 40 concurrent posts of the same key, split across both instances.
            // Dedicated threads: these calls block on purpose (player lock, row lock), and must not starve the thread pool the sockets use.
            Task<T> Thread<T>(Func<T> f) => Task.Factory.StartNew(f, TaskCreationOptions.LongRunning);
            var posts = Enumerable.Range(0, 40).Select(i => Thread(() =>
                economies[i % 2].Post(playerId, Currency.GameCoins, 25, "test_bonus", "test", "race", "race:once", "test"))).ToArray();
            var entries = await Task.WhenAll(posts);
            Assert.Single(entries.Select(e => e.Id).Distinct());

            var db = a.Services.GetRequiredService<Db>();
            Assert.Equal(1, db.Read(ctx => ctx.Ledger.Count(e => e.IdempotencyKey == "race:once")));
            Assert.Equal(300 + 25, db.Read(ctx => ctx.Balances.Single(x => x.PlayerId == playerId).GameCoinsAvailable));

            // Distinct keys all apply: the balance row lock serialises them, nothing is lost.
            var many = Enumerable.Range(0, 30).Select(i => Thread(() =>
                economies[i % 2].Post(playerId, Currency.GameCoins, 1, "test_bonus", "test", "race", $"race:{i}", "test"))).ToArray();
            await Task.WhenAll(many);
            Assert.Equal(300 + 25 + 30, db.Read(ctx => ctx.Balances.Single(x => x.PlayerId == playerId).GameCoinsAvailable));

            // The database itself refuses a second row with the same key, whatever the code does.
            var ex = Assert.ThrowsAny<Exception>(() => db.Tx(ctx => ctx.Database.ExecuteSql(
                $"INSERT INTO ledger_entries (id, player_id, currency, amount, direction, reason_code, reference_type, reference_id, idempotency_key, balance_before, balance_after, held_after, actor, economy_version, timestamp) VALUES ('led_dup', {playerId}, 'GameCoins', 1, 'Credit', 'x', 'x', 'x', 'race:once', 0, 1, 0, 'x', 'x', now())")));
            Assert.True(Db.IsUniqueViolation(ex, "ix_ledger_entries_idempotency_key"));

            // ...and a negative balance.
            var neg = Assert.ThrowsAny<Exception>(() => db.Tx(ctx => ctx.Database.ExecuteSql($"UPDATE balances SET game_coins_available = -1 WHERE player_id = {playerId}")));
            Assert.Contains("ck_balances_non_negative", (neg.InnerException ?? neg).Message + neg.Message);
        }
        finally
        {
            await b.DisposeAsync();
            await a.DisposeAsync();
        }
    }

    [Fact]
    public async Task A_webhook_delivered_to_two_instances_at_once_fulfils_once()
    {
        var a = new SharedDataFactory();
        var b = new SharedDataFactory(a.DatabaseName, a.RedisPrefix) { KeepData = true };
        try
        {
            var (client, playerId) = await a.PlayerAsync("Double Delivery");
            _ = b.Services;
            var order = await (await client.PostAsJsonAsync("/api/v1/orders", new { productId = "coins-1200", idempotencyKey = "twice" })).Content.ReadFromJsonAsync<JsonElement>();
            var orderId = order.GetProperty("id").GetString()!;
            var body = new
            {
                id = "evt_twice", type = "collection.succeeded",
                data = new { charge_id = "ch_twice", checkout_id = order.GetProperty("checkoutId").GetString(), reference = orderId, status = "SUCCEEDED", amount = "1000.00", currency = "NGN" },
            };

            var outcomes = await Task.WhenAll(Enumerable.Range(0, 8).Select(i => DeliverWebhook((i % 2 == 0 ? a : b).CreateClient(), body)));
            Assert.Single(outcomes, o => o == "fulfilled");
            Assert.All(outcomes.Where(o => o != "fulfilled"), o => Assert.StartsWith("duplicate", o));

            var db = a.Services.GetRequiredService<Db>();
            Assert.Equal(1, db.Read(ctx => ctx.Ledger.Count(e => e.IdempotencyKey == $"fulfil:{orderId}")));
            Assert.Equal(300 + 1500, db.Read(ctx => ctx.Balances.Single(x => x.PlayerId == playerId).GameCoinsAvailable));
            Assert.Equal(8, db.Read(ctx => ctx.ProcessedWebhooks.Single(w => w.EventId == "evt_twice").Deliveries));
            Assert.Equal(OrderStatus.Fulfilled, db.Read(ctx => ctx.Orders.Single(o => o.Id == orderId).Status));
        }
        finally
        {
            await b.DisposeAsync();
            await a.DisposeAsync();
        }
    }

    [Fact]
    public async Task A_failed_transaction_leaves_database_and_cache_untouched()
    {
        await using var app = new SharedDataFactory();
        var (client, playerId) = await app.PlayerAsync("Atomic");
        var economy = app.Services.GetRequiredService<EconomyService>();
        var db = app.Services.GetRequiredService<Db>();
        var shop = app.Services.GetRequiredService<ShopService>();

        // Credit, inventory grant, then a failure: all of it rolls back, in PostgreSQL and in the in-memory caches.
        Assert.Throws<InvalidOperationException>(() => db.Tx(_ =>
        {
            economy.Post(playerId, Currency.GameCoins, 1000, "test_bonus", "test", "t", "atomic:1", "test");
            shop.AddToInventory(new InventoryItem(playerId, "hand-akwete", DateTimeOffset.UtcNow, "test"));
            Assert.Equal(1300, economy.GetBalance(playerId).GameCoinsAvailable);
            throw new InvalidOperationException("boom");
        }));

        Assert.Equal(300, economy.GetBalance(playerId).GameCoinsAvailable);
        Assert.Equal(300, db.Read(ctx => ctx.Balances.Single(b => b.PlayerId == playerId).GameCoinsAvailable));
        Assert.Null(economy.FindByIdempotencyKey("atomic:1"));
        var catalog = await client.GetFromJsonAsync<JsonElement>("/api/v1/shop/catalog");
        Assert.Contains(catalog.EnumerateArray(), i => i.GetProperty("id").GetString() == "hand-akwete" && !i.GetProperty("owned").GetBoolean());

        // Insufficient funds never touch anything either.
        var tooMuch = await client.PostAsJsonAsync("/api/v1/shop/purchase", new { itemId = "hand-gold-palm", idempotencyKey = "too-much" });
        Assert.Equal(HttpStatusCode.PaymentRequired, tooMuch.StatusCode);
        Assert.Null(economy.FindByIdempotencyKey("too-much"));
    }

    [Fact]
    public void Database_urls_are_accepted()
    {
        var cs = new NpgsqlConnectionStringBuilder(AfterRound1.Api.Infrastructure.ConnectionSettings.NormalizePostgres("postgres://u%40x:p%3Ass@db.example:6543/game?sslmode=require"));
        Assert.Equal("db.example", cs.Host);
        Assert.Equal(6543, cs.Port);
        Assert.Equal("game", cs.Database);
        Assert.Equal("u@x", cs.Username);
        Assert.Equal("p:ss", cs.Password);
        Assert.Equal(SslMode.Require, cs.SslMode);
        Assert.Equal("Host=h;Database=d", AfterRound1.Api.Infrastructure.ConnectionSettings.NormalizePostgres("Host=h;Database=d"));

        var redis = StackExchange.Redis.ConfigurationOptions.Parse(AfterRound1.Api.Infrastructure.ConnectionSettings.NormalizeRedis("rediss://:secret@cache.example:6380/2"));
        Assert.True(redis.Ssl);
        Assert.Equal("secret", redis.Password);
        Assert.Equal(2, redis.DefaultDatabase);
        Assert.Contains(redis.EndPoints, e => e.ToString()!.Contains("6380"));
    }
}
