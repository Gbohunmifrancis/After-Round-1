using AfterRound1.Api.Contracts;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Realtime;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;

namespace AfterRound1.Api.Game;

/// <summary>
/// Elimination escapes, diabolical powers during rounds, and the end-of-match slap duels:
/// the champion slaps every loser in turn (last place first); coins move from the loser to the slapper in Stakes rooms.
/// </summary>
public sealed partial class MatchOrchestrator
{
    private static readonly DuelConfig Duel = new();
    private static readonly PowerKind[] SlapperDuelPowers = { PowerKind.DoubleSlap, PowerKind.CoinLeech, PowerKind.SlowNeedle, PowerKind.SteadyBreath, PowerKind.CarriedAway };
    private static readonly PowerKind[] DefenderDuelPowers = { PowerKind.IronPalm, PowerKind.SlowNeedle, PowerKind.SteadyBreath };

    private long NowMs => _clock.UtcNow.ToUnixTimeMilliseconds();

    private SlapDuelMode SlapModeFor(MatchState s) => _flags.SlapDuelEnabled ? s.Ruleset.SlapDuel : SlapDuelMode.Off;

    // ------------------------------------------------------------------ elimination

    /// <summary>Elimination: whoever hit leaves the table and spectates; the board shrinks for the next round.</summary>
    private void ApplyEscapes(MatchState s, RoundResult result, List<GameEvent> events)
    {
        if (!IsElimination(s))
        {
            return;
        }

        foreach (var winner in result.Winners)
        {
            if (s.FindPlayer(winner) is not { } p || p.Escaped)
            {
                continue;
            }

            p.Escaped = true;
            p.Active = false;
            p.Placement = s.Score.EscapeOrder.ToList().IndexOf(winner) + 1;
            Emit(s, events, EventTypes.PlayerEscaped, new { playerId = winner, placement = p.Placement, remaining = s.ActivePlayers.Select(x => x.PlayerId).ToList() });
        }

        if (s.Score.IsComplete)
        {
            AssignPlacements(s);
        }
    }

    // ------------------------------------------------------------------ powers during rounds

    /// <summary>Shapeshift: after fingers are in, one holder per round may move their finger by one to make their own number hit.</summary>
    private void ApplyShapeshift(MatchState s, RoundState round, List<GameEvent> events)
    {
        var holders = s.ActivePlayers.Where(p => p.CanUse(PowerKind.Shapeshift)).ToList();
        if (holders.Count == 0)
        {
            return;
        }

        var raw = s.ActivePlayers.Sum(p => round.Fingers[p.PlayerId]);
        foreach (var p in holders)
        {
            var target = round.Targets[p.PlayerId];
            if (RulesEngine.TransformTotal(raw, s.Ruleset) == target || s.Ruleset.TargetTransform != TargetTransform.Raw)
            {
                continue;
            }

            var legal = RulesEngine.GetFeasibleFingerValues(ToRoundState(p), s.Ruleset).LegalValues;
            var from = round.Fingers[p.PlayerId];
            if (Powers.ShapeshiftValue(target, raw, from, legal) is not { } to)
            {
                continue;
            }

            round.Fingers[p.PlayerId] = to;
            round.Shapeshifts[p.PlayerId] = (from, to);
            UsePower(s, events, p, PowerKind.Shapeshift, $"changed their finger from {from} to {to}");
            return; // one shapeshift per round
        }
    }

    private void UsePower(MatchState s, List<GameEvent> events, MatchPlayer p, PowerKind kind, string detail, string? targetPlayerId = null)
    {
        // Passive powers (Steady Breath) work in every duel: announced each time, never used up.
        if (!Powers.IsPassive(kind))
        {
            p.PowerUses[kind] = Math.Max(0, p.PowerUses.GetValueOrDefault(kind) - 1);
        }

        s.PowerLog.Add((s.RoundIndex, p.PlayerId, kind, detail));
        Emit(s, events, EventTypes.PowerUsed, new
        {
            playerId = p.PlayerId,
            power = kind.ToString(),
            name = Powers.DisplayName(kind),
            detail,
            targetPlayerId,
            usesLeft = p.PowerUses[kind],
        });
    }

    /// <summary>Third Eye: during finger selection, see one opponent's locked finger. Everyone is told a peek happened, not what was seen.</summary>
    public Task<ActionOutcome> UsePowerAsync(string matchId, string playerId, string power, string? targetPlayerId, string? clientActionId) =>
        WithMatch(matchId, (s, events) =>
        {
            if (!Enum.TryParse<PowerKind>(power, true, out var kind) || kind != PowerKind.ThirdEye)
            {
                return Reject(s, events, playerId, ValidationResult.Fail("POWER_NOT_MANUAL", "That power works by itself; you can't trigger it."), clientActionId);
            }

            if (GuardAction(s, playerId, s.RoundIndex, MatchPhase.FingerSelection) is { } guard)
            {
                return Reject(s, events, playerId, guard, clientActionId);
            }

            var me = s.FindPlayer(playerId)!;
            if (!me.CanUse(kind))
            {
                return Reject(s, events, playerId, ValidationResult.Fail("POWER_UNAVAILABLE", "You have no Third Eye left this match."), clientActionId);
            }

            var round = s.Round!;
            if (targetPlayerId is null || targetPlayerId == playerId || s.FindPlayer(targetPlayerId) is not { Active: true } target)
            {
                return Reject(s, events, playerId, ValidationResult.Fail("POWER_TARGET", "Pick an opponent who is still at the table."), clientActionId);
            }

            if (!round.FingerLocked.Contains(target.PlayerId) || !round.Fingers.TryGetValue(target.PlayerId, out var finger))
            {
                return Reject(s, events, playerId, ValidationResult.Fail("POWER_TOO_EARLY", $"{target.DisplayName} hasn't locked yet. Try again when they do."), clientActionId);
            }

            if (!round.Peeks.TryGetValue(playerId, out var peeks))
            {
                round.Peeks[playerId] = peeks = new Dictionary<string, int>();
            }

            peeks[target.PlayerId] = finger;
            UsePower(s, events, me, kind, $"peeked at {target.DisplayName}'s finger", target.PlayerId);
            EmitState(s, events);
            return Accept(s, playerId, clientActionId);
        });

    // ------------------------------------------------------------------ slap duels

    private void BeginSlapPhaseOrComplete(MatchState s, List<GameEvent> events)
    {
        var mode = SlapModeFor(s);
        if (mode == SlapDuelMode.Off || s.Score.Outcome != MatchOutcome.Won || s.Score.Winners.Count != 1)
        {
            Complete(s, events);
            return;
        }

        var champion = s.Score.Winners[0];
        var standings = s.Score.Standings.Count > 0 ? s.Score.Standings : s.Players.Select(p => p.PlayerId).OrderBy(id => id == champion ? 0 : 1).ToList();
        var losers = standings.Where(id => id != champion).Reverse().ToList();
        if (losers.Count == 0)
        {
            Complete(s, events);
            return;
        }

        var slapper = s.FindPlayer(champion)!;
        // Lagos Life players slap real people for coins, but never win or lose coins against a bot (Economy/LagosLife.cs).
        bool LagosVsBot(MatchPlayer a, MatchPlayer b) =>
            (a.IsBot && _store.Players.TryGetValue(b.PlayerId, out var pb) && pb.IsVatar) || (b.IsBot && _store.Players.TryGetValue(a.PlayerId, out var pa) && pa.IsVatar);
        // Playgama players never slap for coins (coins bought through Playgama aren't won or lost against other players): practice duels.
        bool Playgama(MatchPlayer p) => _store.Players.TryGetValue(p.PlayerId, out var who) && who.IsPlaygama;
        foreach (var (loser, i) in losers.Select((l, i) => (l, i)))
        {
            var defender = s.FindPlayer(loser)!;
            s.Duels.Add(new DuelRecord
            {
                DuelId = $"{s.MatchId}:duel:{i + 1}",
                Index = i,
                SlapperId = champion,
                DefenderId = loser,
                Stakes = mode == SlapDuelMode.Stakes && !LagosVsBot(slapper, defender) && !Playgama(slapper) && !Playgama(defender),
            });
        }

        s.Phase = MatchPhase.SlapDuel;
        s.DuelIndex = -1;
        StartNextDuel(s, events);
    }

    private void StartNextDuel(MatchState s, List<GameEvent> events)
    {
        s.DuelIndex++;
        if (s.CurrentDuel is not { } d)
        {
            Complete(s, events);
            return;
        }

        var slapper = s.FindPlayer(d.SlapperId)!;
        var defender = s.FindPlayer(d.DefenderId)!;
        d.StartsAtMs = NowMs + _game.DuelIntroMs;
        d.ZoneCenter = SlapDuelEngine.ZoneCenter(s.Rng);
        d.SlapperPowers = SlapperDuelPowers.Where(slapper.CanUse).ToList();
        d.DefenderPowers = DefenderDuelPowers.Where(defender.CanUse).ToList();
        d.Spec = new DuelSpec(d.DuelId,
            new DuelSide(slapper.PlayerId, slapper.HandPower, slapper.HandGuard, d.SlapperPowers, slapper.HandNeedleMs),
            new DuelSide(defender.PlayerId, defender.HandPower, defender.HandGuard, d.DefenderPowers, defender.HandNeedleMs),
            d.StartsAtMs, d.ZoneCenter, Duel);
        if (slapper.IsBot)
        {
            var acc = MindFor(s, slapper) is { } mind ? MindBrain.DuelAccuracy(mind, s.Rng) : BotBrain.DuelAccuracy(slapper.Difficulty ?? BotDifficulty.Sharp, s.Rng);
            d.BotSlapperAtMs = SlapDuelEngine.BotPressTime(d.Spec, d.Spec.Slapper, acc, d.StartsAtMs + BotBrain.DuelReactionMs(s.Rng), s.Rng);
        }

        if (defender.IsBot)
        {
            var acc = MindFor(s, defender) is { } mind ? MindBrain.DuelAccuracy(mind, s.Rng) : BotBrain.DuelAccuracy(defender.Difficulty ?? BotDifficulty.Sharp, s.Rng);
            d.BotDefenderAtMs = SlapDuelEngine.BotPressTime(d.Spec, d.Spec.Defender, acc, d.StartsAtMs + BotBrain.DuelReactionMs(s.Rng), s.Rng);
        }

        d.Status = "Live";
        s.PhaseDeadline = DateTimeOffset.FromUnixTimeMilliseconds(d.StartsAtMs + Duel.WindowMs + 150);
        Emit(s, events, EventTypes.SlapDuelStarted, BuildDuelView(s, d));
        EmitState(s, events);
    }

    /// <summary>One press per player per duel, timed by the server when it arrives.</summary>
    public Task<ActionOutcome> PressGaugeAsync(string matchId, string playerId, string? duelId, string? clientActionId) =>
        WithMatch(matchId, (s, events) =>
        {
            var d = s.CurrentDuel;
            if (s.Phase != MatchPhase.SlapDuel || d is null || d.Status != "Live" || (duelId is not null && duelId != d.DuelId))
            {
                return Reject(s, events, playerId, ValidationResult.Fail("DUEL_NOT_LIVE", "There's no slap duel running right now."), clientActionId);
            }

            var now = NowMs;
            var role = playerId == d.SlapperId ? "slapper" : playerId == d.DefenderId ? "defender" : null;
            if (role is null)
            {
                return Reject(s, events, playerId, ValidationResult.Fail("DUEL_SPECTATOR", "You're watching this one."), clientActionId);
            }

            if (now < d.StartsAtMs)
            {
                return Reject(s, events, playerId, ValidationResult.Fail("DUEL_TOO_EARLY", "Wait for it… the needle isn't live yet."), clientActionId);
            }

            if (now > d.StartsAtMs + Duel.WindowMs + 150)
            {
                return Reject(s, events, playerId, ValidationResult.Fail("DUEL_TOO_LATE", "Time's up for this duel."), clientActionId);
            }

            if ((role == "slapper" ? d.SlapperPressMs : d.DefenderPressMs) is not null)
            {
                return Reject(s, events, playerId, ValidationResult.Fail("DUEL_ALREADY_PRESSED", "You already pressed."), clientActionId);
            }

            // Presses that arrive in the 150 ms network grace after the window count as made at its last moment.
            RecordPress(s, d, role, Math.Min(now, d.StartsAtMs + Duel.WindowMs), events);
            return new ActionOutcome(true, null, null, clientActionId, null);
        });

    private void RecordPress(MatchState s, DuelRecord d, string role, long atMs, List<GameEvent> events)
    {
        if (role == "slapper")
        {
            d.SlapperPressMs = atMs;
        }
        else
        {
            d.DefenderPressMs = atMs;
        }

        Emit(s, events, EventTypes.SlapDuelPress, new { duelId = d.DuelId, role, playerId = role == "slapper" ? d.SlapperId : d.DefenderId, serverMs = atMs });
        if (d.SlapperPressMs is not null && d.DefenderPressMs is not null)
        {
            s.PhaseDeadline = _clock.UtcNow.AddMilliseconds(260);
        }
    }

    private void RunDuelBots(MatchState s, List<GameEvent> events, DateTimeOffset now)
    {
        if (s.Phase != MatchPhase.SlapDuel || s.CurrentDuel is not { Status: "Live" } d)
        {
            return;
        }

        var nowMs = now.ToUnixTimeMilliseconds();
        if (d.BotSlapperAtMs is { } st && st <= nowMs && d.SlapperPressMs is null)
        {
            RecordPress(s, d, "slapper", st, events);
        }

        if (d.BotDefenderAtMs is { } dt && dt <= nowMs && d.DefenderPressMs is null)
        {
            RecordPress(s, d, "defender", dt, events);
        }
    }

    private void OnDuelDeadline(MatchState s, List<GameEvent> events)
    {
        switch (s.CurrentDuel)
        {
            case { Status: "Live" } live:
                ResolveDuel(s, live, events);
                s.PhaseDeadline = _clock.UtcNow.AddMilliseconds(_game.DuelResolveMs + _game.DuelGapMs);
                EmitState(s, events);
                break;
            default:
                StartNextDuel(s, events);
                break;
        }
    }

    private void ResolveDuel(MatchState s, DuelRecord d, List<GameEvent> events)
    {
        var result = SlapDuelEngine.Resolve(d.Spec!, d.SlapperPressMs, d.DefenderPressMs);
        d.Result = result;
        d.Status = "Resolved";
        var slapper = s.FindPlayer(d.SlapperId)!;
        var defender = s.FindPlayer(d.DefenderId)!;
        foreach (var (who, power) in result.PowersUsed)
        {
            var p = s.FindPlayer(who)!;
            var detail = power switch
            {
                PowerKind.IronPalm => "turned the slap aside",
                PowerKind.DoubleSlap => "slapped twice as hard",
                PowerKind.CoinLeech => "leeched extra coins",
                PowerKind.SlowNeedle => "slowed their needle",
                PowerKind.SteadyBreath => "kept a steady breath (needle 10% slower)",
                PowerKind.CarriedAway => "carried the defender away: no dodging this slap",
                _ => "used a power",
            };
            UsePower(s, events, p, power, detail);
        }

        var landed = result.Outcome is DuelOutcome.Hit or DuelOutcome.Glancing;
        _store.Players.TryGetValue(d.DefenderId, out var defRecord);
        _store.Players.TryGetValue(d.SlapperId, out var slapRecord);
        try
        {
            // Records, purse top-up and the coin transfer commit together (both players locked in id order for the whole transaction).
            _db.Tx(_ =>
            {
                _db.LockPlayers(d.DefenderId, d.SlapperId);
                SettleDuel(s, d, result, landed, slapper, defender, defRecord, slapRecord);
            });
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "Settling duel {DuelId} in match {MatchId} failed; no coins moved", d.DuelId, s.MatchId);
            d.CoinsMoved = 0;
            if (d.Debit is { } failed)
            {
                d.Debit = failed with { Debit = 0, LimitedBy = "unavailable" };
            }
        }

        Emit(s, events, EventTypes.SlapDuelResolved, BuildDuelView(s, d));
    }

    private void SettleDuel(MatchState s, DuelRecord d, DuelResult result, bool landed, MatchPlayer slapper, MatchPlayer defender, Player? defRecord, Player? slapRecord)
    {
        if (landed)
        {
            if (slapRecord is not null) _players.Update(slapRecord, r => r.SlapsLanded++);
            if (defRecord is not null) _players.Update(defRecord, r => r.SlapsTaken++);
        }

        // Coins only move from someone who is actually at the table: a player who went away (no live connection and nothing heard from
        // them for 20 s) is slapped for show.
        // A player who quit the match is not away: leaving early is losing, so their slap counts.
        var present = defender.IsBot || defender.Abandoned || defender.HubConnected || (_clock.UtcNow - defender.LastSeenAt).TotalSeconds < 20;
        // Two accounts on the same device or browser move no coins between them (alt accounts throwing duels to feed a main one).
        var linked = !slapper.IsBot && !defender.IsBot && (AccountsLinked?.Invoke(slapper.PlayerId, defender.PlayerId) ?? false);
        if (d.Stakes && landed && defRecord is not null && present && !linked)
        {
            var today = DateOnly.FromDateTime(_clock.UtcNow.UtcDateTime);
            if (defRecord.SlapLossDay != today)
            {
                _players.Update(defRecord, r =>
                {
                    r.SlapLossDay = today;
                    r.SlapLostToday = 0;
                });
            }

            if (defRecord.IsBot)
            {
                // Bots pay from a house purse, topped up when it runs low.
                var purse = _economy.GetBalance(d.DefenderId).GameCoinsAvailable;
                if (purse < Duel.BotPurse / 10)
                {
                    _economy.Post(d.DefenderId, Currency.GameCoins, Duel.BotPurse - purse, "bot_purse", "slap_duel", d.DuelId, $"{d.DuelId}:purse", "slap-duel");
                }
            }

            var balance = _economy.GetBalance(d.DefenderId).GameCoinsAvailable;
            var lostToday = defRecord.IsBot ? 0 : defRecord.SlapLostToday;
            d.Debit = SlapDuelEngine.ApplyCaps(result.RawCoins, result.CapMultiplier, lostToday, balance, Duel);
            // Coins won from bots or from guests share one daily cap: bots can't be farmed, and throwaway guests can't
            // funnel their starter coins into an account by losing on purpose.
            var capped = defRecord.IsBot || defRecord.IsGuest;
            if (capped && slapRecord is { IsBot: false } && d.Debit.Debit > 0)
            {
                if (slapRecord.BotWinDay != today)
                {
                    _players.Update(slapRecord, r =>
                    {
                        r.BotWinDay = today;
                        r.BotWonToday = 0;
                    });
                }

                var room = Math.Max(0, Duel.DailyBotWinCap - slapRecord.BotWonToday);
                if (d.Debit.Debit > room)
                {
                    d.Debit = d.Debit with { Debit = (int)room, LimitedBy = "dailyBotWinCap" };
                }
            }

            if (d.Debit.Debit > 0)
            {
                var amount = d.Debit.Debit;
                _economy.Transfer(d.DefenderId, d.SlapperId, amount, "slap_loss", "slap_win", "slap_duel", d.DuelId, $"{d.DuelId}:debit", $"{d.DuelId}:credit", "slap-duel");
                _players.Update(defRecord, r =>
                {
                    r.SlapLostToday += amount;
                    r.SlapCoinsLost += amount;
                });
                if (slapRecord is not null)
                {
                    _players.Update(slapRecord, r =>
                    {
                        r.SlapCoinsWon += amount;
                        if (capped && !r.IsBot)
                        {
                            r.BotWonToday += amount;
                        }
                    });
                }

                _db.AfterCommit(() =>
                {
                    d.CoinsMoved = amount;
                    AddRewardLine(s, d.SlapperId, $"Slapped {defender.DisplayName}", amount);
                    AddRewardLine(s, d.DefenderId, $"Slapped by {slapper.DisplayName}", -amount);
                });
            }
        }
        else if (landed)
        {
            // Practice: show what it would have cost.
            d.Debit = SlapDuelEngine.ApplyCaps(result.RawCoins, result.CapMultiplier, 0, long.MaxValue / 2, Duel) with { Debit = 0 };
        }
    }

    private static void AddRewardLine(MatchState s, string playerId, string label, long amount)
    {
        s.Rewards.TryAdd(playerId, new List<RewardLine>());
        s.Rewards[playerId].Add(new RewardLine(label, Currency.GameCoins.ToString(), amount));
    }

    private DuelView BuildDuelView(MatchState s, DuelRecord d)
    {
        var spec = d.Spec;
        var slapper = s.FindPlayer(d.SlapperId)!;
        var defender = s.FindPlayer(d.DefenderId)!;
        var r = d.Status == "Resolved" ? d.Result : null;
        DuelPressView? Press(PressScore? p) => p is null ? null : new DuelPressView(p.Position is not null, p.Position, p.Accuracy, p.Rating.ToString());
        return new DuelView(
            d.DuelId, d.Index, s.Duels.Count, d.SlapperId, d.DefenderId, d.Status, d.StartsAtMs, Duel.WindowMs,
            spec?.PeriodFor(spec.Slapper) ?? Duel.PeriodMs, spec?.PeriodFor(spec.Defender) ?? Duel.PeriodMs, d.ZoneCenter,
            Duel.PerfectBand, Duel.GreatBand, Duel.GoodBand,
            slapper.HandPower, defender.HandGuard,
            d.SlapperPowers.Select(k => k.ToString()).ToList(), d.DefenderPowers.Select(k => k.ToString()).ToList(),
            d.SlapperPressMs is not null, d.DefenderPressMs is not null,
            r?.Outcome.ToString(), r?.Intensity, Press(r?.Slapper), Press(r?.Defender), r?.RawCoins,
            d.Debit?.Debit, d.Debit is null ? null : SlapDuelEngine.ApplyCaps(r?.RawCoins ?? 0, r?.CapMultiplier ?? 1, 0, long.MaxValue / 2, Duel).Debit,
            d.Debit?.LimitedBy, d.Stakes, r?.PowersUsed.Select(x => $"{x.PlayerId}:{x.Power}").ToList() ?? new List<string>(), NowMs);
    }
}
