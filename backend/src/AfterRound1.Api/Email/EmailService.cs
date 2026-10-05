using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;

namespace AfterRound1.Api.Email;

public sealed record TemplateInput(string? Subject, string? Preheader, string? Heading, string? Body, string? ButtonLabel);

public sealed record TemplateView(
    string Key, string Name, string Description, string Category, bool HasCode, bool HasButton, IReadOnlyList<string> Placeholders,
    string Subject, string Preheader, string Heading, string Body, string? ButtonLabel,
    EmailTemplates.Template Defaults, bool Customized, DateTimeOffset? UpdatedAt, string? UpdatedBy);

/// <summary>
/// Branded email for everything the game sends: picks the template (an admin's edit or the default), fills it in, renders HTML + text
/// and queues it in the outbox inside the caller's transaction. Also signs the unsubscribe links of feature updates.
/// </summary>
public sealed class EmailService
{
    private readonly Db _db;
    private readonly ISystemClock _clock;
    private readonly EmailOutbox _outbox;
    private readonly EmailOptions _options;
    private readonly byte[] _unsubscribeKey;
    private sealed record CachedOverrides(DateTimeOffset At, Dictionary<string, EmailTemplateRow> Rows);

    private volatile CachedOverrides? _overrides;

    public EmailService(Db db, ISystemClock clock, EmailOutbox outbox, IOptions<EmailOptions> options, IOptions<AuthOptions> auth, IConfiguration cfg)
    {
        _db = db;
        _clock = clock;
        _outbox = outbox;
        _options = options.Value;
        _unsubscribeKey = SHA256.HashData(Encoding.UTF8.GetBytes("ar1-unsubscribe:" + auth.Value.Secret));
        Renderer = new EmailRenderer(WebOriginFrom(_options, cfg), ApiOriginFrom(_options, cfg));
    }

    public EmailRenderer Renderer { get; }

    public EmailOutbox Outbox => _outbox;

    public string AppUrl => Renderer.WebOrigin;

    public static string WebOriginFrom(EmailOptions o, IConfiguration cfg) =>
        (o.WebOrigin is { Length: > 0 } w ? w
            : cfg["WEB_ORIGIN"] is { Length: > 0 } env ? env
            : cfg.GetSection("Cors:Origins").Get<string[]>()?.FirstOrDefault(x => !string.IsNullOrWhiteSpace(x)) ?? "http://localhost:3000").TrimEnd('/');

    public static string ApiOriginFrom(EmailOptions o, IConfiguration cfg) =>
        (o.ApiOrigin is { Length: > 0 } a ? a
            : cfg["API_DOMAIN"] is { Length: > 0 } domain && !domain.StartsWith(':') ? $"https://{domain}"
            : "http://localhost:5080").TrimEnd('/');

    public static string When(DateTimeOffset at) => at.UtcDateTime.ToString("ddd d MMM yyyy, HH:mm 'UTC'", CultureInfo.InvariantCulture);

    // ---- templates ---------------------------------------------------------------------------------------------------------------

    private Dictionary<string, EmailTemplateRow> Overrides()
    {
        var cached = _overrides;
        if (cached is not null && _clock.UtcNow - cached.At < TimeSpan.FromSeconds(30))
        {
            return cached.Rows;
        }

        var rows = _db.Read(ctx => ctx.EmailTemplates.AsNoTracking().ToList()).ToDictionary(r => r.Key);
        _overrides = new CachedOverrides(_clock.UtcNow, rows);
        return rows;
    }

    private static string Pick(string? custom, string fallback) => string.IsNullOrWhiteSpace(custom) ? fallback : custom;

    /// <summary>The content of a template as admins left it (blank fields use the default copy).</summary>
    public EmailContent ContentFor(string key)
    {
        var t = EmailTemplates.Get(key);
        var o = Overrides().GetValueOrDefault(key);
        return new EmailContent(Pick(o?.Subject, t.Subject), Pick(o?.Preheader, t.Preheader), Pick(o?.Heading, t.Heading), Pick(o?.Body, t.Body),
            t.ButtonLabel is null ? null : Pick(o?.ButtonLabel, t.ButtonLabel), t.ButtonUrlVar is null ? null : $"{{{t.ButtonUrlVar}}}", null, t.HasCode);
    }

    public IReadOnlyList<TemplateView> Templates() => EmailTemplates.All.Select(t => View(t.Key)).ToList();

    public TemplateView View(string key)
    {
        var t = EmailTemplates.Find(key) ?? throw ApiException.NotFound("Email template");
        var o = Overrides().GetValueOrDefault(key);
        var c = ContentFor(key);
        return new TemplateView(t.Key, t.Name, t.Description, t.Category, t.HasCode, t.ButtonLabel is not null, t.Placeholders, c.Subject, c.Preheader, c.Heading, c.Body,
            c.ButtonLabel, t, o is not null, o?.UpdatedAt, o?.UpdatedBy);
    }

    public TemplateView SaveTemplate(string key, TemplateInput input, string actor)
    {
        var t = EmailTemplates.Find(key) ?? throw ApiException.NotFound("Email template");
        string? Clean(string? v, string def, int max)
        {
            if (string.IsNullOrWhiteSpace(v) || v.Trim() == def.Trim())
            {
                return null;
            }

            var s = v.Replace("\r\n", "\n").Trim();
            return s.Length > max ? throw new ApiException("TOO_LONG", $"Keep it under {max} characters.") : s;
        }

        var row = new EmailTemplateRow
        {
            Key = key,
            Subject = Clean(input.Subject, t.Subject, 300),
            Preheader = Clean(input.Preheader, t.Preheader, 300),
            Heading = Clean(input.Heading, t.Heading, 200),
            Body = Clean(input.Body, t.Body, 8000),
            ButtonLabel = t.ButtonLabel is null ? null : Clean(input.ButtonLabel, t.ButtonLabel, 64),
            UpdatedAt = _clock.UtcNow,
            UpdatedBy = actor,
        };
        if (t.HasCode && row.Body is { } body && !body.Contains("{code}", StringComparison.Ordinal))
        {
            // The code box is added after the body anyway; this only keeps a hand-edited body honest about where it goes.
            row.Body = body + "\n\n{code}";
        }

        _db.Tx(ctx =>
        {
            ctx.EmailTemplates.Where(x => x.Key == key).ExecuteDelete();
            if (row.Subject is not null || row.Preheader is not null || row.Heading is not null || row.Body is not null || row.ButtonLabel is not null)
            {
                ctx.EmailTemplates.Add(row);
            }
        });
        _overrides = null;
        return View(key);
    }

    public TemplateView ResetTemplate(string key)
    {
        _ = EmailTemplates.Find(key) ?? throw ApiException.NotFound("Email template");
        _db.Tx(ctx => ctx.EmailTemplates.Where(x => x.Key == key).ExecuteDelete());
        _overrides = null;
        return View(key);
    }

    /// <summary>Renders a template (or an unsaved draft of it) with its sample values, for the dashboard preview and test sends.</summary>
    public RenderedEmail Preview(string key, TemplateInput? draft, Player? forPlayer = null)
    {
        var t = EmailTemplates.Find(key) ?? throw ApiException.NotFound("Email template");
        var c = ContentFor(key);
        if (draft is not null)
        {
            c = c with
            {
                Subject = Pick(draft.Subject, c.Subject),
                Preheader = Pick(draft.Preheader, c.Preheader),
                Heading = Pick(draft.Heading, c.Heading),
                Body = Pick(draft.Body, c.Body),
                ButtonLabel = t.ButtonLabel is null ? null : Pick(draft.ButtonLabel, c.ButtonLabel ?? t.ButtonLabel),
            };
        }

        var vars = new Dictionary<string, string>(t.Sample)
        {
            ["appUrl"] = AppUrl,
            ["resetUrl"] = $"{AppUrl}/reset-password",
        };
        if (forPlayer is not null)
        {
            vars["name"] = forPlayer.DisplayName;
            vars["email"] = forPlayer.Email ?? vars["email"];
        }

        var marketing = t.Category == EmailTemplates.Marketing;
        return Renderer.Render(c, vars, marketing ? $"{AppUrl}/unsubscribe?token=preview" : null, marketing ? $"{AppUrl}/profile" : null,
            key == EmailTemplates.FeatureUpdate ? new HashSet<string> { "body" } : null);
    }

    // ---- sending -----------------------------------------------------------------------------------------------------------------

    /// <summary>The usual placeholders for a player (name, email, links), plus <paramref name="extra"/>.</summary>
    public Dictionary<string, string> VarsFor(Player p, IReadOnlyDictionary<string, string>? extra = null)
    {
        var vars = new Dictionary<string, string>
        {
            ["name"] = p.DisplayName,
            ["email"] = p.Email ?? "",
            ["appUrl"] = AppUrl,
            ["resetUrl"] = $"{AppUrl}/reset-password",
        };
        if (extra is not null)
        {
            foreach (var (k, v) in extra)
            {
                vars[k] = v;
            }
        }

        return vars;
    }

    /// <summary>
    /// Queues a transactional template email to a player's address (joins the open transaction). <paramref name="sensitive"/> marks a
    /// body with a one-time code (wiped after sending). Returns false when the player has no email or the key was already used.
    /// </summary>
    public bool Send(Player p, string templateKey, IReadOnlyDictionary<string, string>? extra, string idempotencyKey, bool sensitive = false)
    {
        if (p.IsBot || string.IsNullOrWhiteSpace(p.Email))
        {
            return false;
        }

        var rendered = Renderer.Render(ContentFor(templateKey), VarsFor(p, extra));
        return _outbox.Enqueue(new EmailOutboxRow
        {
            Id = Ids.New("eml"),
            IdempotencyKey = idempotencyKey,
            ToEmail = p.Email!,
            ToName = p.DisplayName,
            PlayerId = p.Id,
            Template = templateKey,
            Category = EmailTemplates.Get(templateKey).Category,
            Subject = rendered.Subject,
            Html = rendered.Html,
            Text = rendered.Text,
            Sensitive = sensitive,
        });
    }

    /// <summary>Queues an already-rendered email (test sends, campaigns).</summary>
    public bool SendRendered(string toEmail, string? toName, string? playerId, string template, string category, RenderedEmail rendered, string idempotencyKey,
        string? campaignId = null, Dictionary<string, string>? headers = null) =>
        _outbox.Enqueue(new EmailOutboxRow
        {
            Id = Ids.New("eml"),
            IdempotencyKey = idempotencyKey,
            ToEmail = toEmail,
            ToName = toName,
            PlayerId = playerId,
            Template = template,
            Category = category,
            CampaignId = campaignId,
            Subject = rendered.Subject,
            Html = rendered.Html,
            Text = rendered.Text,
            Headers = headers ?? new(),
        });

    // ---- unsubscribe -------------------------------------------------------------------------------------------------------------

    public string UnsubscribeToken(string playerId)
    {
        var sig = HMACSHA256.HashData(_unsubscribeKey, Encoding.UTF8.GetBytes("unsub:" + playerId));
        return $"{playerId}.{Base64UrlEncoder.Encode(sig[..18])}";
    }

    /// <summary>The player an unsubscribe token was signed for, or null when it was tampered with.</summary>
    public string? PlayerFromToken(string? token)
    {
        if (string.IsNullOrWhiteSpace(token) || token.Length > 200)
        {
            return null;
        }

        var dot = token.LastIndexOf('.');
        if (dot <= 0)
        {
            return null;
        }

        var id = token[..dot];
        var expected = Encoding.ASCII.GetBytes(UnsubscribeToken(id));
        return CryptographicOperations.FixedTimeEquals(expected, Encoding.ASCII.GetBytes(token)) ? id : null;
    }

    public string UnsubscribePageUrl(string playerId) => $"{AppUrl}/unsubscribe?token={Uri.EscapeDataString(UnsubscribeToken(playerId))}";

    /// <summary>RFC 8058 one-click unsubscribe: the mail client POSTs to this API URL.</summary>
    public string OneClickUrl(string playerId) => $"{Renderer.ApiOrigin}/api/v1/email/unsubscribe?token={Uri.EscapeDataString(UnsubscribeToken(playerId))}";

    public Dictionary<string, string> UnsubscribeHeaders(string playerId) => new()
    {
        ["List-Unsubscribe"] = $"<{OneClickUrl(playerId)}>",
        ["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click",
    };
}
