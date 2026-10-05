using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace AfterRound1.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class InitialSchema : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "admin_audit",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityAlwaysColumn),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    actor = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    action = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    target = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    detail = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_admin_audit", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "app_settings",
                columns: table => new
                {
                    key = table.Column<string>(type: "character varying(96)", maxLength: 96, nullable: false),
                    value = table.Column<string>(type: "text", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_app_settings", x => x.key);
                });

            migrationBuilder.CreateTable(
                name: "balances",
                columns: table => new
                {
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    round_points = table.Column<long>(type: "bigint", nullable: false),
                    game_coins_available = table.Column<long>(type: "bigint", nullable: false),
                    game_coins_held = table.Column<long>(type: "bigint", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_balances", x => x.player_id);
                    table.CheckConstraint("ck_balances_non_negative", "round_points >= 0 AND game_coins_available >= 0 AND game_coins_held >= 0");
                });

            migrationBuilder.CreateTable(
                name: "catalog_items",
                columns: table => new
                {
                    id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    category = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: false),
                    name = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    description = table.Column<string>(type: "text", nullable: false),
                    price_game_coins = table.Column<long>(type: "bigint", nullable: false),
                    price_money = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    money_currency = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: true),
                    grants_game_coins = table.Column<long>(type: "bigint", nullable: false),
                    theme = table.Column<string>(type: "character varying(48)", maxLength: 48, nullable: false),
                    default_owned = table.Column<bool>(type: "boolean", nullable: false),
                    asset_url = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: true),
                    assets = table.Column<string>(type: "jsonb", nullable: false),
                    tier = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    power = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: false),
                    guard = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: false),
                    powers = table.Column<string>(type: "jsonb", nullable: false),
                    bot_difficulty = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    sound_event = table.Column<string>(type: "character varying(48)", maxLength: 48, nullable: true),
                    region = table.Column<string>(type: "character varying(96)", maxLength: 96, nullable: true),
                    enabled = table.Column<bool>(type: "boolean", nullable: false),
                    sort_order = table.Column<int>(type: "integer", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_catalog_items", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "credit_holds",
                columns: table => new
                {
                    id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    amount = table.Column<long>(type: "bigint", nullable: false),
                    reference_id = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    status = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_credit_holds", x => x.id);
                    table.CheckConstraint("ck_credit_holds_amount_positive", "amount > 0");
                });

            migrationBuilder.CreateTable(
                name: "inventory_items",
                columns: table => new
                {
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    item_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    acquired_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    source = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_inventory_items", x => new { x.player_id, x.item_id });
                });

            migrationBuilder.CreateTable(
                name: "leaderboard_scores",
                columns: table => new
                {
                    board = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    period = table.Column<string>(type: "character varying(48)", maxLength: 48, nullable: false),
                    member = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    score = table.Column<long>(type: "bigint", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_leaderboard_scores", x => new { x.board, x.period, x.member });
                });

            migrationBuilder.CreateTable(
                name: "ledger_entries",
                columns: table => new
                {
                    id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    currency = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    amount = table.Column<long>(type: "bigint", nullable: false),
                    direction = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    reason_code = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    reference_type = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    reference_id = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    idempotency_key = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    balance_before = table.Column<long>(type: "bigint", nullable: false),
                    balance_after = table.Column<long>(type: "bigint", nullable: false),
                    held_after = table.Column<long>(type: "bigint", nullable: false),
                    actor = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    economy_version = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    timestamp = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    seq = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityAlwaysColumn)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_ledger_entries", x => x.id);
                    table.CheckConstraint("ck_ledger_entries_amount_positive", "amount > 0");
                });

            migrationBuilder.CreateTable(
                name: "match_records",
                columns: table => new
                {
                    id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    room_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    ruleset_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    ruleset_version = table.Column<int>(type: "integer", nullable: false),
                    mode = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    group_format = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    ranked = table.Column<bool>(type: "boolean", nullable: false),
                    vs_computer = table.Column<bool>(type: "boolean", nullable: false),
                    phase = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    outcome = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    abandoned_by = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    seed = table.Column<int>(type: "integer", nullable: false),
                    rounds_played = table.Column<int>(type: "integer", nullable: false),
                    players = table.Column<string>(type: "jsonb", nullable: false),
                    result = table.Column<string>(type: "jsonb", nullable: false),
                    rounds = table.Column<string>(type: "jsonb", nullable: false),
                    duels = table.Column<string>(type: "jsonb", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    started_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    ended_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_match_records", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "payment_orders",
                columns: table => new
                {
                    id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    product_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    amount = table.Column<string>(type: "text", nullable: false),
                    currency = table.Column<string>(type: "text", nullable: false),
                    idempotency_key = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    checkout_id = table.Column<string>(type: "text", nullable: true),
                    checkout_url = table.Column<string>(type: "text", nullable: true),
                    charge_id = table.Column<string>(type: "text", nullable: true),
                    status = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: false),
                    failure_reason = table.Column<string>(type: "text", nullable: true),
                    last_webhook_event_id = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    paid_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    fulfilled_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    metadata = table.Column<string>(type: "jsonb", nullable: false),
                    expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    checkout_status = table.Column<string>(type: "text", nullable: true),
                    payment_status = table.Column<string>(type: "text", nullable: true),
                    provider_status = table.Column<string>(type: "text", nullable: true),
                    amount_received = table.Column<string>(type: "text", nullable: true),
                    last_reconciled_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    flagged = table.Column<bool>(type: "boolean", nullable: false),
                    review_reason = table.Column<string>(type: "text", nullable: true),
                    coins_granted = table.Column<long>(type: "bigint", nullable: false),
                    coins_reversed = table.Column<long>(type: "bigint", nullable: false),
                    coins_debt = table.Column<long>(type: "bigint", nullable: false),
                    refund_id = table.Column<string>(type: "text", nullable: true),
                    refund_reference = table.Column<string>(type: "text", nullable: true),
                    refund_status = table.Column<string>(type: "text", nullable: true),
                    refund_reason = table.Column<string>(type: "text", nullable: true),
                    refund_requested_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    refunded_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    refund_attempts = table.Column<int>(type: "integer", nullable: false),
                    dispute_id = table.Column<string>(type: "text", nullable: true),
                    dispute_status = table.Column<string>(type: "text", nullable: true),
                    coins_frozen = table.Column<bool>(type: "boolean", nullable: false),
                    coins_frozen_amount = table.Column<long>(type: "bigint", nullable: false),
                    status_before_dispute = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_payment_orders", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "players",
                columns: table => new
                {
                    id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    display_name = table.Column<string>(type: "character varying(48)", maxLength: 48, nullable: false),
                    avatar_id = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: false),
                    is_bot = table.Column<bool>(type: "boolean", nullable: false),
                    city = table.Column<string>(type: "text", nullable: true),
                    tagline = table.Column<string>(type: "text", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    last_seen_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    wins = table.Column<int>(type: "integer", nullable: false),
                    losses = table.Column<int>(type: "integer", nullable: false),
                    draws = table.Column<int>(type: "integer", nullable: false),
                    matches_played = table.Column<int>(type: "integer", nullable: false),
                    win_streak = table.Column<int>(type: "integer", nullable: false),
                    best_win_streak = table.Column<int>(type: "integer", nullable: false),
                    abandonments = table.Column<int>(type: "integer", nullable: false),
                    equipped_hand_skin = table.Column<string>(type: "text", nullable: false),
                    equipped_outfit = table.Column<string>(type: "text", nullable: false),
                    equipped_room_theme = table.Column<string>(type: "text", nullable: false),
                    equipped_chant_pack = table.Column<string>(type: "text", nullable: false),
                    equipped_character = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    character_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    bot_difficulty = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    slaps_landed = table.Column<long>(type: "bigint", nullable: false),
                    slaps_taken = table.Column<long>(type: "bigint", nullable: false),
                    slap_coins_won = table.Column<long>(type: "bigint", nullable: false),
                    slap_coins_lost = table.Column<long>(type: "bigint", nullable: false),
                    slap_loss_day = table.Column<DateOnly>(type: "date", nullable: true),
                    slap_lost_today = table.Column<long>(type: "bigint", nullable: false),
                    bot_win_day = table.Column<DateOnly>(type: "date", nullable: true),
                    bot_won_today = table.Column<long>(type: "bigint", nullable: false),
                    username = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: true),
                    username_skeleton = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: true),
                    password_hash = table.Column<string>(type: "text", nullable: true),
                    email = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: true),
                    email_normalized = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: true),
                    role = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    failed_login_count = table.Column<int>(type: "integer", nullable: false),
                    locked_until = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    last_login_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    terms_accepted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    last_daily_claim = table.Column<DateOnly>(type: "date", nullable: true),
                    daily_streak = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_players", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "processed_webhooks",
                columns: table => new
                {
                    event_id = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    type = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    processed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    outcome = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    order_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    event_created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    deliveries = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_processed_webhooks", x => x.event_id);
                });

            migrationBuilder.CreateTable(
                name: "refresh_tokens",
                columns: table => new
                {
                    id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    family_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    token_hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    used_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    replaced_by_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    revoked_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    revoked_reason = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    user_agent = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_refresh_tokens", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "reserved_usernames",
                columns: table => new
                {
                    key = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    name = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    @class = table.Column<string>(name: "class", type: "character varying(16)", maxLength: 16, nullable: false),
                    price_game_coins = table.Column<long>(type: "bigint", nullable: false),
                    for_sale = table.Column<bool>(type: "boolean", nullable: false),
                    owner_player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    sold_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_reserved_usernames", x => x.key);
                });

            migrationBuilder.CreateTable(
                name: "uploaded_assets",
                columns: table => new
                {
                    id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    file_name = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    original_name = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: false),
                    content_type = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    bytes = table.Column<long>(type: "bigint", nullable: false),
                    kind = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    sha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    uploaded_by = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    uploaded_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_uploaded_assets", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "match_participants",
                columns: table => new
                {
                    match_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    player_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    display_name = table.Column<string>(type: "character varying(48)", maxLength: 48, nullable: false),
                    is_bot = table.Column<bool>(type: "boolean", nullable: false),
                    placement = table.Column<int>(type: "integer", nullable: true),
                    won = table.Column<bool>(type: "boolean", nullable: false),
                    abandoned = table.Column<bool>(type: "boolean", nullable: false),
                    round_points = table.Column<long>(type: "bigint", nullable: false),
                    game_coins = table.Column<long>(type: "bigint", nullable: false),
                    ended_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_match_participants", x => new { x.match_id, x.player_id });
                    table.ForeignKey(
                        name: "fk_match_participants_match_records_match_id",
                        column: x => x.match_id,
                        principalTable: "match_records",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_admin_audit_at",
                table: "admin_audit",
                column: "at");

            migrationBuilder.CreateIndex(
                name: "ix_catalog_items_category",
                table: "catalog_items",
                column: "category");

            migrationBuilder.CreateIndex(
                name: "ix_credit_holds_player_id_status",
                table: "credit_holds",
                columns: new[] { "player_id", "status" });

            migrationBuilder.CreateIndex(
                name: "ix_credit_holds_status",
                table: "credit_holds",
                column: "status");

            migrationBuilder.CreateIndex(
                name: "ix_leaderboard_scores_board_period_score",
                table: "leaderboard_scores",
                columns: new[] { "board", "period", "score" });

            migrationBuilder.CreateIndex(
                name: "ix_ledger_entries_currency_direction_timestamp",
                table: "ledger_entries",
                columns: new[] { "currency", "direction", "timestamp" });

            migrationBuilder.CreateIndex(
                name: "ix_ledger_entries_idempotency_key",
                table: "ledger_entries",
                column: "idempotency_key",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_ledger_entries_player_id_timestamp",
                table: "ledger_entries",
                columns: new[] { "player_id", "timestamp" });

            migrationBuilder.CreateIndex(
                name: "ix_match_participants_player_id_ended_at",
                table: "match_participants",
                columns: new[] { "player_id", "ended_at" });

            migrationBuilder.CreateIndex(
                name: "ix_match_records_ended_at",
                table: "match_records",
                column: "ended_at");

            migrationBuilder.CreateIndex(
                name: "ix_payment_orders_charge_id",
                table: "payment_orders",
                column: "charge_id");

            migrationBuilder.CreateIndex(
                name: "ix_payment_orders_checkout_id",
                table: "payment_orders",
                column: "checkout_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_payment_orders_player_id_idempotency_key",
                table: "payment_orders",
                columns: new[] { "player_id", "idempotency_key" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_payment_orders_refund_id",
                table: "payment_orders",
                column: "refund_id");

            migrationBuilder.CreateIndex(
                name: "ix_payment_orders_refund_reference",
                table: "payment_orders",
                column: "refund_reference");

            migrationBuilder.CreateIndex(
                name: "ix_payment_orders_status_created_at",
                table: "payment_orders",
                columns: new[] { "status", "created_at" });

            migrationBuilder.CreateIndex(
                name: "ix_players_character_id",
                table: "players",
                column: "character_id",
                unique: true,
                filter: "is_bot");

            migrationBuilder.CreateIndex(
                name: "ix_players_email_normalized",
                table: "players",
                column: "email_normalized",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_players_username",
                table: "players",
                column: "username",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_players_username_skeleton",
                table: "players",
                column: "username_skeleton",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_processed_webhooks_order_id_processed_at",
                table: "processed_webhooks",
                columns: new[] { "order_id", "processed_at" });

            migrationBuilder.CreateIndex(
                name: "ix_processed_webhooks_processed_at",
                table: "processed_webhooks",
                column: "processed_at");

            migrationBuilder.CreateIndex(
                name: "ix_refresh_tokens_family_id",
                table: "refresh_tokens",
                column: "family_id");

            migrationBuilder.CreateIndex(
                name: "ix_refresh_tokens_player_id_expires_at",
                table: "refresh_tokens",
                columns: new[] { "player_id", "expires_at" });

            migrationBuilder.CreateIndex(
                name: "ix_refresh_tokens_token_hash",
                table: "refresh_tokens",
                column: "token_hash",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "admin_audit");

            migrationBuilder.DropTable(
                name: "app_settings");

            migrationBuilder.DropTable(
                name: "balances");

            migrationBuilder.DropTable(
                name: "catalog_items");

            migrationBuilder.DropTable(
                name: "credit_holds");

            migrationBuilder.DropTable(
                name: "inventory_items");

            migrationBuilder.DropTable(
                name: "leaderboard_scores");

            migrationBuilder.DropTable(
                name: "ledger_entries");

            migrationBuilder.DropTable(
                name: "match_participants");

            migrationBuilder.DropTable(
                name: "payment_orders");

            migrationBuilder.DropTable(
                name: "players");

            migrationBuilder.DropTable(
                name: "processed_webhooks");

            migrationBuilder.DropTable(
                name: "refresh_tokens");

            migrationBuilder.DropTable(
                name: "reserved_usernames");

            migrationBuilder.DropTable(
                name: "uploaded_assets");

            migrationBuilder.DropTable(
                name: "match_records");
        }
    }
}
