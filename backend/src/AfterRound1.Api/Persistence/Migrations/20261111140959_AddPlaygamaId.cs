using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AfterRound1.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddPlaygamaId : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "playgama_id",
                table: "players",
                type: "character varying(96)",
                maxLength: 96,
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_players_playgama_id",
                table: "players",
                column: "playgama_id",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_players_playgama_id",
                table: "players");

            migrationBuilder.DropColumn(
                name: "playgama_id",
                table: "players");
        }
    }
}
