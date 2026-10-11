using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AfterRound1.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddLagosLife : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "vatar_id",
                table: "players",
                type: "character varying(96)",
                maxLength: 96,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "vatar_purchases",
                columns: table => new
                {
                    purchase_id = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    vatar_player_id = table.Column<string>(type: "character varying(96)", maxLength: 96, nullable: false),
                    product_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    coins = table.Column<long>(type: "bigint", nullable: false),
                    amount = table.Column<decimal>(type: "numeric(14,2)", precision: 14, scale: 2, nullable: false),
                    currency = table.Column<string>(type: "character varying(3)", maxLength: 3, nullable: false),
                    mode = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: false),
                    credited_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    delivered_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_vatar_purchases", x => x.purchase_id);
                });

            migrationBuilder.CreateIndex(
                name: "ix_players_vatar_id",
                table: "players",
                column: "vatar_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_vatar_purchases_credited_at",
                table: "vatar_purchases",
                column: "credited_at");

            migrationBuilder.CreateIndex(
                name: "ix_vatar_purchases_player_id",
                table: "vatar_purchases",
                column: "player_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "vatar_purchases");

            migrationBuilder.DropIndex(
                name: "ix_players_vatar_id",
                table: "players");

            migrationBuilder.DropColumn(
                name: "vatar_id",
                table: "players");
        }
    }
}
