using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AfterRound1.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddCoinReversals : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<long>(
                name: "coin_debt",
                table: "players",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.CreateTable(
                name: "coin_reversals",
                columns: table => new
                {
                    key = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    source = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    reference = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    coins = table.Column<long>(type: "bigint", nullable: false),
                    debited = table.Column<long>(type: "bigint", nullable: false),
                    debt = table.Column<long>(type: "bigint", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_coin_reversals", x => x.key);
                });

            migrationBuilder.CreateIndex(
                name: "ix_coin_reversals_player_id",
                table: "coin_reversals",
                column: "player_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "coin_reversals");

            migrationBuilder.DropColumn(
                name: "coin_debt",
                table: "players");
        }
    }
}
