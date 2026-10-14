using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace AfterRound1.Api.Payments;

/// <summary>
/// Coin packs bought inside the Android app with Google Play Billing (Play's rules for digital goods). The Play products are their own
/// list (<see cref="GooglePlayBilling.Products"/>, matching the Play Console), priced by Google in the buyer's currency. The app sends the
/// purchase token; the server asks Google whether it is a real, paid purchase of that product for this app, and only then credits the
/// coins, once per token (ledger idempotency key "gplay:{token}"), and records it for the admin Revenue chart. The app consumes the
/// purchase after the credit.
/// </summary>
public sealed class GooglePlayOptions
{
    public const string Section = "GooglePlay";

    /// <summary>The Android package (applicationId).</summary>
    public string PackageName { get; set; } = "com.afterround1.com";

    /// <summary>Service account key JSON with access to the Play Console (Financial data permission). Also GOOGLE_PLAY_SERVICE_ACCOUNT_JSON (raw or base64).</summary>
    public string? ServiceAccountJson { get; set; }
}

/// <summary>
/// A purchase to redeem. <c>Price</c> and <c>Currency</c> are the listing Google showed the buyer (from the app's product details): used
/// only for the admin Revenue chart, never for what is credited.
/// </summary>
public sealed record GooglePurchaseRequest(string? ProductId, string? PurchaseToken, decimal? Price = null, string? Currency = null);

/// <summary>A one-time product in the Play Console: its id there, its name and the Game Coins it gives.</summary>
public sealed record GooglePlayProduct(string ProductId, string Name, long Coins);

/// <summary>What Google says about a one-time product purchase (purchases.products.get).</summary>
public sealed record GooglePurchaseState(int PurchaseState, int ConsumptionState, string? OrderId, string? ObfuscatedAccountId);

/// <summary>A purchase Google refunded, charged back or revoked (Voided Purchases API).</summary>
public sealed record GoogleVoidedPurchase(string PurchaseToken, string? OrderId, DateTimeOffset VoidedAt);

public interface IGooglePlayVerifier
{
    bool Enabled { get; }

    /// <summary>Google's record of the purchase, or null when the token isn't a purchase of this product in this app.</summary>
    Task<GooglePurchaseState?> GetAsync(string productId, string purchaseToken, CancellationToken ct = default);

    /// <summary>In-app purchases voided since <paramref name="since"/> (refunds, chargebacks, revocations).</summary>
    Task<IReadOnlyList<GoogleVoidedPurchase>> VoidedSinceAsync(DateTimeOffset since, CancellationToken ct = default) =>
        Task.FromResult<IReadOnlyList<GoogleVoidedPurchase>>([]);
}

public sealed class GooglePlayVerifier : IGooglePlayVerifier
{
    private const string Scope = "https://www.googleapis.com/auth/androidpublisher";
    private readonly GooglePlayOptions _options;
    private readonly HttpClient _http;
    private readonly ILogger<GooglePlayVerifier> _log;
    private readonly ServiceAccount? _account;
    private (string Token, DateTimeOffset Expires)? _token;
    private readonly SemaphoreSlim _tokenLock = new(1, 1);

    private sealed record ServiceAccount([property: JsonPropertyName("client_email")] string ClientEmail, [property: JsonPropertyName("private_key")] string PrivateKey, [property: JsonPropertyName("token_uri")] string? TokenUri);

    public GooglePlayVerifier(IOptions<GooglePlayOptions> options, IHttpClientFactory http, ILogger<GooglePlayVerifier> log)
    {
        _options = options.Value;
        _http = http.CreateClient("google-play");
        _log = log;
        _account = Parse(_options.ServiceAccountJson);
    }

    public bool Enabled => _account is not null;

    private static ServiceAccount? Parse(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var json = raw.TrimStart().StartsWith('{') ? raw : Encoding.UTF8.GetString(Convert.FromBase64String(raw.Trim()));
        return JsonSerializer.Deserialize<ServiceAccount>(json);
    }

    public async Task<GooglePurchaseState?> GetAsync(string productId, string purchaseToken, CancellationToken ct = default)
    {
        if (_account is null)
        {
            return null;
        }

        var url = $"https://androidpublisher.googleapis.com/androidpublisher/v3/applications/{Uri.EscapeDataString(_options.PackageName)}/purchases/products/{Uri.EscapeDataString(productId)}/tokens/{Uri.EscapeDataString(purchaseToken)}";
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        req.Headers.Authorization = new("Bearer", await AccessTokenAsync(ct));
        using var res = await _http.SendAsync(req, ct);
        if (res.StatusCode is System.Net.HttpStatusCode.NotFound or System.Net.HttpStatusCode.BadRequest or System.Net.HttpStatusCode.Gone)
        {
            return null;
        }

        if (!res.IsSuccessStatusCode)
        {
            _log.LogWarning("Google Play purchase check failed: HTTP {Status}", (int)res.StatusCode);
            throw new ApiException("PURCHASE_CHECK_FAILED", "We couldn't confirm the purchase with Google right now. It will be added once confirmed.", 503);
        }

        var body = await res.Content.ReadFromJsonAsync<JsonElement>(ct);
        return new GooglePurchaseState(
            body.TryGetProperty("purchaseState", out var ps) ? ps.GetInt32() : -1,
            body.TryGetProperty("consumptionState", out var cs) ? cs.GetInt32() : 0,
            body.TryGetProperty("orderId", out var o) ? o.GetString() : null,
            body.TryGetProperty("obfuscatedExternalAccountId", out var a) ? a.GetString() : null);
    }

    public async Task<IReadOnlyList<GoogleVoidedPurchase>> VoidedSinceAsync(DateTimeOffset since, CancellationToken ct = default)
    {
        var list = new List<GoogleVoidedPurchase>();
        if (_account is null)
        {
            return list;
        }

        string? page = null;
        do
        {
            var url = $"https://androidpublisher.googleapis.com/androidpublisher/v3/applications/{Uri.EscapeDataString(_options.PackageName)}/purchases/voidedpurchases"
                      + $"?startTime={since.ToUnixTimeMilliseconds()}&maxResults=1000&type=0" + (page is null ? "" : $"&token={Uri.EscapeDataString(page)}");
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            req.Headers.Authorization = new("Bearer", await AccessTokenAsync(ct));
            using var res = await _http.SendAsync(req, ct);
            if (!res.IsSuccessStatusCode)
            {
                _log.LogWarning("Google Play voided purchases check failed: HTTP {Status}", (int)res.StatusCode);
                break;
            }

            var body = await res.Content.ReadFromJsonAsync<JsonElement>(ct);
            if (body.TryGetProperty("voidedPurchases", out var items))
            {
                foreach (var v in items.EnumerateArray())
                {
                    if (v.TryGetProperty("purchaseToken", out var t) && t.GetString() is { Length: > 0 } token)
                    {
                        var at = v.TryGetProperty("voidedTimeMillis", out var vt) && long.TryParse(vt.GetString(), out var ms) ? DateTimeOffset.FromUnixTimeMilliseconds(ms) : DateTimeOffset.UtcNow;
                        list.Add(new GoogleVoidedPurchase(token, v.TryGetProperty("orderId", out var o) ? o.GetString() : null, at));
                    }
                }
            }

            page = body.TryGetProperty("tokenPagination", out var tp) && tp.TryGetProperty("nextPageToken", out var np) ? np.GetString() : null;
        }
        while (page is { Length: > 0 } && list.Count < 20_000);

        return list;
    }

    /// <summary>OAuth access token for the service account (JWT bearer grant), cached until shortly before it expires.</summary>
    private async Task<string> AccessTokenAsync(CancellationToken ct)
    {
        await _tokenLock.WaitAsync(ct);
        try
        {
            if (_token is { } t && t.Expires > DateTimeOffset.UtcNow.AddMinutes(2))
            {
                return t.Token;
            }

            var account = _account!;
            using var rsa = RSA.Create();
            rsa.ImportFromPem(account.PrivateKey);
            var now = DateTimeOffset.UtcNow;
            var assertion = new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
            {
                Issuer = account.ClientEmail,
                Audience = account.TokenUri ?? "https://oauth2.googleapis.com/token",
                IssuedAt = now.UtcDateTime,
                Expires = now.AddMinutes(50).UtcDateTime,
                Claims = new Dictionary<string, object> { ["scope"] = Scope },
                SigningCredentials = new SigningCredentials(new RsaSecurityKey(rsa.ExportParameters(true)), SecurityAlgorithms.RsaSha256),
            });
            using var res = await _http.PostAsync(account.TokenUri ?? "https://oauth2.googleapis.com/token", new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["grant_type"] = "urn:ietf:params:oauth:grant-type:jwt-bearer",
                ["assertion"] = assertion,
            }), ct);
            if (!res.IsSuccessStatusCode)
            {
                _log.LogError("Google Play service account sign-in failed: HTTP {Status}", (int)res.StatusCode);
                throw new ApiException("PURCHASE_CHECK_FAILED", "We couldn't confirm the purchase with Google right now. It will be added once confirmed.", 503);
            }

            var body = await res.Content.ReadFromJsonAsync<JsonElement>(ct);
            var token = body.GetProperty("access_token").GetString()!;
            _token = (token, now.AddSeconds(body.TryGetProperty("expires_in", out var e) ? e.GetInt32() : 3000));
            return token;
        }
        finally
        {
            _tokenLock.Release();
        }
    }
}

public sealed record GooglePurchaseResult(string Status, long Coins, Balance Balance);

public sealed class GooglePlayBilling
{
    private readonly IGooglePlayVerifier _google;
    private readonly EconomyService _economy;
    private readonly AfterRound1.Api.Persistence.Db _db;
    private readonly ISystemClock _clock;
    private readonly ILogger<GooglePlayBilling> _log;
    private readonly CoinClawback? _clawback;
    private readonly AfterRound1.Api.Persistence.SettingsRepository? _settings;

    public GooglePlayBilling(IGooglePlayVerifier google, EconomyService economy, AfterRound1.Api.Persistence.Db db, ISystemClock clock, ILogger<GooglePlayBilling> log,
        CoinClawback? clawback = null, AfterRound1.Api.Persistence.SettingsRepository? settings = null)
    {
        _clawback = clawback;
        _settings = settings;
        _google = google;
        _economy = economy;
        _db = db;
        _clock = clock;
        _log = log;
    }

    /// <summary>The coin packs set up in the Play Console (Monetize → Products → In-app products), in shop order.</summary>
    public static readonly IReadOnlyList<GooglePlayProduct> Products =
    [
        new("coins_500_game", "Handful", 500),
        new("coins_1200", "Stack", 1_200),
        new("coins_3000", "Stack Plus", 3_000),
        new("coins_6500", "Calabash", 6_500),
        new("coins_14000", "Chest", 14_000),
        new("coins_30000", "Owambe Pile", 30_000),
    ];

    /// <summary>A stable, non-reversible tag of the player for Play's obfuscatedAccountId (ties a purchase to the account that made it).</summary>
    public static string AccountTag(string playerId) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"ar1:{playerId}")))[..40].ToLowerInvariant();

    public async Task<GooglePurchaseResult> RedeemAsync(Player player, GooglePurchaseRequest req, CancellationToken ct)
    {
        if (player.IsGuest)
        {
            throw new ApiException("ACCOUNT_REQUIRED", "Create an account to buy coins, so they're never lost.", 403);
        }

        if (!_google.Enabled)
        {
            throw new ApiException("PURCHASES_UNAVAILABLE", "Coin purchases in the app aren't switched on yet. Your card wasn't charged by us.", 503);
        }

        var productId = req.ProductId?.Trim() ?? "";
        var token = req.PurchaseToken?.Trim() ?? "";
        var item = Products.FirstOrDefault(p => p.ProductId == productId);
        if (item is null || token.Length is < 10 or > 4096)
        {
            throw new ApiException("INVALID_PURCHASE", "That purchase isn't one of our coin packs.");
        }

        // Keyed by a hash of the token (tokens can be longer than the key column). Tokens credited before under the raw key stay credited.
        var tokenHash = TokenHash(token);
        var key = $"gplay:h:{tokenHash}";
        if (token.Length <= 194 && _economy.FindByIdempotencyKey($"gplay:{token}") is { } credited)
        {
            return credited.PlayerId == player.Id
                ? new GooglePurchaseResult("credited", credited.Amount, _economy.GetBalance(player.Id))
                : throw new ApiException("INVALID_PURCHASE", "That purchase belongs to another account.", 403);
        }

        var state = await _google.GetAsync(productId, token, ct) ?? throw new ApiException("INVALID_PURCHASE", "Google doesn't know that purchase.", 400);
        // 0 purchased, 1 cancelled, 2 pending (cash payments, carrier billing): pending is credited when it completes.
        if (state.PurchaseState == 2)
        {
            return new GooglePurchaseResult("pending", 0, _economy.GetBalance(player.Id));
        }

        if (state.PurchaseState != 0)
        {
            throw new ApiException("PURCHASE_NOT_PAID", "That purchase was cancelled.", 400);
        }

        // Bought from another account (a token passed around): never credited here.
        if (state.ObfuscatedAccountId is { Length: > 0 } tag && tag != AccountTag(player.Id))
        {
            _log.LogWarning("Google Play token for another account redeemed by {PlayerId}", player.Id);
            throw new ApiException("INVALID_PURCHASE", "That purchase belongs to another account.", 403);
        }

        _economy.Post(player.Id, Currency.GameCoins, item.Coins, "coin_purchase", "google_play", state.OrderId ?? token[..Math.Min(40, token.Length)], key);
        Record(player.Id, item, token, state.OrderId, req.Price, req.Currency);
        _log.LogInformation("Google Play purchase {OrderId} credited {Coins} coins to {PlayerId}", state.OrderId, item.Coins, player.Id);
        return new GooglePurchaseResult("credited", item.Coins, _economy.GetBalance(player.Id));
    }

    private static string TokenHash(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token))).ToLowerInvariant();

    private const string VoidedSinceKey = "google-play-voided-since";

    /// <summary>
    /// Takes back the coins of purchases Google voided (refunded, charged back or revoked) since the last check. Each token is taken back
    /// once (CoinClawback); the window overlaps the previous run a little so nothing falls between two checks.
    /// </summary>
    public async Task<int> ProcessVoidedAsync(CancellationToken ct)
    {
        if (!_google.Enabled || _clawback is null || _settings is null)
        {
            return 0;
        }

        var started = _clock.UtcNow;
        var since = DateTimeOffset.TryParse(_settings.Get(VoidedSinceKey), out var s) ? s : started.AddDays(-30);
        var voided = await _google.VoidedSinceAsync(since, ct);
        var taken = 0;
        foreach (var v in voided)
        {
            var hash = TokenHash(v.PurchaseToken);
            var row = _db.Read(ctx => ctx.GooglePlayPurchases.AsNoTracking().FirstOrDefault(r => r.TokenHash == hash));
            if (row is not null && _clawback.Reverse(row.PlayerId, row.Coins, "google_play", v.OrderId ?? row.OrderId ?? hash[..16], $"gplay-void:{hash}"))
            {
                taken++;
                _log.LogWarning("Google Play purchase {OrderId} was voided: its {Coins} coins were taken back from {PlayerId}", v.OrderId, row.Coins, row.PlayerId);
            }
        }

        _settings.Set(VoidedSinceKey, started.AddHours(-1).ToString("O"));
        return taken;
    }

    /// <summary>The purchase for the admin Revenue chart (once per token; a retried redeem changes nothing).</summary>
    private void Record(string playerId, GooglePlayProduct item, string token, string? orderId, decimal? price, string? currency)
    {
        var tokenHash = TokenHash(token);
        var amount = price is > 0 and < 100_000_000 ? decimal.Round(price.Value, 2) : (decimal?)null;
        var cur = currency?.Trim().ToUpperInvariant() is { Length: 3 } c && c.All(char.IsAsciiLetterUpper) ? c : null;
        try
        {
            _db.Tx(ctx => ctx.Database.ExecuteSql($"""
                INSERT INTO google_play_purchases (token_hash, order_id, player_id, product_id, coins, amount, currency, credited_at)
                VALUES ({tokenHash}, {orderId}, {playerId}, {item.ProductId}, {item.Coins}, {amount}, {cur}, {_clock.UtcNow.UtcDateTime})
                ON CONFLICT (token_hash) DO NOTHING
                """));
        }
        catch (Exception ex)
        {
            // The coins are already credited; only the chart misses this one.
            _log.LogWarning(ex, "Could not record Google Play purchase {OrderId} for revenue", orderId);
        }
    }
}

/// <summary>Checks Google Play for voided purchases every few hours (GooglePlayBilling.ProcessVoidedAsync).</summary>
public sealed class GooglePlayVoidedSync : BackgroundService
{
    private readonly GooglePlayBilling _billing;
    private readonly IGooglePlayVerifier _google;
    private readonly ILogger<GooglePlayVoidedSync> _log;

    public GooglePlayVoidedSync(GooglePlayBilling billing, IGooglePlayVerifier google, ILogger<GooglePlayVoidedSync> log)
    {
        _billing = billing;
        _google = google;
        _log = log;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!_google.Enabled)
        {
            return;
        }

        await Task.Delay(TimeSpan.FromMinutes(2), stoppingToken);
        using var timer = new PeriodicTimer(TimeSpan.FromHours(4));
        do
        {
            try
            {
                await _billing.ProcessVoidedAsync(stoppingToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _log.LogError(ex, "Google Play voided purchases sync failed");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
