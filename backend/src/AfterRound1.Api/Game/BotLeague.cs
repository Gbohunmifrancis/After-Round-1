using AfterRound1.Api.Content;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Rules.Bots;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Game;

public sealed class BotLeagueOptions
{
    public const string Section = "BotLeague";
    /// <summary>Off: bots stopped earning Round Points and keep the totals they had (BotLeague__Enabled=true brings the bot games back).</summary>
    public bool Enabled { get; set; }
    /// <summary>About how often a bot game is played (each wait is jittered ±50%).</summary>
    public double IntervalMinutes { get; set; } = 20;
    /// <summary>Round wins a bot needs to take the game.</summary>
    public int FirstTo { get; set; } = 3;
}

public sealed record BotGameResult(string GameId, IReadOnlyList<string> Players, string WinnerId, IReadOnlyDictionary<string, int> RoundsWon);

/// <summary>
/// Bots play each other between real matches, so the whole house moves on the leaderboard instead of a few bots players happen to
/// meet: 2–4 random bots play a first-to-N game, each round going to one of them (weighted by difficulty, with plenty of luck: Oga
/// bots win more often, never always). They earn what a real match pays (Round Points per round won, the win prize scaled by the
/// opponents, bots counting half) through the same ledger, and their wins, losses and streaks move. Round Points only: no coins.
/// </summary>
public sealed class BotLeague
{
    private static readonly IReadOnlyDictionary<BotDifficulty, double> Skill = new Dictionary<BotDifficulty, double>
    {
        [BotDifficulty.Chill] = 1.0,
        [BotDifficulty.Sharp] = 1.5,
        [BotDifficulty.Oga] = 2.2,
    };

    private readonly ContentService _content;
    private readonly PlayerService _players;
    private readonly EconomyService _economy;
    private readonly RewardOptions _rewards;
    private readonly BotLeagueOptions _options;

    public BotLeague(ContentService content, PlayerService players, EconomyService economy, IOptions<RewardOptions> rewards, IOptions<BotLeagueOptions> options)
    {
        _content = content;
        _players = players;
        _economy = economy;
        _rewards = rewards.Value;
        _options = options.Value;
    }

    /// <summary>Plays one game between random bots. Null when there are fewer than two bots.</summary>
    public BotGameResult? PlayOne(Random? random = null)
    {
        var rng = random ?? Random.Shared;
        var bots = _content.AllBots().Where(b => b.IsBot).ToList();
        if (bots.Count < 2)
        {
            return null;
        }

        var size = Math.Min(bots.Count, rng.Next(2, 5));
        var table = bots.OrderBy(_ => rng.Next()).Take(size).ToList();
        var gameId = Ids.New("botgame");
        var won = table.ToDictionary(b => b.Id, _ => 0);
        var firstTo = Math.Max(1, _options.FirstTo);
        var round = 0;
        Player? winner = null;
        while (winner is null && round < 50)
        {
            round++;
            var hitter = Weighted(table, rng);
            won[hitter.Id]++;
            _economy.Post(hitter.Id, Currency.RoundPoints, _rewards.RoundHitRoundPoints, "reward_bot_round_hit", "botgame", gameId, $"{gameId}:{round}:hit:rp:{hitter.Id}");
            if (won[hitter.Id] >= firstTo)
            {
                winner = hitter;
            }
        }

        winner ??= table.OrderByDescending(b => won[b.Id]).First();
        // Every opponent is a bot, worth half (the same room weight a real match uses), with at least one opponent's worth.
        var weight = Math.Max(1.0, 0.5 * (table.Count - 1));
        _economy.Post(winner.Id, Currency.RoundPoints, (long)Math.Round(_rewards.MatchWinRoundPoints * weight), "reward_bot_match_win", "botgame", gameId, $"{gameId}:win:rp:{winner.Id}");
        foreach (var bot in table)
        {
            var isWinner = bot.Id == winner.Id;
            _players.Update(bot, b =>
            {
                b.MatchesPlayed++;
                if (isWinner)
                {
                    b.Wins++;
                    b.WinStreak++;
                    b.BestWinStreak = Math.Max(b.BestWinStreak, b.WinStreak);
                }
                else
                {
                    b.Losses++;
                    b.WinStreak = 0;
                }
            });
        }

        return new BotGameResult(gameId, table.Select(b => b.Id).ToList(), winner.Id, won);
    }

    private static Player Weighted(IReadOnlyList<Player> table, Random rng)
    {
        var weights = table.Select(b => Skill.GetValueOrDefault(b.BotDifficulty ?? BotDifficulty.Sharp, 1.5)).ToList();
        var roll = rng.NextDouble() * weights.Sum();
        for (var i = 0; i < table.Count; i++)
        {
            roll -= weights[i];
            if (roll <= 0)
            {
                return table[i];
            }
        }

        return table[^1];
    }
}

/// <summary>Plays a bot game every <see cref="BotLeagueOptions.IntervalMinutes"/> or so (BotLeague:Enabled=false turns it off).</summary>
public sealed class BotLeagueWorker : BackgroundService
{
    private readonly BotLeague _league;
    private readonly BotLeagueOptions _options;
    private readonly ILogger<BotLeagueWorker> _log;

    public BotLeagueWorker(BotLeague league, IOptions<BotLeagueOptions> options, ILogger<BotLeagueWorker> log)
    {
        _league = league;
        _options = options.Value;
        _log = log;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!_options.Enabled || _options.IntervalMinutes <= 0)
        {
            return;
        }

        while (!stoppingToken.IsCancellationRequested)
        {
            var wait = TimeSpan.FromMinutes(_options.IntervalMinutes * (0.5 + Random.Shared.NextDouble()));
            try
            {
                await Task.Delay(wait, stoppingToken);
            }
            catch (OperationCanceledException)
            {
                return;
            }

            try
            {
                if (_league.PlayOne() is { } game)
                {
                    _log.LogInformation("Bot game {GameId}: {Count} bots, won by {Winner}", game.GameId, game.Players.Count, game.WinnerId);
                }
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "Bot game failed");
            }
        }
    }
}
