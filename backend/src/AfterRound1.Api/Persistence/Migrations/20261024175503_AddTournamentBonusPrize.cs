using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AfterRound1.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddTournamentBonusPrize : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<long>(
                name: "bonus_prize",
                table: "tournaments",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "bonus_prize",
                table: "tournaments");
        }
    }
}
