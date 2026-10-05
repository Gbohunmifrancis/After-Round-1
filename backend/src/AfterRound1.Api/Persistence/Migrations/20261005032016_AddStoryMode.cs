using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AfterRound1.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddStoryMode : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "story_only",
                table: "catalog_items",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateTable(
                name: "story_level_overrides",
                columns: table => new
                {
                    level_id = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    mind = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: true),
                    score_target = table.Column<int>(type: "integer", nullable: true),
                    target_seconds = table.Column<int>(type: "integer", nullable: true),
                    finger_seconds = table.Column<int>(type: "integer", nullable: true),
                    hints = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    whispers = table.Column<int>(type: "integer", nullable: true),
                    powers = table.Column<string>(type: "jsonb", nullable: true),
                    enabled = table.Column<bool>(type: "boolean", nullable: true),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_by = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_story_level_overrides", x => x.level_id);
                });

            migrationBuilder.CreateTable(
                name: "story_level_progress",
                columns: table => new
                {
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    level_id = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    attempts = table.Column<int>(type: "integer", nullable: false),
                    wins = table.Column<int>(type: "integer", nullable: false),
                    losses = table.Column<int>(type: "integer", nullable: false),
                    stars = table.Column<int>(type: "integer", nullable: false),
                    best_score_for = table.Column<int>(type: "integer", nullable: true),
                    best_score_against = table.Column<int>(type: "integer", nullable: true),
                    best_place = table.Column<int>(type: "integer", nullable: true),
                    first_cleared_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    first_clear_match_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    last_played_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_story_level_progress", x => new { x.player_id, x.level_id });
                });

            migrationBuilder.CreateTable(
                name: "story_players",
                columns: table => new
                {
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    clan_id = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: true),
                    prologue_seen = table.Column<bool>(type: "boolean", nullable: false),
                    clan_saved = table.Column<bool>(type: "boolean", nullable: false),
                    completed = table.Column<bool>(type: "boolean", nullable: false),
                    finger_history = table.Column<string>(type: "jsonb", nullable: true),
                    story_matches = table.Column<int>(type: "integer", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_story_players", x => x.player_id);
                });

            migrationBuilder.CreateIndex(
                name: "ix_story_level_progress_level_id",
                table: "story_level_progress",
                column: "level_id");

            migrationBuilder.CreateIndex(
                name: "ix_story_players_clan_id",
                table: "story_players",
                column: "clan_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "story_level_overrides");

            migrationBuilder.DropTable(
                name: "story_level_progress");

            migrationBuilder.DropTable(
                name: "story_players");

            migrationBuilder.DropColumn(
                name: "story_only",
                table: "catalog_items");
        }
    }
}
