using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Api.Story;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

public sealed class GuestFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Game:FixedSeed"] = "1234",
        ["Game:LobbyCountdownSeconds"] = "0",
        ["Game:RevealSeconds"] = "0",
        ["Game:ReconnectGraceSeconds"] = "600",
        ["Game:DuelIntroMs"] = "150",
        ["Game:DuelResolveMs"] = "100",
        ["Game:DuelGapMs"] = "50",
        ["Story:MindDelayScale"] = "0.02",
        ["Auth:GuestRetentionDays"] = "30",
    };
}

/// <summary>Guest play: guest sessions, what guests can and can't do, signing up in place, leaderboards and the inactive-guest sweeper.</summary>
public class GuestTests : IClassFixture<GuestFactory>
{
    private static readonly JsonSerializerOptions Json = TestAuth.Json;
    private readonly GuestFactory _factory;

    public GuestTests(GuestFactory factory)
    {
        _factory = factory;
    }

    private T Service<T>() where T : notnull => _factory.Services.GetRequiredService<T>();

    private HttpClient Bearer(string token)
    {
        var c = _factory.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return c;
    }

    private async Task<(HttpClient Client, string PlayerId, JsonElement Session)> GuestAsync(object? body = null)
    {
        var res = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/guest", body ?? new { });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var session = await res.Content.ReadFromJsonAsync<JsonElement>();
        return (Bearer(session.GetProperty("accessToken").GetString()!), session.GetProperty("player").GetProperty("id").GetString()!, session);
    }

    private void Earn(string playerId, long points, string key) =>
        Service<EconomyService>().Post(playerId, Currency.RoundPoints, points, "reward_round_hit", "match", "test", key);

    private static string Unique(string prefix) => $"{prefix}_{Guid.NewGuid():N}"[..14];

    [Fact]
    public async Task Guest_session_has_a_generated_name_starter_coins_and_refreshes()
    {
        var (client, id, session) = await GuestAsync();
        var player = session.GetProperty("player");
        Assert.Matches(@"^Guest \d{4}$", player.GetProperty("displayName").GetString());
        Assert.True(player.GetProperty("isGuest").GetBoolean());
        Assert.False(player.TryGetProperty("username", out var u) && u.ValueKind == JsonValueKind.String);
        Assert.Equal("guest", session.GetProperty("account").GetProperty("role").GetString());
        Assert.True(session.GetProperty("account").GetProperty("isGuest").GetBoolean());
        Assert.False(session.GetProperty("account").TryGetProperty("email", out var e) && e.ValueKind == JsonValueKind.String);
        Assert.Equal(300, session.GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64());

        var jwt = new Microsoft.IdentityModel.JsonWebTokens.JsonWebToken(session.GetProperty("accessToken").GetString());
        Assert.Equal(id, jwt.Subject);
        Assert.Equal("guest", jwt.GetClaim("role").Value);

        var me = await client.GetFromJsonAsync<JsonElement>("/api/v1/me");
        Assert.Equal(id, me.GetProperty("player").GetProperty("id").GetString());

        // The session survives reloads: the refresh token rotates like an account's and stays on the same guest.
        var refreshed = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = session.GetProperty("refreshToken").GetString() });
        Assert.Equal(HttpStatusCode.OK, refreshed.StatusCode);
        var again = await refreshed.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(id, again.GetProperty("player").GetProperty("id").GetString());
        Assert.Equal("guest", again.GetProperty("account").GetProperty("role").GetString());
        Assert.NotEqual(session.GetProperty("refreshToken").GetString(), again.GetProperty("refreshToken").GetString());

        // A chosen name is kept (trimmed to 24).
        var (_, _, named) = await GuestAsync(new { displayName = "  Ada from the corner shop table  " });
        Assert.Equal("Ada from the corner shop", named.GetProperty("player").GetProperty("displayName").GetString());
    }

    [Fact]
    public async Task Guest_plays_a_computer_match_and_coins_move()
    {
        var (client, me, _) = await GuestAsync();
        var start = await client.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Oga", scoreTarget = 1, auction = false });
        start.EnsureSuccessStatusCode();
        var matchId = (await start.Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match.MatchId;

        var deadline = DateTime.UtcNow.AddSeconds(60);
        while (DateTime.UtcNow < deadline)
        {
            var e = (await client.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;
            var m = e.Match;
            if (m.Phase == "TargetSelection" && !e.Mine!.TargetLocked)
            {
                var target = m.Snapshot!.Targets.First(t => t.Status == Rules.TargetStatus.Reachable).Target;
                await client.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/target", new { target });
                await client.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/lock", new { });
            }
            else if (m.Phase == "FingerSelection" && !e.Mine!.FingerLocked)
            {
                await client.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/finger", new { value = m.Snapshot!.PlayerFingers[me].LegalValues.First() });
                await client.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/lock", new { });
            }
            else if (m.Phase is "Completed" or "Abandoned")
            {
                Assert.Equal("Completed", m.Phase);
                Assert.True(m.Result!.Rewards[me].RoundPoints >= 10);
                // Let a slap duel (if any) settle, then the guest's coins have moved with the match.
                await Task.Delay(1500);
                var ledger = await client.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger");
                Assert.Contains(ledger.EnumerateArray(), x => x.GetProperty("currency").GetString() == "GameCoins" && x.GetProperty("referenceType").GetString() is "match" or "slap_duel");
                var balance = await client.GetFromJsonAsync<JsonElement>($"/api/v1/players/{me}/balances");
                Assert.NotEqual(300, balance.GetProperty("gameCoinsAvailable").GetInt64());
                Assert.Equal(m.Result.Rewards[me].RoundPoints, balance.GetProperty("roundPoints").GetInt64());
                return;
            }

            await Task.Delay(100);
        }

        Assert.Fail("Match did not complete in time");
    }

    [Fact]
    public async Task Guests_can_play_story_claim_the_daily_chest_and_equip_but_need_an_account_to_spend()
    {
        var (client, _, _) = await GuestAsync();
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/api/v1/rewards/daily/claim", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/v1/story/clan", new { clanId = "clan-creek" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/v1/shop/equip", new { itemId = "hand-classic" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/v1/leaderboards?scope=weekly")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/v1/shop/catalog")).StatusCode);

        async Task Blocked(HttpResponseMessage res, string expectedPhrase)
        {
            Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
            var body = await res.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("ACCOUNT_REQUIRED", body.GetProperty("code").GetString());
            var message = body.TryGetProperty("detail", out var d) ? d.GetString() : body.GetProperty("message").GetString();
            Assert.StartsWith("Sign up", message);
            Assert.Contains(expectedPhrase, message);
        }

        var catalog = await client.GetFromJsonAsync<JsonElement>("/api/v1/shop/catalog");
        var item = catalog.EnumerateArray().First(i => i.GetProperty("category").GetString() is not ("CoinPack" or "Sound") && !i.GetProperty("owned").GetBoolean() && i.GetProperty("priceGameCoins").GetInt64() > 0);
        var pack = catalog.EnumerateArray().First(i => i.GetProperty("category").GetString() == "CoinPack");
        await Blocked(await client.PostAsJsonAsync("/api/v1/shop/purchase", new { itemId = item.GetProperty("id").GetString() }), "shop");
        await Blocked(await client.PostAsJsonAsync("/api/v1/orders", new { productId = pack.GetProperty("id").GetString() }), "coins");
        await Blocked(await client.PostAsJsonAsync("/api/v1/usernames/premium", new { username = "oga" }), "premium username");
        await Blocked(await client.PutAsJsonAsync("/api/v1/me/username", new { username = Unique("free") }), "username");
        // A guest probing the admin area is refused (and it counts against them): use a throwaway guest so this one keeps playing.
        var (prober, _, _) = await GuestAsync();
        var admin = await prober.GetAsync("/api/v1/admin/whoami");
        Assert.Equal(HttpStatusCode.Forbidden, admin.StatusCode);
        Assert.Equal("ADMIN_REQUIRED", await TestAuth.CodeOf(admin));

        // Auction bids spend coins: blocked with the same code (REST and hub share the orchestrator check).
        var env = await (await client.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 5, auction = true })).Content.ReadFromJsonAsync<MatchEnvelope>(Json);
        var matchId = env!.Match.MatchId;
        MatchEnvelope e;
        var deadline = DateTime.UtcNow.AddSeconds(10);
        do
        {
            await Task.Delay(100);
            e = (await client.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;
        } while (e.Match.Phase != "TargetSelection" && DateTime.UtcNow < deadline);

        var auction = e.Match.Auctions.First(a => a.Status == "Open");
        var bid = await client.PostAsJsonAsync($"/api/v1/auctions/{auction.AuctionId}/bids", new { amount = auction.MinNextBid });
        Assert.Equal(HttpStatusCode.Forbidden, bid.StatusCode);
        Assert.Equal("ACCOUNT_REQUIRED", (await bid.Content.ReadFromJsonAsync<ActionOutcome>(Json))!.Code);
        Assert.Equal(0, (await client.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("balance").GetProperty("gameCoinsHeld").GetInt64());
        await client.PostAsync($"/api/v1/matches/{matchId}/leave", null);

        // Nothing was charged.
        var ledger = await client.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger");
        Assert.DoesNotContain(ledger.EnumerateArray(), x => x.GetProperty("direction").GetString() is "Debit" or "Hold");

        // Admins can't hand a guest a role either: guests become players by signing up.
        var boss = await _factory.AdminAsync();
        var me = await client.GetFromJsonAsync<JsonElement>("/api/v1/me");
        var role = await boss.PostAsJsonAsync($"/api/v1/admin/players/{me.GetProperty("player").GetProperty("id").GetString()}/role", new { role = "player" });
        Assert.Equal("GUEST_ROLE", await TestAuth.CodeOf(role));
    }

    [Fact]
    public async Task Signing_up_from_a_guest_session_keeps_the_same_player_and_everything_it_earned()
    {
        var (guest, id, session) = await GuestAsync();
        Earn(id, 150, $"guest-up:{id}:rp");
        Service<ShopService>().AddToInventory(new InventoryItem(id, "hand-gold-palm", DateTimeOffset.UtcNow, "story"));
        await StoryPlay.ChooseClan(guest, "clan-kola");
        _factory.Record(id, StoryContentService.Levels[0].Id, true, StoryContentService.Levels[0].ScoreTarget, 0);
        var before = await guest.GetFromJsonAsync<JsonElement>("/api/v1/me");
        var ledgerBefore = (await guest.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger")).GetArrayLength();
        var clanBefore = (await guest.GetFromJsonAsync<ClanBoardView>("/api/v1/story/clans/board?period=all-time", Json))!.Rows.Single(r => r.ClanId == "clan-kola").Score;

        var username = Unique("upgr");
        var res = await guest.PostAsJsonAsync("/api/v1/auth/register", new { email = $"{username}@test.local", password = AppFactory.Password, username, acceptTerms = true });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var account = await res.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(id, account.GetProperty("player").GetProperty("id").GetString());
        Assert.Equal(username, account.GetProperty("player").GetProperty("username").GetString());
        Assert.Equal(username, account.GetProperty("player").GetProperty("displayName").GetString()); // the generated "Guest 1234" goes
        Assert.False(account.GetProperty("player").GetProperty("isGuest").GetBoolean());
        Assert.Equal("player", account.GetProperty("account").GetProperty("role").GetString());
        Assert.Equal("player", new Microsoft.IdentityModel.JsonWebTokens.JsonWebToken(account.GetProperty("accessToken").GetString()).GetClaim("role").Value);
        Assert.Equal(before.GetProperty("balance").GetRawText(), account.GetProperty("balance").GetRawText());

        var c = Bearer(account.GetProperty("accessToken").GetString()!);
        Assert.Equal(ledgerBefore, (await c.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger")).GetArrayLength());
        Assert.Contains((await c.GetFromJsonAsync<JsonElement>("/api/v1/shop/catalog")).EnumerateArray(), i => i.GetProperty("id").GetString() == "hand-gold-palm" && i.GetProperty("owned").GetBoolean());
        var story = await StoryPlay.View(c);
        Assert.Equal("clan-kola", story.Clan!.Id);
        Assert.True(Service<Db>().Read(ctx => ctx.StoryProgress.AsNoTracking().Any(p => p.PlayerId == id && p.FirstClearedAt != null)));

        // The guest session is signed out; the account signs in with its email and password.
        var oldRefresh = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = session.GetProperty("refreshToken").GetString() });
        Assert.Equal(HttpStatusCode.Unauthorized, oldRefresh.StatusCode);
        var login = await _factory.LoginAsync($"{username}@test.local", AppFactory.Password);
        Assert.Equal(id, login.GetProperty("player").GetProperty("id").GetString());

        // Now on the public board with the points earned as a guest, and their stars count for the clan.
        var board = await c.GetFromJsonAsync<JsonElement>("/api/v1/leaderboards?scope=weekly");
        Assert.Contains(board.GetProperty("rows").EnumerateArray(), r => r.GetProperty("playerId").GetString() == id && r.GetProperty("roundPoints").GetInt64() >= 150);
        var clanAfter = (await c.GetFromJsonAsync<ClanBoardView>("/api/v1/story/clans/board?period=all-time", Json))!.Rows.Single(r => r.ClanId == "clan-kola").Score;
        Assert.True(clanAfter > clanBefore);

        // Signing up twice from the same (now upgraded) player isn't possible, and the username/email are taken for others.
        var again = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/register", new { email = $"{username}@test.local", password = AppFactory.Password, username = Unique("other"), acceptTerms = true });
        Assert.Equal("EMAIL_TAKEN", await TestAuth.CodeOf(again));
    }

    [Fact]
    public async Task Upgrade_validates_like_sign_up_and_leaves_the_guest_intact_on_failure()
    {
        var (guest, id, _) = await GuestAsync();
        var (_, taken) = await _factory.RegisterAsync("Taken", Unique("taken"));
        var takenName = taken.GetProperty("player").GetProperty("username").GetString();
        var res = await guest.PostAsJsonAsync("/api/v1/auth/register", new { email = $"{Unique("x")}@test.local", password = AppFactory.Password, username = takenName, acceptTerms = true });
        Assert.Equal("USERNAME_TAKEN", await TestAuth.CodeOf(res));
        var noTerms = await guest.PostAsJsonAsync("/api/v1/auth/register", new { email = $"{Unique("x")}@test.local", password = AppFactory.Password, username = Unique("terms"), acceptTerms = false });
        Assert.Equal("TERMS_REQUIRED", await TestAuth.CodeOf(noTerms));
        var me = await guest.GetFromJsonAsync<JsonElement>("/api/v1/me");
        Assert.Equal("guest", me.GetProperty("account").GetProperty("role").GetString());
        Assert.Equal(id, me.GetProperty("player").GetProperty("id").GetString());

        // An expired or invalid guest token is refused (401), so the client refreshes instead of silently starting a new account.
        var stale = Bearer("not-a-token");
        var r = await stale.PostAsJsonAsync("/api/v1/auth/register", new { email = $"{Unique("y")}@test.local", password = AppFactory.Password, username = Unique("stale"), acceptTerms = true });
        Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);

        // Logging in to another account from a guest session just switches: the guest stays a guest.
        var login = await guest.PostAsJsonAsync("/api/v1/auth/login", new { email = taken.GetProperty("account").GetProperty("email").GetString(), password = AppFactory.Password });
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
        Assert.True(Service<InMemoryStore>().Players[id].IsGuest);
    }

    [Fact]
    public async Task Guests_are_not_on_the_public_boards_but_see_where_they_would_rank()
    {
        var (guest, id, _) = await GuestAsync();
        var (player, playerId) = await _factory.PlayerAsync("Ranked Person");
        Earn(id, 5000, $"lbg:{id}");
        Earn(playerId, 4000, $"lbg:{playerId}");

        foreach (var scope in new[] { "weekly", "season", "all-time" })
        {
            var view = await player.GetFromJsonAsync<JsonElement>($"/api/v1/leaderboards?scope={scope}");
            Assert.DoesNotContain(view.GetProperty("rows").EnumerateArray(), r => r.GetProperty("playerId").GetString() == id);
            var mine = await guest.GetFromJsonAsync<JsonElement>($"/api/v1/leaderboards?scope={scope}");
            Assert.DoesNotContain(mine.GetProperty("rows").EnumerateArray(), r => r.GetProperty("playerId").GetString() == id);
            var me = mine.GetProperty("me");
            Assert.True(me.GetProperty("isGuest").GetBoolean());
            Assert.Equal(5000, me.GetProperty("roundPoints").GetInt64());
            var above = mine.GetProperty("rows").EnumerateArray().Count(r => r.GetProperty("roundPoints").GetInt64() > 5000);
            Assert.Equal(above + 1, me.GetProperty("rank").GetInt32());
        }

        // Not in Redis or the leaderboard tables either, and a rebuild from the ledger leaves them out.
        var period = (await player.GetFromJsonAsync<JsonElement>("/api/v1/leaderboards?scope=weekly")).GetProperty("period").GetString();
        var redis = TestServers.RedisDatabase(out var mux);
        using (mux)
        {
            var key = $"{_factory.RedisPrefix}lb:players:weekly:{period}";
            Assert.Null(redis.SortedSetScore(key, id));
            Assert.Equal(4000, redis.SortedSetScore(key, playerId));
            Service<Leaderboards.LeaderboardStore>().Rebuild(Leaderboards.LeaderboardStore.Players, Leaderboards.LeaderboardPeriods.For("weekly", DateTimeOffset.UtcNow));
            Assert.Null(redis.SortedSetScore(key, id));
        }

        Assert.False(Service<Db>().Read(ctx => ctx.LeaderboardScores.AsNoTracking().Any(s => s.Member == id)));
    }

    [Fact]
    public async Task Sweeper_deletes_inactive_guests_with_their_data_and_nothing_else()
    {
        var store = Service<InMemoryStore>();
        var db = Service<Db>();
        var (oldGuest, oldId, _) = await GuestAsync();
        var (_, freshId, _) = await GuestAsync();
        var (_, keptId, _) = await GuestAsync();
        var (_, accountId) = await _factory.PlayerAsync("Old Account");

        // Give the old guest a bit of everything.
        await oldGuest.PostAsync("/api/v1/rewards/daily/claim", null);
        await StoryPlay.ChooseClan(oldGuest, "clan-creek");
        _factory.Record(oldId, StoryContentService.Levels[0].Id, true, StoryContentService.Levels[0].ScoreTarget, 0);
        Service<ShopService>().AddToInventory(new InventoryItem(oldId, "hand-gold-palm", DateTimeOffset.UtcNow, "story"));
        Earn(oldId, 70, $"sweep:{oldId}");
        db.Tx(ctx =>
        {
            ctx.Matches.Add(new MatchRecord { Id = $"m_{oldId}", RulesetId = "r", Mode = "OneVsOne", Phase = "Completed", Outcome = "Completed", PlayersJson = "[]", ResultJson = "{}", RoundsJson = "[]", DuelsJson = "[]", EndedAt = DateTimeOffset.UtcNow });
            ctx.MatchParticipants.Add(new MatchParticipant { MatchId = $"m_{oldId}", PlayerId = oldId, DisplayName = "Guest", EndedAt = DateTimeOffset.UtcNow });
            ctx.MatchParticipants.Add(new MatchParticipant { MatchId = $"m_{oldId}", PlayerId = "bot_char-tunde-rockz", DisplayName = "Tunde", IsBot = true, EndedAt = DateTimeOffset.UtcNow });
            ctx.Matches.Add(new MatchRecord { Id = $"s_{oldId}", RulesetId = "r", Mode = "OneVsOne", Phase = "Completed", Outcome = "Completed", PlayersJson = "[]", ResultJson = "{}", RoundsJson = "[]", DuelsJson = "[]", EndedAt = DateTimeOffset.UtcNow });
            ctx.MatchParticipants.Add(new MatchParticipant { MatchId = $"s_{oldId}", PlayerId = oldId, DisplayName = "Guest", EndedAt = DateTimeOffset.UtcNow });
            ctx.MatchParticipants.Add(new MatchParticipant { MatchId = $"s_{oldId}", PlayerId = accountId, DisplayName = "Old Account", EndedAt = DateTimeOffset.UtcNow });
            // A guest with a payment order is never deleted (money first).
            ctx.Orders.Add(new PaymentOrder { Id = Ids.New("ord"), PlayerId = keptId, ProductId = "coins-500", Amount = "500", Currency = "NGN", IdempotencyKey = Guid.NewGuid().ToString("N"), CreatedAt = DateTimeOffset.UtcNow });
        });

        // 31 days without activity for the old guest, the kept guest and the account; the fresh guest was just here.
        var old = DateTimeOffset.UtcNow.AddDays(-31);
        foreach (var pid in new[] { oldId, keptId, accountId })
        {
            db.Tx(ctx => ctx.Players.Where(p => p.Id == pid).ExecuteUpdate(s => s.SetProperty(p => p.LastSeenAt, old)));
            store.Players[pid].LastSeenAt = old;
        }

        var sweeper = Service<GuestSweeper>();
        Assert.True(sweeper.Sweep() >= 1);

        var left = db.Read(ctx => new
        {
            Players = ctx.Players.AsNoTracking().Where(p => p.Id == oldId).Count(),
            Ledger = ctx.Ledger.AsNoTracking().Count(x => x.PlayerId == oldId),
            Balances = ctx.Balances.AsNoTracking().Count(x => x.PlayerId == oldId),
            Inventory = ctx.Inventory.AsNoTracking().Count(x => x.PlayerId == oldId),
            Story = ctx.StoryPlayers.AsNoTracking().Count(x => x.PlayerId == oldId) + ctx.StoryProgress.AsNoTracking().Count(x => x.PlayerId == oldId),
            Tokens = ctx.RefreshTokens.AsNoTracking().Count(x => x.PlayerId == oldId),
            Seats = ctx.MatchParticipants.AsNoTracking().Count(x => x.PlayerId == oldId),
            Solo = ctx.Matches.AsNoTracking().Count(x => x.Id == $"m_{oldId}"),
            BotSeat = ctx.MatchParticipants.AsNoTracking().Count(x => x.MatchId == $"m_{oldId}"),
            Shared = ctx.Matches.AsNoTracking().Count(x => x.Id == $"s_{oldId}"),
            AccountSeat = ctx.MatchParticipants.AsNoTracking().Count(x => x.MatchId == $"s_{oldId}" && x.PlayerId == accountId),
            Others = ctx.Players.AsNoTracking().Count(p => p.Id == freshId || p.Id == keptId || p.Id == accountId),
            AccountLedger = ctx.Ledger.AsNoTracking().Count(x => x.PlayerId == accountId),
            Bot = ctx.Players.AsNoTracking().Count(p => p.Id == "bot_char-tunde-rockz"),
        });
        Assert.Equal(0, left.Players + left.Ledger + left.Balances + left.Inventory + left.Story + left.Tokens + left.Seats + left.Solo + left.BotSeat);
        Assert.Equal(1, left.Shared);
        Assert.Equal(1, left.AccountSeat);
        Assert.Equal(3, left.Others);
        Assert.True(left.AccountLedger > 0);
        Assert.Equal(1, left.Bot);
        Assert.False(store.Players.ContainsKey(oldId));
        Assert.False(store.Balances.ContainsKey(oldId));
        Assert.True(store.Players.ContainsKey(keptId));
        Assert.True(store.Players.ContainsKey(accountId));

        // The deleted guest's session is gone.
        Assert.Equal(HttpStatusCode.NotFound, (await oldGuest.GetAsync("/api/v1/me")).StatusCode);

        // A second sweep has nothing more to do for these players.
        sweeper.Sweep();
        Assert.True(store.Players.ContainsKey(keptId));
    }
}
