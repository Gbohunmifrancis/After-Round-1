using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AfterRound1.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddGoogleSignIn : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "google_sub",
                table: "players",
                type: "character varying(64)",
                maxLength: 64,
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_players_google_sub",
                table: "players",
                column: "google_sub",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_players_google_sub",
                table: "players");

            migrationBuilder.DropColumn(
                name: "google_sub",
                table: "players");
        }
    }
}
