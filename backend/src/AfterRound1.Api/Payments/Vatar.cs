using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Payments;

/// <summary>
/// Lagos Life (the first Vatar world) shows the web game in a frame in its Games app (https://lagoslife.app/developers/docs). The page
/// loads Vatar's SDK, which hands it the player's identity (a short-lived session token) and opens Vatar's pay sheet; this server checks
/// every session and purchase with Vatar's API using the game's secret before signing anyone in or crediting coins.
/// Secrets come from Vatar's developer dashboard: a test one (sandbox, "vtr_test_…") and, after approval, a live one ("vtr_live_…"). Test
/// and live data never mix; either or both may be set. Nothing is on until a secret is set.
/// </summary>
public sealed class VatarOptions
{
    public const string Section = "Vatar";

    public string ApiBase { get; set; } = "https://lagoslife.app/api/games/v1";

    /// <summary>"vtr_test_…" (also VATAR_TEST_SECRET).</summary>
    public string? TestSecret { get; set; }

    /// <summary>"vtr_live_…" (also VATAR_LIVE_SECRET).</summary>
    public string? LiveSecret { get; set; }

    /// <summary>"vtr_whsec_test_…" (also VATAR_TEST_WEBHOOK_SECRET).</summary>
    public string? TestWebhookSecret { get; set; }

    /// <summary>"vtr_whsec_live_…" (also VATAR_LIVE_WEBHOOK_SECRET).</summary>
    public string? LiveWebhookSecret { get; set; }

    /// <summary>Signs staked-match results in the sandbox (also VATAR_TEST_RESULTS_SECRET).</summary>
    public string? TestResultsSecret { get; set; }

    /// <summary>Signs live staked-match results (also VATAR_RESULTS_SECRET, the name Vatar's docs use).</summary>
    public string? LiveResultsSecret { get; set; }

    public bool Enabled => !string.IsNullOrWhiteSpace(TestSecret) || !string.IsNullOrWhiteSpace(LiveSecret);

    public string? ResultsSecretFor(string mode) => mode == VatarMode.Live ? Clean(LiveResultsSecret) : mode == VatarMode.Test ? Clean(TestResultsSecret) : null;

    public string? SecretFor(string mode) => mode == VatarMode.Live ? Clean(LiveSecret) : mode == VatarMode.Test ? Clean(TestSecret) : null;

    private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
}

public static class VatarMode
{
    public const string Test = "test";
    public const string Live = "live";

    /// <summary>The players.vatar_id value: Vatar player ids are per game and per mode, so the mode is kept with the id ("live:p_…").</summary>
    public static string Key(string mode, string playerId) => $"{mode}:{playerId}";

    public static (string Mode, string PlayerId) Split(string key)
    {
        var i = key.IndexOf(':');
        return i < 0 ? ("", key) : (key[..i], key[(i + 1)..]);
    }
}

/// <summary>A checked Vatar session: the per-game, pseudonymous player id ("p_…" live, "t_…" test) and display name.</summary>
public sealed record VatarPlayer(string PlayerId, string Name, string Mode);

/// <summary>Vatar's record of a purchase. Status: paid, delivered or refunded. Amount is in naira.</summary>
public sealed record VatarPurchaseState(string Id, string ProductId, string PlayerId, decimal Amount, string Currency, string Status, string Mode);

public interface IVatarClient
{
    bool Enabled { get; }

    /// <summary>Checks a session token from <c>Vatar.session()</c> / <c>Vatar.init()</c>; throws 401 VATAR_SESSION_INVALID when it isn't good.</summary>
    Task<VatarPlayer> VerifySessionAsync(string session, CancellationToken ct = default);

    /// <summary>The purchase, or null when Vatar doesn't know it or it isn't paid yet (404).</summary>
    Task<VatarPurchaseState?> GetPurchaseAsync(string mode, string purchaseId, CancellationToken ct = default);

    /// <summary>Marks the purchase delivered (idempotent on Vatar's side). False when Vatar refused (e.g. refunded).</summary>
    Task<bool> DeliverAsync(string mode, string purchaseId, CancellationToken ct = default);
}

public sealed class VatarClient : IVatarClient
{
    private readonly VatarOptions _options;
    private readonly HttpClient _http;
    private readonly ILogger<VatarClient> _log;

    public VatarClient(IOptions<VatarOptions> options, IHttpClientFactory http, ILogger<VatarClient> log)
    {
        _options = options.Value;
        _http = http.CreateClient("vatar");
        _log = log;
    }

    public bool Enabled => _options.Enabled;

    public async Task<VatarPlayer> VerifySessionAsync(string session, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(session) || session.Length > 4096)
        {
            throw Invalid();
        }

        // The token doesn't say its mode: ask with the live secret first, then the test one (a secret only answers for its own mode).
        foreach (var mode in new[] { VatarMode.Live, VatarMode.Test })
        {
            if (_options.SecretFor(mode) is not { } secret)
            {
                continue;
            }

            using var res = await SendAsync(HttpMethod.Post, "/session/verify", secret, new { session }, ct);
            if (res.IsSuccessStatusCode)
            {
                var body = await res.Content.ReadFromJsonAsync<JsonElement>(ct);
                var playerId = Str(body, "playerId");
                var name = Str(body, "name");
                var said = Str(body, "mode") ?? mode;
                if (string.IsNullOrEmpty(playerId) || said != mode)
                {
                    throw Invalid();
                }

                return new VatarPlayer(playerId, string.IsNullOrWhiteSpace(name) ? "Lagos Player" : name.Trim(), mode);
            }

            var error = await ErrorCode(res, ct);
            if (res.StatusCode == HttpStatusCode.Forbidden && error == "wrong_mode")
            {
                continue;
            }

            throw Map(res.StatusCode, error, "session/verify");
        }

        throw Invalid();
    }

    public async Task<VatarPurchaseState?> GetPurchaseAsync(string mode, string purchaseId, CancellationToken ct = default)
    {
        var secret = _options.SecretFor(mode) ?? throw Off();
        using var res = await SendAsync(HttpMethod.Get, $"/purchases/{Uri.EscapeDataString(purchaseId)}", secret, null, ct);
        if (res.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }

        if (!res.IsSuccessStatusCode)
        {
            var error = await ErrorCode(res, ct);
            if (error is "wrong_game" or "wrong_mode")
            {
                return null;
            }

            throw Map(res.StatusCode, error, "purchases");
        }

        var b = await res.Content.ReadFromJsonAsync<JsonElement>(ct);
        return new VatarPurchaseState(
            Str(b, "id") ?? purchaseId,
            Str(b, "productId") ?? "",
            Str(b, "playerId") ?? "",
            b.TryGetProperty("amount", out var a) && a.ValueKind == JsonValueKind.Number ? a.GetDecimal() : 0,
            Str(b, "currency") ?? "NGN",
            Str(b, "status") ?? "",
            Str(b, "mode") ?? mode);
    }

    public async Task<bool> DeliverAsync(string mode, string purchaseId, CancellationToken ct = default)
    {
        var secret = _options.SecretFor(mode) ?? throw Off();
        using var res = await SendAsync(HttpMethod.Post, $"/purchases/{Uri.EscapeDataString(purchaseId)}/deliver", secret, new { }, ct);
        if (res.IsSuccessStatusCode)
        {
            return true;
        }

        _log.LogWarning("Vatar refused to mark purchase {PurchaseId} delivered: HTTP {Status} {Error}", purchaseId, (int)res.StatusCode, await ErrorCode(res, ct));
        return false;
    }

    private async Task<HttpResponseMessage> SendAsync(HttpMethod method, string path, string secret, object? body, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(method, _options.ApiBase.TrimEnd('/') + path);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", secret);
        if (body is not null)
        {
            req.Content = JsonContent.Create(body);
        }

        try
        {
            return await _http.SendAsync(req, ct);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
        {
            _log.LogWarning(ex, "Vatar API call {Path} failed", path);
            throw Unreachable();
        }
    }

    private static async Task<string?> ErrorCode(HttpResponseMessage res, CancellationToken ct)
    {
        try
        {
            var b = await res.Content.ReadFromJsonAsync<JsonElement>(ct);
            return Str(b, "error");
        }
        catch (Exception)
        {
            return null;
        }
    }

    private ApiException Map(HttpStatusCode status, string? error, string what)
    {
        switch (error)
        {
            case "invalid_token" or "expired":
                return Invalid();
            case "game_off":
                return new ApiException("VATAR_GAME_OFF", "After Round 1 is switched off here right now.", 503);
            case "rate_limited":
                return new ApiException("RATE_LIMITED", "Too many requests. Wait a moment and try again.", 429);
            case "bad_secret":
                _log.LogError("Vatar rejected the game secret on {What}: check VATAR_TEST_SECRET / VATAR_LIVE_SECRET", what);
                return Unreachable();
            default:
                _log.LogWarning("Vatar API {What} answered HTTP {Status} {Error}", what, (int)status, error);
                return Unreachable();
        }
    }

    private static string? Str(JsonElement e, string name) => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static ApiException Invalid() => new("VATAR_SESSION_INVALID", "We couldn't confirm who you are. Close the game and open it again.", 401);

    private static ApiException Off() => new("VATAR_DISABLED", "After Round 1 isn't connected here yet.", 503);

    private static ApiException Unreachable() => new("VATAR_UNAVAILABLE", "We couldn't confirm that right now. Try again in a moment.", 503);
}

/// <summary>
/// Vatar webhooks: <c>X-Vatar-Signature: sha256=&lt;hex HMAC-SHA256 of the raw body&gt;</c>, keyed with the webhook signing secret of the
/// mode (test or live). Returns the mode whose secret signed it, or null.
/// </summary>
public sealed class VatarWebhookVerifier
{
    private readonly VatarOptions _options;

    public VatarWebhookVerifier(IOptions<VatarOptions> options) => _options = options.Value;

    public string? Verify(string? signatureHeader, byte[] rawBody)
    {
        var sig = signatureHeader?.Trim() ?? "";
        if (!sig.StartsWith("sha256=", StringComparison.Ordinal))
        {
            return null;
        }

        byte[] given;
        try
        {
            given = Convert.FromHexString(sig["sha256=".Length..]);
        }
        catch (FormatException)
        {
            return null;
        }

        foreach (var (mode, secret) in new[] { (VatarMode.Live, _options.LiveWebhookSecret), (VatarMode.Test, _options.TestWebhookSecret) })
        {
            if (string.IsNullOrWhiteSpace(secret))
            {
                continue;
            }

            var expected = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret.Trim()), rawBody);
            if (CryptographicOperations.FixedTimeEquals(expected, given))
            {
                return mode;
            }
        }

        return null;
    }

    /// <summary>The header value for a body (tests and the dev helper).</summary>
    public static string Sign(string secret, byte[] rawBody) => "sha256=" + Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), rawBody)).ToLowerInvariant();
}

public sealed record VatarClaimResult(string Status, long Coins, Balance Balance);

/// <summary>A coin pack sold in Lagos Life: its product id in the Vatar dashboard, name, Game Coins and price in naira.</summary>
public sealed record VatarProduct(string ProductId, string Name, long Coins, int PriceNaira);

/// <summary>
/// Coin packs bought through Vatar's pay sheet. They are their own list (<see cref="Products"/>), not the web shop's catalog: Vatar
/// approves every product and price, so they must not move when an admin edits web prices. Vatar's rules: ₦100–₦50,000 each, at most 20
/// (checked at startup by <see cref="ValidateProducts"/>). A purchase is credited once (ledger key "vatar:{id}") after Vatar confirms it
/// is paid, belongs to this player and was paid at least the listed price, then marked delivered so Vatar stops offering it for recovery.
/// </summary>
public sealed class VatarBilling
{
    private readonly IVatarClient _vatar;
    private readonly EconomyService _economy;
    private readonly InMemoryStore _store;
    private readonly Db _db;
    private readonly ISystemClock _clock;
    private readonly ILogger<VatarBilling> _log;

    private readonly CoinClawback? _clawback;

    public VatarBilling(IVatarClient vatar, EconomyService economy, InMemoryStore store, Db db, ISystemClock clock, ILogger<VatarBilling> log, CoinClawback? clawback = null)
    {
        _clawback = clawback;
        _vatar = vatar;
        _economy = economy;
        _store = store;
        _db = db;
        _clock = clock;
        _log = log;
    }

    public static string LedgerKey(string purchaseId) => $"vatar:{purchaseId}";

    /// <summary>
    /// A Lagos Life purchase was refunded: once Vatar confirms it, the coins it credited are taken back (what was already spent becomes
    /// debt, collected before the player can spend again). Each purchase once.
    /// </summary>
    private async Task<string> RefundedAsync(string mode, JsonElement data, CancellationToken ct)
    {
        var purchaseId = data.TryGetProperty("purchaseId", out var pid) ? pid.GetString() : null;
        if (string.IsNullOrEmpty(purchaseId) || _clawback is null)
        {
            return "ignored";
        }

        var credited = _economy.FindByIdempotencyKey(LedgerKey(purchaseId));
        if (credited is null)
        {
            return "not_credited"; // never credited: nothing to take back (and a later claim is refused as refunded)
        }

        var p = await _vatar.GetPurchaseAsync(mode, purchaseId, ct);
        if (p is not { Status: "refunded" })
        {
            _log.LogWarning("Vatar says purchase {PurchaseId} was refunded but its status is {Status}: not taken back", purchaseId, p?.Status ?? "unknown");
            return "not_refunded";
        }

        return _clawback.Reverse(credited.PlayerId, credited.Amount, "lagos_life", purchaseId, $"vatar-refund:{purchaseId}") ? "reversed" : "already_reversed";
    }

    public const int MinPriceNaira = 100;
    public const int MaxPriceNaira = 50_000;
    public const int MaxProducts = 20;

    /// <summary>
    /// The Lagos Life coin packs, in shop order: the web packs' coins and prices. Create each in the Vatar dashboard with exactly this
    /// product id and price.
    /// </summary>
    public static readonly IReadOnlyList<VatarProduct> Products =
    [
        new("coins_600", "600 Game Coins", 600, 500),
        new("coins_1500", "1,500 Game Coins", 1_500, 1_000),
        new("coins_3500", "3,500 Game Coins", 3_500, 2_000),
        new("coins_10000", "10,000 Game Coins", 10_000, 5_000),
        new("coins_25000", "25,000 Game Coins", 25_000, 10_000),
    ];

    /// <summary>Vatar's limits on products; throws at startup when the list breaks them.</summary>
    public static void ValidateProducts(IReadOnlyList<VatarProduct> products)
    {
        if (products.Count > MaxProducts)
        {
            throw new InvalidOperationException($"Lagos Life allows at most {MaxProducts} products; {products.Count} are listed.");
        }

        foreach (var p in products)
        {
            if (p.PriceNaira is < MinPriceNaira or > MaxPriceNaira)
            {
                throw new InvalidOperationException($"Lagos Life product {p.ProductId} costs ₦{p.PriceNaira}; Vatar allows ₦{MinPriceNaira}–₦{MaxPriceNaira:N0}.");
            }

            if (p.Coins <= 0 || string.IsNullOrWhiteSpace(p.ProductId) || products.Count(x => x.ProductId == p.ProductId) > 1)
            {
                throw new InvalidOperationException($"Lagos Life product {p.ProductId} needs a unique id and some coins.");
            }
        }
    }

    public async Task<VatarClaimResult> ClaimAsync(Player player, string purchaseId, CancellationToken ct)
    {
        if (player.VatarId is not { } vatarId)
        {
            throw new ApiException("NOT_LAGOS_LIFE", "This account can't claim that purchase.", 403);
        }

        purchaseId = purchaseId.Trim();
        if (purchaseId.Length is 0 or > 128)
        {
            throw new ApiException("INVALID_PURCHASE", "That isn't a purchase of ours.");
        }

        var (mode, vatarPlayerId) = VatarMode.Split(vatarId);
        var p = await _vatar.GetPurchaseAsync(mode, purchaseId, ct)
            ?? throw new ApiException("PURCHASE_NOT_PAID", "That payment isn't confirmed yet. It will be added once it is.", 404);
        if (p.PlayerId != vatarPlayerId || p.Mode != mode)
        {
            _log.LogWarning("Vatar purchase {PurchaseId} for {Owner} claimed by {PlayerId}", purchaseId, p.PlayerId, player.Id);
            throw new ApiException("INVALID_PURCHASE", "That purchase belongs to another player.", 403);
        }

        if (p.Status == "refunded")
        {
            throw new ApiException("PURCHASE_REFUNDED", "That purchase was refunded.", 409);
        }

        if (p.Status is not ("paid" or "delivered"))
        {
            throw new ApiException("PURCHASE_NOT_PAID", "That payment isn't confirmed yet. It will be added once it is.", 404);
        }

        var pack = Products.FirstOrDefault(x => x.ProductId == p.ProductId);
        if (pack is null)
        {
            _log.LogError("Vatar purchase {PurchaseId} is for unknown product {ProductId}: not credited (Vatar product ids must match VatarBilling.Products)", purchaseId, p.ProductId);
            throw new ApiException("INVALID_PURCHASE", "That purchase isn't one of our coin packs. Contact support and we'll sort it out.", 400);
        }

        // A product priced lower in the Vatar dashboard than here would sell coins cheap: never credited, fix the dashboard.
        if (p.Amount < pack.PriceNaira)
        {
            _log.LogError("Vatar purchase {PurchaseId} of {ProductId} was ₦{Paid}, below our ₦{Listed}: not credited (fix the price in the Vatar dashboard)", purchaseId, p.ProductId, p.Amount, pack.PriceNaira);
            throw new ApiException("INVALID_PURCHASE", "That purchase doesn't match our price list. Contact support and we'll sort it out.", 400);
        }

        var key = LedgerKey(purchaseId);
        var already = _db.Read(ctx => ctx.Ledger.AsNoTracking().Any(e => e.IdempotencyKey == key));
        if (!already && _db.Read(ctx => ctx.Set<VatarPurchase>().AsNoTracking().Any(x => x.PurchaseId == purchaseId && x.PlayerId == VatarPurchase.Nobody)))
        {
            // Bought by this player before their account was deleted: the coins went with it, and they start anew.
            already = true;
        }
        else
        {
            _economy.Post(player.Id, Currency.GameCoins, pack.Coins, mode == VatarMode.Live ? "coin_purchase" : "coin_purchase_test", "lagos_life", purchaseId, key);
            Record(player.Id, vatarPlayerId, p, pack.Coins);
        }

        if (!already)
        {
            _log.LogInformation("Vatar {Mode} purchase {PurchaseId} credited {Coins} coins to {PlayerId}", mode, purchaseId, pack.Coins, player.Id);
        }

        if (p.Status == "paid" && await _vatar.DeliverAsync(mode, purchaseId, ct))
        {
            MarkDelivered(purchaseId);
        }

        return new VatarClaimResult(already ? "already_credited" : "credited", pack.Coins, _economy.GetBalance(player.Id));
    }

    /// <summary>
    /// A verified webhook (signed by <paramref name="mode"/>'s secret). purchase.paid credits the player like a claim from the page, so
    /// coins arrive even when the game was closed right after paying. Other events are acknowledged and ignored.
    /// </summary>
    public async Task<string> ProcessWebhookAsync(string mode, string rawJson, CancellationToken ct)
    {
        using var doc = JsonDocument.Parse(rawJson);
        var root = doc.RootElement;
        var type = root.TryGetProperty("type", out var t) ? t.GetString() : null;
        var bodyMode = root.TryGetProperty("mode", out var m) ? m.GetString() : null;
        if (bodyMode is not null && bodyMode != mode)
        {
            _log.LogWarning("Vatar webhook says mode {BodyMode} but was signed with the {Mode} secret: ignored", bodyMode, mode);
            return "ignored";
        }

        if (type == "purchase.refunded" && root.TryGetProperty("data", out var refunded))
        {
            return await RefundedAsync(mode, refunded, ct);
        }

        if (type != "purchase.paid" || !root.TryGetProperty("data", out var data))
        {
            return "ignored";
        }

        var purchaseId = data.TryGetProperty("purchaseId", out var pid) ? pid.GetString() : null;
        var vatarPlayerId = data.TryGetProperty("playerId", out var vp) ? vp.GetString() : null;
        if (string.IsNullOrEmpty(purchaseId) || string.IsNullOrEmpty(vatarPlayerId))
        {
            return "ignored";
        }

        var key = VatarMode.Key(mode, vatarPlayerId);
        var player = _store.PlayerByVatarId(key);
        if (player is null)
        {
            // Can't happen in practice (buying needs the game open and signed in); the page's recovery claims it next time.
            _log.LogWarning("Vatar purchase {PurchaseId} for unknown player {VatarPlayer}", purchaseId, key);
            return "unknown_player";
        }

        try
        {
            return (await ClaimAsync(player, purchaseId, ct)).Status;
        }
        catch (ApiException ex) when (ex.Status is 400 or 403 or 404 or 409)
        {
            // Acknowledge: retrying won't change the answer (logged in ClaimAsync where it matters).
            return ex.Code.ToLowerInvariant();
        }
    }

    private void Record(string playerId, string vatarPlayerId, VatarPurchaseState p, long coins)
    {
        try
        {
            _db.Tx(ctx => ctx.Database.ExecuteSql($"""
                INSERT INTO vatar_purchases (purchase_id, player_id, vatar_player_id, product_id, coins, amount, currency, mode, credited_at)
                VALUES ({p.Id}, {playerId}, {vatarPlayerId}, {p.ProductId}, {coins}, {p.Amount}, {p.Currency}, {p.Mode}, {_clock.UtcNow.UtcDateTime})
                ON CONFLICT (purchase_id) DO NOTHING
                """));
        }
        catch (Exception ex)
        {
            // The coins are already credited; only the Revenue chart misses this one.
            _log.LogWarning(ex, "Could not record Vatar purchase {PurchaseId}", p.Id);
        }
    }

    private void MarkDelivered(string purchaseId)
    {
        try
        {
            _db.Tx(ctx => ctx.Database.ExecuteSql($"UPDATE vatar_purchases SET delivered_at = {_clock.UtcNow.UtcDateTime} WHERE purchase_id = {purchaseId} AND delivered_at IS NULL"));
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "Could not mark Vatar purchase {PurchaseId} delivered", purchaseId);
        }
    }
}
