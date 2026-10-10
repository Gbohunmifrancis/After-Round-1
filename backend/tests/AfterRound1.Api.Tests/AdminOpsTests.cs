using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Content;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Rules;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

public sealed class AdminOpsFactory : ClockFactory;

/// <summary>Admin gifts and take-backs (items and coins), in-app notices, the admin presence list, and the 7-day streak character.</summary>
public class AdminOpsTests : IClassFixture<AdminOpsFactory>
{
    private const string Streak = "char-mai-gadi";
    private readonly AdminOpsFactory _factory;

    public AdminOpsTests(AdminOpsFactory factory) => _factory = factory;

    private T S<T>() where T : notnull => _factory.Services.GetRequiredService<T>();

    private static async Task<JsonElement> Json(HttpResponseMessage res)
    {
        var body = await res.Content.ReadAsStringAsync();
        Assert.True(res.IsSuccessStatusCode, $"{(int)res.StatusCode} {body}");
        return JsonDocument.Parse(body).RootElement;
    }

    [Fact]
    public async Task Admin_gifts_a_skin_and_a_character_idempotently_and_the_player_is_told()
    {
        _factory.Clock.Fixed = null;
        var admin = await _factory.AdminAsync();
        var (player, id) = await _factory.PlayerAsync("Lucky");

        var gift = await Json(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items", new { itemId = "hand-gold-palm", reason = "Tournament prize", idempotencyKey = "k-gift-1" }));
        Assert.False(gift.GetProperty("replayed").GetBoolean());
        // The same request again (a retry): the first result, nothing twice.
        var again = await Json(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items", new { itemId = "hand-gold-palm", reason = "Tournament prize", idempotencyKey = "k-gift-1" }));
        Assert.True(again.GetProperty("replayed").GetBoolean());
        // A new request for something they already own is refused.
        Assert.Equal("ALREADY_OWNED", await TestAuth.CodeOf(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items", new { itemId = "hand-gold-palm", reason = "again", idempotencyKey = "k-gift-2" })));
        Assert.Equal("REASON_REQUIRED", await TestAuth.CodeOf(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items", new { itemId = "outfit-market-queen", reason = " " })));
        Assert.Equal("NOT_GIFTABLE", await TestAuth.CodeOf(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items", new { itemId = "coins-500", reason = "x" })));
        // A streak-only character can be gifted.
        await Json(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items", new { itemId = Streak, reason = "Lost their streak to an outage", idempotencyKey = "k-gift-3" }));

        Assert.Equal(1, S<Db>().Read(ctx => ctx.Inventory.Count(i => i.PlayerId == id && i.ItemId == "hand-gold-palm")));
        Assert.Equal(2, S<Db>().Read(ctx => ctx.ItemGrants.Count(g => g.PlayerId == id)));
        Assert.Equal(2, S<Db>().Read(ctx => ctx.AdminAudit.Count(a => a.Target == id && a.Action == "item.gift")));

        var shop = await player.GetFromJsonAsync<JsonElement>("/api/v1/shop/catalog");
        Assert.True(shop.EnumerateArray().First(i => i.GetProperty("id").GetString() == "hand-gold-palm").GetProperty("owned").GetBoolean());
        Assert.True(shop.EnumerateArray().First(i => i.GetProperty("id").GetString() == Streak).GetProperty("owned").GetBoolean());
        (await player.PostAsJsonAsync("/api/v1/shop/equip", new { itemId = Streak })).EnsureSuccessStatusCode();

        var notices = await player.GetFromJsonAsync<JsonElement>("/api/v1/me/notices");
        Assert.Equal(new[] { "gift", "gift" }, notices.EnumerateArray().Select(n => n.GetProperty("kind").GetString()));
        Assert.Contains("Owambe Gold", notices[0].GetProperty("title").GetString());
        await Json(await player.PostAsJsonAsync("/api/v1/me/notices/ack", new { ids = (string[]?)null }));
        Assert.Equal(0, (await player.GetFromJsonAsync<JsonElement>("/api/v1/me/notices")).GetArrayLength());

        var detail = await admin.GetFromJsonAsync<JsonElement>($"/api/v1/admin/players/{id}");
        var inv = detail.GetProperty("inventory").EnumerateArray().ToList();
        Assert.Contains(inv, i => i.GetProperty("itemId").GetString() == "hand-gold-palm" && i.GetProperty("source").GetString() == "gift");
        Assert.Contains(inv, i => i.GetProperty("itemId").GetString() == Streak && i.GetProperty("equipped").GetBoolean());
        Assert.Contains(inv, i => i.GetProperty("itemId").GetString() == "hand-classic" && i.GetProperty("default").GetBoolean());
    }

    [Fact]
    public async Task Taking_back_an_equipped_item_unequips_it_and_starter_items_stay()
    {
        _factory.Clock.Fixed = null;
        var admin = await _factory.AdminAsync();
        var (player, id) = await _factory.PlayerAsync("Unlucky");
        await Json(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items", new { itemId = "hand-benin-bronze", reason = "Promo", idempotencyKey = "t-1" }));
        await Json(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items", new { itemId = "char-kechi", reason = "Promo", idempotencyKey = "t-2" }));
        (await player.PostAsJsonAsync("/api/v1/shop/equip", new { itemId = "hand-benin-bronze" })).EnsureSuccessStatusCode();
        (await player.PostAsJsonAsync("/api/v1/shop/equip", new { itemId = "char-kechi" })).EnsureSuccessStatusCode();

        var back = await Json(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items/hand-benin-bronze/take-back", new { reason = "Given by mistake", idempotencyKey = "t-3" }));
        Assert.True(back.GetProperty("unequipped").GetBoolean());
        Assert.Equal("hand-classic", back.GetProperty("equippedNow").GetString());
        var replay = await Json(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items/hand-benin-bronze/take-back", new { reason = "Given by mistake", idempotencyKey = "t-3" }));
        Assert.True(replay.GetProperty("replayed").GetBoolean());
        Assert.Equal("NOT_OWNED", await TestAuth.CodeOf(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items/hand-benin-bronze/take-back", new { reason = "again", idempotencyKey = "t-4" })));
        Assert.Equal("DEFAULT_ITEM", await TestAuth.CodeOf(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items/hand-classic/take-back", new { reason = "no", idempotencyKey = "t-5" })));
        Assert.Equal("IDEMPOTENCY_KEY_REUSED", await TestAuth.CodeOf(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items/char-kechi/take-back", new { reason = "x", idempotencyKey = "t-3" })));

        await Json(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items/char-kechi/take-back", new { reason = "Promo ended", idempotencyKey = "t-6" }));
        var me = await player.GetFromJsonAsync<JsonElement>("/api/v1/me");
        Assert.Equal("hand-classic", me.GetProperty("player").GetProperty("equippedHandSkin").GetString());
        var stored = S<Db>().Read(ctx => ctx.Players.AsNoTracking().First(p => p.Id == id));
        Assert.Equal("hand-classic", stored.EquippedHandSkin);
        Assert.Null(stored.EquippedCharacter);
        Assert.Equal(0, S<Db>().Read(ctx => ctx.Inventory.Count(i => i.PlayerId == id)));
        Assert.Equal("NOT_OWNED", await TestAuth.CodeOf(await player.PostAsJsonAsync("/api/v1/shop/equip", new { itemId = "hand-benin-bronze" })));

        var notices = (await player.GetFromJsonAsync<JsonElement>("/api/v1/me/notices")).EnumerateArray().Select(n => n.GetProperty("kind").GetString()).ToList();
        Assert.Equal(new[] { "gift", "gift", "take_back", "take_back" }, notices);
    }

    [Fact]
    public async Task Coin_grants_and_deductions_are_idempotent_and_announced()
    {
        _factory.Clock.Fixed = null;
        var admin = await _factory.AdminAsync();
        var (player, id) = await _factory.PlayerAsync("Coin Count");
        var before = S<EconomyService>().GetBalance(id).GameCoinsAvailable;
        for (var i = 0; i < 2; i++)
        {
            await Json(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/coins", new { amount = 500, reason = "Bug bounty", idempotencyKey = "c-1" }));
        }

        await Json(await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/coins", new { amount = -200, reason = "Correction", idempotencyKey = "c-2" }));
        Assert.Equal(before + 300, S<EconomyService>().GetBalance(id).GameCoinsAvailable);
        Assert.Equal(2, S<Db>().Read(ctx => ctx.Ledger.Count(e => e.PlayerId == id && e.ReasonCode == "admin_adjustment")));
        var notices = (await player.GetFromJsonAsync<JsonElement>("/api/v1/me/notices")).EnumerateArray().ToList();
        Assert.Equal(new[] { "coins_granted", "coins_removed" }, notices.Select(n => n.GetProperty("kind").GetString()));
        Assert.Equal(500, notices[0].GetProperty("coins").GetInt64());
    }

    [Fact]
    public async Task Admin_players_list_shows_presence_and_last_seen_with_filters_and_sorting()
    {
        _factory.Clock.Fixed = null;
        var admin = await _factory.AdminAsync();
        var (_, online) = await _factory.PlayerAsync("Here Now");
        var (_, away) = await _factory.PlayerAsync("Long Gone");
        var store = S<InMemoryStore>();
        store.Players[away].LastSeenAt = DateTimeOffset.UtcNow.AddDays(-3);
        S<PresenceService>().Connected(online);
        try
        {
            var list = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/players?status=online&role=player&sort=lastSeen");
            var rows = list.GetProperty("players").EnumerateArray().ToList();
            Assert.Contains(rows, r => r.GetProperty("player").GetProperty("playerId").GetString() == online && r.GetProperty("player").GetProperty("status").GetString() == "Online");
            Assert.DoesNotContain(rows, r => r.GetProperty("player").GetProperty("playerId").GetString() == away);
            Assert.True(list.GetProperty("byStatus").GetProperty("Online").GetInt32() >= 1);

            var offline = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/players?status=Offline&sort=lastSeenAsc&role=humans");
            var first = offline.GetProperty("players").EnumerateArray().Select(r => r.GetProperty("player")).ToList();
            Assert.Contains(first, p => p.GetProperty("playerId").GetString() == away);
            var seen = first.Select(p => p.GetProperty("lastSeenAt").GetDateTimeOffset()).ToList();
            Assert.Equal(seen.OrderBy(x => x), seen);
            Assert.All(first, p => Assert.False(p.GetProperty("isBot").GetBoolean()));
        }
        finally
        {
            S<PresenceService>().Disconnected(online);
        }
    }

    // ------------------------------------------------------------------ the 7-day streak

    private Player NewAccount(string name)
    {
        var u = TestAuth.UniqueUsername("st");
        return S<AccountService>().Register(new RegisterRequest(Email: $"{u}@test.local", Password: AppFactory.Password, Username: u, DisplayName: name, AvatarId: null, AcceptTerms: true));
    }

    private bool Owns(Player p) => S<ShopService>().Owns(p.Id, S<InMemoryStore>().Catalog[Streak]);

    [Fact]
    public void The_streak_character_unlocks_exactly_on_the_seventh_consecutive_day()
    {
        var daily = S<DailyRewardService>();
        // Claims alternate late evening (23:30) and just after midnight (00:30) in Lagos: still one claim per consecutive calendar day.
        static DateTimeOffset At(int day) => new(2030, 6, day, day % 2 == 1 ? 23 : 0, 30, 0, TimeSpan.FromHours(1));
        _factory.Clock.Fixed = At(1);
        var p = NewAccount("Faithful");
        Assert.Equal(new StreakRewardView(Streak, "Mai Gadi Sule", S<InMemoryStore>().Catalog[Streak].Description, "/assets/characters/mai-gadi.webp", "Steady Breath",
            Powers.Description(PowerKind.SteadyBreath), 7, 0, false), daily.Status(p).Reward);
        for (var day = 1; day <= 6; day++)
        {
            _factory.Clock.Fixed = At(day);
            var r = daily.Claim(p);
            Assert.Equal(day, r.Streak);
            Assert.Null(r.Unlocked);
            Assert.Equal(day, r.Status.Reward!.Progress);
            Assert.False(Owns(p));
        }

        _factory.Clock.Fixed = At(7);
        var seventh = daily.Claim(p);
        Assert.Equal(7, seventh.Streak);
        Assert.Equal(Streak, seventh.Unlocked!.Id);
        Assert.True(seventh.Status.Reward!.Unlocked);
        Assert.True(Owns(p));
        Assert.Equal("streak", S<Db>().Read(ctx => ctx.Inventory.First(i => i.PlayerId == p.Id && i.ItemId == Streak)).Source);
        Assert.Equal(1, S<Db>().Read(ctx => ctx.Notices.Count(n => n.PlayerId == p.Id && n.Kind == "streak_unlock")));
        // Its perk is Steady Breath (passive), only Steady Breath.
        S<PlayerRepository>().Update(p, x => x.EquippedCharacter = Streak);
        Assert.Equal(new[] { new PowerGrant(PowerKind.SteadyBreath, 1) }, S<ContentService>().PowersFor(p));
        // Not for sale, and the shop says how to earn it.
        var other = NewAccount("Buyer");
        S<EconomyService>().Post(other.Id, Currency.GameCoins, 50_000, "admin_adjustment", "test", "t", $"t:{other.Id}");
        var ex = Assert.Throws<ApiException>(() => S<ShopService>().Purchase(other, Streak, "buy-it"));
        Assert.Equal("NOT_FOR_SALE", ex.Code);
        var view = S<ShopService>().Catalog(other).Single(i => i.Id == Streak);
        Assert.False(view.Owned);
        Assert.Equal(StreakRewards.UnlockCode, view.Unlock);
        Assert.Contains("7-day streak", view.UnlockHint);
    }

    [Fact]
    public void A_missed_day_resets_the_streak_and_the_unlock_happens_once_only()
    {
        var daily = S<DailyRewardService>();
        _factory.Clock.Fixed = new DateTimeOffset(2030, 7, 1, 12, 0, 0, TimeSpan.FromHours(1));
        var p = NewAccount("Forgetful");
        foreach (var _ in Enumerable.Range(0, 5))
        {
            daily.Claim(p);
            _factory.Clock.Advance(TimeSpan.FromDays(1));
        }

        Assert.Equal(5, p.DailyStreak);
        Assert.Equal("ALREADY_CLAIMED", Assert.Throws<ApiException>(() => { daily.Claim(p); daily.Claim(p); }).Code);
        // Skipped a whole day: the streak shows 0 and the next claim starts again at 1.
        _factory.Clock.Advance(TimeSpan.FromDays(2));
        Assert.Equal(0, daily.Status(p).Streak);
        Assert.Equal(0, daily.Status(p).Reward!.Progress);
        Assert.Equal(1, daily.Claim(p).Streak);
        for (var day = 2; day <= 7; day++)
        {
            _factory.Clock.Advance(TimeSpan.FromDays(1));
            var r = daily.Claim(p);
            Assert.Equal(day, r.Streak);
            Assert.Equal(day == 7, r.Unlocked is not null);
        }

        Assert.True(Owns(p));
        // An admin takes it back; a second full streak doesn't bring it back (once per player, ever), nor does day 8.
        S<ItemGrantService>().TakeBack(p, Streak, "Testing", "@admin", "once-only");
        for (var day = 8; day <= 15; day++)
        {
            _factory.Clock.Advance(TimeSpan.FromDays(1));
            Assert.Null(daily.Claim(p).Unlocked);
        }

        Assert.False(Owns(p));
        Assert.Equal(1, S<Db>().Read(ctx => ctx.ItemGrants.Count(g => g.PlayerId == p.Id && g.Source == "streak")));
    }

    [Fact]
    public async Task Players_list_hides_guests_and_tells_web_from_mobile()
    {
        // Real time: another test moves this host's clock days ahead, and sign-in tokens dated in the future are refused.
        _factory.Clock.Fixed = null;
        var admin = await _factory.AdminAsync();
        var (_, webId) = await _factory.PlayerAsync("Web Only Wale");
        var (_, phoneId) = await _factory.PlayerAsync("Phone Only Funke");
        var (_, bothId) = await _factory.PlayerAsync("Both Apps Bisi");
        var anon = _factory.CreateClient();
        var guest = await (await anon.PostAsJsonAsync("/api/v1/auth/guest", new { })).Content.ReadFromJsonAsync<JsonElement>();
        var guestId = guest.GetProperty("player").GetProperty("id").GetString();

        var tracker = S<AfterRound1.Api.Analytics.ActivityTracker>();
        tracker.SeenOn(webId, AfterRound1.Api.Infrastructure.ClientPlatform.Web);
        tracker.SeenOn(phoneId, AfterRound1.Api.Infrastructure.ClientPlatform.Android);
        tracker.SeenOn(bothId, AfterRound1.Api.Infrastructure.ClientPlatform.Web);
        tracker.SeenOn(bothId, AfterRound1.Api.Infrastructure.ClientPlatform.Android);
        tracker.FlushPlatforms();
        S<AfterRound1.Api.Analytics.PlatformIndex>().Invalidate();

        static List<string?> Ids(JsonElement page) => page.GetProperty("players").EnumerateArray().Select(r => r.GetProperty("player").GetProperty("playerId").GetString()).ToList();

        // People = signed-up accounts: the guest is left out of the list and the counts, and shows up only under role=guest.
        var people = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/players?role=humans&take=200&q=" + Uri.EscapeDataString("Web Only Wale"));
        Assert.Contains(webId, Ids(people));
        var everyone = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/players?role=humans&take=200");
        Assert.DoesNotContain(guestId, Ids(everyone));
        Assert.True(everyone.GetProperty("guests").GetInt32() >= 1);
        var guests = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/players?role=guest&take=200&q=" + guestId);
        Assert.Contains(guestId, Ids(guests));

        // The app filter, and each row's apps.
        var web = Ids(await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/players?role=humans&platform=web&take=200"));
        var mobile = Ids(await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/players?role=humans&platform=mobile&take=200"));
        var both = Ids(await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/players?role=humans&platform=both&take=200"));
        Assert.Contains(webId, web);
        Assert.DoesNotContain(phoneId, web);
        Assert.Contains(phoneId, mobile);
        Assert.DoesNotContain(webId, mobile);
        Assert.Equal([bothId], both.Where(id => id == bothId || id == webId || id == phoneId).ToList());

        var row = (await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/players?role=humans&take=200&q=" + Uri.EscapeDataString("Both Apps Bisi")))
            .GetProperty("players").EnumerateArray().Single(r => r.GetProperty("player").GetProperty("playerId").GetString() == bothId);
        Assert.Equal(["android", "web"], row.GetProperty("platforms").EnumerateArray().Select(x => x.GetString()).ToList());
        Assert.True(everyone.GetProperty("apps").GetProperty("both").GetInt32() >= 0);
    }
}
