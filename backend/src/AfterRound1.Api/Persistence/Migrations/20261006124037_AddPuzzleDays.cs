using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AfterRound1.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddPuzzleDays : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "puzzle_days",
                columns: table => new
                {
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    day = table.Column<DateOnly>(type: "date", nullable: false),
                    found = table.Column<int>(type: "integer", nullable: false),
                    riddle_solved = table.Column<bool>(type: "boolean", nullable: false),
                    code_solved = table.Column<bool>(type: "boolean", nullable: false),
                    wrong_codes = table.Column<int>(type: "integer", nullable: false),
                    wrong_riddles = table.Column<int>(type: "integer", nullable: false),
                    prize_item_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_puzzle_days", x => new { x.player_id, x.day });
                });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "puzzle_days");
        }
    }
}
