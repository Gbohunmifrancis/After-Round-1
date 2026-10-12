using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Persistence;

/// <summary>
/// One Lagos Life player's daily missions for one Lagos day (Economy/Missions.cs): the three picked (easy, medium, hard), how far each
/// has got, and whether the all-three bonus was paid. Created on the first progress of the day.
/// </summary>
public sealed class MissionDayRow
{
    public required string PlayerId { get; init; }
    public required DateOnly Day { get; init; }

    /// <summary>The three mission ids, easy first, comma-separated.</summary>
    public required string Picks { get; init; }
    public int Progress0 { get; set; }
    public int Progress1 { get; set; }
    public int Progress2 { get; set; }
    public bool BonusPaid { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

/// <summary>One weekly league group (Economy/Leagues.cs): up to 30 Lagos Life players of the same league, in the order they joined.</summary>
public sealed class LeagueGroupRow
{
    public required string Id { get; init; }

    /// <summary>The Lagos week, e.g. <c>2026-W42</c> (Monday to Sunday, Lagos time).</summary>
    public required string Week { get; init; }
    public required int Tier { get; init; }
    public int Members { get; set; }
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset? SettledAt { get; set; }
}

/// <summary>
/// A player's week in a league group: the Round Points that count (matches against people and missions), and once the week is settled
/// their final rank, whether they went up, down or stayed, and the coins they won.
/// </summary>
public sealed class LeagueMemberRow
{
    public required string Week { get; init; }
    public required string PlayerId { get; init; }
    public required string GroupId { get; init; }
    public required int Tier { get; init; }
    public long Points { get; set; }
    public DateTimeOffset JoinedAt { get; init; }
    public DateTimeOffset LastPointAt { get; set; }
    public int? FinalRank { get; set; }

    /// <summary>"up", "down" or "stay", once settled.</summary>
    public string? Outcome { get; set; }
    public long PrizeCoins { get; set; }
    public DateTimeOffset? SettledAt { get; set; }
}

public static class LagosModel
{
    public static void Configure(ModelBuilder m)
    {
        m.Entity<MissionDayRow>(b =>
        {
            b.ToTable("mission_days");
            b.HasKey(x => new { x.PlayerId, x.Day });
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.Picks).HasMaxLength(64);
        });

        m.Entity<LeagueGroupRow>(b =>
        {
            b.ToTable("league_groups");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasMaxLength(64);
            b.Property(x => x.Week).HasMaxLength(10);
            b.HasIndex(x => new { x.Week, x.Tier });
            b.HasIndex(x => x.SettledAt);
        });

        m.Entity<LeagueMemberRow>(b =>
        {
            b.ToTable("league_members");
            b.HasKey(x => new { x.Week, x.PlayerId });
            b.Property(x => x.Week).HasMaxLength(10);
            b.Property(x => x.PlayerId).HasMaxLength(64);
            b.Property(x => x.GroupId).HasMaxLength(64);
            b.Property(x => x.Outcome).HasMaxLength(8);
            b.HasIndex(x => x.GroupId);
            b.HasIndex(x => new { x.PlayerId, x.Week });
        });
    }
}
