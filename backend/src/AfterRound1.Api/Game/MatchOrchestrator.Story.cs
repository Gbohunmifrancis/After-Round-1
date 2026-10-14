using AfterRound1.Api.Contracts;
using AfterRound1.Api.Realtime;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;

namespace AfterRound1.Api.Game;

/// <summary>
/// Story Mode inside a match (docs/story-mode-minds.md §2): story opponents are driven by <see cref="MindBrain"/> (lock delay, target,
/// finger, duel accuracy, learning from every reveal) instead of <see cref="BotBrain"/>; the Oracle's Whisper panel; and the hook that
/// turns a finished story match into story progress. Normal Chill/Sharp/Oga bots never take these paths.
/// </summary>
public sealed partial class MatchOrchestrator
{
    /// <summary>
    /// Called inside the match lock when a story match ends (completed or abandoned), after the normal rewards and stats, before the result
    /// is built: records the level result and returns what goes on <c>MatchResultView.story</c>. Wired to StoryService at startup.
    /// </summary>
    public Func<MatchState, StoryResultView?>? StoryFinished { get; set; }

    private static MindProfile? MindFor(MatchState s, MatchPlayer bot) =>
        bot.IsBot && s.Story is { } story && story.Minds.TryGetValue(bot.PlayerId, out var mind) ? mind : null;

    /// <summary>Target phase: the mind's lock delay (fast minds take the best totals first). Finger phase: a cosmetic delay.</summary>
    private int MindDelayMs(MatchState s, MindProfile mind)
    {
        var ms = s.Phase == MatchPhase.TargetSelection ? MindBrain.LockDelayMs(mind, s.Rng) : MindBrain.FingerDelayMs(mind, s.Rng);
        return (int)Math.Round(ms * Math.Max(0, _story.MindDelayScale));
    }

    private static MindView MindViewFor(MatchState s, RoundState round, string botId, IReadOnlyList<PlayerRoundState> roster, IReadOnlyDictionary<string, int> targets) =>
        new(s.Ruleset, roster, botId, targets, round.Index) { MatchSalt = s.Story!.Salt };

    private static Dictionary<string, OpponentHistory> HistoriesOf(MatchState s, string botId)
    {
        var story = s.Story!;
        if (!story.Histories.TryGetValue(botId, out var histories))
        {
            story.Histories[botId] = histories = new Dictionary<string, OpponentHistory>();
        }

        return histories;
    }

    private static int? MindTarget(MatchState s, RoundState round, MatchPlayer bot, MindProfile mind, IReadOnlyList<PlayerRoundState> roster)
    {
        // Only targets other players have locked are public in the target phase.
        var locked = round.Targets.Where(kv => kv.Key != bot.PlayerId && round.TargetLocked.Contains(kv.Key)).ToDictionary(kv => kv.Key, kv => kv.Value);
        return MindBrain.ChooseTarget(mind, round.Snapshot!, MindViewFor(s, round, bot.PlayerId, roster, locked), HistoriesOf(s, bot.PlayerId), s.Rng);
    }

    /// <summary>After the reveal, before last fingers move on: every mind seat learns from every revealed finger (after any Shapeshift).</summary>
    private void ObserveStoryRound(MatchState s, RoundState round, RoundResult result)
    {
        if (s.Story is null)
        {
            return;
        }

        try
        {
            var roster = s.ActivePlayers.Select(ToRoundState).ToList();
            var revealed = result.Players.ToDictionary(p => p.PlayerId, p => p.FingerValue);
            foreach (var bot in s.ActivePlayers)
            {
                if (MindFor(s, bot) is { } mind)
                {
                    MindBrain.ObserveRound(mind, MindViewFor(s, round, bot.PlayerId, roster, round.Targets), revealed, HistoriesOf(s, bot.PlayerId));
                }
            }
        }
        catch (Exception ex)
        {
            // Learning is a nicety; it must never stall the match.
            _log.LogError(ex, "Story minds could not observe round {Round} of {MatchId}", round.Index, s.MatchId);
        }
    }

    /// <summary>
    /// Set at startup: daily missions for a finished match (Economy/Missions.cs). Given whether its slap duels were for coins, returns what
    /// each player finished just now.
    /// </summary>
    public Func<MatchState, bool, IReadOnlyDictionary<string, IReadOnlyList<AfterRound1.Api.Economy.MissionDone>>>? MissionsFinished { get; set; }

    /// <summary>Records the match's daily-mission progress and puts any mission finished just now on the result.</summary>
    private void FinishMissions(MatchState s)
    {
        if (MissionsFinished is not { } record)
        {
            return;
        }

        try
        {
            foreach (var (playerId, done) in record(s, SlapModeFor(s) == SlapDuelMode.Stakes))
            {
                lock (s.Lock)
                {
                    s.Rewards.TryAdd(playerId, new List<RewardLine>());
                    foreach (var m in done)
                    {
                        s.Rewards[playerId].Add(new RewardLine($"Mission: {m.Title}", "RoundPoints", m.RoundPoints));
                        if (m.AllDone && m.BonusCoins > 0)
                        {
                            s.Rewards[playerId].Add(new RewardLine("All 3 daily missions", "GameCoins", m.BonusCoins));
                        }
                    }
                }
            }
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "Recording the missions of {MatchId} failed", s.MatchId);
        }
    }

    private void FinishStory(MatchState s)
    {
        if (s.Story is not { Finished: false } story || StoryFinished is not { } finish)
        {
            return;
        }

        story.Finished = true;
        try
        {
            story.Result = finish(s);
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "Recording the story result of {MatchId} failed", s.MatchId);
        }
    }

    // ------------------------------------------------------------------ the Oracle's Whisper

    /// <summary>
    /// Story <c>Whisper</c> levels: spend one whisper for this round (the Full panel). Other non-ranked, non-story matches: turn the Full
    /// panel on or off. Refused in ranked matches and on story levels whose hint level is None or Partial.
    /// </summary>
    public Task<ActionOutcome> SetWhisperAsync(string matchId, string playerId, bool? on, string? clientActionId) =>
        WithMatch(matchId, (s, events) =>
        {
            if (s.FindPlayer(playerId) is not { IsBot: false })
            {
                return Reject(s, events, playerId, ValidationResult.Fail(RuleErrorCodes.PlayerNotInRound, "You are not part of this match."), clientActionId);
            }

            if (!s.IsActive)
            {
                return Reject(s, events, playerId, ValidationResult.Fail(RuleErrorCodes.MatchNotActive, "The match is over."), clientActionId);
            }

            if (s.Ruleset.Ranked)
            {
                return Reject(s, events, playerId, ValidationResult.Fail("WHISPER_NOT_ALLOWED", "No whispers in ranked matches."), clientActionId);
            }

            if (s.Story is not { } story)
            {
                if (on ?? true)
                {
                    s.WhisperOn.Add(playerId);
                }
                else
                {
                    s.WhisperOn.Remove(playerId);
                }

                return Accept(s, playerId, clientActionId);
            }

            switch (story.Hints)
            {
                case HintLevel.Full:
                    return Accept(s, playerId, clientActionId); // always on
                case HintLevel.Whisper:
                    break;
                default:
                    return Reject(s, events, playerId, ValidationResult.Fail("WHISPER_NOT_ALLOWED", "The Oracle is silent on this level."), clientActionId);
            }

            if (on == false || story.WhisperRounds.Contains(s.RoundIndex))
            {
                return Accept(s, playerId, clientActionId); // nothing to spend (already open this round)
            }

            if (s.Phase is not (MatchPhase.TargetSelection or MatchPhase.FingerSelection))
            {
                return Reject(s, events, playerId, ValidationResult.Fail(RuleErrorCodes.WrongPhase, "Whisper while you choose your number or your fingers."), clientActionId);
            }

            if (story.WhispersLeft <= 0)
            {
                return Reject(s, events, playerId, ValidationResult.Fail("NO_WHISPERS_LEFT", "You have no whispers left this match."), clientActionId);
            }

            story.WhispersLeft--;
            story.WhisperRounds.Add(s.RoundIndex);
            EmitState(s, events);
            return Accept(s, playerId, clientActionId);
        });

    /// <summary>
    /// The player's Whisper panel for this moment, from public information only: opponents' legal and forbidden fingers (and their
    /// targets once public); in the finger phase, Full adds a row per legal finger of mine (AfterRound1.Rules.Bots.Whisper).
    /// </summary>
    private WhisperView? BuildWhisper(MatchState s, string playerId)
    {
        var round = s.Round;
        if (round?.Snapshot is not { } snapshot || s.Phase is not (MatchPhase.TargetSelection or MatchPhase.FingerSelection))
        {
            return null;
        }

        if (s.FindPlayer(playerId) is not { IsBot: false, Active: true } || !snapshot.PlayerFingers.ContainsKey(playerId))
        {
            return null;
        }

        var level = s.Story is { } story
            ? story.Hints switch
            {
                HintLevel.Full => "Full",
                HintLevel.Partial => "Partial",
                HintLevel.Whisper when story.WhisperRounds.Contains(round.Index) => "Full",
                _ => null,
            }
            : !s.Ruleset.Ranked && s.WhisperOn.Contains(playerId) ? "Full" : null;
        if (level is null)
        {
            return null;
        }

        var fingerPhase = s.Phase == MatchPhase.FingerSelection;
        var publicTargets = fingerPhase
            ? (IReadOnlyDictionary<string, int>)round.Targets
            : round.Targets.Where(kv => round.TargetLocked.Contains(kv.Key)).ToDictionary(kv => kv.Key, kv => kv.Value);
        var others = s.ActivePlayers.Where(p => p.PlayerId != playerId).Select(p => p.PlayerId).ToHashSet();
        var opponents = snapshot.PlayerFingers.Values
            .Where(f => others.Contains(f.PlayerId))
            .OrderBy(f => f.PlayerId, StringComparer.Ordinal)
            .Select(f => new WhisperOpponentView(f.PlayerId, f.NoRepeatException ? null : f.PreviousValue, f.LegalValues,
                publicTargets.TryGetValue(f.PlayerId, out var t) ? t : null))
            .ToList();

        if (level != "Full" || !fingerPhase || !round.Targets.TryGetValue(playerId, out var myTarget) || opponents.Count == 0)
        {
            return new WhisperView(level, opponents, null);
        }

        var report = Whisper.FromSnapshot(snapshot, playerId, myTarget, round.Targets, s.Ruleset, others);
        var rows = report.Rows.Select(r =>
        {
            var versus = r.Versus.FirstOrDefault();
            int? needed = versus is not null && versus.NeededFinger >= s.Ruleset.EffectiveFingerMin && versus.NeededFinger <= s.Ruleset.FingerMax ? versus.NeededFinger : null;
            return new WhisperRowView(r.MyFinger, needed, versus?.NeededIsLegal ?? r.MyHitChance > 0, r.MyHitChance,
                r.HandsOpponent ? HandsOverTo(s, r.MyFinger, report.Opponents) : null, r.HandChance);
        }).ToList();
        return new WhisperView(level, opponents, rows);
    }

    /// <summary>The opponent whose (public) number my finger can hand over, given every opponent's legal fingers.</summary>
    private static string? HandsOverTo(MatchState s, int myFinger, IReadOnlyList<WhisperOpponent> opponents)
    {
        var sums = new HashSet<int> { 0 };
        foreach (var o in opponents)
        {
            sums = sums.SelectMany(x => o.LegalFingers.Select(f => x + f)).ToHashSet();
        }

        return opponents.FirstOrDefault(o => o.Target is { } u && sums.Any(x => RulesEngine.TransformTotal(myFinger + x, s.Ruleset) == u))?.PlayerId;
    }
}
