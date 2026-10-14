using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Game;
using AfterRound1.Api.Persistence;
using AfterRound1.Api.Story;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

/// <summary>Story hosts: no lobby countdown or reveal pause, fast duels, and minds that lock almost at once (their choices are unchanged).</summary>
public class StoryFactory : AppFactory
{
    public StoryFactory() : this(null, null)
    {
    }

    protected StoryFactory(string? database, string? redisPrefix) : base(database, redisPrefix)
    {
    }

    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Game:FixedSeed"] = "4242",
        ["Game:LobbyCountdownSeconds"] = "0",
        ["Game:RevealSeconds"] = "0",
        ["Game:ReconnectGraceSeconds"] = "600",
        ["Game:DuelIntroMs"] = "150",
        ["Game:DuelResolveMs"] = "100",
        ["Game:DuelGapMs"] = "50",
        ["Story:MindDelayScale"] = "0.02",
    };
}

/// <summary>A second story host on an existing database and Redis prefix (an API restart).</summary>
public sealed class StoryRestartFactory(string database, string redisPrefix) : StoryFactory(database, redisPrefix);

/// <summary>Shared helpers: a whisper-guided human driven through the REST API, and direct access to the story recorder.</summary>
public static class StoryPlay
{
    public static readonly JsonSerializerOptions Json = TestAuth.Json;

    public static async Task<MatchEnvelope> Env(HttpClient c, string matchId) => (await c.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!;

    public static async Task<StoryView> View(HttpClient c) => (await c.GetFromJsonAsync<StoryView>("/api/v1/story", Json))!;

    public static async Task ChooseClan(HttpClient c, string clanId) => (await c.PostAsJsonAsync("/api/v1/story/clan", new { clanId })).EnsureSuccessStatusCode();

    public static async Task<MatchEnvelope> Start(HttpClient c, string levelId)
    {
        var res = await c.PostAsync($"/api/v1/story/levels/{levelId}/start", null);
        if (!res.IsSuccessStatusCode)
        {
            throw new InvalidOperationException($"Start {levelId}: {(int)res.StatusCode} {await res.Content.ReadAsStringAsync()}");
        }

        return (await res.Content.ReadFromJsonAsync<MatchEnvelope>(Json))!;
    }

    /// <summary>Waits until the match is in <paramref name="phase"/> (or over).</summary>
    public static async Task<MatchEnvelope> WaitFor(HttpClient c, string matchId, string phase, int? round = null, int timeoutSeconds = 20)
    {
        var deadline = DateTime.UtcNow.AddSeconds(timeoutSeconds);
        while (true)
        {
            var e = await Env(c, matchId);
            if ((e.Match.Phase == phase && (round is null || e.Match.RoundIndex == round)) || e.Match.Phase is "Completed" or "Abandoned" || DateTime.UtcNow > deadline)
            {
                return e;
            }

            await Task.Delay(40);
        }
    }

    /// <summary>
    /// Plays the human like the Smart baseline: the reachable total nearest the middle of the board, then the Whisper's best row (highest hit
    /// chance minus the chance of handing the opponent their number). Optionally checks every Full panel against the Rules Whisper.
    /// </summary>
    public static async Task<MatchEnvelope> PlaySmart(HttpClient c, string matchId, string me, Action<MatchEnvelope>? observe = null, int timeoutSeconds = 120)
    {
        var deadline = DateTime.UtcNow.AddSeconds(timeoutSeconds);
        while (DateTime.UtcNow < deadline)
        {
            var e = await Env(c, matchId);
            observe?.Invoke(e);
            var m = e.Match;
            if (m.Phase is "Completed" or "Abandoned")
            {
                return e;
            }

            if (m.Phase == "TargetSelection" && e.Mine is { TargetLocked: false } && m.Snapshot is { } snap && m.Players.First(p => p.PlayerId == me).Active)
            {
                var middle = snap.TargetMax / 2.0;
                var t = snap.Targets.Where(x => x.Status == TargetStatus.Reachable).OrderBy(x => Math.Abs(x.Target - middle)).ThenBy(x => x.Target).FirstOrDefault();
                if (t is not null)
                {
                    await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/target", new { target = t.Target });
                    await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/lock", new { });
                }
            }
            else if (m.Phase == "FingerSelection" && e.Mine is { FingerLocked: false } mine && m.Snapshot is { } s2 && s2.PlayerFingers.ContainsKey(me))
            {
                var rows = mine.Whisper?.Rows;
                var finger = rows is { Count: > 0 }
                    ? rows.OrderByDescending(r => r.HitChance - r.HandsOverChance).ThenBy(r => r.HandsOverChance).ThenBy(r => r.MyFinger).First().MyFinger
                    : s2.PlayerFingers[me].LegalValues[0];
                await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/finger", new { value = finger });
                await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/lock", new { });
            }

            await Task.Delay(40);
        }

        throw new TimeoutException("Story match did not finish");
    }

    public static StoryResultView Record(this AppFactory f, string playerId, string levelId, bool won, int mine = 0, int theirs = 0, int? place = null) =>
        f.Services.GetRequiredService<StoryService>().Record(new StoryRecordInput(playerId, levelId, null, new StoryOutcome(won, mine, theirs, place)));

    /// <summary>Clears levels 1..n as 2–0 / 3–0 / 4–0 wins (finale: escaped first), as the recorder sees a finished match.</summary>
    public static void ClearUpTo(this AppFactory f, string playerId, int n)
    {
        foreach (var level in StoryContentService.Levels.Take(n))
        {
            f.Record(playerId, level.Id, true, level.ScoreTarget, 0, level.IsFinale ? 1 : null);
        }
    }

    public static int LedgerCount(this AppFactory f, string key) =>
        f.Services.GetRequiredService<Db>().Read(ctx => ctx.Ledger.AsNoTracking().Count(e => e.IdempotencyKey == key));
}

public class StoryTests : IClassFixture<StoryFactory>
{
    private readonly StoryFactory _factory;

    public StoryTests(StoryFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task New_player_sees_level_one_open_and_needs_a_clan_to_start()
    {
        var (c, me) = await _factory.PlayerAsync("Chidi");
        var view = await StoryPlay.View(c);
        Assert.Null(view.Clan);
        Assert.True(view.CanChangeClan);
        Assert.False(view.PrologueSeen);
        Assert.Equal(16, view.Levels.Count);
        Assert.Equal("open", view.Levels[0].Status);
        Assert.All(view.Levels.Skip(1), l => Assert.Equal("locked", l.Status));
        Assert.Equal("L01", view.NextLevelId);
        Assert.Equal(6, view.Clans.Count);
        Assert.Equal(6, view.Chapters.Count); // five regions and the Council
        Assert.Equal("/assets/story/regions/market-gate.webp", view.Chapters[0].BackgroundUrl);
        Assert.Equal(0.3949, view.Levels[0].MapNode.X, 4);

        var l1 = view.Levels[0];
        Assert.Equal("herald-dimeji", l1.Opponent!.Id);
        Assert.Equal("bot_herald-dimeji", l1.Opponent.BotPlayerId);
        Assert.Equal(("M1", 2, "Full"), (l1.Mind, l1.ScoreTarget, l1.Hints));
        Assert.Equal(60, l1.FirstClearReward.GameCoins); // 40 + 20 × chapter 1
        var l3 = view.Levels[2];
        Assert.Equal(120, l3.FirstClearReward.GameCoins); // gods ×2: (40 + 20) × 2
        Assert.Equal(new[] { "god-kpata" }, l3.FirstClearReward.Unlocks);
        Assert.Equal(new[] { new StoryPowerView("Shapeshift", 1) }, l3.Powers);
        Assert.False(l3.Opponent!.UnlockedForPlayer);
        var finale = view.Levels[15];
        Assert.Null(finale.Opponent);
        Assert.Equal(4, finale.Group!.Count);
        Assert.Equal("None", finale.Hints);
        Assert.Contains(view.Characters, ch => ch.Id == "elder" && ch.Kind == "elder" && ch.BotPlayerId is null);
        Assert.Equal("/assets/story/portraits/god-kpata.webp", view.Characters.First(ch => ch.Id == "god-kpata").PortraitUrl);

        // Prologue flag.
        Assert.Equal(HttpStatusCode.NoContent, (await c.PostAsync("/api/v1/story/prologue-seen", null)).StatusCode);
        Assert.True((await StoryPlay.View(c)).PrologueSeen);

        // A clan is required; unknown clans and locked or unknown levels are refused.
        var noClan = await c.PostAsync("/api/v1/story/levels/L01/start", null);
        Assert.Equal(HttpStatusCode.Conflict, noClan.StatusCode);
        Assert.Equal("CLAN_REQUIRED", await TestAuth.CodeOf(noClan));
        Assert.Equal("CLAN_UNKNOWN", await TestAuth.CodeOf(await c.PostAsJsonAsync("/api/v1/story/clan", new { clanId = "clan-atlantis" })));
        await StoryPlay.ChooseClan(c, "clan-creek");
        var locked = await c.PostAsync("/api/v1/story/levels/L02/start", null);
        Assert.Equal("LEVEL_LOCKED", await TestAuth.CodeOf(locked));
        var unknown = await c.PostAsync("/api/v1/story/levels/L99/start", null);
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        Assert.Equal("LEVEL_UNKNOWN", await TestAuth.CodeOf(unknown));

        // Dialogue placeholders resolve for this player.
        var script = (await c.GetFromJsonAsync<StoryScriptView>("/api/v1/story/script", StoryPlay.Json))!;
        Assert.Equal("The Creek Clan, fishers of the mangrove creeks, tie their colours on your wrist.", script.ClanChosen[0].Line);
        Assert.Contains("Creek Clan champion", script.Levels["L01"].Intro[0].Line);
        Assert.Contains("Name: Chidi.", script.Levels["L10"].Intro[0].Line);
        Assert.NotNull(script.Levels["L03"].Bow);
        Assert.Equal(6, script.Chapters.Count);
        Assert.DoesNotContain(script.Levels.Values.SelectMany(l => l.Intro), l => l.Line.Contains('{'));

        // Story characters: catalog characters that are never sold, dealt or listed as bots to play; their bots exist and rank.
        var shop = await c.GetFromJsonAsync<JsonElement>("/api/v1/shop/catalog");
        Assert.DoesNotContain(shop.EnumerateArray(), i => i.GetProperty("id").GetString() == "god-kpata");
        var buy = await c.PostAsJsonAsync("/api/v1/shop/purchase", new { itemId = "god-kpata" });
        Assert.Equal("NOT_FOR_SALE", await TestAuth.CodeOf(buy));
        var characters = await c.GetFromJsonAsync<JsonElement>("/api/v1/content/characters");
        Assert.Contains(characters.EnumerateArray(), i => i.GetProperty("id").GetString() == "god-kpata" && i.GetProperty("storyOnly").GetBoolean());
        var directory = await c.GetFromJsonAsync<JsonElement>("/api/v1/players/directory?take=100");
        // The player directory lists people only: no bots at all, story or otherwise.
        Assert.DoesNotContain(directory.GetProperty("players").EnumerateArray(), p => p.GetProperty("isBot").GetBoolean());
        var kpata = await c.GetFromJsonAsync<JsonElement>("/api/v1/players/bot_god-kpata");
        Assert.True(kpata.GetProperty("isBot").GetBoolean());
        var invite = await c.PostAsJsonAsync("/api/v1/invites", new { toPlayerId = "bot_god-kpata" });
        Assert.Equal("STORY_ONLY", await TestAuth.CodeOf(invite));
        var content = _factory.Services.GetRequiredService<AfterRound1.Api.Content.ContentService>();
        for (var i = 0; i < 12; i++)
        {
            foreach (var d in Enum.GetValues<BotDifficulty>())
            {
                Assert.False(content.IsStoryBot(content.BotFor(d, i)));
            }
        }

        _ = me;
    }

    [Fact]
    public async Task The_clan_can_change_until_the_first_god_falls()
    {
        var (c, me) = await _factory.PlayerAsync("Bisi");
        await StoryPlay.ChooseClan(c, "clan-indigo");
        await StoryPlay.ChooseClan(c, "clan-bronze");
        _factory.ClearUpTo(me, 2);
        Assert.True((await StoryPlay.View(c)).CanChangeClan);
        await StoryPlay.ChooseClan(c, "clan-kola");
        _factory.ClearUpTo(me, 3);
        var view = await StoryPlay.View(c);
        Assert.False(view.CanChangeClan);
        Assert.Equal("clan-kola", view.Clan!.Id);
        var change = await c.PostAsJsonAsync("/api/v1/story/clan", new { clanId = "clan-indigo" });
        Assert.Equal(HttpStatusCode.Conflict, change.StatusCode);
        Assert.Equal("CLAN_LOCKED", await TestAuth.CodeOf(change));
        await StoryPlay.ChooseClan(c, "clan-kola"); // the same clan is fine
    }

    [Fact]
    public async Task Winning_level_one_drives_progress_and_pays_the_first_clear_once()
    {
        var (c, me) = await _factory.PlayerAsync("Tolu");
        await StoryPlay.ChooseClan(c, "clan-palmwine");

        // A loss (walking away) leaves the level open and pays nothing.
        var lost = await StoryPlay.Start(c, "L01");
        Assert.Equal("Full", lost.Match.Story!.Hints);
        await c.PostAsync($"/api/v1/matches/{lost.Match.MatchId}/leave", null);
        var lostEnd = await StoryPlay.WaitFor(c, lost.Match.MatchId, "Abandoned");
        Assert.False(lostEnd.Match.Result!.Story!.Won);
        Assert.False(lostEnd.Match.Result.Story.FirstClear);
        var afterLoss = await StoryPlay.View(c);
        Assert.Equal("open", afterLoss.Levels[0].Status);
        Assert.Equal("locked", afterLoss.Levels[1].Status);

        // Play to a win like the Smart baseline (M1 is random hands: it essentially never beats that), checking the Whisper as we go.
        StoryResultView? first = null;
        var fullPanels = 0;
        var matchesPlayed = 0;
        while (first is not { Won: true } && matchesPlayed++ < 4)
        {
            var start = await StoryPlay.Start(c, "L01");
            var m = start.Match;
            Assert.Equal(("L01", 1, "Full", 0), (m.Story!.LevelId, m.Story.Number, m.Story.Hints, m.Story.WhispersLeft));
            Assert.Equal(new[] { "bot_herald-dimeji" }, m.Story.OpponentIds);
            Assert.Equal(2, m.ScoreTarget);
            Assert.False(m.AuctionEnabled);
            var done = await StoryPlay.PlaySmart(c, m.MatchId, me, e =>
            {
                if (e.Match.Phase == "FingerSelection" && e.Mine?.Whisper is { Rows: { } rows } w && e.Match.Snapshot is { } snap && e.Match.SelectedTargets.TryGetValue(me, out var myTarget))
                {
                    Assert.Equal("Full", w.Level);
                    var expected = Whisper.FromSnapshot(snap, me, myTarget, e.Match.SelectedTargets, null, new[] { "bot_herald-dimeji" });
                    Assert.Equal(expected.Rows.Select(r => r.MyFinger), rows.Select(r => r.MyFinger));
                    foreach (var (want, got) in expected.Rows.Zip(rows))
                    {
                        Assert.Equal(want.MyHitChance, got.HitChance, 6);
                        Assert.Equal(want.HandChance, got.HandsOverChance, 6);
                        Assert.Equal(want.Versus[0].NeededIsLegal, got.NeededIsLegal);
                        Assert.Equal(want.Versus[0].NeededFinger is >= 0 and <= 5 ? want.Versus[0].NeededFinger : (int?)null, got.NeededOpponentFinger);
                        Assert.Equal(want.HandsOpponent ? "bot_herald-dimeji" : null, got.HandsOverTo);
                    }

                    var opponent = Assert.Single(w.Opponents);
                    Assert.Equal(snap.PlayerFingers["bot_herald-dimeji"].LegalValues, opponent.LegalFingers);
                    fullPanels++;
                }
                else if (e.Match.Phase == "TargetSelection" && e.Mine?.Whisper is { } tw)
                {
                    Assert.Null(tw.Rows); // the target phase shows the opponent only
                }
            });
            Assert.Equal("Completed", done.Match.Phase);
            var story = done.Match.Result!.Story!;
            if (first is null && !story.Won)
            {
                Assert.Equal("open", (await StoryPlay.View(c)).Levels[0].Status);
            }

            if (story.Won)
            {
                first = story;
                var opponentScore = done.Match.Result.FinalScores["bot_herald-dimeji"];
                Assert.Equal(StoryRules.Stars(2, opponentScore), story.Stars);
                Assert.Contains(done.Match.Result.Rewards[me].Lines, l => l.Label == "Story first clear" && l.Currency == "GameCoins" && l.Amount == 60);
            }
        }

        Assert.NotNull(first);
        Assert.True(fullPanels > 0);
        Assert.True(first!.FirstClear);
        Assert.Equal(0, first.PreviousStars);
        Assert.InRange(first.Stars, 1, 3);
        Assert.Equal((60L, 100L), (first.Rewards.GameCoins, first.Rewards.RoundPoints));
        Assert.Empty(first.Rewards.Unlocks);
        Assert.Equal("L02", first.NextLevelId);
        Assert.Null(first.ChapterCompleted);
        Assert.Equal(1, _factory.LedgerCount($"story:{me}:L01:first"));
        Assert.Equal(1, _factory.LedgerCount($"story:{me}:L01:first:rp"));

        var view = await StoryPlay.View(c);
        Assert.Equal("cleared", view.Levels[0].Status);
        Assert.Equal("open", view.Levels[1].Status);
        Assert.Equal("locked", view.Levels[2].Status);
        Assert.Equal(first.Stars, view.Levels[0].Stars);
        Assert.Equal(first.Stars, view.TotalStars);
        Assert.Matches("^2–[01]$", view.Levels[0].BestScore!);
        Assert.Equal("L02", view.NextLevelId);

        // Replays pay the normal computer-match rewards only.
        var replay = await StoryPlay.Start(c, "L01");
        var replayDone = await StoryPlay.PlaySmart(c, replay.Match.MatchId, me);
        var again = replayDone.Match.Result!.Story!;
        Assert.False(again.FirstClear);
        Assert.Equal(0, again.Rewards.GameCoins);
        Assert.Equal(0, again.Rewards.RoundPoints);
        Assert.DoesNotContain(replayDone.Match.Result.Rewards[me].Lines, l => l.Label == "Story first clear");
        Assert.Equal(1, _factory.LedgerCount($"story:{me}:L01:first"));
        Assert.Equal(first.Stars, again.PreviousStars);

        // The admin sees the attempts.
        var admin = await _factory.AdminAsync();
        var mine = await admin.GetFromJsonAsync<AdminStoryPlayerView>($"/api/v1/admin/story/players/{me}", StoryPlay.Json);
        Assert.Equal(matchesPlayed + 2, mine!.Levels[0].Attempts);
        Assert.True(mine.Levels[0].Losses >= 1); // at least the walk-away
        Assert.True(mine.Levels[0].Wins >= 1);
        Assert.True(mine.FingerObservations > 0); // the minds' history of this player is stored
    }

    [Fact]
    public async Task A_god_bows_once_and_joins_the_inventory_with_its_powers()
    {
        var (c, me) = await _factory.PlayerAsync("Emeka");
        await StoryPlay.ChooseClan(c, "clan-harmattan");
        _factory.ClearUpTo(me, 2);
        var result = _factory.Record(me, "L03", true, 3, 1);
        Assert.True(result.FirstClear);
        Assert.Equal(new[] { "god-kpata" }, result.Rewards.Unlocks);
        Assert.Equal(120, result.Rewards.GameCoins);
        Assert.Equal(2, result.Stars); // 3–1: the opponent on at most half the score
        Assert.Equal("ch1", result.ChapterCompleted);
        Assert.Equal("L04", result.NextLevelId);

        // In the inventory (owned in the shop listing), equippable, and it brings its powers to casual rooms.
        var shop = await c.GetFromJsonAsync<JsonElement>("/api/v1/shop/catalog");
        var god = shop.EnumerateArray().Single(i => i.GetProperty("id").GetString() == "god-kpata");
        Assert.True(god.GetProperty("owned").GetBoolean());
        (await c.PostAsJsonAsync("/api/v1/shop/equip", new { itemId = "god-kpata" })).EnsureSuccessStatusCode();
        var view = await StoryPlay.View(c);
        Assert.True(view.Characters.Single(ch => ch.Id == "god-kpata").UnlockedForPlayer);
        Assert.True(view.Levels[2].Opponent!.UnlockedForPlayer);
        Assert.True(view.Chapters[0].Completed);
        Assert.True(view.Chapters[1].Unlocked);

        var casual = await c.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 1, auction = false });
        casual.EnsureSuccessStatusCode();
        var env = (await casual.Content.ReadFromJsonAsync<MatchEnvelope>(StoryPlay.Json))!;
        Assert.Contains(env.Match.Players.Single(p => p.PlayerId == me).Powers!, p => p.Kind == "Shapeshift");
        await c.PostAsync($"/api/v1/matches/{env.Match.MatchId}/leave", null);

        // Beating the god again grants nothing new and never twice.
        var again = _factory.Record(me, "L03", true, 3, 0);
        Assert.False(again.FirstClear);
        Assert.Empty(again.Rewards.Unlocks);
        Assert.Equal(3, again.Stars);
        Assert.Equal(2, again.PreviousStars);
        var count = _factory.Services.GetRequiredService<Db>().Read(ctx => ctx.Inventory.AsNoTracking().Count(i => i.PlayerId == me && i.ItemId == "god-kpata"));
        Assert.Equal(1, count);
    }

    [Fact]
    public async Task The_finale_is_won_by_escaping_and_saves_the_clan()
    {
        // Pure rules: escaping at all wins; first ★★★, second ★★, later ★; the last one left (or a deserter) loses.
        var order = new[] { "god-a", "me", "god-b", "god-c" };
        Assert.Equal(new StoryOutcome(true, 0, 0, 2), StoryRules.Finale(order, "god-d", "me", false));
        Assert.Equal(2, StoryRules.StarsFor(StoryRules.Finale(order, "god-d", "me", false), 0, finale: true));
        Assert.Equal(3, StoryRules.StarsFor(StoryRules.Finale(new[] { "me", "a", "b", "c" }, "d", "me", false), 0, true));
        Assert.Equal(1, StoryRules.StarsFor(StoryRules.Finale(new[] { "a", "b", "c", "me" }, "d", "me", false), 0, true));
        Assert.False(StoryRules.Finale(new[] { "a", "b", "c", "d" }, "me", "me", false).Won);
        Assert.False(StoryRules.Finale(new[] { "a", "b", "c", "d" }, "me", "me", true).Won);
        Assert.False(StoryRules.Finale(Array.Empty<string>(), "me", "me", false).Won);

        // 1v1 stars per docs/story-mode.md §6 (low scores need a clean sheet for ★★★).
        Assert.Equal(new[] { 3, 2 }, new[] { 0, 1 }.Select(o => StoryRules.Stars(2, o)));
        Assert.Equal(new[] { 3, 2, 1 }, new[] { 0, 1, 2 }.Select(o => StoryRules.Stars(3, o)));
        Assert.Equal(new[] { 3, 3, 2, 1 }, new[] { 0, 1, 2, 3 }.Select(o => StoryRules.Stars(4, o)));

        // The recorder: the finale saves the clan and grants its hand.
        var (c, me) = await _factory.PlayerAsync("Ngozi");
        await StoryPlay.ChooseClan(c, "clan-palmwine");
        _factory.ClearUpTo(me, 15);
        var lose = _factory.Record(me, "L16", false, place: null);
        Assert.False(lose.Won);
        Assert.False(lose.ClanSaved);
        Assert.Equal("open", (await StoryPlay.View(c)).Levels[15].Status);

        var win = _factory.Record(me, "L16", true, place: 2);
        Assert.True(win.Won);
        Assert.True(win.FirstClear);
        Assert.Equal(2, win.Stars);
        Assert.True(win.ClanSaved);
        Assert.True(win.StoryCompleted);
        Assert.Equal("finale", win.ChapterCompleted);
        Assert.Null(win.NextLevelId);
        Assert.Equal(new[] { "hand-gold-palm" }, win.Rewards.Unlocks); // Palm-Wine Clan: the Owambe Gold hand
        var view = await StoryPlay.View(c);
        Assert.True(view.ClanSaved);
        Assert.True(view.Completed);
        Assert.Null(view.NextLevelId);
        Assert.Equal("escaped 2nd", view.Levels[15].BestScore);
        var shop = await c.GetFromJsonAsync<JsonElement>("/api/v1/shop/catalog");
        Assert.True(shop.EnumerateArray().Single(i => i.GetProperty("id").GetString() == "hand-gold-palm").GetProperty("owned").GetBoolean());
        Assert.All(new[] { "god-kpata", "god-irole", "god-sarkin-yatsu", "god-eleri-meta", "god-nna-onuogu" },
            g => Assert.True(view.Characters.Single(ch => ch.Id == g).UnlockedForPlayer));
    }

    [Fact]
    public async Task The_finale_table_seats_four_minds_on_a_board_of_25()
    {
        var (c, me) = await _factory.PlayerAsync("Council");
        await StoryPlay.ChooseClan(c, "clan-bronze");
        _factory.ClearUpTo(me, 15);
        var start = await StoryPlay.Start(c, "L16");
        var m = start.Match;
        Assert.Equal("Group", m.Mode);
        Assert.Equal("Elimination", m.Format);
        Assert.Equal(5, m.Players.Count);
        Assert.Equal(new[] { "bot_god-kpata", "bot_god-irole", "bot_god-sarkin-yatsu", "bot_god-eleri-meta" }, m.Story!.OpponentIds);
        Assert.Equal("None", m.Story.Hints);
        var round = await StoryPlay.WaitFor(c, m.MatchId, "TargetSelection");
        Assert.Equal(25, round.Match.TargetMax);
        Assert.Null(round.Mine!.Whisper);
        var state = _factory.Services.GetRequiredService<MatchOrchestrator>().Find(m.MatchId)!;
        Assert.All(state.Story!.Minds.Values, mind => Assert.Equal("M16", mind.Id));
        Assert.Equal(4, state.Story.Histories.Count);
        // Each god brings its own powers (Kpàtá: Shapeshift).
        Assert.Contains(round.Match.Players.Single(p => p.PlayerId == "bot_god-kpata").Powers!, p => p.Kind == "Shapeshift");
        await c.PostAsync($"/api/v1/matches/{m.MatchId}/leave", null);
        var end = await StoryPlay.WaitFor(c, m.MatchId, "Abandoned", timeoutSeconds: 30);
        Assert.Equal("Abandoned", end.Match.Phase); // nobody left but the gods: the table closes instead of bots playing bots
        Assert.False(end.Match.Result!.Story!.Won); // walking away from the Council loses
    }

    [Fact]
    public async Task Clan_board_counts_star_improvements_and_is_pushed_after_story_matches()
    {
        var (c, me) = await _factory.PlayerAsync("Ebiere");
        await StoryPlay.ChooseClan(c, "clan-kola");
        ClanBoardRow Mine(ClanBoardView b) => b.Rows.Single(r => r.ClanId == "clan-kola");
        var before = Mine((await c.GetFromJsonAsync<ClanBoardView>("/api/v1/story/clans/board?period=weekly", StoryPlay.Json))!).Score;

        _factory.Record(me, "L01", true, 2, 1); // ★★
        _factory.Record(me, "L01", true, 2, 1); // no improvement
        _factory.Record(me, "L01", true, 2, 0); // ★★★: +1
        _factory.Record(me, "L02", false);
        var board = (await c.GetFromJsonAsync<ClanBoardView>("/api/v1/story/clans/board", StoryPlay.Json))!;
        Assert.Equal("weekly", board.Period);
        Assert.Equal(6, board.Rows.Count);
        Assert.Equal(before + 3, Mine(board).Score);
        Assert.True(Mine(board).IsMine);
        Assert.True(Mine(board).Members >= 1);
        Assert.Equal(Enumerable.Range(1, 6), board.Rows.Select(r => r.Rank));
        Assert.True(board.Rows.Zip(board.Rows.Skip(1)).All(p => p.First.Score >= p.Second.Score));
        Assert.Equal(before + 3, Mine((await c.GetFromJsonAsync<ClanBoardView>("/api/v1/story/clans/board?period=all-time", StoryPlay.Json))!).Score);

        // After any story match ends, the clan board's watchers get the weekly board.
        var token = c.DefaultRequestHeaders.Authorization!.Parameter!;
        var connection = new HubConnectionBuilder()
            .WithUrl(new Uri(_factory.Server.BaseAddress, "/hubs/lobby"), o =>
            {
                o.HttpMessageHandlerFactory = _ => _factory.Server.CreateHandler();
                o.AccessTokenProvider = () => Task.FromResult<string?>(token);
            })
            .Build();
        var pushed = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        connection.On<JsonElement>("LobbyEvent", e =>
        {
            if (e.GetProperty("type").GetString() == "ClanBoardUpdated")
            {
                pushed.TrySetResult(e.GetProperty("payload"));
            }
        });
        await connection.StartAsync();
        // The Clan Board panel watches the "clanboard" topic while it is open.
        await connection.InvokeAsync("Watch", "clanboard");
        var match = await StoryPlay.Start(c, "L02");
        await c.PostAsync($"/api/v1/matches/{match.Match.MatchId}/leave", null);
        var payload = await pushed.Task.WaitAsync(TimeSpan.FromSeconds(15));
        Assert.Equal("weekly", payload.GetProperty("period").GetString());
        Assert.Contains(payload.GetProperty("rows").EnumerateArray(), r => r.GetProperty("clanId").GetString() == "clan-kola" && r.GetProperty("score").GetInt64() == before + 3);
        await connection.DisposeAsync();
    }
}

/// <summary>Whisper rules and admin tuning, on their own database (overrides are global).</summary>
public class StoryWhisperAndAdminTests : IClassFixture<StoryFactory>
{
    private readonly StoryFactory _factory;

    public StoryWhisperAndAdminTests(StoryFactory factory)
    {
        _factory = factory;
    }

    private async Task<HttpClient> Override(object body)
    {
        var admin = await _factory.AdminAsync();
        (await admin.PutAsJsonAsync("/api/v1/admin/story/levels/L01", body)).EnsureSuccessStatusCode();
        return admin;
    }

    private static async Task<ActionOutcome> Whisper(HttpClient c, string matchId, bool? on = null, HttpStatusCode expected = HttpStatusCode.OK)
    {
        var res = await c.PostAsJsonAsync($"/api/v1/matches/{matchId}/whisper", new { on });
        Assert.Equal(expected, res.StatusCode);
        return (await res.Content.ReadFromJsonAsync<ActionOutcome>(StoryPlay.Json))!;
    }

    private static async Task PlayRound(HttpClient c, string matchId, string me)
    {
        var e = await StoryPlay.WaitFor(c, matchId, "TargetSelection");
        var m = e.Match;
        var t = m.Snapshot!.Targets.First(x => x.Status == TargetStatus.Reachable).Target;
        await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/target", new { target = t });
        await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/lock", new { });
        e = await StoryPlay.WaitFor(c, matchId, "FingerSelection", m.RoundIndex);
        await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/finger", new { value = e.Match.Snapshot!.PlayerFingers[me].LegalValues[0] });
        await c.PostAsJsonAsync($"/api/v1/rounds/{m.RoundId}/lock", new { });
    }

    [Fact]
    public async Task Whisper_levels_partial_none_and_ranked()
    {
        var (c, me) = await _factory.PlayerAsync("Adaeze");
        await StoryPlay.ChooseClan(c, "clan-indigo");
        try
        {
            // Partial: the opponent's legal and forbidden fingers, no rows; nothing to spend.
            await Override(new { hints = "Partial", scoreTarget = 9 });
            var partial = await StoryPlay.Start(c, "L01");
            Assert.Equal("Partial", partial.Match.Story!.Hints);
            var e = await StoryPlay.WaitFor(c, partial.Match.MatchId, "TargetSelection");
            Assert.Equal("Partial", e.Mine!.Whisper!.Level);
            await PlayRound(c, partial.Match.MatchId, me);
            e = await StoryPlay.WaitFor(c, partial.Match.MatchId, "FingerSelection", 2);
            Assert.Equal("Partial", e.Mine!.Whisper!.Level);
            Assert.Null(e.Mine.Whisper.Rows);
            var opponent = Assert.Single(e.Mine.Whisper.Opponents);
            Assert.Equal(e.Match.Players.Single(p => p.PlayerId == "bot_herald-dimeji").LastFingerValue, opponent.ForbiddenFinger);
            Assert.DoesNotContain(opponent.ForbiddenFinger!.Value, opponent.LegalFingers);
            Assert.Equal(e.Match.SelectedTargets["bot_herald-dimeji"], opponent.Target);
            Assert.Equal("WHISPER_NOT_ALLOWED", (await Whisper(c, partial.Match.MatchId, expected: HttpStatusCode.Conflict)).Code);
            await c.PostAsync($"/api/v1/matches/{partial.Match.MatchId}/leave", null);

            // Whisper ×1: nothing until spent; spending opens the Full panel for this round only, once per round, then none are left.
            await Override(new { hints = "Whisper", whispers = 1 });
            var whisper = await StoryPlay.Start(c, "L01");
            var id = whisper.Match.MatchId;
            Assert.Equal(1, whisper.Match.Story!.WhispersLeft);
            e = await StoryPlay.WaitFor(c, id, "TargetSelection");
            Assert.Null(e.Mine!.Whisper);
            var spent = await Whisper(c, id, true);
            Assert.True(spent.Ok);
            Assert.Equal("Full", spent.Mine!.Whisper!.Level);
            Assert.Null(spent.Mine.Whisper.Rows); // target phase: opponents only
            Assert.Equal(0, (await StoryPlay.Env(c, id)).Match.Story!.WhispersLeft);
            Assert.True((await Whisper(c, id)).Ok); // same round: free
            var t = e.Match.Snapshot!.Targets.First(x => x.Status == TargetStatus.Reachable).Target;
            await c.PostAsJsonAsync($"/api/v1/rounds/{e.Match.RoundId}/target", new { target = t });
            await c.PostAsJsonAsync($"/api/v1/rounds/{e.Match.RoundId}/lock", new { });
            e = await StoryPlay.WaitFor(c, id, "FingerSelection", 1);
            Assert.Equal("Full", e.Mine!.Whisper!.Level);
            Assert.NotEmpty(e.Mine.Whisper.Rows!);
            await c.PostAsJsonAsync($"/api/v1/rounds/{e.Match.RoundId}/finger", new { value = e.Match.Snapshot!.PlayerFingers[me].LegalValues[0] });
            await c.PostAsJsonAsync($"/api/v1/rounds/{e.Match.RoundId}/lock", new { });
            e = await StoryPlay.WaitFor(c, id, "TargetSelection", 2);
            if (e.Match.Phase == "TargetSelection")
            {
                Assert.Null(e.Mine!.Whisper);
                Assert.Equal("NO_WHISPERS_LEFT", (await Whisper(c, id, expected: HttpStatusCode.Conflict)).Code);
                await c.PostAsync($"/api/v1/matches/{id}/leave", null);
            }

            // None: the Oracle is silent.
            await Override(new { hints = "None" });
            var none = await StoryPlay.Start(c, "L01");
            await StoryPlay.WaitFor(c, none.Match.MatchId, "TargetSelection");
            Assert.Equal("WHISPER_NOT_ALLOWED", (await Whisper(c, none.Match.MatchId, expected: HttpStatusCode.Conflict)).Code);
            await c.PostAsync($"/api/v1/matches/{none.Match.MatchId}/leave", null);
        }
        finally
        {
            await Override(new { hints = (string?)null, whispers = (int?)null, scoreTarget = (int?)null });
        }

        // Normal non-ranked matches: opt in to the Full panel.
        var casual = await c.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 5, auction = false });
        var casualId = (await casual.Content.ReadFromJsonAsync<MatchEnvelope>(StoryPlay.Json))!.Match.MatchId;
        var ce = await StoryPlay.WaitFor(c, casualId, "TargetSelection");
        Assert.Null(ce.Mine!.Whisper);
        Assert.Null(ce.Match.Story);
        Assert.Equal("Full", (await Whisper(c, casualId, true)).Mine!.Whisper!.Level);
        var ct = ce.Match.Snapshot!.Targets.First(x => x.Status == TargetStatus.Reachable).Target;
        await c.PostAsJsonAsync($"/api/v1/rounds/{ce.Match.RoundId}/target", new { target = ct });
        await c.PostAsJsonAsync($"/api/v1/rounds/{ce.Match.RoundId}/lock", new { });
        ce = await StoryPlay.WaitFor(c, casualId, "FingerSelection", 1);
        Assert.NotEmpty(ce.Mine!.Whisper!.Rows!);
        Assert.Null((await Whisper(c, casualId, false)).Mine!.Whisper);
        await c.PostAsync($"/api/v1/matches/{casualId}/leave", null);

        // Ranked: never.
        var (r1, _) = await _factory.PlayerAsync("Ranked One");
        var (r2, _) = await _factory.PlayerAsync("Ranked Two");
        await r1.PostAsJsonAsync("/api/v1/matchmaking/queue", new { scoreTarget = 7, ranked = true });
        var q = await (await r2.PostAsJsonAsync("/api/v1/matchmaking/queue", new { scoreTarget = 7, ranked = true })).Content.ReadFromJsonAsync<JsonElement>();
        var rankedId = q.GetProperty("matchId").GetString()!;
        Assert.Equal("WHISPER_NOT_ALLOWED", (await Whisper(r1, rankedId, true, HttpStatusCode.Conflict)).Code);
        await r1.PostAsync($"/api/v1/matches/{rankedId}/leave", null);
    }

    [Fact]
    public async Task Admin_overrides_tune_the_next_match_and_are_admin_only()
    {
        var (c, me) = await _factory.PlayerAsync("Obinna");
        await StoryPlay.ChooseClan(c, "clan-creek");
        // Admin only: a player who tries is refused (and banned, so a throwaway player does the probing).
        var (nosy, nosyId) = await _factory.PlayerAsync("Nosy Obinna");
        var put = await nosy.PutAsJsonAsync("/api/v1/admin/story/levels/L01", new { scoreTarget = 1 });
        Assert.Equal(HttpStatusCode.Forbidden, put.StatusCode);
        Assert.NotEqual(HttpStatusCode.OK, (await nosy.PostAsJsonAsync($"/api/v1/admin/story/players/{nosyId}/reset", new { reason = "x" })).StatusCode);

        var admin = await _factory.AdminAsync();
        try
        {
            var res = await admin.PutAsJsonAsync("/api/v1/admin/story/levels/L01",
                new { mind = "M7", scoreTarget = 3, targetSeconds = 12, fingerSeconds = 8, powers = new[] { new { kind = "IronPalm", uses = 1 } } });
            res.EnsureSuccessStatusCode();
            var level = (await res.Content.ReadFromJsonAsync<AdminStoryLevelView>(StoryPlay.Json))!;
            Assert.Equal("M1", level.Defaults.Mind);
            Assert.Equal("M7", level.Overrides.Mind);
            Assert.Equal(("M7", 3, 12, 8), (level.Effective.Mind, level.Effective.ScoreTarget, level.Effective.TargetSeconds, level.Effective.FingerSeconds));
            Assert.Equal("INVALID_MIND", await TestAuth.CodeOf(await admin.PutAsJsonAsync("/api/v1/admin/story/levels/L01", new { mind = "M99" })));
            Assert.Equal("INVALID_HINTS", await TestAuth.CodeOf(await admin.PutAsJsonAsync("/api/v1/admin/story/levels/L01", new { hints = "Loud" })));

            var view = await StoryPlay.View(c);
            Assert.Equal(("M7", 3), (view.Levels[0].Mind, view.Levels[0].ScoreTarget));
            var match = await StoryPlay.Start(c, "L01");
            Assert.Equal(3, match.Match.ScoreTarget);
            var state = _factory.Services.GetRequiredService<MatchOrchestrator>().Find(match.Match.MatchId)!;
            Assert.Equal("M7", state.Story!.Minds["bot_herald-dimeji"].Id);
            // The admin's 12 s / 8 s are shorter than the Normal pace's clocks (20 s / 12 s): the longer one wins, nobody is rushed.
            Assert.Equal((20, 12), (state.Ruleset.TargetSelectionSeconds, state.Ruleset.FingerSelectionSeconds));
            Assert.Contains(match.Match.Players.Single(p => p.PlayerId == "bot_herald-dimeji").Powers!, p => p.Kind == "IronPalm" && p.UsesLeft == 1);
            await c.PostAsync($"/api/v1/matches/{match.Match.MatchId}/leave", null);
            await StoryPlay.WaitFor(c, match.Match.MatchId, "Abandoned");

            // Disabling a level locks it.
            (await admin.PutAsJsonAsync("/api/v1/admin/story/levels/L01", new { enabled = false })).EnsureSuccessStatusCode();
            Assert.Equal("LEVEL_LOCKED", await TestAuth.CodeOf(await c.PostAsync("/api/v1/story/levels/L01/start", null)));

            var levels = (await admin.GetFromJsonAsync<List<AdminStoryLevelView>>("/api/v1/admin/story/levels", StoryPlay.Json))!;
            var l1 = levels.Single(l => l.Id == "L01");
            Assert.Equal(16, levels.Count);
            Assert.True(l1.Stats.Attempts >= 1);
            Assert.True(l1.Stats.Losses >= 1);
            Assert.NotNull(l1.OverriddenBy);
            var audit = await admin.GetFromJsonAsync<JsonElement>("/api/v1/admin/audit?take=50");
            Assert.Contains(audit.EnumerateArray(), a => a.GetProperty("action").GetString() == "story.level.update" && a.GetProperty("target").GetString() == "L01");
        }
        finally
        {
            // null clears each override; an empty override row is removed.
            var cleared = await admin.PutAsJsonAsync("/api/v1/admin/story/levels/L01",
                new { mind = (string?)null, scoreTarget = (int?)null, targetSeconds = (int?)null, fingerSeconds = (int?)null, powers = (object?)null, enabled = (bool?)null });
            cleared.EnsureSuccessStatusCode();
            var level = (await cleared.Content.ReadFromJsonAsync<AdminStoryLevelView>(StoryPlay.Json))!;
            Assert.Null(level.Overrides.Mind);
            Assert.Equal(("M1", 2), (level.Effective.Mind, level.Effective.ScoreTarget));
        }

        // Admin view and reset of a player's progress (audited; rewards are never paid twice).
        _factory.Record(me, "L01", true, 2, 0);
        var progress = await admin.GetFromJsonAsync<AdminStoryPlayerView>($"/api/v1/admin/story/players/{me}", StoryPlay.Json);
        Assert.Equal("cleared", progress!.Levels[0].Status);
        Assert.Equal("clan-creek", progress.ClanId);
        Assert.Equal("REASON_REQUIRED", await TestAuth.CodeOf(await admin.PostAsJsonAsync($"/api/v1/admin/story/players/{me}/reset", new { })));
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsJsonAsync($"/api/v1/admin/story/players/{me}/reset", new { reason = "support ticket 42" })).StatusCode);
        var after = await StoryPlay.View(c);
        Assert.Null(after.Clan);
        Assert.Equal("open", after.Levels[0].Status);
        await StoryPlay.ChooseClan(c, "clan-creek");
        var replay = _factory.Record(me, "L01", true, 2, 0);
        Assert.True(replay.FirstClear);
        Assert.Equal(0, replay.Rewards.GameCoins); // already paid once
        Assert.Equal(1, _factory.LedgerCount($"story:{me}:L01:first"));
    }
}

/// <summary>Story progress is PostgreSQL data: it survives an API restart.</summary>
public class StoryPersistenceTests
{
    [Fact]
    public async Task Story_progress_survives_a_restart()
    {
        var first = new StoryFactory { KeepData = true };
        string email;
        string me;
        try
        {
            var username = TestAuth.UniqueUsername("st");
            email = $"{username}@test.local";
            var (c, session) = await first.RegisterAsync("Survivor", username, email);
            me = session.GetProperty("player").GetProperty("id").GetString()!;
            await StoryPlay.ChooseClan(c, "clan-bronze");
            await c.PostAsync("/api/v1/story/prologue-seen", null);
            first.ClearUpTo(me, 3);
            var history = new OpponentHistory();
            history.RecordFinger(2, null);
            history.RecordFinger(4, 2);
            first.Services.GetRequiredService<StoryService>().Record(new StoryRecordInput(me, "L04", null, new StoryOutcome(false, 1, 3, null), history));
            var admin = await first.AdminAsync();
            (await admin.PutAsJsonAsync("/api/v1/admin/story/levels/L04", new { scoreTarget = 2 })).EnsureSuccessStatusCode();
        }
        finally
        {
            await first.DisposeAsync();
        }

        var second = new StoryRestartFactory(first.DatabaseName, first.RedisPrefix);
        try
        {
            var session = await second.LoginAsync(email, AppFactory.Password);
            var c = second.CreateClient();
            c.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", session.GetProperty("accessToken").GetString());
            var view = await StoryPlay.View(c);
            Assert.Equal("clan-bronze", view.Clan!.Id);
            Assert.True(view.PrologueSeen);
            Assert.False(view.CanChangeClan);
            Assert.Equal(new[] { "cleared", "cleared", "cleared", "open", "locked" }, view.Levels.Take(5).Select(l => l.Status));
            Assert.Equal(2, view.Levels[3].ScoreTarget); // the admin override too
            Assert.True(view.Characters.Single(ch => ch.Id == "god-kpata").UnlockedForPlayer);
            var stored = second.Services.GetRequiredService<Db>().Read(ctx => ctx.StoryPlayers.AsNoTracking().Single(p => p.PlayerId == me));
            Assert.Equal(2, stored.FingerHistory!.Observations);
            Assert.Equal(1, stored.FingerHistory.Transitions[2][4]);
            var admin = await second.AdminAsync();
            var progress = await admin.GetFromJsonAsync<AdminStoryPlayerView>($"/api/v1/admin/story/players/{me}", StoryPlay.Json);
            Assert.Equal(1, progress!.Levels[3].Losses);
        }
        finally
        {
            await second.DisposeAsync();
        }
    }
}

/// <summary>The embedded content: the script parses, every level has a mind and art, and the art data matches the frontend manifest.</summary>
public class StoryContentTests
{
    private static string? FindManifest()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            var path = Path.Combine(dir.FullName, "frontend", "public", "assets", "story", "manifest.json");
            if (File.Exists(path))
            {
                return path;
            }
        }

        return null;
    }

    [Fact]
    public void Script_and_art_are_complete()
    {
        var levels = StoryContentService.Levels;
        Assert.Equal(16, levels.Count);
        Assert.All(levels, l => Assert.NotNull(MindProfiles.Get(l.Mind)));
        Assert.Equal(Enumerable.Range(1, 16).Select(n => $"M{n}"), levels.Select(l => l.Mind));
        Assert.All(levels.Where(l => !l.IsFinale), l => Assert.NotNull(StoryContentService.Character(l.Opponent)));
        Assert.All(levels, l => Assert.True(StoryContentService.Art.Nodes.ContainsKey(StoryContentService.NumberOf(l).ToString())));
        Assert.All(StoryContentService.Characters, c => Assert.True(StoryContentService.Art.Characters.ContainsKey(c.Id), c.Id));
        Assert.All(StoryContentService.Script.Clans, c => Assert.True(StoryContentService.Art.Clans.ContainsKey(c.Id), c.Id));
        Assert.All(StoryContentService.Script.Chapters, c => Assert.True(StoryContentService.Art.Regions.ContainsKey(c.Region), c.Region));
        Assert.All(levels.SelectMany(l => l.Powers), p => Assert.True(Enum.TryParse<PowerKind>(p.Kind, out _), p.Kind));
        Assert.Equal(new long[] { 60, 60, 120, 80, 80, 160, 100, 100, 200, 120, 120, 240, 140, 140, 280, 160 }, levels.Select(StoryContentService.FirstClearCoins));
        var items = StoryContentService.CatalogItems();
        Assert.All(items, i => Assert.True(i.StoryOnly));
        Assert.Contains(items, i => i.Id == "god-sarkin-yatsu" && i.Powers.Count == 2);
    }

    [Fact]
    public void Art_data_matches_the_frontend_manifest()
    {
        if (FindManifest() is not { } path)
        {
            return; // backend-only checkout
        }

        using var doc = JsonDocument.Parse(File.ReadAllText(path));
        var root = doc.RootElement;
        static string Src(JsonElement e) => e.ValueKind == JsonValueKind.Object ? e.GetProperty("src").GetString()! : e.GetString()!;
        var art = StoryContentService.Art;
        foreach (var node in root.GetProperty("map").GetProperty("nodes").EnumerateArray())
        {
            var mine = art.Nodes[node.GetProperty("level").GetInt32().ToString()];
            Assert.Equal((node.GetProperty("x").GetDouble(), node.GetProperty("y").GetDouble()), (mine.X, mine.Y));
        }

        foreach (var c in root.GetProperty("characters").EnumerateObject())
        {
            Assert.Equal(Src(c.Value.GetProperty("portrait")), art.Characters[c.Name].Portrait);
            Assert.Equal(Src(c.Value.GetProperty("avatar")), art.Characters[c.Name].Avatar);
        }

        foreach (var c in root.GetProperty("clans").EnumerateObject())
        {
            Assert.Equal((Src(c.Value.GetProperty("banner")), Src(c.Value.GetProperty("emblem"))), (art.Clans[c.Name].Banner, art.Clans[c.Name].Emblem));
        }

        foreach (var r in root.GetProperty("regions").EnumerateObject())
        {
            Assert.Equal(Src(r.Value.GetProperty("background")), art.Regions[r.Name].Background);
        }
    }
}
