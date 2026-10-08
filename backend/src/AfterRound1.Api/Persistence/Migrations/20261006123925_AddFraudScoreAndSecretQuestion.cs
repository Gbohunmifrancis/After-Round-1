using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AfterRound1.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddFraudScoreAndSecretQuestion : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<double>(
                name: "fraud_score",
                table: "players",
                type: "double precision",
                nullable: false,
                defaultValue: 0.0);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "fraud_updated_at",
                table: "players",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "identity_check_failures",
                table: "players",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<bool>(
                name: "identity_check_required",
                table: "players",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "secret_answer_hash",
                table: "players",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "secret_question",
                table: "players",
                type: "character varying(160)",
                maxLength: 160,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "fraud_score",
                table: "players");

            migrationBuilder.DropColumn(
                name: "fraud_updated_at",
                table: "players");

            migrationBuilder.DropColumn(
                name: "identity_check_failures",
                table: "players");

            migrationBuilder.DropColumn(
                name: "identity_check_required",
                table: "players");

            migrationBuilder.DropColumn(
                name: "secret_answer_hash",
                table: "players");

            migrationBuilder.DropColumn(
                name: "secret_question",
                table: "players");
        }
    }
}
