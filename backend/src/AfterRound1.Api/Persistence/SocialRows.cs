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
    }
}
