using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Api.Realtime;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Economy;

public sealed record NoticeView(string Id, string Kind, string Title, string? Body, string? ItemId, string? ItemName, string? ItemCategory, string? ItemArt, long? Coins, DateTimeOffset CreatedAt);

/// <summary>
/// In-app notices: gifts and take-backs by an admin, coins granted or removed, role changes, the 7-day streak unlock. Written in the
/// same transaction as the change they announce; once that commits the player's open app gets a <see cref="Event"/> push and shows it
/// at once (otherwise it shows the next time they open the app). Read and acknowledged by the player.
/// </summary>
public sealed class NoticeService
{
    private readonly Db _db;
    private readonly InMemoryStore _store;
    private readonly ISystemClock _clock;
    private readonly IGameEventPublisher _publisher;

    public const string Event = "Notice";

    public NoticeService(Db db, InMemoryStore store, ISystemClock clock, IGameEventPublisher publisher)
    {
        _db = db;
        _store = store;
        _clock = clock;
        _publisher = publisher;
    }

    /// <summary>Queues a notice (joins the open transaction).</summary>
    public void Add(string playerId, string kind, string title, string? body = null, string? itemId = null, long? coins = null) => _db.Tx(ctx =>
    {
        ctx.Notices.Add(new PlayerNotice
        {
            Id = Ids.New("ntc"),
            PlayerId = playerId,
            Kind = kind,
            Title = title.Length > 160 ? title[..160] : title,
            Body = body is { Length: > 500 } b ? b[..500] : body,
            ItemId = itemId,
            Coins = coins,
            CreatedAt = _clock.UtcNow,
        });
        // Live: the app shows it now, and refreshes the wallet and the profile.
        _db.AfterCommit(() => _ = _publisher.PublishToPlayerAsync(playerId, Event, new { kind, title }));
    });

    /// <summary>The player's unseen notices, oldest first (at most 20).</summary>
    public IReadOnlyList<NoticeView> Pending(string playerId) =>
        _db.Read(ctx => ctx.Notices.AsNoTracking().Where(n => n.PlayerId == playerId && n.SeenAt == null).OrderBy(n => n.CreatedAt).Take(20).ToList())
            .Select(View).ToList();

    /// <summary>Marks the given notices (or all, when none are given) as seen. Returns how many changed.</summary>
    public int Ack(string playerId, IReadOnlyCollection<string>? ids)
    {
        var now = _clock.UtcNow;
        return _db.Tx(ctx =>
        {
            var q = ctx.Notices.Where(n => n.PlayerId == playerId && n.SeenAt == null);
            if (ids is { Count: > 0 })
            {
                q = q.Where(n => ids.Contains(n.Id));
            }

            return q.ExecuteUpdate(s => s.SetProperty(n => n.SeenAt, now));
        });
    }

    private NoticeView View(PlayerNotice n)
    {
        var item = n.ItemId is { } id ? _store.Catalog.GetValueOrDefault(id) : null;
        return new NoticeView(n.Id, n.Kind, n.Title, n.Body, n.ItemId, item?.Name, item?.Category.ToString(), item?.AssetUrl, n.Coins, n.CreatedAt);
    }
}
