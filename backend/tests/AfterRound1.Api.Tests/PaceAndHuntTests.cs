using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using Xunit;

namespace AfterRound1.Api.Tests;

/// <summary>A short lobby wait, so the no-show test doesn't sit for 40 s.</summary>
public sealed class PaceFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Game:LobbyJoinWaitSeconds"] = "6",
    };
}

/// <summary>
/// The table's pace and the "nobody is played for" rule (Game/MatchPace.cs, MatchOrchestrator), the lobby waiting for everybody, the
/// daily hidden-clue hunt (Social/PuzzleService) and a character perk (Economy/CharacterKits).
/// </summary>
public sealed class PaceAndHuntTests : IClassFixture<PaceFactory>
{
    private static readonly JsonSerializerOptions Json = TestAuth.Json;
    private readonly PaceFactory _factory;

    public PaceAndHuntTests(PaceFactory factory) => _factory = factory;

    private static async Task<MatchEnvelope> Env(HttpClient c, string matchId) => (await c.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;

    private static async Task<MatchEnvelope> WaitFor(HttpClient c, string matchId, Func<MatchEnvelope, bool> done, int seconds)
    {
        var until = DateTime.UtcNow.AddSeconds(seconds);
        MatchEnvelope e;
        do
        {
            e = await Env(c, matchId);
            if (done(e))
            {
                return e;
            }

            await Task.Delay(200);
        } while (DateTime.UtcNow < until);

        return e;
    }

    [Fact]
    public async Task Nobody_is_played_for_the_table_waits_nudges_and_only_then_the_idle_player_forfeits()
    {
        var (c, me) = await _factory.PlayerAsync("Thinker");
        c.DefaultRequestHeaders.Add("X-Game-Speed", "Quick");
        var start = await (await c.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Oga", scoreTarget = 3, auction = false })).Content.ReadFromJsonAsync<MatchEnvelope>(Json);
        var id = start!.Match.MatchId;
        Assert.Equal("Quick", start.Match.Speed);

        var picking = await WaitFor(c, id, e => e.Match.Phase == "TargetSelection", 20);
        Assert.Equal(12, (int)Math.Round((picking.Match.PhaseDeadline!.Value - picking.Match.ServerTime).TotalSeconds));

        // The soft clock runs out: still picking, nothing chosen for me, and the table shows who it waits for.
        var overtime = await WaitFor(c, id, e => e.Match.Overtime, 20);
        Assert.Equal("TargetSelection", overtime.Match.Phase);
        Assert.False(overtime.Mine!.TargetLocked);
        Assert.False(overtime.Mine.AutoSelectedTarget);
        Assert.Contains(me, overtime.Match.WaitingFor!);

        // Only after the AFK limit does the idle player forfeit.
        var over = await WaitFor(c, id, e => e.Match.Phase is "Abandoned" or "Completed" or "SlapDuel", 40);
        Assert.True(over.Match.Players.Single(p => p.PlayerId == me).Abandoned);
    }

    [Fact]
    public async Task A_challenge_starts_only_when_both_are_in_and_a_no_show_calls_it_off_without_a_winner()
    {
        var (a, aId) = await _factory.PlayerAsync("Challenger");
        var (b, _) = await _factory.PlayerAsync("Acceptor");
        a.DefaultRequestHeaders.Add("X-Game-Speed", "Relaxed");
        b.DefaultRequestHeaders.Add("X-Game-Speed", "Quick");
        var bId = (await b.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("player").GetProperty("id").GetString()!;
        var ch = await (await a.PostAsJsonAsync("/api/v1/challenges", new { challengedPlayerId = bId, scoreTarget = 3, useAuction = false })).Content.ReadFromJsonAsync<JsonElement>();
        var accepted = await (await b.PostAsync($"/api/v1/challenges/{ch.GetProperty("id").GetString()}/accept", null)).Content.ReadFromJsonAsync<MatchEnvelope>(Json);
        var id = accepted!.Match.MatchId;

        // The table plays at the slower of the two speeds.
        Assert.Equal("Relaxed", accepted.Match.Speed);

        // The challenger never opens the table: the lobby keeps waiting for them (no number pick starts without them)…
        await Task.Delay(TimeSpan.FromSeconds(4.5));
        var lobby = await Env(b, id);
        Assert.Equal("Lobby", lobby.Match.Phase);
        Assert.Equal(new[] { aId }, lobby.Match.WaitingFor);

        // …then calls the match off: no winner, no rewards, no forfeit on anybody's record.
        var off = await WaitFor(b, id, e => e.Match.Phase == "Abandoned", 15);
        Assert.Equal("Abandoned", off.Match.Phase);
        Assert.NotNull(off.Match.CancelReason);
        Assert.Empty(off.Match.Result!.Winners);
        var balance = await b.GetFromJsonAsync<JsonElement>($"/api/v1/players/{bId}/balances");
        Assert.Equal(300, balance.GetProperty("gameCoinsAvailable").GetInt64());
    }

    [Fact]
    public async Task The_daily_hunt_pays_each_cowrie_the_riddle_and_the_code_once()
    {
        var (c, me) = await _factory.PlayerAsync("Hunter");
        var hunt = await c.GetFromJsonAsync<JsonElement>("/api/v1/puzzles/today");
        var clues = hunt.GetProperty("clues").EnumerateArray().ToList();
        Assert.Equal(4, clues.Count);
        Assert.All(clues, x => Assert.False(x.GetProperty("found").GetBoolean()));

        // A cowrie that isn't on that page is not there.
        var first = clues[0];
        var wrongPage = new[] { "home", "shop", "players", "leaderboard", "story", "profile" }.First(p => p != first.GetProperty("page").GetString());
        Assert.Equal(HttpStatusCode.NotFound, (await c.PostAsJsonAsync("/api/v1/puzzles/cowrie", new { index = 0, page = wrongPage })).StatusCode);

        var digits = "";
        foreach (var clue in clues)
        {
            var found = await (await c.PostAsJsonAsync("/api/v1/puzzles/cowrie", new { index = clue.GetProperty("index").GetInt32(), page = clue.GetProperty("page").GetString() })).Content.ReadFromJsonAsync<JsonElement>();
            Assert.True(found.GetProperty("ok").GetBoolean());
            digits += found.GetProperty("puzzle").GetProperty("clues")[clue.GetProperty("index").GetInt32()].GetProperty("digit").GetInt32();
        }

        var again = await (await c.PostAsJsonAsync("/api/v1/puzzles/cowrie", new { index = 0, page = first.GetProperty("page").GetString() })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(again.GetProperty("ok").GetBoolean());

        var wrong = await (await c.PostAsJsonAsync("/api/v1/puzzles/code", new { answer = digits == "0000" ? "1111" : "0000" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(wrong.GetProperty("ok").GetBoolean());
        var right = await (await c.PostAsJsonAsync("/api/v1/puzzles/code", new { answer = digits })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(right.GetProperty("ok").GetBoolean());
        Assert.True(right.GetProperty("puzzle").GetProperty("codeSolved").GetBoolean());

        // Four cowries (10 each) plus the code (60 coins, or a mid-tier item on prize days); never paid twice.
        var balance = await c.GetFromJsonAsync<JsonElement>($"/api/v1/players/{me}/balances");
        var coins = balance.GetProperty("gameCoinsAvailable").GetInt64();
        Assert.True(coins is 340 or 400, $"coins {coins}");
        Assert.False((await (await c.PostAsJsonAsync("/api/v1/puzzles/code", new { answer = digits })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("ok").GetBoolean());
    }

    [Fact]
    public async Task A_characters_fat_chest_perk_adds_to_the_daily_reward()
    {
        var (c, me) = await _factory.PlayerAsync("Chest Lover");
        var admin = await _factory.AdminAsync();
        (await admin.PostAsJsonAsync($"/api/v1/admin/players/{me}/coins", new { amount = 1500, reason = "test" })).EnsureSuccessStatusCode();
        (await c.PostAsJsonAsync("/api/v1/shop/purchase", new { itemId = "char-kechi" })).EnsureSuccessStatusCode();
        (await c.PostAsJsonAsync("/api/v1/shop/equip", new { itemId = "char-kechi" })).EnsureSuccessStatusCode();

        var status = await c.GetFromJsonAsync<JsonElement>("/api/v1/rewards/daily");
        Assert.Equal(20, status.GetProperty("bonusPercent").GetInt32());
        Assert.False(status.GetProperty("streakShield").GetBoolean());

        var claim = await (await c.PostAsync("/api/v1/rewards/daily/claim", null)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(24, claim.GetProperty("coins").GetInt64()); // day 1 pays 20, +20%

        // The shop spells each character's signature out: Kechi's chest, Baba Byte's firewall and streak shield.
        var catalog = await c.GetFromJsonAsync<JsonElement>("/api/v1/shop/catalog");
        var kechi = catalog.EnumerateArray().Single(i => i.GetProperty("id").GetString() == "char-kechi");
        Assert.Contains(kechi.GetProperty("kit").GetProperty("perks").EnumerateArray(), p => p.GetProperty("kind").GetString() == "ChestBoost");
        Assert.Empty(kechi.GetProperty("powers").EnumerateArray());
        var baba = catalog.EnumerateArray().Single(i => i.GetProperty("id").GetString() == "char-baba-byte");
        Assert.Contains(baba.GetProperty("powers").EnumerateArray(), p => p.GetProperty("kind").GetString() == "IronPalm");
        Assert.Contains(baba.GetProperty("kit").GetProperty("perks").EnumerateArray(), p => p.GetProperty("kind").GetString() == "StreakShield");
    }
}
