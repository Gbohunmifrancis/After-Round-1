using System.Diagnostics;
using System.Security.Claims;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Content;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Email;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Moderation;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Endpoints;

public sealed record VerifyEmailRequest(string? Code);
public sealed record ForgotPasswordRequest(string? Email);
public sealed record ResetPasswordRequest(string? Email, string? Code, string? NewPassword);
public sealed record EmailPreferencesRequest(bool? FeatureUpdates);
public sealed record CampaignSendRequest(CampaignInput Campaign, bool Confirm);
public sealed record AllowlistRequest(string? Kind, string? Value, string? Note);
public sealed record PolicyRequest(bool? Enabled, int? MaxAccountsPerDevice, int? MaxAccountsPerIpPerDay, int? MaxAccountsPerFingerprintPerNetworkPerDay, string? Reason);

/// <summary>
/// Account security for players (verify email, forgot / reset password, email preferences, unsubscribe) and the admin Emails and
/// Moderation tabs. See docs/accounts-email.md.
/// </summary>
public sealed record DeletePlayersRequest(IReadOnlyList<string>? PlayerIds, string? Reason);

public static class AccountEndpoints
{
    /// <summary>Runs <paramref name="work"/> and answers no sooner than <paramref name="minMs"/> (plus jitter), success or failure.</summary>
    private static async Task<IResult> Padded(int minMs, Func<IResult> work)
    {
        var started = Stopwatch.GetTimestamp();
        try
        {
            return work();
        }
        finally
        {
            var left = TimeSpan.FromMilliseconds(minMs + Random.Shared.Next(0, 60)) - Stopwatch.GetElapsedTime(started);
            if (left > TimeSpan.Zero)
            {
                await Task.Delay(left);
            }
        }
    }

    public static object Summary(Player p, ISystemClock clock) => new
    {
        playerId = p.Id,
        displayName = p.DisplayName,
        username = p.Username,
        email = p.Email,
        avatarId = p.AvatarId,
        role = Roles.Of(p),
        isBot = p.IsBot,
        isGuest = p.IsGuest,
        emailVerified = p.EmailVerified,
        featureUpdates = p.EmailFeatureUpdates,
        createdAt = p.CreatedAt,
        lastSeenAt = p.LastSeenAt,
        lastLoginAt = p.LastLoginAt,
        suspended = p.IsSuspendedAt(clock.UtcNow),
        suspendedAt = p.SuspendedAt,
        suspendedUntil = p.SuspendedUntil,
        suspensionReason = p.SuspensionReason,
        suspendedBy = p.SuspendedBy,
        fraudScore = Math.Round(FraudService.Decayed(p.FraudScore, p.FraudUpdatedAt, clock.UtcNow), 1),
        identityCheckRequired = p.IdentityCheckRequired,
        hasSecretQuestion = p.SecretAnswerHash is not null,
    };

    private static object OutboxRow(EmailOutboxRow r, bool withBody) => new
    {
        r.Id,
        to = r.ToEmail,
        r.ToName,
        r.PlayerId,
        r.Template,
        r.Category,
        r.CampaignId,
        r.Subject,
        status = r.Status.ToString(),
        r.Attempts,
        r.CreatedAt,
        r.NextAttemptAt,
        r.SentAt,
        r.LastError,
        r.ProviderMessageId,
        redacted = r.Html == EmailOutbox.Redacted,
        html = withBody ? r.Html : null,
        text = withBody ? r.Text : null,
        headers = withBody ? r.Headers : null,
    };

    public static void MapAccounts(this WebApplication app)
    {
        var api = app.MapGroup("/api/v1");

        // ---- Email verification --------------------------------------------------------------------------------------------
        api.MapPost("/auth/verify-email/send", (ClaimsPrincipal user, HttpContext http, PlayerService players, AccountSecurity security) =>
            Results.Ok(security.SendVerification(players.Require(user.PlayerId()), ClientInfo.From(http)))).RequireAuthorization().RequireRateLimiting("auth");

        api.MapPost("/auth/verify-email", (VerifyEmailRequest req, ClaimsPrincipal user, PlayerService players, AccountSecurity security) =>
        {
            var p = security.VerifyEmail(players.Require(user.PlayerId()), req.Code);
            return Results.Ok(new { account = ApiEndpoints.Account(p) });
        }).RequireAuthorization().RequireRateLimiting("auth");

        // ---- Forgot / reset password (same answer for known and unknown emails) --------------------------------------------
        api.MapPost("/auth/password/forgot", (ForgotPasswordRequest req, HttpContext http, AccountSecurity security) =>
            Padded(security.MinResponseMs, () => Results.Ok(security.Forgot(req.Email, ClientInfo.From(http))))).AllowAnonymous().RequireRateLimiting("auth");

        api.MapPost("/auth/password/reset", (ResetPasswordRequest req, HttpContext http, AccountSecurity security, AccountGuard guard, PlayerService players,
            TokenService tokens, EconomyService economy, ISystemClock clock, FraudService fraud) => Padded(security.MinResponseMs, () =>
        {
            var p = security.Reset(req.Email, req.Code, req.NewPassword);
            if (p.IsSuspendedAt(clock.UtcNow))
            {
                throw ModerationService.Suspended(p);
            }

            // A code from the account's own inbox proves it's the owner: an identity check is passed.
            fraud.Clear(p, "reset the password by email");

            guard.RecordLogin(p, ClientInfo.From(http));
            return Results.Ok(ApiEndpoints.Session(http, p, tokens.IssuePair(p, ApiEndpoints.UserAgent(http)), players, economy));
        })).AllowAnonymous().RequireRateLimiting("auth");

        // ---- Email preferences and unsubscribe ------------------------------------------------------------------------------
        api.MapPut("/me/email-preferences", (EmailPreferencesRequest req, ClaimsPrincipal user, PlayerService players, AccountSecurity security) =>
        {
            var p = players.Require(user.PlayerId());
            if (req.FeatureUpdates is { } on)
            {
                security.SetFeatureUpdates(p, on);
            }

            return Results.Ok(new { account = ApiEndpoints.Account(p) });
        }).RequireAuthorization();

        // The List-Unsubscribe header points here: mail clients POST "List-Unsubscribe=One-Click" (RFC 8058). A GET (a person clicking
        // the header link in an old client) goes to the web page, which asks before unsubscribing (link scanners only GET).
        api.MapGet("/email/unsubscribe", (string? token, EmailService email) =>
            Results.Redirect($"{email.AppUrl}/unsubscribe?token={Uri.EscapeDataString(token ?? "")}")).AllowAnonymous();
        api.MapPost("/email/unsubscribe", (string? token, AccountSecurity security, PlayerService players) =>
        {
            var p = security.FromUnsubscribeToken(token) ?? throw new ApiException("BAD_LINK", "This unsubscribe link isn't valid.", 404);
            if (p.EmailFeatureUpdates)
            {
                players.Update(p, x => x.EmailFeatureUpdates = false);
            }

            return Results.Ok(new { email = EmailOutbox.MaskEmail(p.Email ?? ""), featureUpdates = false });
        }).AllowAnonymous().DisableAntiforgery().RequireRateLimiting("auth");
        api.MapPost("/email/resubscribe", (string? token, AccountSecurity security, PlayerService players) =>
        {
            var p = security.FromUnsubscribeToken(token) ?? throw new ApiException("BAD_LINK", "This link isn't valid.", 404);
            players.Update(p, x => x.EmailFeatureUpdates = true);
            return Results.Ok(new { email = EmailOutbox.MaskEmail(p.Email ?? ""), featureUpdates = true });
        }).AllowAnonymous().RequireRateLimiting("auth");
        api.MapGet("/email/subscription", (string? token, AccountSecurity security) =>
        {
            var p = security.FromUnsubscribeToken(token) ?? throw new ApiException("BAD_LINK", "This link isn't valid.", 404);
            return Results.Ok(new { email = EmailOutbox.MaskEmail(p.Email ?? ""), featureUpdates = p.EmailFeatureUpdates });
        }).AllowAnonymous().RequireRateLimiting("auth");

        // ---- Admin: emails ----------------------------------------------------------------------------------------------------
        var admin = api.MapGroup("/admin").AddEndpointFilter(GameContentEndpoints.AdminFilter);
        static string Actor(HttpContext http) => http.Items["admin"] as string ?? "admin";

        // ---- Admin: players' feedback (Social/FeedbackService.cs) --------------------------------------------------------------
        admin.MapGet("/feedback", (bool? unread, int? take, AfterRound1.Api.Social.FeedbackService feedback) =>
            Results.Ok(new { unread = feedback.Unread(), items = feedback.List(unread ?? false, take ?? 200) }));
        admin.MapPost("/feedback/{id}/read", (string id, bool? read, AfterRound1.Api.Social.FeedbackService feedback) =>
        {
            feedback.MarkRead(id, read ?? true);
            return Results.Ok(new { ok = true });
        });

        admin.MapGet("/emails/status", (EmailService email, Db db, ISystemClock clock, Microsoft.Extensions.Options.IOptions<EmailOptions> options) =>
        {
            var since = clock.UtcNow.AddDays(-1);
            var counts = db.Read(ctx => ctx.EmailOutbox.AsNoTracking().Where(r => r.CreatedAt >= since || r.Status == EmailStatus.Pending || r.Status == EmailStatus.Sending)
                .GroupBy(r => r.Status).Select(g => new { g.Key, Count = g.Count() }).ToList());
            return Results.Ok(new
            {
                transport = email.Outbox.TransportName,
                from = options.Value.From,
                smtpHost = options.Value.Smtp.Host,
                webOrigin = email.Renderer.WebOrigin,
                apiOrigin = email.Renderer.ApiOrigin,
                last24h = counts.ToDictionary(c => c.Key.ToString(), c => c.Count),
            });
        });

        // ---- Admin: push notifications to the mobile app (Social/PushService) ------------------------------------------------
        // playerIds: comma-separated, for a notification to a chosen list of players.
        // ---- Admin: open problems from Sentry, read-only (Infrastructure/SentryIssues.cs). source: all|api|web|app; period: 1h|24h|7d|14d.
        admin.MapGet("/errors", async (string? source, string? period, bool? lagos, AfterRound1.Api.Infrastructure.SentryIssues sentry, CancellationToken ct) =>
            Results.Ok(await sentry.GetAsync(source, period, lagos ?? false, ct)));

        admin.MapGet("/push/audience", (string? playerId, string? playerIds, AfterRound1.Api.Social.PushService push) => Results.Ok(new
        {
            audience = push.Audience(playerId, string.IsNullOrWhiteSpace(playerIds) ? null : playerIds.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)),
            maxSelected = AfterRound1.Api.Social.PushService.MaxSelected,
            links = AfterRound1.Api.Social.PushService.Links,
            maxTitle = AfterRound1.Api.Social.PushService.MaxTitle,
            maxBody = AfterRound1.Api.Social.PushService.MaxBody,
        }));
        admin.MapPost("/push", (AfterRound1.Api.Social.PushBroadcastRequest req, HttpContext http, AfterRound1.Api.Social.PushService push, ContentService content) =>
        {
            var audience = push.Broadcast(req);
            var to = req.PlayerIds is { Count: > 0 } ids ? $"{ids.Count} players" : string.IsNullOrWhiteSpace(req.PlayerId) ? "everyone" : req.PlayerId!;
            content.Audit(Actor(http), "push.send", to,
                $"{req.Title} | {req.Body} | {req.Link} | {audience.Devices} devices");
            return Results.Ok(audience);
        });

        admin.MapGet("/emails/templates", (EmailService email) => Results.Ok(email.Templates()));
        admin.MapPut("/emails/templates/{key}", (string key, TemplateInput input, HttpContext http, EmailService email, ContentService content) =>
        {
            var view = email.SaveTemplate(key, input, Actor(http));
            content.Audit(Actor(http), "email.template.update", key, view.Subject);
            return Results.Ok(view);
        });
        admin.MapDelete("/emails/templates/{key}", (string key, HttpContext http, EmailService email, ContentService content) =>
        {
            var view = email.ResetTemplate(key);
            content.Audit(Actor(http), "email.template.reset", key, null);
            return Results.Ok(view);
        });
        admin.MapPost("/emails/templates/{key}/preview", (string key, TemplateInput? draft, EmailService email) => Results.Ok(email.Preview(key, draft)));
        admin.MapPost("/emails/templates/{key}/test", (string key, TemplateInput? draft, ClaimsPrincipal user, PlayerService players, EmailService email) =>
        {
            var me = players.Require(user.PlayerId());
            if (string.IsNullOrWhiteSpace(me.Email))
            {
                throw new ApiException("NO_EMAIL", "Your admin account has no email address.");
            }

            var rendered = email.Preview(key, draft, me);
            var template = EmailTemplates.Get(key);
            email.SendRendered(me.Email!, me.DisplayName, me.Id, key, template.Category, rendered with { Subject = "[Test] " + rendered.Subject }, $"test:{key}:{Guid.NewGuid():N}",
                headers: template.Category == EmailTemplates.Marketing ? email.UnsubscribeHeaders(me.Id) : null);
            return Results.Ok(new { sentTo = me.Email });
        });

        admin.MapGet("/emails/log", (string? status, string? template, string? q, string? campaignId, int? take, Db db) =>
        {
            var rows = db.Read(ctx =>
            {
                var query = ctx.EmailOutbox.AsNoTracking();
                if (Enum.TryParse<EmailStatus>(status, true, out var s))
                {
                    query = query.Where(r => r.Status == s);
                }

                if (!string.IsNullOrWhiteSpace(template))
                {
                    query = query.Where(r => r.Template == template);
                }

                if (!string.IsNullOrWhiteSpace(campaignId))
                {
                    query = query.Where(r => r.CampaignId == campaignId);
                }

                if (!string.IsNullOrWhiteSpace(q))
                {
                    var term = q.Trim().ToLowerInvariant();
                    query = query.Where(r => r.ToEmail.ToLower().Contains(term) || r.Subject.ToLower().Contains(term) || r.PlayerId == q.Trim());
                }

                return query.OrderByDescending(r => r.CreatedAt).Take(Math.Clamp(take ?? 100, 1, 500)).ToList();
            });
            return Results.Ok(rows.Select(r => OutboxRow(r, false)));
        });
        admin.MapGet("/emails/log/{id}", (string id, Db db) =>
            db.Read(ctx => ctx.EmailOutbox.AsNoTracking().FirstOrDefault(r => r.Id == id)) is { } row ? Results.Ok(OutboxRow(row, true)) : Results.NotFound());
        admin.MapPost("/emails/log/{id}/retry", (string id, HttpContext http, EmailOutbox outbox, ContentService content) =>
        {
            if (!outbox.Retry(id))
            {
                throw new ApiException("NOT_RETRYABLE", "Only failed emails can be retried (and emails that carried a code can't: ask the player to request a new one).", 409);
            }

            content.Audit(Actor(http), "email.retry", id, null);
            return Results.Ok(new { retried = true });
        });

        admin.MapPost("/emails/campaigns/preview", (CampaignInput input, ClaimsPrincipal user, PlayerService players, FeatureUpdateService updates) =>
            Results.Ok(updates.Preview(input, players.Require(user.PlayerId()))));
        admin.MapPost("/emails/campaigns/audience", (CampaignInput input, FeatureUpdateService updates) => Results.Ok(updates.Audience(input)));
        admin.MapPost("/emails/campaigns/test", (CampaignInput input, ClaimsPrincipal user, PlayerService players, FeatureUpdateService updates) =>
            Results.Ok(new { sentTo = updates.TestSend(input, players.Require(user.PlayerId())) }));
        admin.MapPost("/emails/campaigns", async (CampaignSendRequest req, HttpContext http, FeatureUpdateService updates, ContentService content) =>
        {
            if (!req.Confirm)
            {
                throw new ApiException("CONFIRM_REQUIRED", "Confirm before sending to players.");
            }

            var campaign = await updates.SendAsync(req.Campaign, Actor(http));
            content.Audit(Actor(http), "email.campaign.send", campaign.Id, $"{campaign.Title} — {campaign.Audience}{(campaign.ActiveDays is { } d ? $" {d}d" : "")}{(campaign.SingleEmail is { } e ? $" {e}" : "")}, {campaign.Recipients} recipient(s)");
            return Results.Ok(campaign);
        });
        admin.MapGet("/emails/campaigns", (int? take, FeatureUpdateService updates) => Results.Ok(updates.List(take ?? 50)));
        admin.MapGet("/emails/campaigns/{id}", (string id, FeatureUpdateService updates) => updates.Find(id) is { } c ? Results.Ok(c) : Results.NotFound());

        // ---- Admin: moderation ------------------------------------------------------------------------------------------------
        admin.MapGet("/moderation/players", (string? q, string? filter, int? take, InMemoryStore store, ISystemClock clock) =>
        {
            var term = q?.Trim().TrimStart('@').ToLowerInvariant();
            var now = clock.UtcNow;
            var rows = store.Players.Values.Where(p => !p.IsBot)
                .Where(p => filter != "suspended" || p.IsSuspendedAt(now))
                .Where(p => filter != "vatar" || p.IsVatar)
                .Where(p => string.IsNullOrEmpty(term) || p.Id == q!.Trim() || p.DisplayName.Contains(term, StringComparison.OrdinalIgnoreCase)
                            || (p.Username?.Contains(term, StringComparison.Ordinal) ?? false) || (p.EmailNormalized?.Contains(term, StringComparison.Ordinal) ?? false)
                            // The id Vatar knows them by, with or without the mode in front ("live:p_…"): that's what a request from them names.
                            || (p.VatarId is { } id && (id.Equals(term, StringComparison.OrdinalIgnoreCase) || id.EndsWith($":{term}", StringComparison.OrdinalIgnoreCase))))
                .OrderByDescending(p => p.IsSuspendedAt(now)).ThenByDescending(p => p.LastSeenAt)
                .Take(Math.Clamp(take ?? 30, 1, 200))
                .Select(p => Summary(p, clock));
            return Results.Ok(rows);
        });
        admin.MapGet("/moderation/players/{id}", (string id, PlayerService players, AccountGuard guard, ISystemClock clock) =>
        {
            var p = players.Require(id);
            return Results.Ok(new { player = Summary(p, clock), sightings = guard.Sightings(id), linked = guard.LinkedTo(id) });
        });
        admin.MapPost("/moderation/players/{id}/suspend", (string id, SuspendRequest req, HttpContext http, ClaimsPrincipal user, PlayerService players, ModerationService moderation,
            ContentService content, ISystemClock clock) =>
        {
            var p = moderation.Suspend(players.Require(user.PlayerId()), id, req);
            content.Audit(Actor(http), "player.suspend", p.Id, $"@{p.Username ?? p.Id} {ModerationService.UntilText(p.SuspendedUntil)} — {p.SuspensionReason}");
            return Results.Ok(Summary(p, clock));
        });
        admin.MapPost("/moderation/players/{id}/reinstate", (string id, ReinstateRequest? req, HttpContext http, ModerationService moderation, ContentService content, ISystemClock clock) =>
        {
            var p = moderation.Reinstate(Actor(http), id, req?.Reason);
            content.Audit(Actor(http), "player.reinstate", p.Id, $"@{p.Username ?? p.Id}" + (string.IsNullOrWhiteSpace(req?.Reason) ? "" : $" — {req.Reason}"));
            return Results.Ok(Summary(p, clock));
        });
        // Clear a fraud score and its identity check (the admin vouches for the account).
        admin.MapPost("/moderation/players/{id}/fraud/clear", (string id, HttpContext http, PlayerService players, FraudService fraud, ContentService content, ISystemClock clock) =>
        {
            var p = players.Require(id);
            fraud.Clear(p, "cleared by an admin");
            content.Audit(Actor(http), "fraud.clear", p.Id, $"@{p.Username ?? p.Id}");
            return Results.Ok(Summary(p, clock));
        });
        admin.MapGet("/moderation/suspended", (ModerationService moderation, ISystemClock clock) => Results.Ok(moderation.SuspendedPlayers().Select(p => Summary(p, clock))));
        // Deleting players (test accounts): one, or a reviewed list. Refused for admins, bots, live matches and accounts with payments.
        admin.MapGet("/moderation/test-accounts", (PlayerDeletionService deletion) => Results.Ok(deletion.TestAccounts()));
        admin.MapPost("/moderation/players/delete", (DeletePlayersRequest req, HttpContext http, PlayerDeletionService deletion, ContentService content) =>
        {
            var results = (req.PlayerIds ?? []).Distinct().Take(200).Select(deletion.Delete).ToList();
            foreach (var r in results.Where(r => r.Deleted))
            {
                content.Audit(Actor(http), "player.delete", r.PlayerId, string.IsNullOrWhiteSpace(req.Reason) ? null : req.Reason);
            }

            return Results.Ok(results);
        });
        // Permanent address / device bans (admin-area probes). Lifting one does not reinstate the account: do that separately.
        admin.MapGet("/moderation/bans", (BanService bans) => Results.Ok(bans.List()));
        admin.MapDelete("/moderation/bans/{id}", (string id, HttpContext http, BanService bans, ContentService content) =>
        {
            bans.Lift(id);
            content.Audit(Actor(http), "ban.lift", id, null);
            return Results.NoContent();
        });
        admin.MapGet("/moderation/clusters", (string? by, int? days, int? min, AccountGuard guard) => Results.Ok(guard.Clusters(by ?? "device", days ?? 30, min ?? 2)));
        admin.MapGet("/moderation/policy", (AccountGuard guard) => Results.Ok(guard.Policy()));
        admin.MapPut("/moderation/policy", (PolicyRequest req, HttpContext http, AccountGuard guard, ContentService content) =>
        {
            var current = guard.Policy();
            var next = new AccountGuardPolicy
            {
                Enabled = req.Enabled ?? current.Enabled,
                MaxAccountsPerDevice = req.MaxAccountsPerDevice ?? current.MaxAccountsPerDevice,
                MaxAccountsPerIpPerDay = req.MaxAccountsPerIpPerDay ?? current.MaxAccountsPerIpPerDay,
                MaxAccountsPerFingerprintPerNetworkPerDay = req.MaxAccountsPerFingerprintPerNetworkPerDay ?? current.MaxAccountsPerFingerprintPerNetworkPerDay,
                AllowedDevices = current.AllowedDevices,
                AllowedIps = current.AllowedIps,
            };
            var saved = guard.SavePolicy(next);
            content.Audit(Actor(http), "moderation.policy", "account-guard",
                $"enabled={saved.Enabled} device={saved.MaxAccountsPerDevice} ip/day={saved.MaxAccountsPerIpPerDay} fingerprint+network/day={saved.MaxAccountsPerFingerprintPerNetworkPerDay}"
                + (string.IsNullOrWhiteSpace(req.Reason) ? "" : $" — {req.Reason}"));
            return Results.Ok(saved);
        });
        admin.MapPost("/moderation/allowlist", (AllowlistRequest req, HttpContext http, AccountGuard guard, ContentService content, ISystemClock clock) =>
        {
            var value = req.Value?.Trim();
            if (string.IsNullOrWhiteSpace(value) || value.Length > 80)
            {
                throw new ApiException("VALUE_REQUIRED", "Paste a device id, an address or a network.");
            }

            var policy = guard.Policy();
            var entry = new AllowEntry(value, req.Note?.Trim(), Actor(http), clock.UtcNow);
            var device = !string.Equals(req.Kind, "ip", StringComparison.OrdinalIgnoreCase);
            var next = new AccountGuardPolicy
            {
                Enabled = policy.Enabled,
                MaxAccountsPerDevice = policy.MaxAccountsPerDevice,
                MaxAccountsPerIpPerDay = policy.MaxAccountsPerIpPerDay,
                MaxAccountsPerFingerprintPerNetworkPerDay = policy.MaxAccountsPerFingerprintPerNetworkPerDay,
                AllowedDevices = device ? policy.AllowedDevices.Where(e => e.Value != value).Append(entry).ToList() : policy.AllowedDevices,
                AllowedIps = device ? policy.AllowedIps : policy.AllowedIps.Where(e => !string.Equals(e.Value, value, StringComparison.OrdinalIgnoreCase)).Append(entry).ToList(),
            };
            var saved = guard.SavePolicy(next);
            content.Audit(Actor(http), "moderation.allow", value, $"{(device ? "device" : "ip")}{(string.IsNullOrWhiteSpace(req.Note) ? "" : $" — {req.Note}")}");
            return Results.Ok(saved);
        });
        admin.MapDelete("/moderation/allowlist", (string? kind, string? value, HttpContext http, AccountGuard guard, ContentService content) =>
        {
            var policy = guard.Policy();
            var device = !string.Equals(kind, "ip", StringComparison.OrdinalIgnoreCase);
            var next = new AccountGuardPolicy
            {
                Enabled = policy.Enabled,
                MaxAccountsPerDevice = policy.MaxAccountsPerDevice,
                MaxAccountsPerIpPerDay = policy.MaxAccountsPerIpPerDay,
                MaxAccountsPerFingerprintPerNetworkPerDay = policy.MaxAccountsPerFingerprintPerNetworkPerDay,
                AllowedDevices = device ? policy.AllowedDevices.Where(e => e.Value != value).ToList() : policy.AllowedDevices,
                AllowedIps = device ? policy.AllowedIps : policy.AllowedIps.Where(e => !string.Equals(e.Value, value, StringComparison.OrdinalIgnoreCase)).ToList(),
            };
            var saved = guard.SavePolicy(next);
            content.Audit(Actor(http), "moderation.unallow", value ?? "", device ? "device" : "ip");
            return Results.Ok(saved);
        });
    }
}
