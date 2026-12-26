using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Leaderboards;
using AfterRound1.Api.Payments;
using AfterRound1.Api.Persistence;
using AfterRound1.Api.Social;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

/// <summary>
/// Vatar's Developer Agreement, section 8.2 (e), and our own privacy page: what we hold about a player of a world is deleted when they or
/// Vatar ask. An admin does it the way they delete any player.
/// </summary>
public class VatarDeletionTests : IClassFixture<LagosStakeFactory>
{
    private readonly LagosStakeFactory _factory;

    public VatarDeletionTests(LagosStakeFactory factory) => _factory = factory;

    private Db Db => _factory.Services.GetRequiredService<Db>();

    private sealed record Visitor(HttpClient Client, string Id, string VatarId, string Name);

    /// <summary>Opens the game from a world; the name and the id are nobody else's in the whole database.</summary>
    private async Task<Visitor> Visit(string name, string? vatarId = null)
    {
        vatarId ??= $"t_{Guid.NewGuid():N}"[..14];
        var res = await _factory.CreateClient().PostAsJsonAsync("/api/v1/auth/vatar", new { session = $"sess|{VatarMode.Test}|{vatarId}|{name}" });
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        var session = await res.Content.ReadFromJsonAsync<JsonElement>();
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", session.GetProperty("accessToken").GetString());
        return new(client, session.GetProperty("player").GetProperty("id").GetString()!, vatarId, name);
    }

    private static string Unique(string name) => $"{name} {Guid.NewGuid():N}"[..(name.Length + 9)];

    /// <summary>600 coins, paid at Vatar.</summary>
    private string Paid(Visitor by)
    {
        var id = "vp_" + Guid.NewGuid().ToString("N")[..12];
        _factory.Vatar.Purchases[id] = new VatarPurchaseState(id, "coins_600", by.VatarId, 500, "NGN", "paid", VatarMode.Test);
        return id;
    }

    private static async Task<(string Status, long Coins)> Claim(Visitor who, string purchaseId)
    {
        var res = await who.Client.PostAsync($"/api/v1/vatar/purchases/{purchaseId}/claim", null);
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        var body = await res.Content.ReadFromJsonAsync<JsonElement>();
        return (body.GetProperty("status").GetString()!, body.GetProperty("balance").GetProperty("gameCoinsAvailable").GetInt64());
    }

    /// <summary>A friendly through the world, at the table; its id at Vatar and with us.</summary>
    private async Task<(string VatarMatchId, string MatchId)> Friendly(Visitor a, Visitor b)
    {
        var id = "vm_" + Guid.NewGuid().ToString("N")[..10];
        _factory.VatarMatches.Matches[id] = new VatarMatchState(id, VatarMatchStatus.Playing, 0, 2, [new(a.VatarId, a.Name), new(b.VatarId, b.Name)], null, VatarMode.Test, "nonce-" + id, 0);
        var matchId = await LagosStakedMatchTests.Play(a.Client, id);
        Assert.Equal(matchId, await LagosStakedMatchTests.Play(b.Client, id));
        return (id, matchId);
    }

    private async Task WaitFor(Func<GameDbContext, bool> stored, string what)
    {
        for (var i = 0; i < 200 && !Db.Read(stored); i++) await Task.Delay(50);
        Assert.True(Db.Read(stored), what);
    }

    private async Task<(bool Deleted, string? Reason)> Delete(string playerId)
    {
        var res = await (await _factory.AdminAsync()).PostAsJsonAsync("/api/v1/admin/moderation/players/delete", new { playerIds = new[] { playerId }, reason = "asked by the player" });
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
        var result = (await res.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().Single();
        return (result.GetProperty("deleted").GetBoolean(), result.TryGetProperty("reason", out var reason) ? reason.GetString() : null);
    }

    /// <summary>Where in the whole database this text turns up, as table.column.</summary>
    private List<string> Traces(string text) => Db.Read(ctx => ctx.Database.SqlQueryRaw<string>("""
            SELECT table_name || '.' || column_name AS "Value" FROM information_schema.columns
            WHERE table_schema = 'public' AND data_type IN ('text', 'character varying', 'json', 'jsonb') ORDER BY 1
            """).ToList()
        .Where(at => ctx.Database.SqlQueryRaw<bool>("SELECT EXISTS (SELECT 1 FROM \"" + at.Replace(".", "\" WHERE \"") + "\"::text LIKE '%' || {0} || '%') AS \"Value\"", text).Single())
        .ToList());

    [Fact]
    public async Task Nothing_is_left_of_a_deleted_player_and_the_others_keep_their_game()
    {
        var gone = await Visit(Unique("Temi"));
        var stays = await Visit(Unique("Bayo"));

        // What someone leaves behind: a purchase, a match with somebody else, a place on the boards, in a tournament and among the crown's
        // winners, a note to the developer, and (of players from before December, and outside the worlds) the apps they used.
        Assert.Equal("credited", (await Claim(gone, Paid(gone))).Status);
        var (vatarMatch, match) = await Friendly(gone, stays);
        await LagosStakedMatchTests.FirstWins(gone.Client, stays.Client, match);
        await WaitFor(ctx => ctx.VatarMatches.Any(m => m.VatarMatchId == vatarMatch && m.Status == LagosMatchRowStatus.Settled) && ctx.Matches.Any(m => m.Id == match), "the match is over");
        (await gone.Client.PostAsJsonAsync("/api/v1/feedback", new { kind = "idea", message = $"More slaps please, says {gone.Name}" })).EnsureSuccessStatusCode();
        var now = DateTimeOffset.UtcNow;
        Db.Tx(ctx =>
        {
            ctx.TournamentEntries.Add(new TournamentEntryRow { TournamentId = "t-of-old", PlayerId = gone.Id, JoinedAt = now });
            ctx.PlatformDays.Add(new PlayerPlatformDay { PlayerId = gone.Id, Day = new DateOnly(2026, 10, 20), Platform = "lagoslife", FirstSeenAt = now });
            ctx.MatchPlatforms.Add(new MatchPlatform { MatchId = "match_of_old", PlayerId = gone.Id, Platform = "lagoslife", Day = new DateOnly(2026, 10, 20), JoinedAt = now });
            ctx.PushDevices.Add(new PushDeviceRow { Token = "push-" + gone.Id, PlayerId = gone.Id, CreatedAt = now, LastSeenAt = now });
        });
        var boards = _factory.Services.GetRequiredService<LeaderboardStore>();
        boards.AddScore(LagosLifeEconomy.Board, gone.Id, 90, now);
        boards.AddScore(LagosLifeEconomy.Board, stays.Id, 60, now);
        LagosCrownWinner Won(string week, Visitor v) => new(week, v.Id, v.Name, "avatar-1", 900, "crown", now);
        _factory.Services.GetRequiredService<SettingsRepository>().Set(LagosCrownService.HistoryKey, JsonSerializer.Serialize(new[] { Won("2026-W51", gone), Won("2026-W50", stays) }));
        Assert.NotEmpty(Traces(gone.VatarId));
        Assert.NotEmpty(Traces(gone.Name));

        Assert.Equal((true, null), await Delete(gone.Id));

        Assert.Empty(Traces(gone.VatarId));
        Assert.Empty(Traces(gone.Name));
        // Our own number for them says nothing any more; it stays in the admins' log and in the match the other one also played.
        Assert.All(Traces(gone.Id), at => Assert.Contains(at.Split('.')[0], new[] { "admin_audit", "match_records" }));
        Assert.DoesNotContain(boards.Read(LagosLifeEconomy.Board, "all", 100).Top, e => e.Member == gone.Id);

        // The other one still has the match, with an empty seat's name across the table, their place on the board and their crown.
        var history = await stays.Client.GetFromJsonAsync<JsonElement>("/api/v1/me/matches");
        Assert.Contains(history.EnumerateArray(), m => m.GetProperty("matchId").GetString() == match);
        Assert.Contains(boards.Read(LagosLifeEconomy.Board, "all", 100).Top, e => e.Member == stays.Id);
        Assert.Equal([stays.Name], _factory.Services.GetRequiredService<LagosCrownService>().History().Select(w => w.DisplayName));
    }

    [Fact]
    public async Task A_purchase_isnt_credited_again_when_a_deleted_player_comes_back()
    {
        var first = await Visit(Unique("Kemi"));
        var purchase = Paid(first);
        var before = await Claim(first, purchase);
        Assert.Equal("credited", before.Status);
        Assert.Equal((true, null), await Delete(first.Id));

        var again = await Visit(first.Name, first.VatarId);
        Assert.NotEqual(first.Id, again.Id);
        Assert.Equal(("already_credited", before.Coins - 600), await Claim(again, purchase));
        // What they buy from now on counts as ever.
        Assert.Equal(("credited", before.Coins), await Claim(again, Paid(again)));

        // The books keep what was sold, and no longer to whom.
        var row = Db.Read(ctx => ctx.Set<VatarPurchase>().AsNoTracking().Single(p => p.PurchaseId == purchase));
        Assert.Equal((500m, 600L, "", ""), (row.Amount, row.Coins, row.PlayerId, row.VatarPlayerId));
    }

    [Fact]
    public async Task An_admin_finds_a_player_by_the_id_Vatar_knows_them_by()
    {
        var (asked, other) = (await Visit(Unique("Sade")), await Visit(Unique("Sade")));
        var admin = await _factory.AdminAsync();
        foreach (var q in new[] { asked.VatarId, $"{VatarMode.Test}:{asked.VatarId}" })
        {
            var found = await admin.GetFromJsonAsync<JsonElement>($"/api/v1/admin/moderation/players?q={Uri.EscapeDataString(q)}");
            Assert.Equal([asked.Id], found.EnumerateArray().Select(p => p.GetProperty("playerId").GetString()!));
        }

        Assert.DoesNotContain(asked.VatarId, other.VatarId);
    }

    [Fact]
    public async Task An_admin_can_list_everybody_who_came_from_Vatar()
    {
        // Leaving their worlds means deleting all of them.
        var visitor = await Visit(Unique("Tobi"));
        var (_, ours) = await _factory.PlayerAsync("From Our Site");
        var found = await (await _factory.AdminAsync()).GetFromJsonAsync<JsonElement>("/api/v1/admin/moderation/players?filter=vatar&take=200");
        var ids = found.EnumerateArray().Select(p => p.GetProperty("playerId").GetString()!).ToList();
        Assert.Contains(visitor.Id, ids);
        Assert.DoesNotContain(ours, ids);
    }

    [Fact]
    public async Task While_a_result_is_on_its_way_to_Vatar_its_players_stay()
    {
        var (a, b) = (await Visit(Unique("Ife")), await Visit(Unique("Obi")));
        var (vatarMatch, match) = await Friendly(a, b);
        _factory.VatarMatches.Answers[vatarMatch] = new ConcurrentQueue<VatarResultOutcome>([VatarResultOutcome.Retry]);
        await LagosStakedMatchTests.FirstWins(a.Client, b.Client, match);
        await WaitFor(ctx => ctx.VatarMatches.Any(m => m.VatarMatchId == vatarMatch && m.Attempts == 1), "the first try failed");

        // The winner's id is still needed: without it the others at the table would wait for Vatar's payout in vain.
        var (deleted, reason) = await Delete(a.Id);
        Assert.False(deleted);
        Assert.Contains("on its way", reason);
        Assert.Equal(HttpStatusCode.OK, (await a.Client.GetAsync("/api/v1/me")).StatusCode);

        await _factory.Services.GetRequiredService<LagosStakedMatches>().SettleAsync(vatarMatch);
        Assert.Equal((true, null), await Delete(a.Id));
        Assert.Empty(Traces(a.VatarId));
    }
}
