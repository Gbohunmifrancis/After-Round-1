using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Email;

public sealed record CampaignInput(string? Title, string? Subject, string? Preheader, string? Body, string? ImageUrl, string? ButtonLabel, string? ButtonUrl,
    string? Audience, int? ActiveDays, string? SingleEmail);

public sealed record CampaignView(string Id, string Title, string Subject, string Audience, int? ActiveDays, string? SingleEmail, string Status, int Recipients,
    int Pending, int Sent, int Failed, string CreatedBy, DateTimeOffset CreatedAt, DateTimeOffset? QueuedAt, string? ImageUrl, string? ButtonLabel, string? ButtonUrl, string Body);

public sealed record AudienceView(string Audience, int Recipients, string Description);

/// <summary>
/// Feature-update emails composed in the dashboard. Only verified accounts that want updates (and aren't suspended) receive them; every
/// one carries an unsubscribe link and the List-Unsubscribe / List-Unsubscribe-Post headers. Deliveries are ordinary outbox rows keyed
/// <c>campaign:{id}:{playerId}</c>, so a campaign reaches each player at most once.
/// </summary>
public sealed class FeatureUpdateService
{
    public const string All = "all";
    public const string Active = "active";
    public const string Single = "single";

    /// <summary>Audiences up to this size are queued before the request returns; bigger ones in the background.</summary>
    private const int InlineQueueLimit = 300;

    private readonly Db _db;
    private readonly ISystemClock _clock;
    private readonly EmailService _email;
    private readonly InMemoryStore _store;
    private readonly ILogger<FeatureUpdateService> _log;

    public FeatureUpdateService(Db db, ISystemClock clock, EmailService email, InMemoryStore store, ILogger<FeatureUpdateService> log)
    {
        _db = db;
        _clock = clock;
        _email = email;
        _store = store;
        _log = log;
    }

    private static string? Trim(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Replace("\r\n", "\n").Trim();

    private static CampaignInput Validate(CampaignInput input)
    {
        var title = Trim(input.Title) ?? throw new ApiException("TITLE_REQUIRED", "Give the update a title.");
        var body = Trim(input.Body) ?? throw new ApiException("BODY_REQUIRED", "Write what's new.");
        if (title.Length > 120)
        {
            throw new ApiException("TOO_LONG", "Keep the title under 120 characters.");
        }

        if (body.Length > 20000)
        {
            throw new ApiException("TOO_LONG", "Keep the body under 20,000 characters.");
        }

        var label = Trim(input.ButtonLabel);
        var url = Trim(input.ButtonUrl);
        if ((label is null) != (url is null))
        {
            throw new ApiException("BUTTON_INCOMPLETE", "A button needs both a label and a link.");
        }

        if (url is not null && !(url.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || url.StartsWith("http://", StringComparison.OrdinalIgnoreCase)))
        {
            throw new ApiException("BAD_LINK", "The button link must start with https://.");
        }

        var image = Trim(input.ImageUrl);
        if (image is not null && !(image.StartsWith("/uploads/", StringComparison.Ordinal) || image.StartsWith("/assets/", StringComparison.Ordinal) || image.StartsWith("https://", StringComparison.OrdinalIgnoreCase)))
        {
            throw new ApiException("BAD_IMAGE", "Pick an image from Uploads (or an https:// image).");
        }

        var audience = (Trim(input.Audience) ?? All).ToLowerInvariant();
        if (audience is not (All or Active or Single))
        {
            throw new ApiException("BAD_AUDIENCE", "Audience must be all, active or single.");
        }

        var days = input.ActiveDays ?? 30;
        if (audience == Active && days is < 1 or > 365)
        {
            throw new ApiException("BAD_AUDIENCE", "Active players: pick 1 to 365 days.");
        }

        var single = Trim(input.SingleEmail);
        if (audience == Single && single is null)
        {
            throw new ApiException("BAD_AUDIENCE", "Which email should get it?");
        }

        return new CampaignInput(title, Trim(input.Subject), Trim(input.Preheader), body, image, label, url, audience, audience == Active ? days : null,
            audience == Single ? single : null);
    }

    private static bool Eligible(Player p, DateTimeOffset now) =>
        !p.IsBot && !p.IsGuest && !string.IsNullOrWhiteSpace(p.Email) && p.EmailVerified && p.EmailFeatureUpdates && !p.IsSuspendedAt(now);

    private List<Player> Recipients(CampaignInput c)
    {
        var now = _clock.UtcNow;
        return c.Audience switch
        {
            Single => _store.PlayerIdByEmail.TryGetValue(Auth.AccountService.NormalizeEmail(c.SingleEmail), out var id) && _store.Players.TryGetValue(id, out var p) && Eligible(p, now)
                ? new List<Player> { p }
                : new List<Player>(),
            Active => _store.Players.Values.Where(p => Eligible(p, now) && p.LastSeenAt >= now.AddDays(-(c.ActiveDays ?? 30))).OrderBy(p => p.Id).ToList(),
            _ => _store.Players.Values.Where(p => Eligible(p, now)).OrderBy(p => p.Id).ToList(),
        };
    }

    public AudienceView Audience(CampaignInput input)
    {
        var c = Validate(input with { Title = Trim(input.Title) ?? "x", Body = Trim(input.Body) ?? "x" });
        var n = Recipients(c).Count;
        var what = c.Audience switch
        {
            Single => n == 1 ? $"Just {c.SingleEmail}." : $"{c.SingleEmail} won't get it: no verified account with that email wants feature updates.",
            Active => $"Verified players seen in the last {c.ActiveDays} days who want feature updates.",
            _ => "Every verified player who wants feature updates.",
        };
        return new AudienceView(c.Audience!, n, what);
    }

    private RenderedEmail Render(CampaignInput c, Player? to, string? unsubscribeUrl)
    {
        var template = _email.ContentFor(EmailTemplates.FeatureUpdate);
        var content = template with
        {
            Subject = c.Subject ?? template.Subject,
            Preheader = c.Preheader ?? template.Preheader,
            ButtonLabel = c.ButtonLabel is null ? null : template.ButtonLabel,
            ButtonUrl = c.ButtonUrl is null ? null : template.ButtonUrl,
            ImageUrl = c.ImageUrl,
        };
        var vars = new Dictionary<string, string>
        {
            ["name"] = to?.DisplayName ?? "Tolu",
            ["email"] = to?.Email ?? "",
            ["title"] = c.Title!,
            ["body"] = c.Body!.Replace("{name}", to?.DisplayName ?? "there"),
            ["buttonLabel"] = c.ButtonLabel ?? "",
            ["buttonUrl"] = c.ButtonUrl ?? "",
            ["appUrl"] = _email.AppUrl,
        };
        return _email.Renderer.Render(content, vars, unsubscribeUrl ?? $"{_email.AppUrl}/unsubscribe", $"{_email.AppUrl}/profile", new HashSet<string> { "body" });
    }

    public RenderedEmail Preview(CampaignInput input, Player admin) => Render(Validate(input with { Audience = All }), admin, null);

    /// <summary>Sends the draft to the admin's own address (not counted as a campaign).</summary>
    public string TestSend(CampaignInput input, Player admin)
    {
        if (string.IsNullOrWhiteSpace(admin.Email))
        {
            throw new ApiException("NO_EMAIL", "Your admin account has no email address.");
        }

        var c = Validate(input with { Audience = All });
        var rendered = Render(c, admin, _email.UnsubscribePageUrl(admin.Id));
        _email.SendRendered(admin.Email!, admin.DisplayName, admin.Id, EmailTemplates.FeatureUpdate, EmailTemplates.Marketing,
            rendered with { Subject = "[Test] " + rendered.Subject }, $"test:campaign:{Guid.NewGuid():N}", headers: _email.UnsubscribeHeaders(admin.Id));
        return admin.Email!;
    }

    /// <summary>Creates the campaign and queues one email per recipient (inline for small audiences, in the background otherwise).</summary>
    public async Task<CampaignView> SendAsync(CampaignInput input, string actor)
    {
        var c = Validate(input);
        var recipients = Recipients(c);
        if (recipients.Count == 0)
        {
            throw new ApiException("NO_RECIPIENTS", "Nobody in that audience can get feature updates (verified, opted in, not suspended).", 409);
        }

        var template = _email.ContentFor(EmailTemplates.FeatureUpdate);
        var subject = c.Subject ?? template.Subject.Replace("{title}", c.Title, StringComparison.Ordinal);
        var campaign = new EmailCampaign
        {
            Id = Ids.New("cmp"),
            Title = c.Title!,
            Subject = subject.Length > 300 ? subject[..300] : subject,
            Preheader = c.Preheader,
            Body = c.Body!,
            ImageUrl = c.ImageUrl,
            ButtonLabel = c.ButtonLabel,
            ButtonUrl = c.ButtonUrl,
            Audience = c.Audience!,
            ActiveDays = c.ActiveDays,
            SingleEmail = c.SingleEmail,
            Status = "queuing",
            Recipients = recipients.Count,
            CreatedBy = actor,
            CreatedAt = _clock.UtcNow,
        };
        _db.Tx(ctx => ctx.EmailCampaigns.Add(campaign));
        if (recipients.Count <= InlineQueueLimit)
        {
            QueueAll(campaign, c, recipients);
        }
        else
        {
            _ = Task.Run(() => QueueAll(campaign, c, recipients));
            await Task.Yield();
        }

        return Find(campaign.Id)!;
    }

    private void QueueAll(EmailCampaign campaign, CampaignInput c, List<Player> recipients)
    {
        try
        {
            foreach (var chunk in recipients.Chunk(200))
            {
                _db.Tx(_ =>
                {
                    foreach (var p in chunk)
                    {
                        var rendered = Render(c, p, _email.UnsubscribePageUrl(p.Id));
                        _email.SendRendered(p.Email!, p.DisplayName, p.Id, EmailTemplates.FeatureUpdate, EmailTemplates.Marketing, rendered,
                            $"campaign:{campaign.Id}:{p.Id}", campaign.Id, _email.UnsubscribeHeaders(p.Id));
                    }
                });
            }

            var now = _clock.UtcNow;
            _db.Tx(ctx => ctx.EmailCampaigns.Where(x => x.Id == campaign.Id).ExecuteUpdate(s => s.SetProperty(x => x.Status, "queued").SetProperty(x => x.QueuedAt, now)));
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "Queuing campaign {CampaignId} stopped", campaign.Id);
            _db.Tx(ctx => ctx.EmailCampaigns.Where(x => x.Id == campaign.Id).ExecuteUpdate(s => s.SetProperty(x => x.Status, "failed")));
        }
    }

    public CampaignView? Find(string id) => Query(id, 1).FirstOrDefault();

    public IReadOnlyList<CampaignView> List(int take = 50) => Query(null, take);

    private IReadOnlyList<CampaignView> Query(string? id, int take) => _db.Read(ctx =>
    {
        var q = ctx.EmailCampaigns.AsNoTracking();
        if (id is not null)
        {
            q = q.Where(x => x.Id == id);
        }

        var campaigns = q.OrderByDescending(x => x.CreatedAt).Take(Math.Clamp(take, 1, 200)).ToList();
        var ids = campaigns.Select(x => x.Id).ToList();
        var counts = ctx.EmailOutbox.AsNoTracking().Where(r => r.CampaignId != null && ids.Contains(r.CampaignId))
            .GroupBy(r => new { r.CampaignId, r.Status }).Select(g => new { g.Key.CampaignId, g.Key.Status, Count = g.Count() }).ToList();
        return (IReadOnlyList<CampaignView>)campaigns.Select(x => View(x, counts.Where(k => k.CampaignId == x.Id).ToDictionary(k => k.Status, k => k.Count))).ToList();
    });

    private static CampaignView View(EmailCampaign x, Dictionary<EmailStatus, int> counts) => new(x.Id, x.Title, x.Subject, x.Audience, x.ActiveDays, x.SingleEmail, x.Status,
        x.Recipients, counts.GetValueOrDefault(EmailStatus.Pending) + counts.GetValueOrDefault(EmailStatus.Sending), counts.GetValueOrDefault(EmailStatus.Sent),
        counts.GetValueOrDefault(EmailStatus.Failed) + counts.GetValueOrDefault(EmailStatus.Cancelled), x.CreatedBy, x.CreatedAt, x.QueuedAt, x.ImageUrl, x.ButtonLabel, x.ButtonUrl, x.Body);
}
