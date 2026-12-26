using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Payments;
using AfterRound1.Api.Persistence;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

public sealed class TournamentFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Game:FixedSeed"] = "77",
        ["Game:LobbyCountdownSeconds"] = "0",
        ["Game:RevealSeconds"] = "0",
        ["Game:ReconnectGraceSeconds"] = "600",
        ["Tournament:DailyEnabled"] = "false",
        ["Tournament:ScoreTarget"] = "1",
        ["Tournament:MinPlayers"] = "3",
        ["TournamentChat:TtlSeconds"] = "3",
    };

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(s => s.AddSingleton<IVatarClient>(new FakeVatar()));
    }
}

/// <summary>Lagos Life tournaments (Game/Tournaments.cs): free entry, random pairing, points, the prizes the organisers give, and the chat's limits.</summary>
public class TournamentTests : IClassFixture<TournamentFactory>
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } };
    private readonly TournamentFactory _factory;

    public TournamentTests(TournamentFactory factory) => _factory = factory;

    private TournamentService Service => _factory.Services.GetRequiredService<TournamentService>();
    private Db Db => _factory.Services.GetRequiredService<Db>();

    private async Task<(HttpClient Client, string PlayerId)> LagosAsync(string name)
    {
        var res = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/vatar", new { session = $"sess|test|t_{Guid.NewGuid():N}|{name}" });
        var session = await res.Content.ReadFromJsonAsync<JsonElement>();
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", session.GetProperty("accessToken").GetString());
        return (client, session.GetProperty("player").GetProperty("id").GetString()!);
    }

    private static async Task<long> Coins(HttpClient c) =>
        (await c.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64();

    private static async Task<JsonElement> Current(HttpClient c) => await c.GetFromJsonAsync<JsonElement>("/api/v1/tournaments/current");

    /// <summary>An admin's tournament (one at a time, so any earlier one is called off first).</summary>
    private async Task<string> NewTournament(long pot = 0, string? prize = null)
    {
        foreach (var t in Db.Read(ctx => ctx.Tournaments.AsNoTracking().Where(x => x.Status == TournamentStatus.Scheduled || x.Status == TournamentStatus.Running).ToList()))
        {
            Service.Cancel(t.Id, "test reset");
        }

        var admin = await _factory.AdminAsync();
        var res = await admin.PostAsJsonAsync("/api/v1/admin/tournaments", new { name = "Test Arena", startsAt = DateTimeOffset.UtcNow.AddMinutes(30), minutes = 20, bonusPrize = pot, prizeCharacterId = prize });
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        var id = (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        // Entries open now.
        Db.Tx(ctx => ctx.Tournaments.Where(t => t.Id == id).ExecuteUpdate(u => u.SetProperty(t => t.OpensAt, DateTimeOffset.UtcNow.AddMinutes(-1))));
        return id;
    }

    private async Task StartNow(string id)
    {
        Db.Tx(ctx => ctx.Tournaments.Where(t => t.Id == id).ExecuteUpdate(u => u.SetProperty(t => t.StartsAt, DateTimeOffset.UtcNow.AddSeconds(-1))));
        await Service.TickAsync();
    }

    private async Task EndNow(string id)
    {
        Db.Tx(ctx => ctx.Tournaments.Where(t => t.Id == id).ExecuteUpdate(u => u.SetProperty(t => t.EndsAt, DateTimeOffset.UtcNow.AddSeconds(-1))));
        for (var i = 0; i < 50 && Service.Require(id).Status != TournamentStatus.Finished && Service.Require(id).Status != TournamentStatus.Cancelled; i++)
        {
            await Service.TickAsync();
            await Task.Delay(100);
        }
    }

    private static async Task<MatchEnvelope> Env(HttpClient c, string matchId) => (await c.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;

    private static async Task WaitPhase(HttpClient c, string matchId, string phase)
    {
        for (var i = 0; i < 300 && (await Env(c, matchId)).Match.Phase != phase; i++) await Task.Delay(50);
        Assert.Equal(phase, (await Env(c, matchId)).Match.Phase);
    }

    /// <summary>Both ready up, get paired, and <paramref name="a"/> wins the first-to-1 game.</summary>
    private async Task<string> AWinsAGame(string id, HttpClient a, HttpClient b, HttpClient? watcher = null)
    {
        (await a.PostAsJsonAsync($"/api/v1/tournaments/{id}/ready", new { ready = true })).EnsureSuccessStatusCode();
        (await b.PostAsJsonAsync($"/api/v1/tournaments/{id}/ready", new { ready = true })).EnsureSuccessStatusCode();
        await Service.TickAsync();
        var matchId = (await Current(a)).GetProperty("me").GetProperty("matchId").GetString()!;
        Assert.Equal(matchId, (await Current(b)).GetProperty("me").GetProperty("matchId").GetString());
        var match = (await Env(a, matchId)).Match;
        Assert.Equal(id, match.TournamentId);
        Assert.Equal("Off", match.SlapDuel);
        (await b.GetAsync($"/api/v1/matches/{matchId}")).EnsureSuccessStatusCode();
        if (watcher is not null)
        {
            // Anyone can watch a tournament game, and the standings point to it; a watcher has no seat at the table.
            Assert.Equal(2, (await Env(watcher, matchId)).Match.Players.Count);
            Assert.Contains((await Current(watcher)).GetProperty("standings").EnumerateArray(), x => x.TryGetProperty("matchId", out var m) && m.GetString() == matchId);
        }

        await WaitPhase(a, matchId, "TargetSelection");
        var round = (await Env(a, matchId)).Match.RoundId;
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = 5 });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = 9 });
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await WaitPhase(a, matchId, "FingerSelection");
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/finger", new { value = 2 });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/finger", new { value = 3 });
        await a.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
        await WaitPhase(a, matchId, "Completed");
        for (var i = 0; i < 50 && (await Current(a)).GetProperty("me").GetProperty("points").GetInt32() == 0; i++) await Task.Delay(100);
        return matchId;
    }

    [Fact]
    public async Task Entry_is_free_and_for_Lagos_Life_players()
    {
        var id = await NewTournament(pot: 400);
        var (a, _) = await LagosAsync("Entrant");
        var before = await Coins(a);
        (await a.PostAsync($"/api/v1/tournaments/{id}/join", null)).EnsureSuccessStatusCode();
        (await a.PostAsync($"/api/v1/tournaments/{id}/join", null)).EnsureSuccessStatusCode();
        Assert.Equal(before, await Coins(a));
        var view = await Current(a);
        Assert.True(view.GetProperty("me").GetProperty("entered").GetBoolean());
        Assert.Equal(1, view.GetProperty("entrants").GetInt32());
        Assert.Equal(400, view.GetProperty("pot").GetInt64()); // what the organisers give, however many enter

        var (web, _) = await _factory.PlayerAsync("Web Player");
        Assert.Equal(HttpStatusCode.NoContent, (await web.GetAsync("/api/v1/tournaments/current")).StatusCode);
        Assert.Equal("TOURNAMENT_CLOSED", await TestAuth.CodeOf(await web.PostAsync($"/api/v1/tournaments/{id}/join", null)));
    }

    /// <summary>A fee would make the pot a stake between players, which Vatar allows only in its world's own money, through its own matches.</summary>
    [Fact]
    public async Task Nobody_can_put_a_fee_on_a_tournament()
    {
        var id = await NewTournament();
        var admin = await _factory.AdminAsync();
        var starts = DateTimeOffset.UtcNow.AddHours(20);
        Assert.Equal("TOURNAMENT_ENTRY_FREE", await TestAuth.CodeOf(await admin.PostAsJsonAsync("/api/v1/admin/tournaments", new { name = "With A Fee", startsAt = starts, minutes = 20, entryFee = 40 })));
        Assert.Equal("TOURNAMENT_ENTRY_FREE", await TestAuth.CodeOf(await admin.PutAsJsonAsync($"/api/v1/admin/tournaments/{id}", new { entryFee = 40 })));
        Assert.Equal("TOURNAMENT_ENTRY_FREE", await TestAuth.CodeOf(await admin.PutAsJsonAsync("/api/v1/admin/tournaments/daily", new { enabled = true, startLagos = "20:00", minutes = 20, entryFee = 40, minPlayers = 4 })));
        Assert.Equal(0, Service.Require(id).EntryFee);
    }

    [Fact]
    public async Task A_tournament_from_when_entry_cost_coins_gives_them_back_once_and_keeps_its_pot()
    {
        var id = await NewTournament(pot: 50);
        var (a, aId) = await LagosAsync("Early Bird");
        var (b, _) = await LagosAsync("Late Bird");
        var before = await Coins(a);
        // As the earlier version left it: a fee of 30, paid by one entrant.
        _factory.Services.GetRequiredService<EconomyService>().Post(aId, Currency.GameCoins, -30, "tournament_entry", "tournament", id, $"tournament:{id}:entry:{aId}");
        Db.Tx(ctx =>
        {
            ctx.Tournaments.Where(t => t.Id == id).ExecuteUpdate(u => u.SetProperty(t => t.EntryFee, 30));
            ctx.TournamentEntries.Add(new TournamentEntryRow { TournamentId = id, PlayerId = aId, FeePaid = 30, JoinedAt = DateTimeOffset.UtcNow });
        });
        Assert.Equal(before - 30, await Coins(a));

        await Service.TickAsync();
        await Service.TickAsync();
        Assert.Equal(before, await Coins(a));
        var view = await Current(a);
        Assert.True(view.GetProperty("me").GetProperty("entered").GetBoolean());
        Assert.Equal((0L, 80L), (view.GetProperty("entryFee").GetInt64(), view.GetProperty("pot").GetInt64())); // 50 from the organisers, and the 30 the pot had already

        // From now on it's free, and calling it off gives nothing back a second time.
        var bBefore = await Coins(b);
        (await b.PostAsync($"/api/v1/tournaments/{id}/join", null)).EnsureSuccessStatusCode();
        Assert.Equal(bBefore, await Coins(b));
        Service.Cancel(id, "test over");
        Assert.Equal((before, bBefore), (await Coins(a), await Coins(b)));
    }

    [Fact]
    public async Task Too_few_players_at_the_start_calls_it_off()
    {
        var id = await NewTournament(pot: 90);
        var (a, _) = await LagosAsync("Lonely One");
        var before = await Coins(a);
        (await a.PostAsync($"/api/v1/tournaments/{id}/join", null)).EnsureSuccessStatusCode();
        await StartNow(id);
        Assert.Equal(TournamentStatus.Cancelled, Service.Require(id).Status);
        Assert.Equal(before, await Coins(a));
        Assert.Equal("cancelled", (await Current(a)).GetProperty("phase").GetString());
    }

    [Fact]
    public async Task Random_pairing_points_and_the_top_three_share_the_pot_the_winner_gets_the_character()
    {
        var store = _factory.Services.GetRequiredService<InMemoryStore>();
        var prize = store.Catalog.Values.First(c => c.Category == CatalogCategory.Character && !c.DefaultOwned && !c.StoryOnly && c.BotDifficulty is null).Id;
        // One that was called off before its time doesn't hide this one's result at the end.
        Service.Cancel(await NewTournament(), "test: called off");
        var id = await NewTournament(pot: 200, prize);
        var (a, aId) = await LagosAsync("Champion");
        var (b, bId) = await LagosAsync("Runner Up");
        var (c, cId) = await LagosAsync("Third");
        var (d, dId) = await LagosAsync("Never Played");
        foreach (var x in new[] { a, b, c, d })
        {
            (await x.PostAsync($"/api/v1/tournaments/{id}/join", null)).EnsureSuccessStatusCode();
        }

        var coinsBefore = new Dictionary<string, long> { [aId] = await Coins(a), [bId] = await Coins(b), [cId] = await Coins(c), [dId] = await Coins(d) };
        await StartNow(id);
        Assert.Equal("running", (await Current(a)).GetProperty("phase").GetString());

        // A beats B, then C beats B: A and C on 3 points (A joined first), B on 0 after two games, D (never played) last.
        // D watches the first game from start to finish, and earns nothing for it (checked with the payouts below).
        var matchId = await AWinsAGame(id, a, b, watcher: d);
        Assert.DoesNotContain(dId, (await Env(d, matchId)).Match.Result!.Rewards.Keys);
        Assert.False((await d.PostAsJsonAsync($"/api/v1/rounds/{matchId}:1/target", new { target = 3 })).IsSuccessStatusCode);
        Assert.Equal("TOURNAMENT_NO_REMATCH", await TestAuth.CodeOf(await a.PostAsync($"/api/v1/matches/{matchId}/rematch", null)));
        await AWinsAGame(id, c, b);
        var standings = (await Current(a)).GetProperty("standings").EnumerateArray().ToList();
        Assert.Equal(aId, standings[0].GetProperty("playerId").GetString());
        Assert.Equal(3, standings[0].GetProperty("points").GetInt32());
        Assert.Equal(cId, standings[1].GetProperty("playerId").GetString());
        Assert.Equal(bId, standings[2].GetProperty("playerId").GetString());

        await EndNow(id);
        Assert.Equal(TournamentStatus.Finished, Service.Require(id).Status);
        // 200 from the organisers: 100 / 60 / 40. D never played: no place, no prize.
        Assert.Equal(coinsBefore[aId] + 100, await Coins(a) - TournamentGameCoins(aId, id));
        Assert.Equal(coinsBefore[cId] + 60, await Coins(c) - TournamentGameCoins(cId, id));
        Assert.Equal(coinsBefore[bId] + 40, await Coins(b) - TournamentGameCoins(bId, id));
        Assert.Equal(coinsBefore[dId], await Coins(d));
        var me = (await Current(a)).GetProperty("me");
        Assert.Equal(1, me.GetProperty("place").GetInt32());
        Assert.True(_factory.Services.GetRequiredService<ShopService>().Owns(aId, store.Catalog[prize]));
        // Leaderboard Round Points for the top three.
        var ledger = (await a.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger")).EnumerateArray();
        Assert.Contains(ledger, e => e.GetProperty("reasonCode").GetString() == "reward_tournament_place" && e.GetProperty("amount").GetInt64() == 300);

        // Finishing again pays nothing more.
        var after = await Coins(a);
        Db.Tx(ctx => ctx.Tournaments.Where(t => t.Id == id).ExecuteUpdate(u => u.SetProperty(t => t.Status, TournamentStatus.Finishing)));
        await Service.TickAsync();
        Assert.Equal(after, await Coins(a));
    }

    /// <summary>Coins a player earned in the tournament's games themselves (match rewards), so the prize can be checked on its own.</summary>
    private long TournamentGameCoins(string playerId, string tournamentId) =>
        Db.Read(ctx => ctx.Ledger.AsNoTracking().Where(e => e.PlayerId == playerId && e.Currency == Currency.GameCoins && e.ReferenceType == "match")
            .Select(e => e.Direction == LedgerDirection.Credit ? e.Amount : -e.Amount).ToList().Sum());

    [Fact]
    public async Task The_daily_is_set_from_the_admin_page_and_a_tournament_can_be_edited_before_it_starts()
    {
        var store = _factory.Services.GetRequiredService<InMemoryStore>();
        var prize = store.Catalog.Values.First(c => c.Category == CatalogCategory.Character && !c.StoryOnly).Id;
        var admin = await _factory.AdminAsync();
        // Twelve hours away (Lagos time), clear of the test tournaments that start in half an hour.
        var at = (DateTimeOffset.UtcNow.AddHours(13)).ToString("HH:00", System.Globalization.CultureInfo.InvariantCulture);
        var saved = await admin.PutAsJsonAsync("/api/v1/admin/tournaments/daily", new { enabled = true, startLagos = at, minutes = 15, bonusPrize = 70, prizeCharacterId = prize, minPlayers = 5 });
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
        var daily = Db.Read(ctx => ctx.Tournaments.AsNoTracking().Single(t => t.Auto && t.Status == TournamentStatus.Scheduled));
        Assert.Equal(prize, daily.PrizeCharacterId);
        Assert.Equal((0L, 70L), (daily.EntryFee, daily.BonusPrize));
        Assert.Equal(5, daily.MinPlayers);
        Assert.Equal(TimeSpan.FromMinutes(15), daily.EndsAt - daily.StartsAt);
        Assert.Equal(prize, (await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/tournaments/daily")).GetProperty("prizeCharacterId").GetString());
        Assert.Equal("BAD_START_TIME", await TestAuth.CodeOf(await admin.PutAsJsonAsync("/api/v1/admin/tournaments/daily", new { enabled = true, startLagos = "25:00", minutes = 15, minPlayers = 5 })));

        // Edit before it starts: the prizes and name any time; its length only while nobody has entered.
        var edited = await admin.PutAsJsonAsync($"/api/v1/admin/tournaments/{daily.Id}", new { name = "Friday Showdown", bonusPrize = 90, minutes = 25 });
        Assert.True(edited.IsSuccessStatusCode, await edited.Content.ReadAsStringAsync());
        Assert.Equal("Friday Showdown", Service.Require(daily.Id).Name);
        Assert.Equal(90, Service.Require(daily.Id).BonusPrize);
        Assert.Equal(TimeSpan.FromMinutes(25), Service.Require(daily.Id).EndsAt - Service.Require(daily.Id).StartsAt);

        // Daily off: the next one (nobody entered) goes.
        (await admin.PutAsJsonAsync("/api/v1/admin/tournaments/daily", new { enabled = false, startLagos = at, minutes = 15, minPlayers = 5 })).EnsureSuccessStatusCode();
        Assert.False(Db.Read(ctx => ctx.Tournaments.AsNoTracking().Any(t => t.Auto && t.Status == TournamentStatus.Scheduled)));
    }

    [Fact]
    public void Daily_settings_saved_when_entry_cost_coins_are_free_now_with_a_pot_from_the_organisers()
    {
        var settings = _factory.Services.GetRequiredService<SettingsRepository>();
        var was = settings.Get(TournamentService.DailySettingsKey);
        try
        {
            // (Off, so that the clock running beside this test makes none of them.)
            settings.Set(TournamentService.DailySettingsKey, """{"Enabled":false,"StartLagos":"19:30","Minutes":25,"EntryFee":100,"PrizeCharacterId":null,"MinPlayers":6,"BonusPrize":0}""");
            Assert.Equal(new TournamentDailySettings(false, "19:30", 25, null, 6, Service.Options.DailyBonusPrize), Service.Daily());
            Assert.True(Service.Options.DailyBonusPrize > 0);

            // A bonus the organisers had chosen stays; one they set to nothing since then too.
            settings.Set(TournamentService.DailySettingsKey, """{"Enabled":false,"StartLagos":"19:30","Minutes":25,"EntryFee":100,"PrizeCharacterId":null,"MinPlayers":6,"BonusPrize":1200}""");
            Assert.Equal(1_200, Service.Daily().BonusPrize);
            settings.Set(TournamentService.DailySettingsKey, """{"Enabled":false,"StartLagos":"19:30","Minutes":25,"PrizeCharacterId":null,"MinPlayers":6,"BonusPrize":0}""");
            Assert.Equal(0, Service.Daily().BonusPrize);
        }
        finally
        {
            settings.Set(TournamentService.DailySettingsKey, was ?? """{"Enabled":false,"StartLagos":"20:00","Minutes":20,"PrizeCharacterId":null,"MinPlayers":4,"BonusPrize":0}""");
        }
    }

    [Fact]
    public async Task The_organisers_can_raise_the_pot_and_edit_within_the_rules()
    {
        var id = await NewTournament(pot: 60);
        var admin = await _factory.AdminAsync();
        var players = new List<HttpClient>();
        for (var i = 0; i < 3; i++)
        {
            var (c, _) = await LagosAsync($"Bonus {i}");
            (await c.PostAsync($"/api/v1/tournaments/{id}/join", null)).EnsureSuccessStatusCode();
            players.Add(c);
        }

        // People entered for this start and length: those stay; the pot, name and minimum can change.
        Assert.Equal("TOURNAMENT_HAS_ENTRANTS", await TestAuth.CodeOf(await admin.PutAsJsonAsync($"/api/v1/admin/tournaments/{id}", new { minutes = 40 })));
        Assert.Equal("TOURNAMENT_HAS_ENTRANTS", await TestAuth.CodeOf(await admin.PutAsJsonAsync($"/api/v1/admin/tournaments/{id}", new { startsAt = DateTimeOffset.UtcNow.AddHours(3) })));
        (await admin.PutAsJsonAsync($"/api/v1/admin/tournaments/{id}", new { bonusPrize = 560, name = "Big Pot Arena" })).EnsureSuccessStatusCode();
        var view = await Current(players[0]);
        Assert.Equal(560, view.GetProperty("pot").GetInt64());
        Assert.Equal(560, view.GetProperty("bonusPrize").GetInt64());
        Assert.Equal("Big Pot Arena", view.GetProperty("name").GetString());
        Assert.Contains(view.GetProperty("chat").EnumerateArray(), m => m.GetProperty("text").GetString()!.Contains("added 500 coins"));

        // Running: the bonus only goes up.
        await StartNow(id);
        Assert.Equal("BONUS_ONLY_UP", await TestAuth.CodeOf(await admin.PutAsJsonAsync($"/api/v1/admin/tournaments/{id}", new { bonusPrize = 100 })));
        Assert.Equal("TOURNAMENT_STARTED", await TestAuth.CodeOf(await admin.PutAsJsonAsync($"/api/v1/admin/tournaments/{id}", new { minPlayers = 9 })));
        (await admin.PutAsJsonAsync($"/api/v1/admin/tournaments/{id}", new { bonusPrize = 800 })).EnsureSuccessStatusCode();
        Assert.Equal(800, (await Current(players[0])).GetProperty("pot").GetInt64());

        // Nobody entered yet: the start and length can move too.
        var fresh = await NewTournament();
        var later = DateTimeOffset.UtcNow.AddHours(4);
        (await admin.PutAsJsonAsync($"/api/v1/admin/tournaments/{fresh}", new { startsAt = later, minutes = 30 })).EnsureSuccessStatusCode();
        var moved = Service.Require(fresh);
        Assert.InRange((moved.StartsAt - later).Duration().TotalSeconds, 0, 1);
        Assert.Equal(TimeSpan.FromMinutes(30), moved.EndsAt - moved.StartsAt);
    }

    [Fact]
    public async Task The_chat_is_for_entrants_one_message_every_30s_no_links_and_messages_fade()
    {
        var id = await NewTournament();
        var (a, _) = await LagosAsync("Chatty");
        var (outsider, _) = await LagosAsync("Lurker");
        (await a.PostAsync($"/api/v1/tournaments/{id}/join", null)).EnsureSuccessStatusCode();

        Assert.Equal("CHAT_ENTRANTS_ONLY", await TestAuth.CodeOf(await outsider.PostAsJsonAsync($"/api/v1/tournaments/{id}/chat", new { text = "hi" })));
        Assert.Equal("CHAT_NO_LINKS", await TestAuth.CodeOf(await a.PostAsJsonAsync($"/api/v1/tournaments/{id}/chat", new { text = "join me at www.example.com" })));
        Assert.Equal("CHAT_TOO_LONG", await TestAuth.CodeOf(await a.PostAsJsonAsync($"/api/v1/tournaments/{id}/chat", new { text = new string('a', 141) })));
        (await a.PostAsJsonAsync($"/api/v1/tournaments/{id}/chat", new { text = "Who's ready?" })).EnsureSuccessStatusCode();
        var slow = await a.PostAsJsonAsync($"/api/v1/tournaments/{id}/chat", new { text = "again" });
        Assert.Equal(HttpStatusCode.TooManyRequests, slow.StatusCode);
        Assert.Equal("CHAT_SLOW_DOWN", await TestAuth.CodeOf(slow));

        var chat = (await Current(a)).GetProperty("chat").EnumerateArray().ToList();
        Assert.Contains(chat, m => m.GetProperty("text").GetString() == "Who's ready?" && m.GetProperty("kind").GetString() == "player");
        Assert.Contains(chat, m => m.GetProperty("kind").GetString() == "system");
        Assert.NotNull((await Current(a)).GetProperty("me").GetProperty("chatAvailableAt").GetString());

        // Gone after their lifetime (3s here).
        await Task.Delay(3500);
        Assert.DoesNotContain((await Current(a)).GetProperty("chat").EnumerateArray(), m => m.GetProperty("text").GetString() == "Who's ready?");
    }
}
