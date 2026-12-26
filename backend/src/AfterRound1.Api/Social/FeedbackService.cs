using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Social;

/// <summary>A player's note to the developer (the menu's Feedback): an idea, a bug or anything else, with where it was sent from.</summary>
public sealed class FeedbackRow
{
    public required string Id { get; init; }
    public required string PlayerId { get; init; }

    /// <summary>"idea", "bug" or "other".</summary>
    public required string Kind { get; init; }
    public required string Message { get; init; }

    /// <summary>The page or screen it was sent from (e.g. "/league").</summary>
    public string? Page { get; init; }

    /// <summary>"web", "app" or "lagos" (Lagos Life).</summary>
    public required string Platform { get; init; }
    /// <summary>Their browser, to reproduce a bug. Null for Lagos Life players (Persistence/VatarRules.cs).</summary>
    public string? UserAgent { get; init; }
    public DateTimeOffset CreatedAt { get; init; }

    /// <summary>The admin marked it read.</summary>
    public DateTimeOffset? ReadAt { get; set; }
}

public sealed record FeedbackRequest(string? Kind, string? Message, string? Page, string? Platform);

public sealed record FeedbackView(string Id, string PlayerId, string DisplayName, string? Username, string AvatarId, string Kind, string Message, string? Page, string Platform,
    DateTimeOffset CreatedAt, DateTimeOffset? ReadAt);

/// <summary>
/// The menu's Feedback: players send ideas and bug reports straight to the developer, who reads them in the admin dashboard. At most
/// <see cref="DailyLimit"/> a day per player, so the inbox can't be flooded.
/// </summary>
public sealed class FeedbackService
{
    public const int MaxLength = 1000;
    public const int DailyLimit = 10;
    private static readonly string[] Kinds = ["idea", "bug", "other"];
    private static readonly string[] Platforms = ["web", "app", "lagos", "playgama"];

    private readonly Db _db;
    private readonly InMemoryStore _store;
    private readonly ISystemClock _clock;

    public FeedbackService(Db db, InMemoryStore store, ISystemClock clock)
    {
        _db = db;
        _store = store;
        _clock = clock;
    }

    public FeedbackView Send(Player p, FeedbackRequest req, string? userAgent)
    {
        var message = (req.Message ?? "").Trim();
        if (message.Length < 3)
        {
            throw new ApiException("FEEDBACK_EMPTY", "Write a few words first.");
        }

        if (message.Length > MaxLength)
        {
            throw new ApiException("FEEDBACK_TOO_LONG", $"Keep it under {MaxLength} characters.");
        }

        var kind = Kinds.Contains(req.Kind) ? req.Kind! : "other";
        var platform = p.IsVatar ? "lagos" : p.IsPlaygama ? "playgama" : Platforms.Contains(req.Platform) ? req.Platform! : "web";
        var page = req.Page is { Length: > 0 } pg ? pg[..Math.Min(pg.Length, 120)] : null;
        var now = _clock.UtcNow;
        var row = _db.Tx(ctx =>
        {
            _db.LockPlayer(p.Id);
            if (ctx.Feedback.Count(f => f.PlayerId == p.Id && f.CreatedAt >= now.AddDays(-1)) >= DailyLimit)
            {
                throw new ApiException("FEEDBACK_LIMIT", "Thanks for all the feedback today! Send more tomorrow.", 429);
            }

            var f = new FeedbackRow
            {
                Id = Ids.New("fb"),
                PlayerId = p.Id,
                Kind = kind,
                Message = message,
                Page = page,
                Platform = platform,
                UserAgent = p.IsVatar ? null : userAgent is { Length: > 256 } ua ? ua[..256] : userAgent,
                CreatedAt = now,
            };
            ctx.Feedback.Add(f);
            ctx.SaveChanges();
            return f;
        });
        return View(row);
    }

    /// <summary>Newest first; unread only when asked.</summary>
    public IReadOnlyList<FeedbackView> List(bool unreadOnly, int take) =>
        _db.Read(ctx => ctx.Feedback.AsNoTracking().Where(f => !unreadOnly || f.ReadAt == null).OrderByDescending(f => f.CreatedAt).Take(Math.Clamp(take, 1, 500)).ToList())
            .Select(View).ToList();

    public int Unread() => _db.Read(ctx => ctx.Feedback.Count(f => f.ReadAt == null));

    public void MarkRead(string id, bool read) => _db.Tx(ctx =>
    {
        ctx.Feedback.Where(f => f.Id == id).ExecuteUpdate(u => u.SetProperty(f => f.ReadAt, read ? _clock.UtcNow : null));
    });

    private FeedbackView View(FeedbackRow f)
    {
        var p = _store.Players.GetValueOrDefault(f.PlayerId);
        return new FeedbackView(f.Id, f.PlayerId, p?.DisplayName ?? "Deleted player", p?.Username, p?.AvatarId ?? "", f.Kind, f.Message, f.Page, f.Platform, f.CreatedAt, f.ReadAt);
    }
}
