using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Content;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Rules.Bots;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

public sealed class BotLeagueFactory : AppFactory
{
}

/// <summary>Bots play each other between real matches (Game/BotLeague.cs), and the bot a player gets is a random one.</summary>
public class BotLeagueTests : IClassFixture<BotLeagueFactory>
{
    private readonly BotLeagueFactory _factory;

    public BotLeagueTests(BotLeagueFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Bot_games_pay_round_points_and_move_the_bots_on_the_leaderboard()
    {
        var league = _factory.Services.GetRequiredService<BotLeague>();
        var store = _factory.Services.GetRequiredService<InMemoryStore>();
        var played = new Dictionary<string, int>();
        BotGameResult? last = null;
        for (var i = 0; i < 12; i++)
        {
            last = league.PlayOne(new Random(1000 + i));
            Assert.NotNull(last);
            Assert.InRange(last!.Players.Count, 2, 4);
            Assert.Equal(3, last.RoundsWon[last.WinnerId]);
            foreach (var id in last.Players)
            {
                played[id] = played.GetValueOrDefault(id) + 1;
            }
        }

        // Different bots get to play, not the same few.
        Assert.True(played.Count >= 4, $"only {played.Count} bots played");
        var winner = store.Players[last!.WinnerId];
        Assert.True(winner.Wins >= 1 && winner.MatchesPlayed >= winner.Wins);

        var (client, _) = await _factory.PlayerAsync("Board Watcher");
        var board = await client.GetFromJsonAsync<JsonElement>("/api/v1/leaderboards?scope=weekly&take=200");
        var ids = board.GetProperty("rows").EnumerateArray().Select(r => r.GetProperty("playerId").GetString()).ToHashSet();
        Assert.Contains(last.WinnerId, ids);
    }

    [Fact]
    public void The_bot_a_player_gets_is_any_bot_at_random_not_always_the_first()
    {
        var content = _factory.Services.GetRequiredService<ContentService>();
        var all = content.AllBots();
        var seen = Enumerable.Range(0, 200).Select(_ => content.BotFor(BotDifficulty.Sharp, 0)).DistinctBy(b => b.Id).ToList();
        Assert.True(all.Count < 2 || seen.Count > 1, "the same bot every time");
        // Every bot plays people, whatever level it is set to (dealing only the asked level sent the one Sharp bot to every game).
        Assert.True(all.Select(b => b.BotDifficulty).Distinct().Count() < 2 || seen.Select(b => b.BotDifficulty).Distinct().Count() > 1, "only bots of one level were dealt");

        // Never a bot that is already at the table.
        var first = content.BotFor(BotDifficulty.Sharp, 0);
        for (var i = 0; i < 20; i++)
        {
            Assert.NotEqual(first.CharacterId, content.BotFor(BotDifficulty.Sharp, 1, new HashSet<string> { first.CharacterId! }).CharacterId);
        }
    }
}
