using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;

namespace AfterRound1.Api.Tests;

/// <summary>Fast duel pacing so whole matches (with slap duels) finish in seconds.</summary>
public sealed class FastFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Game:FixedSeed"] = "77",
        ["Game:LobbyCountdownSeconds"] = "0",
        ["Game:RevealSeconds"] = "0",
        ["Game:ReconnectGraceSeconds"] = "600",
        ["Game:DuelIntroMs"] = "150",
        ["Game:DuelResolveMs"] = "100",
        ["Game:DuelGapMs"] = "50",
        // Promoted to admin when they sign up.
        ["Admin:Emails:0"] = "boss_lady@test.local",
    };
}

public class GameFeatureTests : IClassFixture<FastFactory>
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } };
    private readonly FastFactory _factory;

    public GameFeatureTests(FastFactory factory)
    {
        _factory = factory;
    }

    private Task<(HttpClient Client, string PlayerId)> PlayerAsync(string name) => _factory.PlayerAsync(name);

    private Task<(HttpClient Client, string PlayerId)> AccountAsync(string username) => _factory.PlayerAsync(username, username);

    private Task<HttpClient> Admin() => _factory.AdminAsync();

    private static async Task<MatchEnvelope> Env(HttpClient c, string matchId) => (await c.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;

    private static async Task<string> Code(HttpResponseMessage res) =>
        (await res.Content.ReadFromJsonAsync<JsonElement>()).TryGetProperty("code", out var c) ? c.GetString()! : "";

    /// <summary>Plays the human's turns until the match completes: any reachable target, any legal finger, lock.</summary>
    internal static async Task<MatchEnvelope> PlayOut(HttpClient c, string matchId, string me, TimeSpan limit, Action<MatchEnvelope>? observe = null)
    {
        var deadline = DateTime.UtcNow + limit;
        while (DateTime.UtcNow < deadline)
        {
            var e = await Env(c, matchId);
            observe?.Invoke(e);
            var m = e.Match;
            if (m.Phase is "Completed" or "Abandoned")
            {
                return e;
            }

            var seat = m.Players.First(p => p.PlayerId == me);
            if (seat.Active && m.Phase == "TargetSelection" && !(e.Mine?.TargetLocked ?? true) && m.Snapshot is { } snap)
            {
                var t = snap.Targets.FirstOrDefault(x => x.Status == AfterRound1.Rules.TargetStatus.Reachable);
                if (t is not null)
                {
                    await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/target", new { target = t.Target });
                    await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/lock", new { });
                }
            }
            else if (seat.Active && m.Phase == "FingerSelection" && !(e.Mine?.FingerLocked ?? true) && m.Snapshot is { } s2)
            {
                var legal = s2.PlayerFingers[me].LegalValues;
                await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/finger", new { value = legal[0] });
                await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/lock", new { });
            }

            await Task.Delay(120);
        }

        throw new TimeoutException("Match did not finish");
    }

    [Fact]
    public async Task Elimination_room_runs_until_one_is_left_then_the_champion_slaps_every_loser()
    {
        var (c, me) = await PlayerAsync("Adaeze");
        var room = (await (await c.PostAsJsonAsync("/api/v1/rooms", new { mode = "group", maxPlayers = 4, auction = false })).Content.ReadFromJsonAsync<JsonElement>());
        var code = room.GetProperty("code").GetString()!;
        for (var i = 0; i < 2; i++)
        {
            (await c.PostAsJsonAsync($"/api/v1/rooms/{code}/bots", new { difficulty = "Oga" })).EnsureSuccessStatusCode();
        }

        var start = await c.PostAsJsonAsync($"/api/v1/rooms/{code}/start", new { });
        start.EnsureSuccessStatusCode();
        var matchId = (await start.Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match.MatchId;

        var sawSlapPhase = false;
        var maxTarget = 0;
        var sawSpectating = false;
        var done = await PlayOut(c, matchId, me, TimeSpan.FromSeconds(150), e =>
        {
            sawSlapPhase |= e.Match.Phase == "SlapDuel";
            maxTarget = Math.Max(maxTarget, e.Match.Snapshot?.TargetMax ?? 0);
            sawSpectating |= e.Mine?.Spectating ?? false;
        });

        var m = done.Match;
        Assert.Equal("Elimination", m.Format);
        Assert.Equal(15, maxTarget); // three players: 0–15
        Assert.Equal("Completed", m.Phase);
        var result = m.Result!;
        Assert.Equal("Won", result.Outcome);
        Assert.Equal(3, result.Standings!.Count);
        Assert.Single(result.Winners);
        Assert.Equal(result.Standings[0], result.Winners[0]);
        Assert.NotNull(result.LastLoser);
        Assert.True(sawSlapPhase);
        Assert.Equal(2, result.Duels!.Count); // the champion slaps both losers, last place first
        Assert.All(result.Duels, d => Assert.Equal(result.Winners[0], d.SlapperId));
        Assert.All(result.Duels, d => Assert.True(d.Stakes)); // duels with bots are played for coins too
        Assert.Equal(result.LastLoser, result.Duels[0].DefenderId);
        Assert.All(m.Players, p => Assert.NotNull(p.Placement));
        if (result.Winners[0] == me)
        {
            // Two bot opponents weigh 1 (½ each): the prize equals the 1v1 prize.
            Assert.Contains(result.Rewards[me].Lines, l => l.Label.StartsWith("Match win") && l.Currency == "GameCoins" && l.Amount == 50);
        }
        else if (m.Players.First(p => p.PlayerId == me).Escaped)
        {
            Assert.True(sawSpectating);
        }
    }

    [Fact]
    public async Task A_miss_drops_again_at_once_with_the_same_numbers()
    {
        var (a, _) = await PlayerAsync("Redrop A");
        var (b, bId) = await PlayerAsync("Redrop B");
        var ch = await (await a.PostAsJsonAsync("/api/v1/challenges", new { challengedPlayerId = bId, scoreTarget = 3, useAuction = false })).Content.ReadFromJsonAsync<JsonElement>();
        var accept = await b.PostAsync($"/api/v1/challenges/{ch.GetProperty("id").GetString()}/accept", null);
        accept.EnsureSuccessStatusCode();
        var matchId = (await accept.Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match.MatchId;

        async Task<MatchEnvelope> WaitFor(Func<MatchEnvelope, bool> done)
        {
            for (var i = 0; i < 200; i++)
            {
                var e = await Env(a, matchId);
                if (done(e))
                {
                    return e;
                }

                await Task.Delay(25);
            }

            throw new TimeoutException("Phase never came");
        }

        // Round 1: A calls 5, B calls 9; both show a fist → total 0, nobody hits.
        var first = await WaitFor(e => e.Match.Phase == "TargetSelection");
        var round1 = first.Match.RoundId;
        await a.PostAsJsonAsync($"/api/v1/rounds/{round1}/target", new { target = 5 });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round1}/target", new { target = 9 });
        await a.PostAsJsonAsync($"/api/v1/rounds/{round1}/lock", new { });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round1}/lock", new { });
        await WaitFor(e => e.Match.Phase == "FingerSelection");
        await a.PostAsJsonAsync($"/api/v1/rounds/{round1}/finger", new { value = 0 });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round1}/finger", new { value = 0 });
        await a.PostAsJsonAsync($"/api/v1/rounds/{round1}/lock", new { });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round1}/lock", new { });

        // Round 2 skips the number pick: straight to the drop, everyone keeps their number.
        var next = await WaitFor(e => e.Match.RoundIndex == 2);
        Assert.Equal("FingerSelection", next.Match.Phase);
        Assert.Equal(5, next.Match.SelectedTargets.Values.Min());
        Assert.Equal(9, next.Match.SelectedTargets.Values.Max());
        Assert.Empty(next.Match.History.Single().Winners);
    }

    [Fact]
    public async Task Stakes_duel_moves_coins_from_the_loser_to_the_slapper()
    {
        var (a, aId) = await PlayerAsync("Slapper");
        var (b, bId) = await PlayerAsync("Loser");
        var ch = await (await a.PostAsJsonAsync("/api/v1/challenges", new { challengedPlayerId = bId, scoreTarget = 1, useAuction = false })).Content.ReadFromJsonAsync<JsonElement>();
        var accept = await b.PostAsync($"/api/v1/challenges/{ch.GetProperty("id").GetString()}/accept", null);
        accept.EnsureSuccessStatusCode();
        var matchId = (await accept.Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match.MatchId;

        // Round 1: A picks 5, B picks 9; A lays 2, B lays 3 → total 5, A wins the match.
        async Task WaitPhase(string phase)
        {
            for (var i = 0; i < 100 && (await Env(a, matchId)).Match.Phase != phase; i++) await Task.Delay(50);
        }

        await WaitPhase("TargetSelection");
        var round = (await Env(a, matchId)).Match.RoundId;
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = 5 });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = 9 });
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await WaitPhase("FingerSelection");
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/finger", new { value = 2 });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/finger", new { value = 3 });
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await WaitPhase("SlapDuel");

        var duel = (await Env(a, matchId)).Match.Duel!;
        Assert.Equal(aId, duel.SlapperId);
        Assert.Equal(bId, duel.DefenderId);
        Assert.True(duel.Stakes);

        // Too early is refused; then press near the green, timed off the server clock.
        var early = await a.PostAsJsonAsync($"/api/v1/matches/{matchId}/duel/press", new { duelId = duel.DuelId });
        Assert.Equal(HttpStatusCode.Conflict, early.StatusCode);
        var offset = duel.ServerNowMs - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var pressAt = duel.StartsAtMs + (long)(duel.ZoneCenter * duel.SlapperPeriodMs);
        var wait = pressAt - (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + offset);
        if (wait > 0) await Task.Delay((int)wait);
        (await a.PostAsJsonAsync($"/api/v1/matches/{matchId}/duel/press", new { duelId = duel.DuelId })).EnsureSuccessStatusCode();
        var twice = await a.PostAsJsonAsync($"/api/v1/matches/{matchId}/duel/press", new { duelId = duel.DuelId });
        Assert.Equal(HttpStatusCode.Conflict, twice.StatusCode);

        MatchEnvelope env;
        var deadline = DateTime.UtcNow.AddSeconds(15);
        do
        {
            await Task.Delay(100);
            env = await Env(a, matchId);
        } while (env.Match.Phase != "Completed" && DateTime.UtcNow < deadline);

        var resolved = env.Match.Result!.Duels!.Single();
        Assert.Equal("Hit", resolved.Outcome); // B never pressed: Frozen
        Assert.Equal("Frozen", resolved.Defender!.Rating);
        Assert.True(resolved.Coins > 0);
        var coins = resolved.Coins!.Value;
        var ledgerA = await a.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger");
        var ledgerB = await b.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger");
        Assert.Contains(ledgerA.EnumerateArray(), e => e.GetProperty("reasonCode").GetString() == "slap_win" && e.GetProperty("amount").GetInt64() == coins && e.GetProperty("direction").GetString() == "Credit");
        Assert.Contains(ledgerB.EnumerateArray(), e => e.GetProperty("reasonCode").GetString() == "slap_loss" && e.GetProperty("amount").GetInt64() == coins && e.GetProperty("direction").GetString() == "Debit");
        Assert.Contains(env.Match.Result.Rewards[bId].Lines, l => l.Amount == -coins);
    }

    [Fact]
    public async Task Usernames_are_unique_reserved_or_premium()
    {
        var (c, _) = await PlayerAsync("Seyi");
        async Task<HttpResponseMessage> Reg(string u) => await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/register",
            new { email = $"{Guid.NewGuid():N}@test.local", username = u, password = "longenough1", acceptTerms = true });

        Assert.Equal("USERNAME_RESERVED", await Code(await Reg("admin")));
        var premium = await Reg("davido");
        Assert.Equal((HttpStatusCode)402, premium.StatusCode);
        Assert.Equal("USERNAME_PREMIUM", await Code(premium));
        Assert.Equal("USERNAME_PREMIUM", await Code(await Reg("D4vido")));
        Assert.Equal("USERNAME_PREMIUM", await Code(await Reg("realwizkid")));
        Assert.Equal("USERNAME_PREMIUM", await Code(await Reg("otungbede")));

        await AccountAsync("john_doe7");
        var check = await c.GetFromJsonAsync<JsonElement>("/api/v1/usernames/check?username=j0hn_doe7");
        Assert.False(check.GetProperty("available").GetBoolean());
        Assert.Equal("USERNAME_TAKEN", check.GetProperty("code").GetString());

        // A registered player tops up (admin grant) and buys a premium game word.
        var (buyer, buyerId) = await AccountAsync("plain_buyer");
        // Premium names cost coins: a new account (300 coins) can't afford one.
        var broke = await c.PostAsJsonAsync("/api/v1/usernames/premium", new { username = "wahala" });
        Assert.Equal((HttpStatusCode)402, broke.StatusCode);
        Assert.Equal("INSUFFICIENT_CREDITS", await Code(broke));
        (await (await Admin()).PostAsJsonAsync($"/api/v1/admin/players/{buyerId}/coins", new { amount = 6000, reason = "test" })).EnsureSuccessStatusCode();
        var bought = await buyer.PostAsJsonAsync("/api/v1/usernames/premium", new { username = "wahala" });
        bought.EnsureSuccessStatusCode();
        var me = await buyer.GetFromJsonAsync<JsonElement>("/api/v1/me");
        Assert.Equal("wahala", me.GetProperty("player").GetProperty("username").GetString());
        var (other, _) = await AccountAsync("someone_else");
        Assert.Equal("USERNAME_TAKEN", await Code(await other.PostAsJsonAsync("/api/v1/usernames/premium", new { username = "wahala" })));

        // Old name is free again.
        var free = await c.GetFromJsonAsync<JsonElement>("/api/v1/usernames/check?username=plain_buyer");
        Assert.True(free.GetProperty("available").GetBoolean());
    }

    [Fact]
    public async Task Admin_manages_characters_uploads_and_bot_names()
    {
        var admin = await Admin();
        Assert.Equal(HttpStatusCode.Unauthorized, (await _factory.CreateClient().GetAsync("/api/v1/admin/catalog")).StatusCode);

        // Upload: real PNG accepted, text and SVG refused whatever their names say.
        var png = new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52 };
        async Task<HttpResponseMessage> Upload(byte[] bytes, string name)
        {
            var form = new MultipartFormDataContent();
            form.Add(new ByteArrayContent(bytes), "file", name);
            return await admin.PostAsync("/api/v1/admin/assets", form);
        }

        var up = await Upload(png, "juju.png");
        up.EnsureSuccessStatusCode();
        var url = (await up.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("url").GetString()!;
        Assert.StartsWith("/uploads/", url);
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await Upload("hello"u8.ToArray(), "evil.png")).StatusCode);
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await Upload("<svg onload=alert(1)>"u8.ToArray(), "x.svg")).StatusCode);
        var served = await _factory.CreateClient().GetAsync(url);
        Assert.Equal(HttpStatusCode.OK, served.StatusCode);
        Assert.Equal("nosniff", served.Headers.GetValues("X-Content-Type-Options").Single());

        // New diabolical bot character.
        var created = await admin.PostAsJsonAsync("/api/v1/admin/catalog", new
        {
            category = "Character", name = "Oga Juju", description = "Sees everything.", priceGameCoins = 9000, tier = "Mythic",
            assetUrl = url, botDifficulty = "Oga", powers = new[] { new { kind = "ThirdEye", usesPerMatch = 2 } },
        });
        created.EnsureSuccessStatusCode();
        var character = await created.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(character.GetProperty("diabolical").GetBoolean());
        var id = character.GetProperty("id").GetString()!;

        Assert.Equal("INVALID_ASSET_URL", await Code(await admin.PostAsJsonAsync("/api/v1/admin/catalog", new { category = "Character", name = "Bad", assetUrl = "https://evil.example/x.png" })));
        Assert.Equal("INVALID_STATS", await Code(await admin.PostAsJsonAsync("/api/v1/admin/catalog", new { category = "HandSkin", name = "Too Strong", power = 3.0 })));

        // A player invites that bot by character: the match starts with it, under its name.
        var (c, _) = await PlayerAsync("Bisi");
        var room = await (await c.PostAsJsonAsync("/api/v1/rooms", new { mode = "group", maxPlayers = 4 })).Content.ReadFromJsonAsync<JsonElement>();
        var code = room.GetProperty("code").GetString()!;
        // Seat bots until "Oga Juju" is among them, via the room's add-bot path.
        (await c.PostAsJsonAsync($"/api/v1/rooms/{code}/bots", new { difficulty = "Oga" })).EnsureSuccessStatusCode();
        (await c.PostAsJsonAsync($"/api/v1/rooms/{code}/bots", new { difficulty = "Oga" })).EnsureSuccessStatusCode();
        // Bots are never in the player directory (people only).
        var dir = await c.GetFromJsonAsync<JsonElement>("/api/v1/players/directory?take=100");
        Assert.DoesNotContain(dir.GetProperty("players").EnumerateArray(), p => p.GetProperty("isBot").GetBoolean());
        var bots = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/bots");
        var juju = bots.EnumerateArray().First(b => b.GetProperty("character").GetProperty("id").GetString() == id);
        var botPlayer = juju.GetProperty("botPlayer");
        Assert.Equal(JsonValueKind.Object, botPlayer.ValueKind);
        var botId = botPlayer.GetProperty("playerId").GetString()!;

        // Rename the character: its bot is renamed everywhere.
        (await admin.PutAsJsonAsync($"/api/v1/admin/catalog/{id}", new { category = "Character", name = "Oga Juju the Great" })).EnsureSuccessStatusCode();
        var bot = await c.GetFromJsonAsync<JsonElement>($"/api/v1/players/{botId}");
        Assert.Equal("Oga Juju the Great", bot.GetProperty("displayName").GetString());

        // Disabled items leave the shop.
        (await admin.PostAsJsonAsync($"/api/v1/admin/catalog/{id}/enabled", new { enabled = false })).EnsureSuccessStatusCode();
        var shop = await c.GetFromJsonAsync<JsonElement>("/api/v1/shop/catalog");
        Assert.DoesNotContain(shop.EnumerateArray(), i => i.GetProperty("id").GetString() == id);

        var audit = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/audit");
        Assert.Contains(audit.EnumerateArray(), a => a.GetProperty("action").GetString() == "catalog.create" && a.GetProperty("target").GetString() == id);
    }

    [Fact]
    public async Task Admin_accounts_can_use_the_dashboard_api()
    {
        var (_, bossId) = await AccountAsync("boss_lady");
        _factory.ProveEmail(bossId); // a listed admin address becomes admin once it is proved
        var boss = _factory.CreateClient();
        boss.DefaultRequestHeaders.Authorization = new("Bearer", (await _factory.LoginAsync("boss_lady@test.local", AppFactory.Password)).GetProperty("accessToken").GetString());
        var who = await boss.GetFromJsonAsync<JsonElement>("/api/v1/admin/whoami");
        Assert.Equal("@boss_lady", who.GetProperty("actor").GetString());
        Assert.Equal(HttpStatusCode.OK, (await boss.GetAsync("/api/v1/admin/orders")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await boss.GetAsync("/api/v1/admin/analytics/overview")).StatusCode);
        (await boss.PutAsJsonAsync("/api/v1/admin/feature-flags", new { auctionEnabled = true, reason = "audit check" })).EnsureSuccessStatusCode();
        var audit = await boss.GetFromJsonAsync<JsonElement>("/api/v1/admin/audit");
        Assert.Contains(audit.EnumerateArray(), a => a.GetProperty("action").GetString() == "flags.update" && a.GetProperty("actor").GetString() == "@boss_lady");
        // A non-admin opening the dashboard is only refused (a link can't get anyone suspended)...
        var (notBoss, _) = await AccountAsync("not_the_boss");
        for (var i = 0; i < 4; i++)
        {
            var look = await notBoss.GetAsync("/api/v1/admin/whoami");
            Assert.Equal(HttpStatusCode.Forbidden, look.StatusCode);
            Assert.Equal("ADMIN_REQUIRED", await Code(look));
        }

        // ...but trying to change things there again and again brings an identity check, and its session stops working.
        var probe = await notBoss.PutAsJsonAsync("/api/v1/admin/feature-flags", new { auctionEnabled = false, reason = "probe" });
        Assert.Equal(HttpStatusCode.Forbidden, probe.StatusCode);
        await notBoss.PutAsJsonAsync("/api/v1/admin/feature-flags", new { auctionEnabled = false, reason = "probe" });
        Assert.Equal(HttpStatusCode.Unauthorized, (await notBoss.GetAsync("/api/v1/admin/orders")).StatusCode);
    }

    [Fact]
    public async Task Inviting_a_bot_starts_a_match_with_that_character()
    {
        var (c, me) = await PlayerAsync("Chidi");
        // Bots aren't in the player directory (people only); every bot character has a fixed id.
        var botId = "bot_char-kechi";
        Assert.True((await c.GetFromJsonAsync<JsonElement>($"/api/v1/players/{botId}")).GetProperty("isBot").GetBoolean());
        var res = await c.PostAsJsonAsync("/api/v1/invites", new { toPlayerId = botId, scoreTarget = 1 });
        res.EnsureSuccessStatusCode();
        var matchId = (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("matchId").GetString()!;
        var env = await Env(c, matchId);
        Assert.Contains(env.Match.Players, p => p.PlayerId == botId);
        Assert.Contains(env.Match.Players, p => p.PlayerId == me);
    }

    [Fact]
    public async Task Third_eye_peeks_once_at_a_locked_finger()
    {
        var (a, aId) = await AccountAsync("eye_holder");
        var (b, bId) = await PlayerAsync("Watched");
        // Third Eye is a story god's power now (bought characters only bend the slap duel): gift Ìrọ̀lẹ́ (Third Eye ×1) and equip her.
        (await (await Admin()).PostAsJsonAsync($"/api/v1/admin/players/{aId}/items", new { itemId = "god-irole", reason = "test" })).EnsureSuccessStatusCode();
        (await a.PostAsJsonAsync("/api/v1/shop/equip", new { itemId = "god-irole" })).EnsureSuccessStatusCode();

        var ch = await (await a.PostAsJsonAsync("/api/v1/challenges", new { challengedPlayerId = bId, scoreTarget = 3, useAuction = false })).Content.ReadFromJsonAsync<JsonElement>();
        var accept = await b.PostAsync($"/api/v1/challenges/{ch.GetProperty("id").GetString()}/accept", null);
        var matchId = (await accept.Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match.MatchId;
        for (var i = 0; i < 100 && (await Env(a, matchId)).Match.Phase != "TargetSelection"; i++) await Task.Delay(50);
        var m = (await Env(a, matchId)).Match;
        Assert.Contains(m.Players.First(p => p.PlayerId == aId).Powers!, p => p.Kind == "ThirdEye" && p.UsesLeft == 1);
        var round = m.RoundId;
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = 4 });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = 7 });
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        for (var i = 0; i < 100 && (await Env(a, matchId)).Match.Phase != "FingerSelection"; i++) await Task.Delay(50);

        Assert.Equal("POWER_TOO_EARLY", (await (await a.PostAsJsonAsync($"/api/v1/matches/{matchId}/powers", new { power = "ThirdEye", targetPlayerId = bId })).Content.ReadFromJsonAsync<ActionOutcome>(Json))!.Code);
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/finger", new { value = 3 });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        var peek = (await (await a.PostAsJsonAsync($"/api/v1/matches/{matchId}/powers", new { power = "ThirdEye", targetPlayerId = bId })).Content.ReadFromJsonAsync<ActionOutcome>(Json))!;
        Assert.True(peek.Ok);
        Assert.Equal(3, peek.Mine!.Peeks![bId]);
        var again = (await (await a.PostAsJsonAsync($"/api/v1/matches/{matchId}/powers", new { power = "ThirdEye", targetPlayerId = bId })).Content.ReadFromJsonAsync<ActionOutcome>(Json))!;
        Assert.Equal("POWER_UNAVAILABLE", again.Code);
        var view = (await Env(b, matchId)).Match;
        Assert.Contains(view.PowerLog!, x => x.PlayerId == aId && x.Power == "ThirdEye");
    }

    [Fact]
    public async Task Anonymous_username_check_reports_reserved_and_premium_names()
    {
        var anon = _factory.CreateClient();
        var admin = await anon.GetFromJsonAsync<JsonElement>("/api/v1/usernames/check?username=admin");
        Assert.False(admin.GetProperty("available").GetBoolean());
        Assert.Equal("USERNAME_RESERVED", admin.GetProperty("code").GetString());
        var davido = await anon.GetFromJsonAsync<JsonElement>("/api/v1/usernames/check?username=davido");
        Assert.Equal("USERNAME_PREMIUM", davido.GetProperty("code").GetString());
        Assert.Equal(25000, davido.GetProperty("priceGameCoins").GetInt64());
    }

    [Fact]
    public async Task Registered_players_switch_to_a_free_username_but_not_a_premium_one()
    {
        var (c, _) = await AccountAsync("first_name");
        var ok = await c.PutAsJsonAsync("/api/v1/me/username", new { username = "second_name" });
        ok.EnsureSuccessStatusCode();
        Assert.Equal("second_name", (await c.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("player").GetProperty("username").GetString());
        Assert.Equal("USERNAME_PREMIUM", await Code(await c.PutAsJsonAsync("/api/v1/me/username", new { username = "burnaboy" })));
        var (other, _) = await AccountAsync("visitor_1");
        Assert.Equal("USERNAME_TAKEN", await Code(await other.PutAsJsonAsync("/api/v1/me/username", new { username = "second_name" })));
    }

    [Fact]
    public async Task Bot_characters_are_listed_from_the_start_and_can_be_seated_by_character()
    {
        var (c, _) = await PlayerAsync("Host");
        // The directory lists people only; bot characters come from the content catalogue.
        var dir = await c.GetFromJsonAsync<JsonElement>("/api/v1/players/directory?take=100");
        Assert.DoesNotContain(dir.GetProperty("players").EnumerateArray(), p => p.GetProperty("isBot").GetBoolean());
        var characters = await c.GetFromJsonAsync<JsonElement>("/api/v1/content/characters");
        var botChars = characters.EnumerateArray().Where(i => i.TryGetProperty("botDifficulty", out var d) && d.ValueKind == JsonValueKind.String).Select(i => i.GetProperty("id").GetString()).ToList();
        Assert.Contains("char-madam-koi-koi", botChars);
        Assert.Contains("char-kechi", botChars);

        var room = await (await c.PostAsJsonAsync("/api/v1/rooms", new { mode = "group", maxPlayers = 4, slapDuel = "Practice" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Elimination", room.GetProperty("format").GetString());
        Assert.Equal("Practice", room.GetProperty("slapDuel").GetString());
        var code = room.GetProperty("code").GetString()!;
        var seated = await (await c.PostAsJsonAsync($"/api/v1/rooms/{code}/bots", new { difficulty = "Sharp", characterId = "char-madam-koi-koi" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains(seated.GetProperty("players").EnumerateArray(), p => p.TryGetProperty("characterId", out var ch) && ch.GetString() == "char-madam-koi-koi" && p.GetProperty("displayName").GetString() == "Madam Koi-Koi");
        Assert.Equal(10, seated.GetProperty("targetMax").GetInt32());
    }
}
