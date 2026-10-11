using System.Text.RegularExpressions;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Rules;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Game;

/// <summary>One drop of an offline match: what each side called and laid. A miss is followed by another drop (numbers kept).</summary>
public sealed record OfflineDrop(int Target, int Fingers, int BotTarget, int BotFingers);

/// <summary>A 1v1 match against the computer played on the phone without a connection (mobile app), sent when it is back online.</summary>
public sealed record OfflineMatch(string? ClientMatchId, int ScoreTarget, string? Difficulty, DateTimeOffset StartedAt, DateTimeOffset EndedAt, IReadOnlyList<OfflineDrop>? Drops);

public sealed record OfflineSyncRequest(IReadOnlyList<OfflineMatch>? Matches);

public sealed record OfflineMatchResult(string ClientMatchId, string Status, string? Reason, bool Won, IReadOnlyList<RewardLine> Rewards);

/// <summary>A synced offline match (one row per player and client match id, so a resend is never counted twice).</summary>
public sealed class OfflineMatchRow
{
    public required string PlayerId { get; init; }
    public required string ClientMatchId { get; init; }
    public int ScoreTarget { get; init; }
    public string Difficulty { get; init; } = "";
    public bool Won { get; init; }
    public int PlayerScore { get; init; }
    public int BotScore { get; init; }
    public int Drops { get; init; }
    public DateTimeOffset StartedAt { get; init; }
    public DateTimeOffset EndedAt { get; init; }
    public DateTimeOffset SyncedAt { get; init; }
}

/// <summary>
/// Offline matches against the computer, synced later. The phone can't be trusted, so every match is replayed through the same
/// <see cref="RulesEngine"/> as an online one (legal hands, no-repeat, unique and reachable numbers, the score and the winner must all
/// follow from the drops), must look like it was really played (time per drop, not in the future, not too old), and pays the same
/// rewards as an online computer match, inside the same daily computer caps (reward_cpu_*). Stats (wins, losses, streak) update too.
/// </summary>
public sealed partial class OfflineMatchService
{
    public const int MaxMatchesPerSync = 50;
    public const int MaxDrops = 400;
    private static readonly int[] ScoreTargets = [3, 5, 7];
    private static readonly string[] Difficulties = ["chill", "sharp", "oga"];
    private static readonly TimeSpan MaxAge = TimeSpan.FromDays(30);
    private static readonly TimeSpan MinTimePerDrop = TimeSpan.FromSeconds(1.5);
    private const string Self = "self";
    private const string Bot = "bot";

    private readonly Db _db;
    private readonly PlayerRepository _players;
    private readonly EconomyService _economy;
    private readonly RewardOptions _rewards;
    private readonly ISystemClock _clock;
    private readonly ILogger<OfflineMatchService> _log;

    public OfflineMatchService(Db db, PlayerRepository players, EconomyService economy, IOptions<RewardOptions> rewards, ISystemClock clock, ILogger<OfflineMatchService> log)
    {
        _db = db;
        _players = players;
        _economy = economy;
        _rewards = rewards.Value;
        _clock = clock;
        _log = log;
    }

    [GeneratedRegex("^[A-Za-z0-9_-]{8,64}$")]
    private static partial Regex ClientIdPattern();

    public IReadOnlyList<OfflineMatchResult> Sync(Player player, OfflineSyncRequest req)
    {
        if (player.IsBot)
        {
            throw new ApiException("FORBIDDEN", "Bots don't sync.", 403);
        }

        var matches = req.Matches ?? [];
        if (matches.Count > MaxMatchesPerSync)
        {
            throw new ApiException("TOO_MANY_MATCHES", $"Send at most {MaxMatchesPerSync} matches at a time.");
        }

        // Oldest first, so the win streak builds in the order the matches were played.
        return matches.OrderBy(m => m.EndedAt).Select(m => SyncOne(player, m)).ToList();
    }

    private OfflineMatchResult SyncOne(Player player, OfflineMatch m)
    {
        var id = m.ClientMatchId ?? "";
        if (!ClientIdPattern().IsMatch(id))
        {
            return Rejected(id, "Bad match id.");
        }

        var exists = _db.Read(ctx => ctx.OfflineMatches.AsNoTracking().Any(x => x.PlayerId == player.Id && x.ClientMatchId == id));
        if (exists)
        {
            return new OfflineMatchResult(id, "duplicate", null, false, []);
        }

        if (Replay(m) is not { } score)
        {
            return Rejected(id, "That match doesn't follow the rules.");
        }

        var now = _clock.UtcNow;
        var drops = m.Drops!.Count;
        if (m.EndedAt > now.AddMinutes(5) || m.StartedAt < now - MaxAge || m.EndedAt < m.StartedAt || m.EndedAt - m.StartedAt < MinTimePerDrop * drops)
        {
            return Rejected(id, "That match's times don't add up.");
        }

        var won = score.Winners.Contains(Self);
        var rewards = new List<RewardLine>();
        try
        {
            _db.Tx(ctx =>
            {
                ctx.OfflineMatches.Add(new OfflineMatchRow
                {
                    PlayerId = player.Id,
                    ClientMatchId = id,
                    ScoreTarget = m.ScoreTarget,
                    Difficulty = m.Difficulty!.ToLowerInvariant(),
                    Won = won,
                    PlayerScore = score.Scores[Self],
                    BotScore = score.Scores[Bot],
                    Drops = drops,
                    StartedAt = m.StartedAt,
                    EndedAt = m.EndedAt,
                    SyncedAt = now,
                });
                ctx.SaveChanges();

                _players.Update(player, r =>
                {
                    r.MatchesPlayed++;
                    if (won)
                    {
                        r.Wins++;
                        r.WinStreak++;
                        r.BestWinStreak = Math.Max(r.BestWinStreak, r.WinStreak);
                    }
                    else
                    {
                        r.Losses++;
                        r.WinStreak = 0;
                    }
                });

                var key = $"offline:{player.Id}:{id}";
                Pay(player.Id, rewards, "Match entry", Currency.RoundPoints, _rewards.MatchEntryRoundPoints, "match_entry", $"{key}:entry:rp", id);
                Pay(player.Id, rewards, "Match entry", Currency.GameCoins, _rewards.MatchEntryGameCoins, "match_entry", $"{key}:entry:gc", id);
                var hits = score.Scores[Self];
                Pay(player.Id, rewards, $"{hits} round hit{(hits == 1 ? "" : "s")}", Currency.RoundPoints, (long)_rewards.RoundHitRoundPoints * hits, "round_hit", $"{key}:hits:rp", id);
                Pay(player.Id, rewards, $"{hits} round hit{(hits == 1 ? "" : "s")}", Currency.GameCoins, (long)_rewards.RoundHitGameCoins * hits, "round_hit", $"{key}:hits:gc", id);
                if (won)
                {
                    Pay(player.Id, rewards, "Match win", Currency.RoundPoints, _rewards.MatchWinRoundPoints, "match_win", $"{key}:win:rp", id);
                    Pay(player.Id, rewards, "Match win", Currency.GameCoins, _rewards.MatchWinGameCoins, "match_win", $"{key}:win:gc", id);
                    if (player.WinStreak > 0 && player.WinStreak % _rewards.StreakLength == 0)
                    {
                        Pay(player.Id, rewards, $"{player.WinStreak}-win streak", Currency.RoundPoints, _rewards.StreakBonusRoundPoints, "streak", $"{key}:streak:rp", id);
                    }
                }
            });
        }
        catch (Exception ex) when (Db.IsUniqueViolation(ex, "pk_offline_matches"))
        {
            // The same match arrived twice at once: the other request counted it.
            return new OfflineMatchResult(id, "duplicate", null, false, []);
        }

        _log.LogInformation("Offline match {MatchId} synced for {PlayerId}: {Result}", id, player.Id, won ? "won" : "lost");
        return new OfflineMatchResult(id, "synced", null, won, rewards);
    }

    /// <summary>Replays the drops through the rules; null when any drop is illegal or the drops don't end exactly when the match does.</summary>
    internal static MatchScoreState? Replay(OfflineMatch m)
    {
        if (!ScoreTargets.Contains(m.ScoreTarget) || m.Difficulty is null || !Difficulties.Contains(m.Difficulty.ToLowerInvariant())
            || m.Drops is not { Count: > 0 and <= MaxDrops } drops)
        {
            return null;
        }

        var ruleset = Rulesets.OneVsOne(m.ScoreTarget);
        var score = MatchScoreState.Start(ruleset, [Self, Bot]);
        int? selfLast = null, botLast = null;
        try
        {
            for (var i = 0; i < drops.Count; i++)
            {
                if (score.IsComplete)
                {
                    return null;
                }

                var d = drops[i];
                var round = RulesEngine.ResolveRound(new RoundInput(ruleset, i + 1,
                [
                    new PlayerRoundInput(Self, d.Target, d.Fingers, selfLast),
                    new PlayerRoundInput(Bot, d.BotTarget, d.BotFingers, botLast, IsBot: true),
                ]));
                score = RulesEngine.ResolveMatchScore(score, round);
                selfLast = d.Fingers;
                botLast = d.BotFingers;
            }
        }
        catch (RulesViolationException)
        {
            return null;
        }

        return score.IsComplete ? score : null;
    }

    /// <summary>Same as an online computer match: reward_cpu_* ledger codes, inside the daily computer caps.</summary>
    private void Pay(string playerId, List<RewardLine> lines, string label, Currency currency, long amount, string reason, string idempotencyKey, string matchId)
    {
        if (currency == Currency.GameCoins)
        {
            amount = _economy.FaucetCoins(playerId, LagosFaucet.ComputerMatch, amount);
        }

        var cap = currency == Currency.GameCoins ? _rewards.ComputerDailyGameCoins : _rewards.ComputerDailyRoundPoints;
        if (cap > 0)
        {
            var dayStart = new DateTimeOffset(_clock.UtcNow.UtcDateTime.Date, TimeSpan.Zero);
            amount = Math.Min(amount, cap - _economy.CreditedSince(playerId, currency, "reward_cpu_", dayStart));
        }

        if (amount <= 0)
        {
            return;
        }

        _economy.Post(playerId, currency, amount, $"reward_cpu_{reason}", "offline_match", matchId, idempotencyKey);
        lines.Add(new RewardLine(label, currency.ToString(), amount));
    }

    private static OfflineMatchResult Rejected(string id, string reason) => new(id, "rejected", reason, false, []);
}
