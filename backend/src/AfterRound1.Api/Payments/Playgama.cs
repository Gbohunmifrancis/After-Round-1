using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace AfterRound1.Api.Payments;

/// <summary>Playgama (https://wiki.playgama.com): the game shown in Playgama's catalog through its Bridge SDK. Settings: Playgama__*.</summary>
public sealed class PlaygamaOptions
{
    public const string Section = "Playgama";

    public bool Enabled { get; set; } = true;

    /// <summary>Playgama's check of a player's <c>player.extra</c> (Bridge API: Player → Player Extra Fields).</summary>
    public string VerifyUrl { get; set; } = "https://playgama.com/api/bridge/v1/verify";

    /// <summary>Public keys of the purchase JWTs (In-game purchases JWT verification).</summary>
    public string JwksUrl { get; set; } = "https://playgama.com/.well-known/jwks.json";

    /// <summary>Playgama's confirmation that a purchase was really paid (orderId + externalId).</summary>
    public string PaymentsVerifyUrl { get; set; } = "https://playgama.com/api/v1/payments/verify";
}

/// <summary>A coin pack sold through Playgama: the same ids go in playgama-bridge-config.json and Playgama's developer console.</summary>
public sealed record PlaygamaProduct(string ProductId, string Name, long Coins);

/// <summary>What a purchase JWT says: Playgama's order id, and the externalId the game passed when the purchase started.</summary>
public sealed record PlaygamaPurchaseToken(string OrderId, string ExternalId);

public sealed record PlaygamaPurchaseResult(string Status, long Coins, Balance Balance);

public interface IPlaygamaClient
{
    /// <summary>The Playgama player id Playgama vouches for in <paramref name="extra"/> (the Bridge's player.extra); null when it doesn't.</summary>
    Task<string?> VerifyPlayerAsync(JsonElement extra, CancellationToken ct);

    /// <summary>Checks a purchase JWT's signature against Playgama's published keys; null when it isn't Playgama's.</summary>
    Task<PlaygamaPurchaseToken?> ReadPurchaseAsync(string jwt, CancellationToken ct);

    /// <summary>Playgama's own confirmation that the order was paid.</summary>
    Task<bool> ConfirmPurchaseAsync(PlaygamaPurchaseToken purchase, CancellationToken ct);
}

public sealed class PlaygamaClient : IPlaygamaClient
{
    private static readonly TimeSpan KeysFor = TimeSpan.FromHours(1);
    private readonly HttpClient _http;
    private readonly PlaygamaOptions _o;
    private readonly ILogger<PlaygamaClient> _log;
    private readonly SemaphoreSlim _keysLock = new(1, 1);
    private (IReadOnlyList<SecurityKey> Keys, DateTimeOffset At)? _keys;

    public PlaygamaClient(IHttpClientFactory http, IOptions<PlaygamaOptions> options, ILogger<PlaygamaClient> log)
    {
        _http = http.CreateClient("playgama");
        _o = options.Value;
        _log = log;
    }

    public async Task<string?> VerifyPlayerAsync(JsonElement extra, CancellationToken ct)
    {
        try
        {
            using var res = await _http.PostAsJsonAsync(_o.VerifyUrl, new { platform = "playgama", type = "authorization", data = extra }, ct);
            var body = await res.Content.ReadFromJsonAsync<JsonElement>(ct);
            if (res.IsSuccessStatusCode && body.TryGetProperty("success", out var ok) && ok.ValueKind == JsonValueKind.True
                && body.TryGetProperty("playerId", out var id) && id.GetString() is { Length: > 0 and <= 80 } playerId)
            {
                return playerId;
            }

            _log.LogWarning("Playgama didn't vouch for a player ({Status})", (int)res.StatusCode);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            _log.LogWarning(ex, "Playgama player check failed");
        }

        return null;
    }

    public async Task<PlaygamaPurchaseToken?> ReadPurchaseAsync(string jwt, CancellationToken ct)
    {
        var keys = await KeysAsync(ct);
        if (keys.Count == 0)
        {
            return null;
        }

        var result = await new JsonWebTokenHandler().ValidateTokenAsync(jwt, new TokenValidationParameters
        {
            IssuerSigningKeys = keys,
            // Playgama documents no issuer or audience for these tokens: the signature is what proves they're Playgama's.
            ValidateIssuer = false,
            ValidateAudience = false,
            ValidateLifetime = false,
            RequireExpirationTime = false,
        });
        if (!result.IsValid)
        {
            _log.LogWarning(result.Exception, "A Playgama purchase JWT failed its signature check");
            return null;
        }

        var orderId = result.Claims.TryGetValue("orderId", out var o) ? o?.ToString() : null;
        var externalId = result.Claims.TryGetValue("externalId", out var e) ? e?.ToString() : null;
        return orderId is { Length: > 0 } && externalId is { Length: > 0 } ? new PlaygamaPurchaseToken(orderId, externalId) : null;
    }

    public async Task<bool> ConfirmPurchaseAsync(PlaygamaPurchaseToken purchase, CancellationToken ct)
    {
        try
        {
            var url = $"{_o.PaymentsVerifyUrl}?orderId={Uri.EscapeDataString(purchase.OrderId)}&externalId={Uri.EscapeDataString(purchase.ExternalId)}";
            using var res = await _http.GetAsync(url, ct);
            var text = await res.Content.ReadAsStringAsync(ct);
            if (res.IsSuccessStatusCode && Confirmed(text))
            {
                return true;
            }

            _log.LogWarning("Playgama didn't confirm order {OrderId} ({Status}): {Body}", purchase.OrderId, (int)res.StatusCode, text.Length > 300 ? text[..300] : text);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            _log.LogWarning(ex, "Playgama purchase check failed for {OrderId}", purchase.OrderId);
        }

        return false;
    }

    /// <summary>The verify answer's shape isn't documented beyond "the verification result": success/verified true, or a paid status.</summary>
    public static bool Confirmed(string body)
    {
        try
        {
            using var doc = JsonDocument.Parse(body);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                return false;
            }

            foreach (var flag in new[] { "success", "verified", "valid", "paid" })
            {
                if (root.TryGetProperty(flag, out var v) && v.ValueKind == JsonValueKind.True)
                {
                    return true;
                }
            }

            return root.TryGetProperty("status", out var status) && status.GetString()?.ToLowerInvariant() is "paid" or "completed" or "success" or "succeeded";
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private async Task<IReadOnlyList<SecurityKey>> KeysAsync(CancellationToken ct)
    {
        if (_keys is { } k && DateTimeOffset.UtcNow - k.At < KeysFor)
        {
            return k.Keys;
        }

        await _keysLock.WaitAsync(ct);
        try
        {
            if (_keys is { } again && DateTimeOffset.UtcNow - again.At < KeysFor)
            {
                return again.Keys;
            }

            var json = await _http.GetStringAsync(_o.JwksUrl, ct);
            IReadOnlyList<SecurityKey> keys = [.. new JsonWebKeySet(json).GetSigningKeys()];
            _keys = (keys, DateTimeOffset.UtcNow);
            return keys;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or ArgumentException)
        {
            _log.LogWarning(ex, "Couldn't load Playgama's purchase keys");
            return _keys?.Keys ?? [];
        }
        finally
        {
            _keysLock.Release();
        }
    }
}

/// <summary>
/// Coin packs bought on Playgama through the Bridge's payments module. The game asks for an externalId first (it names this player and
/// pack, signed by us), starts the purchase with it, and hands the purchase's JWT back. Coins are credited only when the JWT is Playgama's,
/// its externalId is this player's for this pack, and Playgama's verify API confirms the order; once per order, whatever repeats it.
/// </summary>
public sealed class PlaygamaPayments
{
    public static readonly IReadOnlyList<PlaygamaProduct> Products =
    [
        new("coins_500", "Handful", 500),
        new("coins_1200", "Stack", 1_200),
        new("coins_3000", "Stack Plus", 3_000),
        new("coins_6500", "Calabash", 6_500),
        new("coins_14000", "Chest", 14_000),
        new("coins_30000", "Owambe Pile", 30_000),
    ];

    private readonly IPlaygamaClient _client;
    private readonly EconomyService _economy;
    private readonly byte[] _key;
    private readonly ILogger<PlaygamaPayments> _log;

    public PlaygamaPayments(IPlaygamaClient client, EconomyService economy, IOptions<AuthOptions> auth, ILogger<PlaygamaPayments> log)
    {
        _client = client;
        _economy = economy;
        _key = SHA256.HashData(Encoding.UTF8.GetBytes($"playgama-external-id:{auth.Value.Secret}"));
        _log = log;
    }

    /// <summary>The externalId to start a purchase with: "{player}.{product}.{nonce}.{signature}".</summary>
    public string ExternalIdFor(Player player, string productId)
    {
        RequirePlaygama(player);
        var product = Product(productId);
        var body = $"{player.Id}.{product.ProductId}.{Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant()}";
        return $"{body}.{Sign(body)}";
    }

    public async Task<PlaygamaPurchaseResult> ClaimAsync(Player player, string? productId, string? jwt, CancellationToken ct)
    {
        RequirePlaygama(player);
        var product = Product(productId);
        if (jwt is not { Length: > 20 and < 8192 })
        {
            throw new ApiException("INVALID_PURCHASE", "That purchase didn't come with Playgama's receipt.");
        }

        var token = await _client.ReadPurchaseAsync(jwt, ct) ?? throw new ApiException("INVALID_PURCHASE", "Playgama's receipt for that purchase isn't valid.");
        var parts = token.ExternalId.Split('.');
        if (parts.Length != 4 || !CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(Sign(string.Join('.', parts[..3]))), Encoding.ASCII.GetBytes(parts[3])))
        {
            throw new ApiException("INVALID_PURCHASE", "That purchase wasn't started by After Round 1.");
        }

        if (parts[0] != player.Id || parts[1] != product.ProductId)
        {
            _log.LogWarning("Playgama order {OrderId} for {Owner}/{Product} claimed by {PlayerId} as {Asked}", token.OrderId, parts[0], parts[1], player.Id, product.ProductId);
            throw new ApiException("INVALID_PURCHASE", "That purchase belongs to another account or pack.", 403);
        }

        var key = $"playgama:{token.OrderId}";
        if (_economy.FindByIdempotencyKey(key) is { } credited)
        {
            return new PlaygamaPurchaseResult("credited", credited.Amount, _economy.GetBalance(player.Id));
        }

        if (!await _client.ConfirmPurchaseAsync(token, ct))
        {
            throw new ApiException("PURCHASE_NOT_PAID", "Playgama hasn't confirmed that payment yet. If you were charged, open the shop again in a minute.", 409);
        }

        _economy.Post(player.Id, Currency.GameCoins, product.Coins, "coin_purchase", "playgama", token.OrderId, key);
        _log.LogInformation("Playgama order {OrderId} credited {Coins} coins to {PlayerId}", token.OrderId, product.Coins, player.Id);
        return new PlaygamaPurchaseResult("credited", product.Coins, _economy.GetBalance(player.Id));
    }

    private static PlaygamaProduct Product(string? productId) =>
        Products.FirstOrDefault(p => p.ProductId == productId?.Trim()) ?? throw new ApiException("INVALID_PURCHASE", "That isn't one of our coin packs.");

    private static void RequirePlaygama(Player player)
    {
        if (player.PlaygamaId is null)
        {
            throw new ApiException("PLAYGAMA_ONLY", "Coin packs from Playgama are bought inside Playgama.", 403);
        }
    }

    private string Sign(string body) => Convert.ToHexString(HMACSHA256.HashData(_key, Encoding.UTF8.GetBytes(body)))[..32].ToLowerInvariant();
}
