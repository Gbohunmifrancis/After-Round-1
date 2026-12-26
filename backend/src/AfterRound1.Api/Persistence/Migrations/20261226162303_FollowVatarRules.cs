using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AfterRound1.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class FollowVatarRules : Migration
    {
        /// <summary>
        /// Data only (Persistence/VatarRules.cs): devices, networks, browsers, sittings and days kept about Lagos Life players until now are
        /// taken out, and the texts that carried the world's name are reworded. Accounts, coins, items and matches stay.
        /// </summary>
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(VatarRules.ForgetSql);
            migrationBuilder.Sql(VatarRules.NamesSql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Nothing to put back.
        }
    }
}
