using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Game;

namespace AfterRound1.Api.Tests;

public class AccountTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public AccountTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static string Unique(string prefix) => $"{prefix}_{Guid.NewGuid():N}"[..14];

    [Fact]
    public async Task Register_then_login_returns_the_same_account()
    {
        var client = _factory.CreateClient();
        var username = Unique("kechi");
        var reg = await client.PostAsJsonAsync("/api/v1/auth/register", new { displayName = "Kechi", username, password = "sharp-fingers", email = "kechi@example.com", avatarId = "avatar-7", acceptTerms = true });
        Assert.Equal(HttpStatusCode.OK, reg.StatusCode);
        var regBody = await reg.Content.ReadFromJsonAsync<JsonElement>();
        var id = regBody.GetProperty("player").GetProperty("id").GetString();
        Assert.False(regBody.GetProperty("player").GetProperty("isGuest").GetBoolean());
        Assert.Equal(username, regBody.GetProperty("player").GetProperty("username").GetString());
        Assert.Equal("avatar-7", regBody.GetProperty("player").GetProperty("avatarId").GetString());

        var login = await client.PostAsJsonAsync("/api/v1/auth/login", new { username = "@" + username.ToUpperInvariant(), password = "sharp-fingers" });
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
        var loginBody = await login.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(id, loginBody.GetProperty("player").GetProperty("id").GetString());

        var bad = await client.PostAsJsonAsync("/api/v1/auth/login", new { username, password = "wrong-password" });
        Assert.Equal(HttpStatusCode.Unauthorized, bad.StatusCode);
        Assert.Equal("INVALID_CREDENTIALS", (await bad.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
    }

    [Fact]
    public async Task Register_validates_input_and_rejects_duplicates()
    {
        var client = _factory.CreateClient();
        var username = Unique("tunde");
        async Task<string?> Code(object body)
        {
            var r = await client.PostAsJsonAsync("/api/v1/auth/register", body);
            return r.IsSuccessStatusCode ? null : (await r.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString();
        }

        Assert.Equal("INVALID_USERNAME", await Code(new { username = "a!", password = "longenough", acceptTerms = true }));
        Assert.Equal("WEAK_PASSWORD", await Code(new { username, password = "short", acceptTerms = true }));
        Assert.Equal("INVALID_EMAIL", await Code(new { username, password = "longenough", email = "nope", acceptTerms = true }));
        Assert.Equal("TERMS_REQUIRED", await Code(new { username, password = "longenough", acceptTerms = false }));
        Assert.Null(await Code(new { username, password = "longenough", acceptTerms = true }));
        Assert.Equal("USERNAME_TAKEN", await Code(new { username, password = "longenough", acceptTerms = true }));

        var avail = await client.GetFromJsonAsync<JsonElement>($"/api/v1/auth/username-available?username={username}");
        Assert.False(avail.GetProperty("available").GetBoolean());
    }

    [Fact]
    public async Task Guest_who_registers_keeps_progress()
    {
        var client = _factory.CreateClient();
        var guest = await (await client.PostAsJsonAsync("/api/v1/auth/guest", new { displayName = "Guesty" })).Content.ReadFromJsonAsync<JsonElement>();
        var guestId = guest.GetProperty("player").GetProperty("id").GetString();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", guest.GetProperty("token").GetString());
        (await client.PostAsync("/api/v1/rewards/daily/claim", null)).EnsureSuccessStatusCode();

        var reg = await (await client.PostAsJsonAsync("/api/v1/auth/register", new { username = Unique("upgr"), password = "longenough", acceptTerms = true })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(guestId, reg.GetProperty("player").GetProperty("id").GetString());
        Assert.Equal(320, reg.GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64());
    }

    [Fact]
    public async Task Daily_reward_can_be_claimed_once_per_day()
    {
        var client = _factory.CreateClient();
        var guest = await (await client.PostAsJsonAsync("/api/v1/auth/guest", new { })).Content.ReadFromJsonAsync<JsonElement>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", guest.GetProperty("token").GetString());

        var status = await client.GetFromJsonAsync<JsonElement>("/api/v1/rewards/daily");
        Assert.True(status.GetProperty("canClaim").GetBoolean());
        Assert.Equal(7, status.GetProperty("track").GetArrayLength());

        var claim = await (await client.PostAsync("/api/v1/rewards/daily/claim", null)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(20, claim.GetProperty("coins").GetInt64());
        Assert.Equal(1, claim.GetProperty("streak").GetInt32());
        Assert.False(claim.GetProperty("status").GetProperty("canClaim").GetBoolean());
        Assert.True(claim.GetProperty("status").GetProperty("track")[0].GetProperty("claimed").GetBoolean());

        var again = await client.PostAsync("/api/v1/rewards/daily/claim", null);
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
    }

    [Theory]
    [InlineData(0, 1, 0, 100)]
    [InlineData(99, 1, 99, 100)]
    [InlineData(100, 2, 0, 200)]
    [InlineData(310, 3, 10, 300)]
    public void Level_curve(long xp, int level, long into, long forNext)
    {
        var p = Progression.For(xp);
        Assert.Equal(level, p.Level);
        Assert.Equal(into, p.XpIntoLevel);
        Assert.Equal(forNext, p.XpForNextLevel);
    }
}
