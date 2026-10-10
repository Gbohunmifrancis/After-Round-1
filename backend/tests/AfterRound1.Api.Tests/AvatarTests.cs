using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Content;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

public sealed class AvatarFactory : AppFactory;

/// <summary>Starter faces at sign-up, character pictures only for owners (following re-arts and take-backs), and admin-edited character kits.</summary>
public class AvatarTests : IClassFixture<AvatarFactory>
{
    private readonly AvatarFactory _factory;

    public AvatarTests(AvatarFactory factory) => _factory = factory;

    private T S<T>() where T : notnull => _factory.Services.GetRequiredService<T>();

    private static async Task<JsonElement> Me(HttpClient c) => (await c.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("player");

    [Fact]
    public async Task Sign_up_only_gives_starter_faces()
    {
        var client = _factory.CreateClient();
        var username = TestAuth.UniqueUsername("face");
        var res = await client.PostAsJsonAsync("/api/v1/auth/register",
            new { email = $"{username}@test.local", password = AppFactory.Password, username, displayName = "Look Alike", avatarId = "avatar-7", acceptTerms = true });
        var doc = await res.Content.ReadFromJsonAsync<JsonElement>();
        var avatar = doc.GetProperty("player").GetProperty("avatarId").GetString();
        Assert.True(AvatarService.IsStarter(avatar), $"{avatar} is not a starter face");

        var guest = await (await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/guest", new { avatarId = "/assets/characters/kechi.webp" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(AvatarService.IsStarter(guest.GetProperty("player").GetProperty("avatarId").GetString()));

        // The sign-up page's teaser works before anyone signs in: characters with powers, never story-only ones.
        var featured = await _factory.CreateClient().GetFromJsonAsync<JsonElement>("/api/v1/characters/featured");
        Assert.InRange(featured.GetArrayLength(), 1, 4);
        Assert.All(featured.EnumerateArray(), c => Assert.True(c.GetProperty("priceGameCoins").GetInt64() > 0));
    }

    [Fact]
    public async Task Character_pictures_are_for_owners_and_follow_the_character()
    {
        var admin = await _factory.AdminAsync();
        var (me, id) = await _factory.PlayerAsync("Picture Picker");

        var options = await me.GetFromJsonAsync<JsonElement>("/api/v1/me/avatars");
        Assert.Equal(8, options.GetProperty("starters").GetArrayLength());
        var kechi = options.GetProperty("characters").EnumerateArray().Single(c => c.GetProperty("characterId").GetString() == "char-kechi");
        Assert.False(kechi.GetProperty("owned").GetBoolean());

        // Not a choice: an old look-alike face, or a character they don't own.
        Assert.Equal("INVALID_AVATAR", await TestAuth.CodeOf(await me.PutAsJsonAsync("/api/v1/me", new { avatarId = "avatar-7" })));
        Assert.Equal(HttpStatusCode.Forbidden, (await me.PutAsJsonAsync("/api/v1/me", new { avatarId = "char:char-kechi" })).StatusCode);

        (await me.PutAsJsonAsync("/api/v1/me", new { avatarId = "avatar-10" })).EnsureSuccessStatusCode();
        Assert.Equal("avatar-10", (await Me(me)).GetProperty("avatarId").GetString());

        // Owned: the picture is usable, and an admin re-art reaches it.
        (await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items", new { itemId = "char-kechi", reason = "Picture test", idempotencyKey = $"pic-{id}" })).EnsureSuccessStatusCode();
        (await me.PutAsJsonAsync("/api/v1/me", new { avatarId = "char:char-kechi" })).EnsureSuccessStatusCode();
        var original = S<InMemoryStore>().Catalog["char-kechi"];
        Assert.Equal(AvatarService.ArtOf(original), (await Me(me)).GetProperty("avatarId").GetString());
        try
        {
            (await admin.PutAsJsonAsync("/api/v1/admin/catalog/char-kechi", new { category = "Character", name = original.Name, assetUrl = "/assets/characters/winner.webp", assets = new Dictionary<string, string>() }))
                .EnsureSuccessStatusCode();
            Assert.Equal("/assets/characters/winner.webp", (await Me(me)).GetProperty("avatarId").GetString());

            // Taken back: back on a starter face.
            (await admin.PostAsJsonAsync($"/api/v1/admin/players/{id}/items/char-kechi/take-back", new { reason = "Picture test", idempotencyKey = $"pic-back-{id}" })).EnsureSuccessStatusCode();
            Assert.True(AvatarService.IsStarter((await Me(me)).GetProperty("avatarId").GetString()));
        }
        finally
        {
            (await admin.PutAsJsonAsync("/api/v1/admin/catalog/char-kechi", new { category = "Character", name = original.Name, assetUrl = original.AssetUrl, assets = original.Assets })).EnsureSuccessStatusCode();
        }
    }

    [Fact]
    public async Task Admins_edit_a_characters_personality_and_it_reaches_the_game()
    {
        var admin = await _factory.AdminAsync();
        var store = S<InMemoryStore>();
        Assert.Equal(20, CharacterKits.Perk(store.Catalog, "char-oga-orbit", PerkKind.CoinBoost));
        try
        {
            var kit = new
            {
                title = "The Orbit King",
                frame = "royal",
                entrance = "Oga Orbit has landed.",
                taunts = new[] { "Too fast!", "Orbit complete." },
                victory = "Back to space.",
                perks = new[] { new { kind = "CoinBoost", value = 35 }, new { kind = "StreakShield", value = 1 } },
            };
            (await admin.PutAsJsonAsync("/api/v1/admin/catalog/char-oga-orbit", new { category = "Character", name = store.Catalog["char-oga-orbit"].Name, kit })).EnsureSuccessStatusCode();
            Assert.Equal(35, CharacterKits.Perk(store.Catalog, "char-oga-orbit", PerkKind.CoinBoost));
            Assert.Equal(1, CharacterKits.Perk(store.Catalog, "char-oga-orbit", PerkKind.StreakShield));
            var view = (await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/catalog")).EnumerateArray().Single(i => i.GetProperty("id").GetString() == "char-oga-orbit");
            Assert.Equal("The Orbit King", view.GetProperty("kit").GetProperty("title").GetString());

            // Out of range, or an unknown frame, is refused.
            var bad = new { title = "x", frame = "rainbow", entrance = "x", taunts = new[] { "x" }, victory = "x", perks = Array.Empty<object>() };
            Assert.Equal("INVALID_KIT", await TestAuth.CodeOf(await admin.PutAsJsonAsync("/api/v1/admin/catalog/char-oga-orbit", new { category = "Character", name = "Oga Orbit", kit = bad })));
            var greedy = new { title = "x", frame = "royal", entrance = "x", taunts = new[] { "x" }, victory = "x", perks = new[] { new { kind = "CoinBoost", value = 500 } } };
            Assert.Equal("INVALID_KIT", await TestAuth.CodeOf(await admin.PutAsJsonAsync("/api/v1/admin/catalog/char-oga-orbit", new { category = "Character", name = "Oga Orbit", kit = greedy })));
        }
        finally
        {
            // Reset goes back to the default written in code.
            (await admin.PutAsJsonAsync("/api/v1/admin/catalog/char-oga-orbit", new { category = "Character", name = store.Catalog["char-oga-orbit"].Name, resetKit = true })).EnsureSuccessStatusCode();
        }

        Assert.Equal(20, CharacterKits.Perk(store.Catalog, "char-oga-orbit", PerkKind.CoinBoost));
    }
}
