using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace AfterRound1.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddAnalyticsGiftsStreak : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "unlock",
                table: "catalog_items",
                type: "character varying(32)",
                maxLength: 32,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "analytics_players",
                columns: table => new
                {
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    started_as_guest = table.Column<bool>(type: "boolean", nullable: false),
                    signed_up_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_analytics_players", x => x.player_id);
                });

            migrationBuilder.CreateTable(
                name: "item_grants",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityAlwaysColumn),
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    item_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    action = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    source = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    reason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    actor = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    idempotency_key = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    unequipped = table.Column<bool>(type: "boolean", nullable: false),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_item_grants", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "online_samples",
                columns: table => new
                {
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    online = table.Column<int>(type: "integer", nullable: false),
                    in_match = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_online_samples", x => x.at);
                });

            migrationBuilder.CreateTable(
                name: "player_activity_days",
                columns: table => new
                {
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    day = table.Column<DateOnly>(type: "date", nullable: false),
                    first_seen_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_player_activity_days", x => new { x.player_id, x.day });
                });

            migrationBuilder.CreateTable(
                name: "player_notices",
                columns: table => new
                {
                    id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    kind = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    title = table.Column<string>(type: "character varying(160)", maxLength: 160, nullable: false),
                    body = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    item_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    coins = table.Column<long>(type: "bigint", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    seen_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_player_notices", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "player_sessions",
                columns: table => new
                {
                    id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    started_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    ended_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    last_seen_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_player_sessions", x => x.id);
                });

            migrationBuilder.CreateIndex(
                name: "ix_payment_orders_fulfilled_at",
                table: "payment_orders",
                column: "fulfilled_at");

            migrationBuilder.CreateIndex(
                name: "ix_payment_orders_refunded_at",
                table: "payment_orders",
                column: "refunded_at");

            migrationBuilder.CreateIndex(
                name: "ix_match_participants_ended_at",
                table: "match_participants",
                column: "ended_at");

            migrationBuilder.CreateIndex(
                name: "ix_ledger_entries_timestamp",
                table: "ledger_entries",
                column: "timestamp");

            migrationBuilder.CreateIndex(
                name: "ix_analytics_players_created_at",
                table: "analytics_players",
                column: "created_at");

            migrationBuilder.CreateIndex(
                name: "ix_analytics_players_signed_up_at",
                table: "analytics_players",
                column: "signed_up_at");

            migrationBuilder.CreateIndex(
                name: "ix_item_grants_idempotency_key",
                table: "item_grants",
                column: "idempotency_key",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_item_grants_player_id_at",
                table: "item_grants",
                columns: new[] { "player_id", "at" });

            migrationBuilder.CreateIndex(
                name: "ix_player_activity_days_day_player_id",
                table: "player_activity_days",
                columns: new[] { "day", "player_id" });

            migrationBuilder.CreateIndex(
                name: "ix_player_notices_player_id_created_at",
                table: "player_notices",
                columns: new[] { "player_id", "created_at" },
                filter: "seen_at IS NULL");

            migrationBuilder.CreateIndex(
                name: "ix_player_sessions_ended_at",
                table: "player_sessions",
                column: "ended_at",
                filter: "ended_at IS NULL");

            migrationBuilder.CreateIndex(
                name: "ix_player_sessions_player_id_started_at",
                table: "player_sessions",
                columns: new[] { "player_id", "started_at" });

            migrationBuilder.CreateIndex(
                name: "ix_player_sessions_started_at",
                table: "player_sessions",
                column: "started_at");

            // Backfill from what is already durable, so analytics start with history instead of from zero. Days use the default calendar
            // (Africa/Lagos); a deployment with another Calendar:TimeZone gets exact days from now on.
            // How each existing person arrived: a direct sign-up has terms_accepted_at = created_at (the same instant); an upgraded guest
            // accepted the terms later; a guest has neither.
            migrationBuilder.Sql("""
                INSERT INTO analytics_players (player_id, created_at, started_as_guest, signed_up_at)
                SELECT id, created_at,
                       role = 'guest' OR (terms_accepted_at IS NOT NULL AND terms_accepted_at > created_at + interval '1 second'),
                       CASE WHEN role = 'guest' THEN NULL ELSE COALESCE(terms_accepted_at, created_at) END
                FROM players WHERE NOT is_bot
                ON CONFLICT DO NOTHING;
                """);
            // Days each person is known to have used the app: created, signed up, last signed in / seen, finished a match, claimed the daily
            // chest, bought something, played a story level.
            migrationBuilder.Sql("""
                INSERT INTO player_activity_days (player_id, day, first_seen_at)
                SELECT x.player_id, (x.at AT TIME ZONE 'Africa/Lagos')::date, min(x.at)
                FROM (
                  SELECT id AS player_id, created_at AS at FROM players
                  UNION ALL SELECT id, last_seen_at FROM players
                  UNION ALL SELECT id, terms_accepted_at FROM players WHERE terms_accepted_at IS NOT NULL
                  UNION ALL SELECT id, last_login_at FROM players WHERE last_login_at IS NOT NULL
                  UNION ALL SELECT player_id, ended_at FROM match_participants WHERE NOT is_bot
                  UNION ALL SELECT player_id, "timestamp" FROM ledger_entries
                    WHERE reason_code IN ('daily_reward', 'shop_purchase', 'premium_username', 'reward_match_entry', 'story_first_clear', 'auction_hold')
                  UNION ALL SELECT player_id, last_played_at FROM story_level_progress WHERE last_played_at IS NOT NULL
                ) x
                JOIN players p ON p.id = x.player_id AND NOT p.is_bot
                GROUP BY 1, 2
                ON CONFLICT DO NOTHING;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "analytics_players");

            migrationBuilder.DropTable(
                name: "item_grants");

            migrationBuilder.DropTable(
                name: "online_samples");

            migrationBuilder.DropTable(
                name: "player_activity_days");

            migrationBuilder.DropTable(
                name: "player_notices");

            migrationBuilder.DropTable(
                name: "player_sessions");

            migrationBuilder.DropIndex(
                name: "ix_payment_orders_fulfilled_at",
                table: "payment_orders");

            migrationBuilder.DropIndex(
                name: "ix_payment_orders_refunded_at",
                table: "payment_orders");

            migrationBuilder.DropIndex(
                name: "ix_match_participants_ended_at",
                table: "match_participants");

            migrationBuilder.DropIndex(
                name: "ix_ledger_entries_timestamp",
                table: "ledger_entries");

            migrationBuilder.DropColumn(
                name: "unlock",
                table: "catalog_items");
        }
    }
}
