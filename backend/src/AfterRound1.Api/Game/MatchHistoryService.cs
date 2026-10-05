using System.Text.Json;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Persistence;
using AfterRound1.Rules;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Game;

public sealed record MatchHistoryItem(string MatchId, string Mode, string? Format, bool VsComputer, bool Ranked, string Outcome, string Phase, DateTimeOffset EndedAt,
    int? Placement, bool Won, bool Abandoned, long RoundPoints, long GameCoins, IReadOnlyList<MatchHistoryOpponent> Players);

public sealed record MatchHistoryOpponent(string PlayerId, string DisplayName, bool IsBot, int? Placement, bool Won);

/// <summary>
/// Durable match history: when a match completes or is abandoned its result (winners, standings, scores, rewards, duels, per-round hashes)
/// is written to <c>match_records</c> with one <c>match_participants</c> row per seat. Live match state itself stays in memory.
/// </summary>
public sealed class MatchHistoryService
{
    private readonly Db _db;
    private readonly ILogger<MatchHistoryService> _log;

    public MatchHistoryService(Db db, ILogger<MatchHistoryService> log)
    {
        _db = db;
        _log = log;
    }

    public void Record(MatchState s, MatchResultView result, IReadOnlyList<RoundResultView> rounds)
    {
        try
        {
            var ended = s.EndedAt ?? DateTimeOffset.UtcNow;
            var record = new MatchRecord
            {
                Id = s.MatchId,
                RoomId = s.RoomId,
                RulesetId = s.Ruleset.RulesetId,
                RulesetVersion = s.Ruleset.Version,
                Mode = s.Ruleset.Mode.ToString(),
                GroupFormat = s.Ruleset.Mode == GameMode.Group ? s.Ruleset.GroupFormat.ToString() : null,
                Ranked = s.Ruleset.Ranked,
                VsComputer = s.VsComputer,
                Phase = s.Phase.ToString(),
                Outcome = result.Outcome,
                AbandonedBy = s.AbandonedBy,
                Seed = s.Seed,
                RoundsPlayed = rounds.Count,
                PlayersJson = Json(s.Players.Select(p => new
                {
                    p.PlayerId,
                    p.DisplayName,
                    p.IsBot,
                    p.HandSkin,
                    p.CharacterId,
                    p.Placement,
                    p.Escaped,
                    p.Abandoned,
                    Difficulty = p.Difficulty?.ToString(),
                })),
                ResultJson = Json(result),
                RoundsJson = Json(rounds),
                DuelsJson = Json(result.Duels ?? (IReadOnlyList<DuelView>)Array.Empty<DuelView>()),
                CreatedAt = s.CreatedAt,
                StartedAt = s.StartedAt,
                EndedAt = ended,
            };

            var participants = s.Players.Select(p =>
            {
                var lines = s.Rewards.GetValueOrDefault(p.PlayerId) ?? new List<RewardLine>();
                return new MatchParticipant
                {
                    MatchId = s.MatchId,
                    PlayerId = p.PlayerId,
                    DisplayName = p.DisplayName,
                    IsBot = p.IsBot,
                    Placement = p.Placement,
                    Won = result.Winners.Contains(p.PlayerId),
                    Abandoned = p.Abandoned,
                    RoundPoints = lines.Where(l => l.Currency == "RoundPoints").Sum(l => l.Amount),
                    GameCoins = lines.Where(l => l.Currency == "GameCoins").Sum(l => l.Amount),
                    EndedAt = ended,
                };
            }).ToList();

            _db.Tx(ctx =>
            {
                if (ctx.Matches.Any(m => m.Id == record.Id))
                {
                    return;
                }

                ctx.Matches.Add(record);
                ctx.MatchParticipants.AddRange(participants);
            });
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "Could not record the result of match {MatchId}", s.MatchId);
        }
    }

    public IReadOnlyList<MatchHistoryItem> ForPlayer(string playerId, int take = 20) => _db.Read(ctx =>
    {
        take = Math.Clamp(take, 1, 100);
        var mine = ctx.MatchParticipants.AsNoTracking().Where(p => p.PlayerId == playerId).OrderByDescending(p => p.EndedAt).Take(take).ToList();
        var ids = mine.Select(p => p.MatchId).ToList();
        var matches = ctx.Matches.AsNoTracking().Where(m => ids.Contains(m.Id))
            .Select(m => new { m.Id, m.Mode, m.GroupFormat, m.VsComputer, m.Ranked, m.Outcome, m.Phase, m.EndedAt }).ToDictionary(m => m.Id);
        var seats = ctx.MatchParticipants.AsNoTracking().Where(p => ids.Contains(p.MatchId)).ToList().ToLookup(p => p.MatchId);
        return mine.Where(p => matches.ContainsKey(p.MatchId)).Select(p =>
        {
            var m = matches[p.MatchId];
            return new MatchHistoryItem(m.Id, m.Mode, m.GroupFormat, m.VsComputer, m.Ranked, m.Outcome, m.Phase, m.EndedAt, p.Placement, p.Won, p.Abandoned, p.RoundPoints, p.GameCoins,
                seats[p.MatchId].OrderBy(x => x.Placement ?? int.MaxValue).Select(x => new MatchHistoryOpponent(x.PlayerId, x.DisplayName, x.IsBot, x.Placement, x.Won)).ToList());
        }).ToList();
    });

    /// <summary>The stored record of a finished match, as JSON-ready data (null if it was never recorded).</summary>
    public object? Find(string matchId) => _db.Read(ctx =>
    {
        var m = ctx.Matches.AsNoTracking().FirstOrDefault(x => x.Id == matchId);
        if (m is null)
        {
            return null;
        }

        return new
        {
            matchId = m.Id,
            m.RoomId,
            m.RulesetId,
            m.RulesetVersion,
            m.Mode,
            m.GroupFormat,
            m.Ranked,
            m.VsComputer,
            m.Phase,
            m.Outcome,
            m.AbandonedBy,
            seed = m.Seed,
            m.RoundsPlayed,
            players = JsonDocument.Parse(m.PlayersJson).RootElement.Clone(),
            result = JsonDocument.Parse(m.ResultJson).RootElement.Clone(),
            rounds = JsonDocument.Parse(m.RoundsJson).RootElement.Clone(),
            duels = JsonDocument.Parse(m.DuelsJson).RootElement.Clone(),
            m.CreatedAt,
            m.StartedAt,
            m.EndedAt,
            source = "history",
        };
    });

    public int Count() => _db.Read(ctx => ctx.Matches.Count());

    private static string Json<T>(T value) => JsonSerializer.Serialize(value, GameDbContext.Json);
}
