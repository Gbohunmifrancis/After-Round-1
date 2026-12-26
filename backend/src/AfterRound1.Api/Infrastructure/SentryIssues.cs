using System.Collections.Concurrent;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace AfterRound1.Api.Infrastructure;

/// <summary>
/// What crash reports may say about a player: a scrambled id (the same on the server, the web and the app, never reversible to an
/// account without our player list: no name, email or address) and which app they were in. Lets Sentry count the players an error hit.
/// Reports about a Lagos Life player's request say only which app: Vatar's players aren't to be told apart by anyone else.
/// </summary>
public static class SentryPlayer
{
    /// <summary>The id a report carries for someone playing in this app (<see cref="ClientPlatform"/>); null: none.</summary>
    public static string? IdFor(string playerId, string platform) => platform == ClientPlatform.LagosLife ? null : ScrambledId(playerId);

    /// <summary>First 16 hex characters of SHA-256("ar1:" + playerId); the web (lib/telemetry.ts) and the app compute the same.</summary>
    public static string ScrambledId(string playerId) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("ar1:" + playerId)))[..16].ToLowerInvariant();
}

/// <summary>One open problem as the admin Errors page shows it.</summary>
public sealed record ErrorIssueView(string Id, string Title, string? Culprit, string Level, string Source, bool LagosLife, long Events, long Players,
    DateTimeOffset FirstSeen, DateTimeOffset LastSeen, bool IsNew, string? Permalink);

public sealed record ErrorTotalsView(long Events, long Players, int Problems, int NewProblems, long LagosLifeEvents);

/// <summary>The Errors page: whether Sentry is connected (and which settings are missing if not), the totals and the problems.</summary>
public sealed record ErrorsView(bool Configured, IReadOnlyList<string> Missing, string Period, ErrorTotalsView? Totals, IReadOnlyList<ErrorIssueView> Issues, string? Error);

/// <summary>
/// Reads open problems from Sentry for the admin Errors page, read-only, with a token that can only read (SENTRY_API_TOKEN: org:read,
/// project:read, event:read). The three projects are SENTRY_PROJECT_API / _WEB / _APP in SENTRY_ORG; SENTRY_API_URL for Sentry's EU
/// region. Answers are cached for a minute per filter, so the page never hammers Sentry.
/// </summary>
public sealed class SentryIssues
{
    public static readonly string[] Periods = ["1h", "24h", "7d", "14d"];
    public static readonly string[] Sources = ["all", "api", "web", "app"];

    private readonly IHttpClientFactory _http;
    private readonly IConfiguration _cfg;
    private readonly ILogger<SentryIssues> _log;
    private readonly ConcurrentDictionary<string, (DateTimeOffset At, ErrorsView View)> _cache = new();
    private (DateTimeOffset At, Dictionary<string, string> Ids)? _projects;

    public SentryIssues(IHttpClientFactory http, IConfiguration cfg, ILogger<SentryIssues> log)
    {
        _http = http;
        _cfg = cfg;
        _log = log;
    }

    private string? Setting(string name) => _cfg[name] is { Length: > 0 } v ? v.Trim() : null;

    /// <summary>Source key → the Sentry project slug for it (only the ones set).</summary>
    private Dictionary<string, string> ProjectSlugs()
    {
        var map = new Dictionary<string, string>();
        foreach (var (key, name) in new[] { ("api", "SENTRY_PROJECT_API"), ("web", "SENTRY_PROJECT_WEB"), ("app", "SENTRY_PROJECT_APP") })
        {
            if (Setting(name) is { } slug)
            {
                map[key] = slug;
            }
        }

        return map;
    }

    public IReadOnlyList<string> Missing()
    {
        var missing = new List<string>();
        foreach (var name in new[] { "SENTRY_API_TOKEN", "SENTRY_ORG" })
        {
            if (Setting(name) is null)
            {
                missing.Add(name);
            }
        }

        if (ProjectSlugs().Count == 0)
        {
            missing.Add("SENTRY_PROJECT_API / SENTRY_PROJECT_WEB / SENTRY_PROJECT_APP");
        }

        return missing;
    }

    public async Task<ErrorsView> GetAsync(string? source, string? period, bool lagosOnly, CancellationToken ct)
    {
        var src = Sources.Contains(source) ? source! : "all";
        var per = Periods.Contains(period) ? period! : "24h";
        var missing = Missing();
        if (missing.Count > 0)
        {
            return new ErrorsView(false, missing, per, null, [], null);
        }

        var key = $"{src}|{per}|{lagosOnly}";
        if (_cache.TryGetValue(key, out var hit) && DateTimeOffset.UtcNow - hit.At < TimeSpan.FromMinutes(1))
        {
            return hit.View;
        }

        ErrorsView view;
        try
        {
            var ids = await ProjectIdsAsync(ct);
            var wanted = ProjectSlugs().Where(kv => src == "all" || kv.Key == src).ToList();
            var projectIds = wanted.Select(kv => ids.GetValueOrDefault(kv.Value)).OfType<string>().ToList();
            var bySlug = ProjectSlugs().ToDictionary(kv => kv.Value, kv => kv.Key);
            var issues = projectIds.Count == 0 ? [] : await IssuesAsync(projectIds, per, lagosOnly ? "is:unresolved platform:lagoslife" : "is:unresolved", bySlug, ct);
            var lagos = lagosOnly
                ? issues
                : projectIds.Count == 0 ? [] : await IssuesAsync(projectIds, per, "is:unresolved platform:lagoslife", bySlug, ct);
            var lagosIds = lagos.Select(i => i.Id).ToHashSet();
            issues = issues.Select(i => i with { LagosLife = lagosIds.Contains(i.Id) }).ToList();
            var totals = new ErrorTotalsView(issues.Sum(i => i.Events), issues.Sum(i => i.Players), issues.Count, issues.Count(i => i.IsNew), lagos.Sum(i => i.Events));
            view = new ErrorsView(true, [], per, totals, issues, null);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or TaskCanceledException or InvalidOperationException)
        {
            _log.LogWarning(ex, "Reading Sentry issues failed");
            return new ErrorsView(true, [], per, null, [], "Sentry didn't answer. Check SENTRY_API_TOKEN (read-only scopes org:read, project:read, event:read) and SENTRY_ORG.");
        }

        _cache[key] = (DateTimeOffset.UtcNow, view);
        return view;
    }

    private HttpClient Client()
    {
        var c = _http.CreateClient("sentry");
        c.BaseAddress = new Uri((Setting("SENTRY_API_URL") ?? "https://sentry.io").TrimEnd('/') + "/");
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", Setting("SENTRY_API_TOKEN"));
        return c;
    }

    /// <summary>Project slug → numeric id (Sentry's issue search filters by id), refreshed hourly.</summary>
    private async Task<Dictionary<string, string>> ProjectIdsAsync(CancellationToken ct)
    {
        if (_projects is { } p && DateTimeOffset.UtcNow - p.At < TimeSpan.FromHours(1))
        {
            return p.Ids;
        }

        using var res = await Client().GetAsync($"api/0/organizations/{Uri.EscapeDataString(Setting("SENTRY_ORG")!)}/projects/", ct);
        res.EnsureSuccessStatusCode();
        using var doc = await JsonDocument.ParseAsync(await res.Content.ReadAsStreamAsync(ct), cancellationToken: ct);
        var ids = new Dictionary<string, string>();
        foreach (var proj in doc.RootElement.EnumerateArray())
        {
            if (proj.TryGetProperty("slug", out var slug) && proj.TryGetProperty("id", out var id))
            {
                ids[slug.GetString()!] = id.ValueKind == JsonValueKind.String ? id.GetString()! : id.GetRawText();
            }
        }

        _projects = (DateTimeOffset.UtcNow, ids);
        return ids;
    }

    private async Task<List<ErrorIssueView>> IssuesAsync(IReadOnlyList<string> projectIds, string period, string query, Dictionary<string, string> sourceBySlug, CancellationToken ct)
    {
        var projects = string.Join("&", projectIds.Select(id => $"project={id}"));
        var url = $"api/0/organizations/{Uri.EscapeDataString(Setting("SENTRY_ORG")!)}/issues/?{projects}&statsPeriod={period}&query={Uri.EscapeDataString(query)}&sort=freq&limit=50";
        using var res = await Client().GetAsync(url, ct);
        res.EnsureSuccessStatusCode();
        using var doc = await JsonDocument.ParseAsync(await res.Content.ReadAsStreamAsync(ct), cancellationToken: ct);
        var since = DateTimeOffset.UtcNow - period switch { "1h" => TimeSpan.FromHours(1), "7d" => TimeSpan.FromDays(7), "14d" => TimeSpan.FromDays(14), _ => TimeSpan.FromHours(24) };
        var list = new List<ErrorIssueView>();
        foreach (var i in doc.RootElement.EnumerateArray())
        {
            string Str(string name) => i.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString()! : "";
            long Num(string name) => i.TryGetProperty(name, out var v) ? v.ValueKind == JsonValueKind.Number ? v.GetInt64() : long.TryParse(v.GetString(), out var n) ? n : 0 : 0;
            var slug = i.TryGetProperty("project", out var pr) && pr.TryGetProperty("slug", out var s) ? s.GetString() ?? "" : "";
            var first = DateTimeOffset.TryParse(Str("firstSeen"), out var f) ? f : DateTimeOffset.MinValue;
            var last = DateTimeOffset.TryParse(Str("lastSeen"), out var l) ? l : DateTimeOffset.MinValue;
            list.Add(new ErrorIssueView(Str("id"), Str("title"), Str("culprit") is { Length: > 0 } c ? c : null, Str("level") is { Length: > 0 } lv ? lv : "error",
                sourceBySlug.GetValueOrDefault(slug, "api"), false, Num("count"), Num("userCount"), first, last, first >= since, Str("permalink") is { Length: > 0 } link ? link : null));
        }

        return list;
    }
}
