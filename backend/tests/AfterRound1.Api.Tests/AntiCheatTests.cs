using System.Net.Http.Json;
using System.Text.Json;

namespace AfterRound1.Api.Tests;

public sealed class AntiCheatFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        // A fixed seed, like the other match-playing suites: without it how many rounds a computer match takes (and so whether four
        // fit in the time limit) is down to chance.
        ["Game:FixedSeed"] = "77",
        ["Game:LobbyCountdownSeconds"] = "0",
        ["Game:RevealSeconds"] = "0",
        ["Game:ReconnectGraceSeconds"] = "600",
        ["Game:DuelIntroMs"] = "150",
        ["Game:DuelResolveMs"] = "100",
        ["Game:DuelGapMs"] = "50",
        ["Rewards:ComputerDailyGameCoins"] = "12",
        ["Rewards:ComputerDailyRoundPoints"] = "30",
        ["Rewards:ComputerDailyPrizeGameCoins"] = "70",
        ["Rewards:ComputerDailyPrizeRoundPoints"] = "150",
    };
}

/// <summary>The economy can't be farmed: entry rewards need a played round, computer matches are capped per day, quitting still loses.</summary>
public class AntiCheatTests : IClassFixture<AntiCheatFactory>
{
    private readonly AntiCheatFactory _factory;

    public AntiCheatTests(AntiCheatFactory factory)
    {
        _factory = factory;
    }

    private static async Task<JsonElement> Env(HttpClient c, string matchId) => await c.GetFromJsonAsync<JsonElement>($"/api/v1/matches/{matchId}");

    private static async Task<(long Coins, long Rp)> Balance(HttpClient c)
    {
        var b = (await c.GetFromJsonAsync<JsonElement>("/api/v1/me")).GetProperty("balance");
        return (b.GetProperty("gameCoinsAvailable").GetInt64(), b.GetProperty("roundPoints").GetInt64());
    }

    private static async Task<List<JsonElement>> Ledger(HttpClient c) => (await c.GetFromJsonAsync<JsonElement>("/api/v1/me/ledger")).EnumerateArray().ToList();

    /// <summary>Plays the match out for <paramref name="c"/>: first reachable number, first legal finger, until it ends.</summary>
    private static async Task<JsonElement> PlayOut(HttpClient c, string matchId, TimeSpan limit)
    {
        var deadline = DateTime.UtcNow + limit;
        while (DateTime.UtcNow < deadline)
        {
            var e = await Env(c, matchId);
            var m = e.GetProperty("match");
            var phase = m.GetProperty("phase").GetString();
            if (phase is "Completed" or "Abandoned")
            {
                return m;
            }

            var mine = e.TryGetProperty("mine", out var mv) && mv.ValueKind == JsonValueKind.Object ? mv : default;
            var round = m.TryGetProperty("roundId", out var r) ? r.GetString() : null;
            if (phase == "TargetSelection" && mine.ValueKind == JsonValueKind.Object && !mine.GetProperty("targetLocked").GetBoolean() && m.TryGetProperty("snapshot", out var snap) && snap.ValueKind == JsonValueKind.Object)
            {
                var t = snap.GetProperty("targets").EnumerateArray().FirstOrDefault(x => x.GetProperty("status").GetString() == "Reachable");
                if (t.ValueKind == JsonValueKind.Object)
                {
                    await c.PostAsJsonAsync($"/api/v1/rounds/{round}/target", new { target = t.GetProperty("target").GetInt32() });
                    await c.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
                }
            }
            else if (phase == "FingerSelection" && mine.ValueKind == JsonValueKind.Object && !mine.GetProperty("fingerLocked").GetBoolean() && m.TryGetProperty("snapshot", out var s2) && s2.ValueKind == JsonValueKind.Object)
            {
                var me = s2.GetProperty("playerFingers").EnumerateObject().First(p => p.Value.GetProperty("legalValues").GetArrayLength() > 0 && true);
                foreach (var pf in s2.GetProperty("playerFingers").EnumerateObject())
                {
                    if (m.GetProperty("players").EnumerateArray().Any(p => p.GetProperty("playerId").GetString() == pf.Name && !p.GetProperty("isBot").GetBoolean()))
                    {
                        me = pf;
                    }
                }

                await c.PostAsJsonAsync($"/api/v1/rounds/{round}/finger", new { value = me.Value.GetProperty("legalValues")[0].GetInt32() });
                await c.PostAsJsonAsync($"/api/v1/rounds/{round}/lock", new { });
            }

            await Task.Delay(80);
        }

        throw new TimeoutException("Match did not finish");
    }

    [Fact]
    public async Task Starting_a_computer_match_and_leaving_pays_nothing()
    {
        var (c, _) = await _factory.PlayerAsync("Farmer");
        var before = await Balance(c);
        for (var i = 0; i < 3; i++)
        {
            var start = await c.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 1, useAuction = false });
            start.EnsureSuccessStatusCode();
            var id = (await start.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("match").GetProperty("matchId").GetString();
            (await c.PostAsync($"/api/v1/matches/{id}/leave", null)).EnsureSuccessStatusCode();
        }

        Assert.Equal(before, await Balance(c));
        Assert.DoesNotContain(await Ledger(c), e => e.GetProperty("reasonCode").GetString()!.Contains("match_entry"));
    }

    [Fact]
    public async Task Computer_match_extras_and_prizes_stop_at_their_daily_caps()
    {
        var (c, _) = await _factory.PlayerAsync("Grinder");
        // The quick pace: the computer thinks for 2-4 s a move instead of 3-6 s, so four whole matches take less of the time limit.
        c.DefaultRequestHeaders.Add("X-Game-Speed", "Quick");
        for (var i = 0; i < 4; i++)
        {
            var start = await c.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 1, useAuction = false });
            start.EnsureSuccessStatusCode();
            var id = (await start.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("match").GetProperty("matchId").GetString()!;
            await PlayOut(c, id, TimeSpan.FromSeconds(150)); // generous: four whole matches, and CI machines can be slow
        }

        var cpu = (await Ledger(c)).Where(e => e.GetProperty("reasonCode").GetString()!.StartsWith("reward_cpu_") && e.GetProperty("direction").GetString() == "Credit").ToList();
        var wins = cpu.Where(e => e.GetProperty("reasonCode").GetString() == "reward_cpu_match_win").ToList();
        var extras = cpu.Except(wins).ToList();
        var coins = extras.Where(e => e.GetProperty("currency").GetString() == "GameCoins").Sum(e => e.GetProperty("amount").GetInt64());
        var rp = extras.Where(e => e.GetProperty("currency").GetString() == "RoundPoints").Sum(e => e.GetProperty("amount").GetInt64());
        // The extras (entry, round hits) stop at their cap, and the prizes for beating the computer (50 coins, 100 points vs one bot)
        // at theirs: endless scripted wins pay nothing more that day.
        Assert.InRange(coins, 1, 12);
        Assert.InRange(rp, 1, 30);
        Assert.InRange(wins.Where(e => e.GetProperty("currency").GetString() == "GameCoins").Sum(e => e.GetProperty("amount").GetInt64()), 0, 70);
        Assert.InRange(wins.Where(e => e.GetProperty("currency").GetString() == "RoundPoints").Sum(e => e.GetProperty("amount").GetInt64()), 0, 150);
    }

    [Fact]
    public async Task Only_one_computer_match_runs_at_a_time()
    {
        var (c, _) = await _factory.PlayerAsync("Parallel Farmer");
        async Task<string> Start()
        {
            var start = await c.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 1, useAuction = false });
            start.EnsureSuccessStatusCode();
            return (await start.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("match").GetProperty("matchId").GetString()!;
        }

        var first = await Start();
        var second = await Start();
        Assert.NotEqual(first, second);
        var old = (await Env(c, first)).GetProperty("match").GetProperty("phase").GetString();
        Assert.True(old is "Abandoned" or "Completed", $"the first match should be over, was {old}");
        (await c.PostAsync($"/api/v1/matches/{second}/leave", null)).EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task Quitting_a_1v1_after_a_round_still_loses_the_slap_and_forfeits_the_coins()
    {
        var (a, _) = await _factory.PlayerAsync("Stayer");
        var (b, bId) = await _factory.PlayerAsync("Quitter");
        var ch = await (await a.PostAsJsonAsync("/api/v1/challenges", new { challengedPlayerId = bId, scoreTarget = 5, useAuction = false })).Content.ReadFromJsonAsync<JsonElement>();
        var accept = await b.PostAsync($"/api/v1/challenges/{ch.GetProperty("id").GetString()}/accept", null);
        accept.EnsureSuccessStatusCode();
        var matchId = (await accept.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("match").GetProperty("matchId").GetString()!;

        async Task<JsonElement> WaitFor(Func<JsonElement, bool> done)
        {
            for (var i = 0; i < 300; i++)
            {
                var m = (await Env(a, matchId)).GetProperty("match");
                if (done(m))
                {
                    return m;
                }

                await Task.Delay(30);
            }

            throw new TimeoutException("never happened");
        }

        // Round 1: A calls 5, B calls 9; fists → 0, a miss. Both played a round, so both get the entry points (coins wait for the end).
        var first = await WaitFor(m => m.GetProperty("phase").GetString() == "TargetSelection");
        var round1 = first.GetProperty("roundId").GetString();
        await a.PostAsJsonAsync($"/api/v1/rounds/{round1}/target", new { target = 5 });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round1}/target", new { target = 9 });
        await a.PostAsJsonAsync($"/api/v1/rounds/{round1}/lock", new { });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round1}/lock", new { });
        await WaitFor(m => m.GetProperty("phase").GetString() == "FingerSelection");
        await a.PostAsJsonAsync($"/api/v1/rounds/{round1}/finger", new { value = 0 });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round1}/finger", new { value = 0 });
        await a.PostAsJsonAsync($"/api/v1/rounds/{round1}/lock", new { });
        await b.PostAsJsonAsync($"/api/v1/rounds/{round1}/lock", new { });
        await WaitFor(m => m.GetProperty("history").GetArrayLength() == 1);
        Assert.Contains(await Ledger(a), e => e.GetProperty("reasonCode").GetString() == "reward_match_entry");
        Assert.Contains(await Ledger(b), e => e.GetProperty("reasonCode").GetString() == "reward_match_entry");

        // B leaves while losing nothing yet: the match still goes to the slap duel with B as the loser.
        (await b.PostAsync($"/api/v1/matches/{matchId}/leave", null)).EnsureSuccessStatusCode();
        var end = await WaitFor(m => m.GetProperty("phase").GetString() == "Completed");
        var result = end.GetProperty("result");
        var duel = Assert.Single(result.GetProperty("duels").EnumerateArray());
        Assert.Equal(bId, duel.GetProperty("defenderId").GetString());

        // Coins are for those who stayed: A gets the entry coins at the end, B (who left) gets none.
        static bool EntryCoins(JsonElement e) => e.GetProperty("reasonCode").GetString() == "reward_match_entry" && e.GetProperty("currency").GetString() == "GameCoins";
        Assert.Contains(await Ledger(a), EntryCoins);
        Assert.DoesNotContain(await Ledger(b), EntryCoins);
    }
}
