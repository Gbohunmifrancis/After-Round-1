using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Payments;

namespace AfterRound1.Api.Tests;

/// <summary>
/// Vatar's Developer Agreement, section 4: a game there poses as nobody, no person, no brand, not Vatar and none of its worlds. So the
/// names of famous people aren't sold to players of a world, and no player can call themselves Vatar or Lagos Life.
/// </summary>
public class VatarNamesTests : IClassFixture<VatarFactory>
{
    private readonly VatarFactory _factory;

    public VatarNamesTests(VatarFactory factory) => _factory = factory;

    private async Task<(HttpClient Client, JsonElement Session)> LagosAsync(string name)
    {
        var client = _factory.CreateClient();
        var res = await client.PostAsJsonAsync("/api/v1/auth/vatar", new { session = $"sess|{VatarMode.Live}|p_{Guid.NewGuid():N}|{name}" });
        var session = await res.Content.ReadFromJsonAsync<JsonElement>();
        client.DefaultRequestHeaders.Authorization = new("Bearer", session.GetProperty("accessToken").GetString());
        return (client, session);
    }

    private static async Task<string?> Code(HttpResponseMessage res) =>
        (await res.Content.ReadFromJsonAsync<JsonElement>()) is var body && body.TryGetProperty("code", out var c) ? c.GetString() : null;

    [Fact]
    public async Task Names_of_famous_people_are_not_sold_to_players_of_a_world()
    {
        var (lagos, _) = await LagosAsync("Name Shopper");
        async Task<string?[]> OnSale(HttpClient c, string query) =>
            (await c.GetFromJsonAsync<JsonElement>($"/api/v1/usernames/premium?take=200{query}")).EnumerateArray().Select(n => n.GetProperty("class").GetString()).ToArray();

        Assert.Empty(await OnSale(lagos, "&q=davido"));
        Assert.DoesNotContain("Celebrity", await OnSale(lagos, ""));
        Assert.Contains("Game", await OnSale(lagos, ""));
        foreach (var name in new[] { "davido", "realwizkid" })
        {
            var check = await lagos.GetFromJsonAsync<JsonElement>($"/api/v1/usernames/check?username={name}");
            Assert.Equal("USERNAME_RESERVED", check.GetProperty("code").GetString());
            Assert.False(check.TryGetProperty("priceGameCoins", out _), "a price is named for " + name);
        }

        Assert.Equal("NOT_PREMIUM", await Code(await lagos.PostAsJsonAsync("/api/v1/usernames/premium", new { username = "davido" })));
        // Game words are ours to sell: this one only fails on the price.
        Assert.Equal("INSUFFICIENT_CREDITS", await Code(await lagos.PostAsJsonAsync("/api/v1/usernames/premium", new { username = "jollof" })));

        // On our own site nothing changes.
        Assert.Contains("Celebrity", await OnSale(_factory.CreateClient(), "&q=davido"));
    }

    [Fact]
    public async Task Nobody_can_pass_for_Vatar_or_one_of_its_worlds()
    {
        var (lagos, _) = await LagosAsync("Plain Player");
        var (web, _) = await _factory.PlayerAsync("Web Player");
        foreach (var c in new[] { lagos, web })
        {
            foreach (var name in new[] { "vatar", "the_vatar_team", "v4tarverse", "lagos_life", "lagoslife_ng", "naijalife7" })
            {
                Assert.Equal((name, "USERNAME_RESERVED"), (name, await Code(await c.PutAsJsonAsync("/api/v1/me/username", new { username = name }))));
            }

            foreach (var name in new[] { "Vatar", "Lagos Life", "Naija Life News" })
            {
                Assert.Equal((name, "DISPLAY_NAME_RESERVED"), (name, await Code(await c.PutAsJsonAsync("/api/v1/me", new { displayName = name }))));
            }

            // Ordinary words stay free.
            Assert.Equal(HttpStatusCode.OK, (await c.PutAsJsonAsync("/api/v1/me", new { displayName = "Avatar Fan" })).StatusCode);
            Assert.True((await c.GetFromJsonAsync<JsonElement>("/api/v1/usernames/check?username=blue_avatar")).GetProperty("available").GetBoolean());
        }

        // Someone the world itself calls that gets a plain name here.
        var (_, posing) = await LagosAsync("Lagos Life Official");
        Assert.Equal("Lagos Player", posing.GetProperty("player").GetProperty("displayName").GetString());
    }
}
