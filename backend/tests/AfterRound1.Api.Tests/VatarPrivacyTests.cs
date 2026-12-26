using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Payments;
using AfterRound1.Api.Persistence;
using AfterRound1.Api.Social;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

/// <summary>
/// Vatar's Developer Agreement (sections 4, 8 and 11): no tracking, fingerprinting or profiling of its players. About someone who came in
/// from Lagos Life the game keeps their game and nothing about their device, browser or network; and it doesn't use the world's name.
/// </summary>
public class VatarPrivacyTests : IClassFixture<VatarFactory>
{
    private const string Browser = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
    private readonly VatarFactory _factory;

    public VatarPrivacyTests(VatarFactory factory) => _factory = factory;

    private Db Db => _factory.Services.GetRequiredService<Db>();

    /// <summary>A browser that sends everything the web app can send about itself.</summary>
    private HttpClient Phone()
    {
        var c = _factory.CreateClient();
        c.DefaultRequestHeaders.Add(ClientInfo.DeviceHeader, Guid.NewGuid().ToString("N"));
        c.DefaultRequestHeaders.Add(ClientInfo.FingerprintHeader, "0123456789abcdef0123456789abcdef");
        c.DefaultRequestHeaders.UserAgent.ParseAdd(Browser);
        return c;
    }

    private static async Task<JsonElement> Post(HttpClient c, string path, object body)
    {
        var res = await c.PostAsJsonAsync(path, body);
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        return await res.Content.ReadFromJsonAsync<JsonElement>();
    }

    private (int Sightings, int Agents) KeptAbout(string playerId) => Db.Read(ctx => (
        ctx.DeviceSightings.Count(s => s.PlayerId == playerId),
        ctx.RefreshTokens.Count(t => t.PlayerId == playerId && t.UserAgent != null) + ctx.Feedback.Count(f => f.PlayerId == playerId && f.UserAgent != null)));

    [Fact]
    public async Task Nothing_about_a_Lagos_Life_players_device_or_network_is_kept()
    {
        var phone = Phone();
        var opened = new { session = $"sess|{VatarMode.Live}|p_{Guid.NewGuid():N}|Private Ada" };
        var first = await Post(phone, "/api/v1/auth/vatar", opened);
        var id = first.GetProperty("player").GetProperty("id").GetString()!;
        // Opening the game again, a longer sitting, and a note to the developer.
        var again = await Post(phone, "/api/v1/auth/vatar", opened);
        Assert.Equal(id, again.GetProperty("player").GetProperty("id").GetString());
        var renewed = await Post(phone, "/api/v1/auth/refresh", new { refreshToken = again.GetProperty("refreshToken").GetString() });
        phone.DefaultRequestHeaders.Authorization = new("Bearer", renewed.GetProperty("accessToken").GetString());
        await Post(phone, "/api/v1/feedback", new { kind = "idea", message = "More slaps please" });
        Assert.Equal((0, 0), KeptAbout(id));

        // On our own site the same calls are how one person is kept from making a crowd of accounts.
        var browser = Phone();
        var name = TestAuth.UniqueUsername();
        var web = await Post(browser, "/api/v1/auth/register", new { email = $"{name}@test.local", password = AppFactory.Password, username = name, displayName = "Web Ada", acceptTerms = true });
        var (sightings, agents) = KeptAbout(web.GetProperty("player").GetProperty("id").GetString()!);
        Assert.True(sightings > 0 && agents > 0);
    }

    [Fact]
    public async Task What_was_kept_about_them_before_is_forgotten_and_web_players_keep_theirs()
    {
        var lagos = (await Post(_factory.CreateClient(), "/api/v1/auth/vatar", new { session = $"sess|{VatarMode.Live}|p_{Guid.NewGuid():N}|Old Friend" })).GetProperty("player").GetProperty("id").GetString()!;
        var (_, web) = await _factory.PlayerAsync("Web Friend");
        var now = DateTimeOffset.UtcNow;
        var day = DateOnly.FromDateTime(now.UtcDateTime);
        Db.Tx(ctx =>
        {
            foreach (var id in new[] { lagos, web })
            {
                ctx.DeviceSightings.Add(new DeviceSighting { PlayerId = id, Kind = "login", DeviceId = "device-of-long-ago-0001", Fingerprint = "0123456789abcdef", Ip = "203.0.113.7", UserAgent = Browser, At = now });
                ctx.RefreshTokens.Add(new RefreshToken { Id = Ids.New("rt"), PlayerId = id, FamilyId = Ids.New("fam"), TokenHash = Guid.NewGuid().ToString("N"), CreatedAt = now, ExpiresAt = now.AddDays(1), UserAgent = Browser });
                ctx.Feedback.Add(new FeedbackRow { Id = Ids.New("fb"), PlayerId = id, Kind = "idea", Message = "Hello", Platform = "web", UserAgent = Browser, CreatedAt = now });
                ctx.Sessions.Add(new PlayerSession { Id = Ids.New("ses"), PlayerId = id, StartedAt = now, LastSeenAt = now });
                ctx.PlatformDays.Add(new PlayerPlatformDay { PlayerId = id, Day = day.AddDays(-9), Platform = ClientPlatform.Web, FirstSeenAt = now });
                ctx.MatchPlatforms.Add(new MatchPlatform { MatchId = "m-long-ago", PlayerId = id, Platform = ClientPlatform.Web, Day = day, JoinedAt = now });
                ctx.ActivityDays.Add(new PlayerActivityDay { PlayerId = id, Day = day.AddDays(-9), FirstSeenAt = now });
            }
        });

        Db.Tx(ctx => ctx.Database.ExecuteSqlRaw(VatarRules.ForgetSql));

        int Rows(string id) => Db.Read(ctx => ctx.Sessions.Count(s => s.PlayerId == id) + ctx.PlatformDays.Count(d => d.PlayerId == id)
            + ctx.MatchPlatforms.Count(m => m.PlayerId == id) + ctx.ActivityDays.Count(d => d.PlayerId == id && d.Day == day.AddDays(-9)));
        Assert.Equal((0, 0), KeptAbout(lagos));
        Assert.Equal(0, Rows(lagos));
        var (sightings, agents) = KeptAbout(web);
        Assert.True(sightings > 0 && agents >= 2);
        Assert.Equal(4, Rows(web));
        // Their notes themselves stay.
        Assert.Equal(1, Db.Read(ctx => ctx.Feedback.Count(f => f.PlayerId == lagos)));
    }

    [Fact]
    public void Texts_written_into_rows_no_longer_carry_the_worlds_name()
    {
        var crown = LagosLifeEconomy.CrownItemId;
        var before = "The Crown of Lagos. Lagos Life players only: win the week on the Lagos Life board and Adé Eko is yours free. Slaps land harder.";
        var id = _factory.Services.GetRequiredService<AccountService>().VatarSignIn(new VatarPlayer($"t_{Guid.NewGuid():N}", "Early Player", VatarMode.Test)).Id;
        Db.Tx(ctx =>
        {
            ctx.Players.Where(p => p.Id == id).ExecuteUpdate(u => u.SetProperty(p => p.Tagline, "Came through from Lagos Life."));
            ctx.Catalog.Where(i => i.Id == crown).ExecuteUpdate(u => u.SetProperty(i => i.Description, before));
        });

        Db.Tx(ctx => ctx.Database.ExecuteSqlRaw(VatarRules.NamesSql));

        Assert.Equal("", Db.Read(ctx => ctx.Players.Where(p => p.Id == id).Select(p => p.Tagline).Single()));
        Assert.Equal("The Crown of Lagos: win the week on the board and Adé Eko is yours free. Slaps land harder.",
            Db.Read(ctx => ctx.Catalog.Where(i => i.Id == crown).Select(i => i.Description).Single()));
    }

    /// <summary>A pack of coins gives coins. Its text may say what they are enough for, if they are, and never sound as if that came with them.</summary>
    [Fact]
    public void A_coin_pack_says_what_it_is_truly_enough_for()
    {
        var shop = CatalogSeed.Items.Where(i => i.Unlock is null).ToList();
        CatalogItem Pack(string id) => shop.Single(i => i.Id == id);
        long Dearest(Func<CatalogItem, bool> of) => shop.Where(of).Max(i => i.PriceGameCoins);
        Assert.Equal("A small top-up towards your next hand.", Pack("coins-500").Description);
        foreach (var (id, says, dearest) in new[]
                 {
                     ("coins-1200", "Enough for Kechi, or for a Common hand with change.", Dearest(i => i.Name == "Kechi" || i is { Category: CatalogCategory.HandSkin, Tier: ItemTier.Common })),
                     ("coins-3000", "Enough for any Rare character or hand.", Dearest(i => i is { Category: CatalogCategory.HandSkin or CatalogCategory.Character, Tier: ItemTier.Rare })),
                     ("coins-10000", "Enough for a Legendary, like Madam Koi-Koi.", Dearest(i => i.Name == "Madam Koi-Koi")),
                     ("coins-25000", "Enough for a Mythic hand, or for The Conductor and more.", Dearest(i => i.Name == "The Conductor" || i is { Category: CatalogCategory.HandSkin, Tier: ItemTier.Mythic })),
                 })
        {
            Assert.Equal(says, Pack(id).Description);
            Assert.True(Pack(id).GrantsGameCoins >= dearest, $"{id}: {dearest}");
        }

        Db.Tx(ctx =>
        {
            ctx.Catalog.Where(i => i.Id == "coins-500").ExecuteUpdate(u => u.SetProperty(i => i.Description, "Starter pack: a Common hand or a chant."));
            ctx.Catalog.Where(i => i.Id == "coins-1200").ExecuteUpdate(u => u.SetProperty(i => i.Description, "Written by an admin."));
        });
        Db.Tx(ctx => ctx.Database.ExecuteSqlRaw(VatarRules.NamesSql));

        string Says(string id) => Db.Read(ctx => ctx.Catalog.Where(i => i.Id == id).Select(i => i.Description).Single());
        Assert.Equal("A small top-up towards your next hand.", Says("coins-500"));
        Assert.Equal("Written by an admin.", Says("coins-1200"));
        Db.Tx(ctx => ctx.Catalog.Where(i => i.Id == "coins-1200").ExecuteUpdate(u => u.SetProperty(i => i.Description, "Enough for Kechi, or for a Common hand with change.")));
    }

    /// <summary>Section 11 of the agreement: "Available in Lagos Life" is the one way we may use the name.</summary>
    [Fact]
    public async Task Nothing_the_game_says_to_a_player_uses_the_worlds_name()
    {
        Assert.DoesNotContain(CatalogSeed.Items, i => i.Description.Contains("Lagos Life") || i.Name.Contains("Lagos Life"));
        Assert.DoesNotContain(MissionService.Pool, m => m.Title.Contains("Lagos Life"));
        var ada = await Post(_factory.CreateClient(), "/api/v1/auth/vatar", new { session = $"sess|{VatarMode.Live}|p_{Guid.NewGuid():N}|Ada" });
        Assert.DoesNotContain("Lagos Life", ada.GetProperty("player").GetRawText());

        var (web, _) = await _factory.PlayerAsync("Outside");
        foreach (var refused in new[]
                 {
                     await web.PostAsync("/api/v1/vatar/purchases/pur_1/claim", null),
                     await web.PostAsync("/api/v1/vatar/matches/m_1/play", null),
                     await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/vatar", new { session = "nobody" }),
                 })
        {
            Assert.False(refused.IsSuccessStatusCode);
            Assert.DoesNotContain("Lagos Life", await refused.Content.ReadAsStringAsync());
        }
    }

    [Fact]
    public void Error_reports_name_no_Lagos_Life_player()
    {
        Assert.Null(SentryPlayer.IdFor("plr_test123", ClientPlatform.LagosLife));
        Assert.Equal(SentryPlayer.ScrambledId("plr_test123"), SentryPlayer.IdFor("plr_test123", ClientPlatform.Web));
    }
}
