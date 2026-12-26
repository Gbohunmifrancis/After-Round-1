using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using AfterRound1.Api.Infrastructure;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Payments;

/// <summary>A Lagos Life match as Vatar's server sees it (GET /matches/{id}). Stake, pot and payout are in the world's game money.</summary>
public sealed record VatarMatchState(
    string Id,
    string Status,
    long Stake,
    int Seats,
    IReadOnlyList<VatarMatchPlayer> Players,
    string? Winner,
    string Mode,
    string? Nonce,
    long Pot,
    DateTimeOffset? StartedAt = null);

public sealed record VatarMatchPlayer(string PlayerId, string Name);

public static class VatarMatchStatus
{
    public const string Open = "open";
    public const string Playing = "playing";
    public const string Done = "done";
    public const string Cancelled = "cancelled";
    public const string Void = "void";
}

/// <summary>What happened to a result we posted.</summary>
public enum VatarResultOutcome
{
    /// <summary>Settled with this result (or the same result again: a replay gets the same answer).</summary>
    Settled,

    /// <summary>Already settled with another result (409 already_settled): nothing more to do.</summary>
    AlreadySettled,

    /// <summary>The match isn't playing (409 not_playing): never filled, timed out (stakes refunded) or already over.</summary>
    NotPlaying,

    /// <summary>Refused for good (bad signature, unknown match, wrong mode): needs a person, not a retry.</summary>
    Rejected,

    /// <summary>Network trouble, a stale timestamp, rate limiting or a 5xx: try again later.</summary>
    Retry,
}

/// <summary>Vatar's match API: read a match, and post its result signed with the results secret (only ever from our server).</summary>
public interface IVatarMatchApi
{
    bool Enabled(string mode);

    /// <summary>The match, or null when Vatar doesn't know it (404) or this mode has no secret.</summary>
    Task<VatarMatchState?> GetAsync(string mode, string matchId, CancellationToken ct = default);

    /// <summary>Posts the winner (a Vatar player id) or "draw".</summary>
    Task<(VatarResultOutcome Outcome, string? Error)> PostResultAsync(string mode, string matchId, string nonce, string winner, CancellationToken ct = default);
}

/// <summary>
/// The match-result signature (Vatar docs, "Multiplayer matches"): <c>X-Vatar-Signature: v1=&lt;hex&gt;</c>, the HMAC-SHA256 keyed with
/// the results secret of five lines joined by "\n": the method, the path, the timestamp (whole seconds), the match's nonce and the
/// hex SHA-256 of the exact body sent.
/// </summary>
public static class VatarResultSignature
{
    public static string Sign(string resultsSecret, string method, string path, string timestamp, string nonce, string body)
    {
        var bodySha = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(body))).ToLowerInvariant();
        var text = string.Join("\n", method, path, timestamp, nonce, bodySha);
        var mac = HMACSHA256.HashData(Encoding.UTF8.GetBytes(resultsSecret), Encoding.UTF8.GetBytes(text));
        return "v1=" + Convert.ToHexString(mac).ToLowerInvariant();
    }
}

public sealed partial class VatarMatchClient : IVatarMatchApi
{
    private readonly VatarOptions _options;
    private readonly HttpClient _http;
    private readonly ISystemClock _clock;
    private readonly ILogger<VatarMatchClient> _log;

    public VatarMatchClient(IOptions<VatarOptions> options, IHttpClientFactory http, ISystemClock clock, ILogger<VatarMatchClient> log)
    {
        _options = options.Value;
        _http = http.CreateClient("vatar");
        _clock = clock;
        _log = log;
    }

    /// <summary>Vatar match ids go into a URL path: letters, digits, "_" and "-" only.</summary>
    [GeneratedRegex("^[A-Za-z0-9_-]{1,64}$")]
    public static partial Regex IdPattern();

    public bool Enabled(string mode) => _options.SecretFor(mode) is not null && _options.ResultsSecretFor(mode) is not null;

    public async Task<VatarMatchState?> GetAsync(string mode, string matchId, CancellationToken ct = default)
    {
        if (!IdPattern().IsMatch(matchId) || _options.SecretFor(mode) is not { } secret)
        {
            return null;
        }

        using var req = new HttpRequestMessage(HttpMethod.Get, $"{_options.ApiBase.TrimEnd('/')}/matches/{matchId}");
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", secret);
        HttpResponseMessage res;
        try
        {
            res = await _http.SendAsync(req, ct);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
        {
            _log.LogWarning(ex, "Vatar GET /matches/{MatchId} failed", matchId);
            throw new ApiException("VATAR_UNAVAILABLE", "We couldn't check that match right now. Try again in a moment.", 503);
        }

        using (res)
        {
            if (res.StatusCode == HttpStatusCode.NotFound)
            {
                return null;
            }

            if (!res.IsSuccessStatusCode)
            {
                _log.LogWarning("Vatar GET /matches/{MatchId} answered HTTP {Status}", matchId, (int)res.StatusCode);
                throw new ApiException("VATAR_UNAVAILABLE", "We couldn't check that match right now. Try again in a moment.", 503);
            }

            var b = await res.Content.ReadFromJsonAsync<JsonElement>(ct);
            var players = b.TryGetProperty("players", out var ps) && ps.ValueKind == JsonValueKind.Array
                ? ps.EnumerateArray().Select(p => new VatarMatchPlayer(Str(p, "playerId") ?? Str(p, "id") ?? "", Str(p, "name") ?? "Player")).Where(p => p.PlayerId.Length > 0).ToList()
                : new List<VatarMatchPlayer>();
            return new VatarMatchState(
                Str(b, "id") ?? matchId,
                Str(b, "status") ?? "",
                Num(b, "stake"),
                (int)Num(b, "seats"),
                players,
                Str(b, "winner"),
                Str(b, "mode") ?? mode,
                Str(b, "nonce"),
                Num(b, "pot"),
                Num(b, "startedAt") is > 0 and var ms ? DateTimeOffset.FromUnixTimeMilliseconds(ms) : null);
        }
    }

    public async Task<(VatarResultOutcome Outcome, string? Error)> PostResultAsync(string mode, string matchId, string nonce, string winner, CancellationToken ct = default)
    {
        if (!IdPattern().IsMatch(matchId) || _options.SecretFor(mode) is not { } secret || _options.ResultsSecretFor(mode) is not { } resultsSecret)
        {
            return (VatarResultOutcome.Rejected, "no secret for this mode, or a bad match id");
        }

        var url = $"{_options.ApiBase.TrimEnd('/')}/matches/{matchId}/result";
        var path = new Uri(url).AbsolutePath;
        var body = JsonSerializer.Serialize(new { winner });
        var timestamp = _clock.UtcNow.ToUnixTimeSeconds().ToString(System.Globalization.CultureInfo.InvariantCulture);
        using var req = new HttpRequestMessage(HttpMethod.Post, url) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", secret);
        req.Headers.Add("X-Vatar-Timestamp", timestamp);
        req.Headers.Add("X-Vatar-Signature", VatarResultSignature.Sign(resultsSecret, "POST", path, timestamp, nonce, body));
        HttpResponseMessage res;
        try
        {
            res = await _http.SendAsync(req, ct);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
        {
            return (VatarResultOutcome.Retry, ex.GetType().Name);
        }

        using (res)
        {
            if (res.IsSuccessStatusCode)
            {
                return (VatarResultOutcome.Settled, null);
            }

            string? error = null;
            try
            {
                error = Str(await res.Content.ReadFromJsonAsync<JsonElement>(ct), "error");
            }
            catch (Exception)
            {
                // Not JSON: the status decides.
            }

            var outcome = (res.StatusCode, error) switch
            {
                (HttpStatusCode.Conflict, "already_settled") => VatarResultOutcome.AlreadySettled,
                (HttpStatusCode.Conflict, "not_playing") => VatarResultOutcome.NotPlaying,
                (HttpStatusCode.Unauthorized, "stale_timestamp") => VatarResultOutcome.Retry,
                (HttpStatusCode.TooManyRequests, _) => VatarResultOutcome.Retry,
                ({ } s, _) when (int)s >= 500 => VatarResultOutcome.Retry,
                _ => VatarResultOutcome.Rejected,
            };
            return (outcome, $"HTTP {(int)res.StatusCode} {error}".Trim());
        }
    }

    private static string? Str(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static long Num(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var n) ? n : 0;
}
