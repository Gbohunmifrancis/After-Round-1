using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Persistence;

/// <summary>
/// A permanent server ban on an address or a device (Moderation/BanService). Written when a signed-in non-admin probes the admin area;
/// admins can lift one from the dashboard.
/// </summary>
public sealed class BanRow
{
    public required string Id { get; init; }

    /// <summary>"ip" (the client address as the API sees it) or "device" (the web app's X-Device-Id).</summary>
    public required string Kind { get; init; }
    public required string Value { get; init; }
    public required string Reason { get; init; }

    /// <summary>The account whose request triggered the ban, if any.</summary>
    public string? PlayerId { get; init; }
    public string? CreatedBy { get; init; }
    public DateTimeOffset CreatedAt { get; init; }
}

/// <summary>
/// One friendship between two players: a request (<see cref="Status"/> "pending") from <see cref="RequesterId"/> to
/// <see cref="AddresseeId"/>, then "accepted". A declined request or a removed friend deletes the row.
/// </summary>
public sealed class Friendship
{
    public required string Id { get; init; }
    public required string RequesterId { get; init; }
    public required string AddresseeId { get; init; }
    public required string Status { get; set; }
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset? RespondedAt { get; set; }
}

/// <summary>
/// One player's progress in one day's hidden-clue hunt (Social/PuzzleService): which cowries they found (a bit per clue), whether they
/// solved the riddle and the code, and the prize the code gave.
/// </summary>
public sealed class PuzzleDayRow
{
    public required string PlayerId { get; init; }
    public required DateOnly Day { get; init; }
    public int Found { get; set; }
    public bool RiddleSolved { get; set; }
    public bool CodeSolved { get; set; }
    public int WrongCodes { get; set; }
    public int WrongRiddles { get; set; }
    public string? PrizeItemId { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public static class SocialModel
{
    public static void Configure(ModelBuilder m)
    {
        m.Entity<BanRow>(b =>
        {
            b.ToTable("bans");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasMaxLength(64);
            b.Property(x => x.Kind).HasMaxLength(16);
            b.Property(x => x.Value).HasMaxLength(128);
            b.Property(x => x.Reason).HasMaxLength(300);
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.CreatedBy).HasMaxLength(120);
            b.HasIndex(x => new { x.Kind, x.Value }).IsUnique();
        });

        m.Entity<Friendship>(b =>
        {
            b.ToTable("friendships");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasMaxLength(64);
            b.Property(x => x.RequesterId).HasMaxLength(64);
            b.Property(x => x.AddresseeId).HasMaxLength(64);
            b.Property(x => x.Status).HasMaxLength(16);
            b.HasIndex(x => new { x.RequesterId, x.AddresseeId }).IsUnique();
            b.HasIndex(x => x.AddresseeId);
        });

        m.Entity<PuzzleDayRow>(b =>
        {
            b.ToTable("puzzle_days");
            b.HasKey(x => new { x.PlayerId, x.Day });
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.PrizeItemId).HasMaxLength(64);
        });

        m.Entity<AfterRound1.Api.Game.OfflineMatchRow>(b =>
        {
            b.ToTable("offline_matches");
            b.HasKey(x => new { x.PlayerId, x.ClientMatchId });
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.ClientMatchId).HasMaxLength(64);
            b.Property(x => x.Difficulty).HasMaxLength(16);
        });

        m.Entity<AfterRound1.Api.Social.FeedbackRow>(b =>
        {
            b.ToTable("feedback");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasMaxLength(64);
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.Kind).HasMaxLength(16);
            b.Property(x => x.Message).HasMaxLength(1000);
            b.Property(x => x.Page).HasMaxLength(120);
            b.Property(x => x.Platform).HasMaxLength(16);
            b.Property(x => x.UserAgent).HasMaxLength(256);
            b.HasIndex(x => x.CreatedAt);
            b.HasIndex(x => new { x.PlayerId, x.CreatedAt });
        });

        m.Entity<AfterRound1.Api.Social.PushDeviceRow>(b =>
        {
            b.ToTable("push_devices");
            b.HasKey(x => x.Token);
            b.Property(x => x.Token).HasMaxLength(256);
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.Platform).HasMaxLength(16);
            b.HasIndex(x => x.PlayerId);
        });
    }
}
