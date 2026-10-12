using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AfterRound1.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddLagosMissionsAndLeagues : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "league_groups",
                columns: table => new
                {
                    id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    week = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    tier = table.Column<int>(type: "integer", nullable: false),
                    members = table.Column<int>(type: "integer", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    settled_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_league_groups", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "league_members",
                columns: table => new
                {
                    week = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    group_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    tier = table.Column<int>(type: "integer", nullable: false),
                    points = table.Column<long>(type: "bigint", nullable: false),
                    joined_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    last_point_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    final_rank = table.Column<int>(type: "integer", nullable: true),
                    outcome = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: true),
                    prize_coins = table.Column<long>(type: "bigint", nullable: false),
                    settled_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_league_members", x => new { x.week, x.player_id });
                });

            migrationBuilder.CreateTable(
                name: "mission_days",
                columns: table => new
                {
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    day = table.Column<DateOnly>(type: "date", nullable: false),
                    picks = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    progress0 = table.Column<int>(type: "integer", nullable: false),
                    progress1 = table.Column<int>(type: "integer", nullable: false),
                    progress2 = table.Column<int>(type: "integer", nullable: false),
                    bonus_paid = table.Column<bool>(type: "boolean", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_mission_days", x => new { x.player_id, x.day });
                });

            migrationBuilder.CreateIndex(
                name: "ix_league_groups_settled_at",
                table: "league_groups",
                column: "settled_at");

            migrationBuilder.CreateIndex(
                name: "ix_league_groups_week_tier",
                table: "league_groups",
                columns: new[] { "week", "tier" });

            migrationBuilder.CreateIndex(
                name: "ix_league_members_group_id",
                table: "league_members",
                column: "group_id");

            migrationBuilder.CreateIndex(
                name: "ix_league_members_player_id_week",
                table: "league_members",
                columns: new[] { "player_id", "week" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "league_groups");

            migrationBuilder.DropTable(
                name: "league_members");

            migrationBuilder.DropTable(
                name: "mission_days");
        }
    }
}
