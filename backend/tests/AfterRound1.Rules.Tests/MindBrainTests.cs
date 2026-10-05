using System.Text.Json;
using AfterRound1.Rules;
using AfterRound1.Rules.Bots;

namespace AfterRound1.Rules.Tests;

public class MindBrainTests
{
    private static readonly Ruleset OneVsOne = Rulesets.OneVsOne();

    private static MindView View(Ruleset rs, IReadOnlyList<PlayerRoundState> roster, string self, Dictionary<string, int> targets, int round = 2) =>
        new(rs, roster, self, targets, round);

    [Fact]
    public void Profiles_cover_the_ladder_with_ids_M1_to_M16()
    {
        Assert.Equal(16, MindProfiles.All.Count);
        for (var i = 0; i < 16; i++)
        {
            Assert.Equal($"M{i + 1}", MindProfiles.All[i].Id);
            Assert.Same(MindProfiles.All[i], MindProfiles.ForLevel(i + 1));
        }

        Assert.Same(MindProfiles.M12, MindProfiles.Get("m12"));
        Assert.Null(MindProfiles.Get("M17"));
        Assert.True(MindProfiles.M15.StyleSwitch);
        Assert.True(MindProfiles.M16.GroupAware);
        Assert.Equal(MindProfiles.M1, MindProfiles.Closest(BotDifficulty.Chill));
    }

    [Fact]
    public void Minds_never_choose_an_illegal_target_or_finger_in_thousands_of_random_states()
    {
        var rng = new Random(20261005);
        var checkedTargets = 0;
        for (var state = 0; state < 2400; state++)
        {
            var mind = MindProfiles.All[state % MindProfiles.All.Count];
            var players = 2 + rng.Next(4);
            var rs = players == 2 ? Rulesets.OneVsOne() : Rulesets.Group(maxPlayers: 5);
            if (rng.Next(10) == 0)
            {
                rs = rs with { ZeroAllowed = false };
            }

            var roster = Enumerable.Range(0, players)
                .Select(i => new PlayerRoundState($"p{i}", rng.Next(4) == 0 ? null : rs.EffectiveFingerMin + rng.Next(rs.FingerMax - rs.EffectiveFingerMin + 1), true, i == 0))
                .ToList();
            var histories = roster.Skip(1).ToDictionary(p => p.PlayerId, _ => RandomHistory(rng));

            // Target phase: some opponents already locked, some numbers reserved or in auction.
            var feasible = RulesEngine.GetFeasibleTargets(roster, rs).OrderBy(_ => rng.Next()).ToList();
            var selected = new Dictionary<string, int>();
            var k = 0;
            foreach (var o in roster.Skip(1).Where(_ => rng.Next(2) == 0))
            {
                selected[o.PlayerId] = feasible[k++];
            }

            var reserved = rng.Next(3) == 0 ? new Dictionary<int, string> { [feasible[k++]] = "p1" } : new Dictionary<int, string>();
            var auction = rng.Next(3) == 0 ? new HashSet<int> { feasible[k++] } : new HashSet<int>();
            var ctx = new RoundContext(rs, 2, roster, selected, reserved, auction);
            var snapshot = RulesEngine.BuildRuleSnapshot(ctx);
            var target = MindBrain.ChooseTarget(mind, snapshot, View(rs, roster, "p0", selected), histories, rng);
            Assert.NotNull(target);
            Assert.True(RulesEngine.ValidateTargetSelection(new TargetSelection("p0", target!.Value), ctx).IsValid, $"{mind.Id}: target {target}");
            Assert.Equal(TargetStatus.Reachable, snapshot.Targets.Single(t => t.Target == target).Status);
            checkedTargets++;

            // Finger phase: everyone has a unique target.
            var all = new Dictionary<string, int>(selected) { ["p0"] = target.Value };
            foreach (var o in roster.Where(o => !all.ContainsKey(o.PlayerId)))
            {
                all[o.PlayerId] = feasible.First(t => !all.ContainsValue(t));
            }

            var finger = MindBrain.ChooseFinger(mind, View(rs, roster, "p0", all), histories, rng);
            Assert.True(RulesEngine.ValidateFingerSelection(new FingerSelection("p0", finger), roster[0], rs).IsValid, $"{mind.Id}: finger {finger} after {roster[0].PreviousFingerValue}");
            Assert.Contains(finger, RulesEngine.GetFeasibleFingerValues(roster[0], rs).LegalValues);

            var strategy = MindBrain.FingerStrategy(mind, View(rs, roster, "p0", all), histories);
            Assert.Equal(1.0, strategy.Sum(), 6);
            Assert.All(strategy.Select((p, v) => (p, v)).Where(x => x.p > 0), x => Assert.Contains(x.v, RulesEngine.GetFeasibleFingerValues(roster[0], rs).LegalValues));
        }

        Assert.Equal(2400, checkedTargets);
    }

    [Fact]
    public void ChooseTarget_returns_null_when_nothing_is_available()
    {
        var roster = new List<PlayerRoundState> { new("m", null), new("h", null) };
        var allTaken = Enumerable.Range(0, 11).ToDictionary(t => t, _ => "h");
        var ctx = new RoundContext(OneVsOne, 1, roster, new Dictionary<string, int>(), allTaken, new HashSet<int>());
        var snapshot = RulesEngine.BuildRuleSnapshot(ctx);
        Assert.Null(MindBrain.ChooseTarget(MindProfiles.M12, snapshot, View(OneVsOne, roster, "m", new()), null, new Random(1)));
    }

    [Fact]
    public void Choices_are_deterministic_for_a_seed()
    {
        var roster = new List<PlayerRoundState> { new("m", 3), new("h", 1) };
        var snapshot = RulesEngine.BuildRuleSnapshot(RoundContext.Simple(OneVsOne, 4, roster));
        var history = new Dictionary<string, OpponentHistory> { ["h"] = RandomHistory(new Random(5)) };
        foreach (var mind in MindProfiles.All)
        {
            List<int> Run()
            {
                var rng = new Random(99);
                var r = new List<int>();
                for (var i = 0; i < 10; i++)
                {
                    r.Add(MindBrain.ChooseTarget(mind, snapshot, View(OneVsOne, roster, "m", new()), history, rng)!.Value);
                    r.Add(MindBrain.ChooseFinger(mind, View(OneVsOne, roster, "m", new() { ["m"] = 5, ["h"] = 6 }), history, rng));
                    r.Add(MindBrain.LockDelayMs(mind, rng));
                }

                return r;
            }

            Assert.Equal(Run(), Run());
        }

        var a = MatchSimulator.Play(new (string, IFingerPolicy)[] { ("m", new MindPolicy(MindProfiles.M14)), ("h", new SmartPolicy()) }, OneVsOne, 31);
        var b = MatchSimulator.Play(new (string, IFingerPolicy)[] { ("m", new MindPolicy(MindProfiles.M14)), ("h", new SmartPolicy()) }, OneVsOne, 31);
        Assert.Equal(a.Rounds, b.Rounds);
        Assert.Equal(a.Scores, b.Scores);
    }

    [Fact]
    public void Faster_minds_lock_sooner_and_stronger_minds_slap_better()
    {
        double MeanDelay(MindProfile m)
        {
            var rng = new Random(3);
            return Enumerable.Range(0, 400).Average(_ => MindBrain.LockDelayMs(m, rng));
        }

        double MeanAcc(MindProfile m)
        {
            var rng = new Random(3);
            return Enumerable.Range(0, 2000).Average(_ => MindBrain.DuelAccuracy(m, rng));
        }

        Assert.True(MeanDelay(MindProfiles.M1) > MeanDelay(MindProfiles.M5));
        Assert.True(MeanDelay(MindProfiles.M5) > MeanDelay(MindProfiles.M10));
        Assert.True(MeanDelay(MindProfiles.M10) > MeanDelay(MindProfiles.M15));
        Assert.All(MindProfiles.All, m => Assert.InRange(MindBrain.LockDelayMs(m, new Random(1)), 700, 13000));

        for (var i = 1; i < MindProfiles.All.Count; i++)
        {
            Assert.True(MindProfiles.All[i].DuelAccuracyMean >= MindProfiles.All[i - 1].DuelAccuracyMean);
        }

        Assert.True(MeanAcc(MindProfiles.M15) > MeanAcc(MindProfiles.M1) + 0.3);
        var r = new Random(8);
        Assert.All(Enumerable.Range(0, 500), _ => Assert.InRange(MindBrain.DuelAccuracy(MindProfiles.M2, r), 0, 1));
    }

    [Fact]
    public void Best_response_lays_the_finger_that_hits_and_avoids_handing_over_the_number()
    {
        // The opponent just played 3; uniform over {0,1,2,4,5}. My target 5, theirs 6.
        // f=0 needs their 5 (legal) and would need their 6 (impossible) to hand over 6: a safe 1/5.
        // f=3 needs their 2 (legal) and would need their 3, which they just played: also a safe 1/5. Everything else is worse.
        var roster = new List<PlayerRoundState> { new("m", 2), new("h", 3) };
        var p = MindProfiles.M9 with { Epsilon = 0, Habit = null, AimRead = 0, Model = PredictionModel.Legal };
        var pi = MindBrain.FingerStrategy(p, View(OneVsOne, roster, "m", new() { ["m"] = 5, ["h"] = 6 }), null);
        Assert.Equal(0.5, pi[0], 6);
        Assert.Equal(0.5, pi[3], 6);
    }

    [Fact]
    public void Legal_model_knows_the_no_repeat_rule_and_None_does_not()
    {
        var roster = new List<PlayerRoundState> { new("m", null), new("h", 4) };
        var view = View(OneVsOne, roster, "m", new());
        var legal = MindBrain.PredictFinger(MindProfiles.M3, view, "h", null);
        Assert.Equal(0, legal[4]);
        Assert.Equal(0.2, legal[0], 6);
        var none = MindBrain.PredictFinger(MindProfiles.M1, view, "h", null);
        Assert.Equal(1.0 / 6, none[4], 6);
    }

    [Fact]
    public void Frequency_model_learns_favourite_fingers_and_markov_learns_rhythm()
    {
        var history = new OpponentHistory();
        var rs = OneVsOne;
        int? prev = null;
        // The player cycles 2 → 4 → 1 → 2 …
        var cycle = new[] { 2, 4, 1 };
        for (var i = 0; i < 18; i++)
        {
            var finger = cycle[i % 3];
            var roster = new List<PlayerRoundState> { new("m", (i + 1) % 6), new("h", prev) };
            MindBrain.ObserveFinger(history, View(rs, roster, "m", new() { ["m"] = 5, ["h"] = 6 }, i + 1), "h", finger);
            prev = finger;
        }

        Assert.Equal(18, history.Observations);
        Assert.Equal(6, history.Counts[2]);
        Assert.Equal(6, history.Transitions[2][4]);

        var histories = new Dictionary<string, OpponentHistory> { ["h"] = history };
        var after2 = View(rs, new List<PlayerRoundState> { new("m", 0), new("h", 2) }, "m", new());
        var freq = MindBrain.PredictFinger(MindProfiles.M5, after2, "h", histories);
        Assert.True(freq[4] > 0.25 && freq[1] > 0.25 && freq[0] < 0.1);
        var markov = MindBrain.PredictFinger(MindProfiles.M8, after2, "h", histories);
        Assert.True(markov[4] > 0.6, $"markov p(4|2) = {markov[4]:F2}");
        var mixture = MindBrain.PredictFinger(MindProfiles.M12, after2, "h", histories);
        Assert.True(mixture[4] > 0.5, $"mixture p(4|2) = {mixture[4]:F2}");
        Assert.True(history.Score("markov") > history.Score("legal"));
    }

    [Fact]
    public void Mixed_mind_mixes_when_no_finger_is_safe_and_takes_the_safe_finger_when_there_is_one()
    {
        var roster = new List<PlayerRoundState> { new("m", null), new("h", null) };
        var p = MindProfiles.M14 with { Epsilon = 0 };

        // Their number 5 can be made against every finger I lay, so the only defence is to be unpredictable.
        var pi = MindBrain.FingerStrategy(p, View(OneVsOne, roster, "m", new() { ["m"] = 6, ["h"] = 5 }, 1), null);
        Assert.True(pi.Count(x => x > 0.05) >= 3, string.Join(",", pi.Select(x => x.ToString("F2"))));
        Assert.True(pi.Max() < 0.7);

        // Mine 5, theirs 6: my fist can't hand them 6 and still hits 5 with their full hand, so it is the maximin play.
        var safe = MindBrain.FingerStrategy(p, View(OneVsOne, roster, "m", new() { ["m"] = 5, ["h"] = 6 }, 1), null);
        Assert.True(safe[0] > 0.9);
    }

    [Fact]
    public void Mixed_mind_trusts_its_model_less_when_it_is_being_read()
    {
        var roster = new List<PlayerRoundState> { new("m", null), new("h", null) };
        var view = View(OneVsOne, roster, "m", new() { ["m"] = 5, ["h"] = 6 }, 1);
        var calm = new OpponentHistory();
        var read = new OpponentHistory();
        for (var i = 0; i < 12; i++)
        {
            read.RecordGap(0.3);
            calm.RecordGap(0);
        }

        var p = MindProfiles.M12 with { Epsilon = 0 };
        var piCalm = MindBrain.FingerStrategy(p, view, new Dictionary<string, OpponentHistory> { ["h"] = calm });
        var piRead = MindBrain.FingerStrategy(p, view, new Dictionary<string, OpponentHistory> { ["h"] = read });
        Assert.NotEqual(piCalm, piRead);
    }

    [Fact]
    public void Group_aware_mind_convolves_every_opponent_and_denies_their_numbers()
    {
        var rs = Rulesets.Group(maxPlayers: 5);
        var roster = Enumerable.Range(0, 5).Select(i => new PlayerRoundState($"p{i}", null)).ToList();
        var targets = new Dictionary<string, int> { ["p0"] = 12, ["p1"] = 13, ["p2"] = 11, ["p3"] = 10, ["p4"] = 14 };
        var p = MindProfiles.M16 with { Epsilon = 0 };
        var pi = MindBrain.FingerStrategy(p, View(rs, roster, "p0", targets, 1), null);
        Assert.Equal(1.0, pi.Sum(), 6);
        // Against four uniform players the others' total is centred on 10, so laying 2 hits 12 most often, but 0/1/3/4
        // hand out 10, 11, 13, 14. A group-aware mind still picks fingers that keep its own chance up while denying.
        var blind = MindBrain.FingerStrategy(MindProfiles.M15 with { Epsilon = 0 }, View(rs, roster, "p0", targets, 1), null);
        Assert.NotEqual(pi, blind);
    }

    [Fact]
    public void Style_switching_mind_changes_style_between_rounds()
    {
        var roster = new List<PlayerRoundState> { new("m", null), new("h", null) };
        var styles = Enumerable.Range(1, 30).Select(r => MindBrain.StyleFor(MindProfiles.M15, View(OneVsOne, roster, "m", new(), r) with { MatchSalt = 7 })).ToList();
        Assert.True(styles.Distinct().Count() == 3, string.Join(",", styles));
        Assert.Equal("fixed", MindBrain.StyleFor(MindProfiles.M12, View(OneVsOne, roster, "m", new(), 3)));
        // Stable within a round so the target and the finger agree.
        Assert.Equal(styles[4], MindBrain.StyleFor(MindProfiles.M15, View(OneVsOne, roster, "m", new(), 5) with { MatchSalt = 7 }));
    }

    [Fact]
    public void Opponent_history_round_trips_through_json_and_carries_forward()
    {
        var h = RandomHistory(new Random(4));
        h.RecordScores(new Dictionary<string, double> { ["legal"] = -1.6, ["markov"] = -0.4 });
        h.RecordGap(0.1);
        var json = JsonSerializer.Serialize(h);
        var back = JsonSerializer.Deserialize<OpponentHistory>(json)!;
        Assert.Equal(h.Counts, back.Counts);
        Assert.Equal(h.Transitions[3], back.Transitions[3]);
        Assert.Equal(h.Score("markov"), back.Score("markov"));
        Assert.Equal(h.PayoffGap, back.PayoffGap);

        var next = back.CarryForward(0.5);
        Assert.Equal(back.Counts[2] * 0.5, next.Counts[2], 9);
        Assert.Equal(back.Matches + 1, next.Matches);
        Assert.Equal(back.Observations, next.Observations);
        next.Counts[2] = 99;
        Assert.NotEqual(99, back.Counts[2]);

        var broken = JsonSerializer.Deserialize<OpponentHistory>("{\"Counts\":[1,2],\"Transitions\":null}")!;
        broken.Normalize();
        Assert.Equal(6, broken.Counts.Length);
        Assert.Equal(6, broken.Transitions.Length);
        Assert.Equal(2, broken.Counts[1]);
    }

    [Fact]
    public void Observe_round_records_every_opponent_and_a_carried_history_helps_from_round_one()
    {
        var mind = new MindPolicy(MindProfiles.M8, new Dictionary<string, OpponentHistory>());
        MatchSimulator.Play(new (string, IFingerPolicy)[] { ("m", mind), ("h", new PatternPolicy()) }, OneVsOne, 5);
        var learned = mind.Histories["h"];
        Assert.True(learned.Transitions[1][4] >= 3);

        // Next story match: the carried history already predicts the rhythm.
        var carried = new Dictionary<string, OpponentHistory> { ["h"] = learned.CarryForward() };
        var view = View(OneVsOne, new List<PlayerRoundState> { new("m", 0), new("h", 1) }, "m", new());
        Assert.True(MindBrain.PredictFinger(MindProfiles.M8, view, "h", carried)[4] > 0.5);
        Assert.Equal(1, carried["h"].Matches);
    }

    private static OpponentHistory RandomHistory(Random rng)
    {
        var h = new OpponentHistory();
        int? prev = null;
        for (var i = rng.Next(30); i > 0; i--)
        {
            var f = rng.Next(6);
            if (f == prev)
            {
                continue;
            }

            h.RecordFinger(f, prev);
            prev = f;
        }

        return h;
    }
}
