using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Payments;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace AfterRound1.Api.Tests;

/// <summary>
/// Stands in for Playgama: player.extra {"trusted": true, "playerId": "…"} is vouched for; a purchase "JWT" is "fake|{orderId}|{externalId}";
/// orders whose id starts with "unpaid" aren't confirmed.
/// </summary>
public sealed class FakePlaygama : IPlaygamaClient
{
    public Task<string?> VerifyPlayerAsync(JsonElement extra, CancellationToken ct) =>
        Task.FromResult(extra.TryGetProperty("trusted", out var t) && t.ValueKind == JsonValueKind.True && extra.TryGetProperty("playerId", out var id) ? id.GetString() : null);

    public Task<PlaygamaPurchaseToken?> ReadPurchaseAsync(string jwt, CancellationToken ct)
    {
        var parts = jwt.Split('|');
        return Task.FromResult(parts.Length == 3 && parts[0] == "fake" ? new PlaygamaPurchaseToken(parts[1], parts[2]) : null);
    }

    public Task<bool> ConfirmPurchaseAsync(PlaygamaPurchaseToken purchase, CancellationToken ct) => Task.FromResult(!purchase.OrderId.StartsWith("unpaid"));

    public static string Jwt(string orderId, string externalId) => $"fake|{orderId}|{externalId}".PadRight(30, ' ');
}

public sealed class PlaygamaFactory : AppFactory
{
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(s => s.AddSingleton<IPlaygamaClient>(new FakePlaygama()));
    }
}

/// <summary>After Round 1 on Playgama (Payments/Playgama.cs): accounts with no sign-in screen, and coin packs verified with Playgama.</summary>
public class PlaygamaTests : IClassFixture<PlaygamaFactory>
{
    private readonly PlaygamaFactory _factory;

    public PlaygamaTests(PlaygamaFactory factory) => _factory = factory;

    private async Task<(HttpClient Client, JsonElement Session)> SignIn(object body)
    {
        var res = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/playgama", body);
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        var session = await res.Content.ReadFromJsonAsync<JsonElement>();
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", session.GetProperty("accessToken").GetString());
        return (client, session);
    }

    private static string DeviceKey() => Convert.ToHexString(RandomNumberGenerator.GetBytes(24));

    private static async Task<long> Coins(HttpClient c) =>
        (await c.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64();

    [Fact]
    public async Task A_device_key_makes_a_full_account_and_the_same_key_finds_it_again()
    {
        var key = DeviceKey();
        var (_, first) = await SignIn(new { deviceKey = key, name = "Ada on Playgama" });
        var (_, again) = await SignIn(new { deviceKey = key });
        var id = first.GetProperty("player").GetProperty("id").GetString();
        Assert.Equal(id, again.GetProperty("player").GetProperty("id").GetString());
        Assert.False(first.GetProperty("account").GetProperty("isGuest").GetBoolean());
        Assert.True(first.GetProperty("account").GetProperty("playgama").GetBoolean());
        Assert.Equal("Ada on Playgama", first.GetProperty("player").GetProperty("displayName").GetString());

        // A different device is a different player; a key too short to be safe is refused.
        var (_, other) = await SignIn(new { deviceKey = DeviceKey() });
        Assert.NotEqual(id, other.GetProperty("player").GetProperty("id").GetString());
        var weak = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/playgama", new { deviceKey = "short" });
        Assert.Equal(HttpStatusCode.Unauthorized, weak.StatusCode);
    }

    [Fact]
    public async Task A_player_Playgama_vouches_for_keeps_one_account_whatever_the_device()
    {
        var playgamaId = $"pg_{Guid.NewGuid():N}"[..20];
        var (_, onPhone) = await SignIn(new { authorization = new { trusted = true, playerId = playgamaId }, deviceKey = DeviceKey() });
        var (_, onLaptop) = await SignIn(new { authorization = new { trusted = true, playerId = playgamaId }, deviceKey = DeviceKey() });
        Assert.Equal(onPhone.GetProperty("player").GetProperty("id").GetString(), onLaptop.GetProperty("player").GetProperty("id").GetString());

        // Data Playgama doesn't vouch for falls back to the device key (never to the claimed id).
        var key = DeviceKey();
        var (_, forged) = await SignIn(new { authorization = new { trusted = false, playerId = playgamaId }, deviceKey = key });
        Assert.NotEqual(onPhone.GetProperty("player").GetProperty("id").GetString(), forged.GetProperty("player").GetProperty("id").GetString());
    }

    [Fact]
    public async Task A_coin_pack_is_credited_once_only_to_its_buyer_and_only_when_paid()
    {
        var (buyer, _) = await SignIn(new { deviceKey = DeviceKey() });
        var products = await buyer.GetFromJsonAsync<JsonElement>("/api/v1/playgama/products");
        Assert.Contains(products.EnumerateArray(), p => p.GetProperty("productId").GetString() == "coins_1200" && p.GetProperty("coins").GetInt64() == 1200);

        var intent = await (await buyer.PostAsJsonAsync("/api/v1/playgama/purchases/intent", new { productId = "coins_1200" })).Content.ReadFromJsonAsync<JsonElement>();
        var externalId = intent.GetProperty("externalId").GetString()!;
        var before = await Coins(buyer);
        var order = $"ord_{Guid.NewGuid():N}";
        var jwt = FakePlaygama.Jwt(order, externalId);

        var claim = await buyer.PostAsJsonAsync("/api/v1/playgama/purchases/claim", new { productId = "coins_1200", jwt });
        Assert.True(claim.IsSuccessStatusCode, await claim.Content.ReadAsStringAsync());
        Assert.Equal(before + 1200, await Coins(buyer));
        // Claiming it again (a retry, or the startup check of unprocessed purchases) credits nothing more.
        (await buyer.PostAsJsonAsync("/api/v1/playgama/purchases/claim", new { productId = "coins_1200", jwt })).EnsureSuccessStatusCode();
        Assert.Equal(before + 1200, await Coins(buyer));

        // Someone else can't claim it, nor can it be passed off as a bigger pack.
        var (thief, _) = await SignIn(new { deviceKey = DeviceKey() });
        Assert.Equal(HttpStatusCode.Forbidden, (await thief.PostAsJsonAsync("/api/v1/playgama/purchases/claim", new { productId = "coins_1200", jwt })).StatusCode);
        var bigger = FakePlaygama.Jwt($"ord_{Guid.NewGuid():N}", externalId);
        Assert.Equal(HttpStatusCode.Forbidden, (await buyer.PostAsJsonAsync("/api/v1/playgama/purchases/claim", new { productId = "coins_30000", jwt = bigger })).StatusCode);

        // An externalId we didn't sign, and an order Playgama hasn't confirmed, credit nothing.
        var forged = FakePlaygama.Jwt($"ord_{Guid.NewGuid():N}", externalId[..^4] + "0000");
        Assert.Equal(HttpStatusCode.BadRequest, (await buyer.PostAsJsonAsync("/api/v1/playgama/purchases/claim", new { productId = "coins_1200", jwt = forged })).StatusCode);
        var unpaid = FakePlaygama.Jwt($"unpaid_{Guid.NewGuid():N}", externalId);
        Assert.Equal(HttpStatusCode.Conflict, (await buyer.PostAsJsonAsync("/api/v1/playgama/purchases/claim", new { productId = "coins_1200", jwt = unpaid })).StatusCode);
        Assert.Equal(before + 1200, await Coins(buyer));

        // Inside Playgama, coins are bought only through Playgama: the website's checkout refuses Playgama players.
        var web = await buyer.PostAsJsonAsync("/api/v1/orders", new { productId = "coins_small" });
        Assert.Equal(HttpStatusCode.Forbidden, web.StatusCode);
        Assert.Contains("PLAYGAMA_ONLY", await web.Content.ReadAsStringAsync());

        // Players who didn't come from Playgama don't buy Playgama packs.
        var (webPlayer, _) = await _factory.PlayerAsync("Web Buyer");
        Assert.Equal(HttpStatusCode.Forbidden, (await webPlayer.PostAsJsonAsync("/api/v1/playgama/purchases/intent", new { productId = "coins_1200" })).StatusCode);
    }

    [Fact]
    public async Task A_purchase_JWT_is_read_only_when_Playgamas_published_key_signed_it()
    {
        using var rsa = RSA.Create(2048);
        var key = new RsaSecurityKey(rsa) { KeyId = "pg-test" };
        var jwk = JsonWebKeyConverter.ConvertFromRSASecurityKey(key);
        var jwks = JsonSerializer.Serialize(new { keys = new[] { new { kty = jwk.Kty, kid = jwk.Kid, use = "sig", alg = "RS256", n = jwk.N, e = jwk.E } } });
        var client = new PlaygamaClient(new StubHttp(jwks), Options.Create(new PlaygamaOptions { JwksUrl = "https://playgama.test/.well-known/jwks.json" }), NullLogger<PlaygamaClient>.Instance);

        string Sign(SecurityKey k) => new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Claims = new Dictionary<string, object> { ["orderId"] = "ord_1", ["externalId"] = "plr_1.coins_500.abc.sig" },
            SigningCredentials = new SigningCredentials(k, SecurityAlgorithms.RsaSha256),
        });

        var read = await client.ReadPurchaseAsync(Sign(key), default);
        Assert.Equal(new PlaygamaPurchaseToken("ord_1", "plr_1.coins_500.abc.sig"), read);

        using var other = RSA.Create(2048);
        Assert.Null(await client.ReadPurchaseAsync(Sign(new RsaSecurityKey(other) { KeyId = "pg-test" }), default));
    }

    [Fact]
    public async Task Playgama_players_slap_for_practice_never_for_coins()
    {
        var (c, session) = await SignIn(new { deviceKey = DeviceKey() });
        var me = session.GetProperty("player").GetProperty("id").GetString()!;
        var room = await (await c.PostAsJsonAsync("/api/v1/rooms", new { mode = "group", maxPlayers = 3, auction = false })).Content.ReadFromJsonAsync<JsonElement>();
        var code = room.GetProperty("code").GetString()!;
        for (var i = 0; i < 2; i++)
        {
            (await c.PostAsJsonAsync($"/api/v1/rooms/{code}/bots", new { difficulty = "Oga" })).EnsureSuccessStatusCode();
        }

        var start = await c.PostAsJsonAsync($"/api/v1/rooms/{code}/start", new { });
        start.EnsureSuccessStatusCode();
        var matchId = (await start.Content.ReadFromJsonAsync<MatchEnvelope>(TestAuth.Json))!.Match.MatchId;
        var done = await GameFeatureTests.PlayOut(c, matchId, me, TimeSpan.FromSeconds(150));
        // Duels with the Playgama player are practice (two bots may still slap each other for coins).
        var duels = done.Match.Result!.Duels!.Where(d => d.SlapperId == me || d.DefenderId == me).ToList();
        Assert.NotEmpty(duels);
        Assert.All(duels, d => Assert.False(d.Stakes));
    }

    [Theory]
    [InlineData("""{"success":true}""", true)]
    [InlineData("""{"status":"PAID"}""", true)]
    [InlineData("""{"verified":true,"orderId":"x"}""", true)]
    [InlineData("""{"success":false}""", false)]
    [InlineData("""{"status":"pending"}""", false)]
    [InlineData("not json", false)]
    public void Playgamas_verify_answer_counts_only_a_clear_yes(string body, bool paid) => Assert.Equal(paid, PlaygamaClient.Confirmed(body));

    private sealed class StubHttp(string jwks) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(new Handler(jwks));

        private sealed class Handler(string jwks) : HttpMessageHandler
        {
            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
                Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(jwks, Encoding.UTF8, "application/json") });
        }
    }
}
