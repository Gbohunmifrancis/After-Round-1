# Story Mode minds: library API and integration guide

The opponent AI for Story Mode ("minds", docs/story-mode.md §4) lives in the pure rules library, namespace
`AfterRound1.Rules.Bots`, in `backend/src/AfterRound1.Rules/Bots/`. It has no I/O, no clock, and no hidden information. Every
choice is a function of public table state, the mind's own parameters, what it has learned from revealed fingers, and a
`Random` you pass in. Same inputs and same seed give the same choices.

This document is for the engineer wiring minds into the match orchestrator. Balance numbers are in
docs/story-mode-balance.md.

| File | What |
|---|---|
| `MindProfile.cs` | `MindProfile` (parameters), `MindProfiles.M1`…`M16`, `MindProfiles.ForLevel(n)`, enums |
| `MindBrain.cs` | `MindView`, `MindBrain` (target, finger, timing, duel, learning) |
| `OpponentHistory.cs` | What a mind knows about one player; JSON-serialisable, persisted per player |
| `Whisper.cs` | The Oracle's Whisper hint panel (pure function) |
| `Simulation.cs` | `IFingerPolicy`, `MindPolicy`, the baseline "humans" and `MatchSimulator` (balance tooling, not needed at runtime) |
| `BotBrain.cs` | Unchanged. It still drives Chill/Sharp/Oga in normal matches |

## 1. Public API

### Profiles

```csharp
MindProfile mind = MindProfiles.ForLevel(level);      // 1..16 → M1..M16
MindProfile? m   = MindProfiles.Get("M12");           // by id, case-insensitive
MindProfiles.All                                      // ladder order
MindProfiles.Closest(BotDifficulty.Oga)               // M8; optional mapping for later, BotBrain is not changed
```

`MindProfile` is an immutable record: `Epsilon, Habit, Model, Decision, Temperature, Deny, TargetPolicy, LockSpeed,
DuelAccuracyMean, DuelAccuracySd, AimRead, Trust, StyleSwitch, GroupAware`. The values are listed in docs/story-mode.md §4.3.

### The view

```csharp
public sealed record MindView(
    Ruleset Ruleset,
    IReadOnlyList<PlayerRoundState> Roster,     // active players this round, each with PreviousFingerValue
    string SelfId,                              // the mind's player id
    IReadOnlyDictionary<string, int> Targets,   // public targets: those locked so far (target phase) or all (finger phase)
    int RoundIndex)
{ public int MatchSalt { get; init; } }         // any stable per-match number (e.g. from the match seed); drives M15/M16 style
```

Build the roster exactly as for `RulesEngine` (the orchestrator's `ToRoundState`), so legal fingers, including the no-repeat
rule and its exception, come from the same `RulesEngine.GetFeasibleFingerValues` a human's buttons use.

### MindBrain

```csharp
int     MindBrain.LockDelayMs(MindProfile, Random)                         // ms after the target phase opens before it locks
int     MindBrain.FingerDelayMs(MindProfile, Random)                       // ms before it locks its finger (cosmetic)
int?    MindBrain.ChooseTarget(MindProfile, RuleSnapshot, MindView, IReadOnlyDictionary<string, OpponentHistory>?, Random)
int     MindBrain.ChooseFinger(MindProfile, MindView, IReadOnlyDictionary<string, OpponentHistory>?, Random)
void    MindBrain.ObserveRound(MindProfile, MindView, IReadOnlyDictionary<string, int> revealedFingers,
                               IDictionary<string, OpponentHistory> histories)
double  MindBrain.DuelAccuracy(MindProfile, Random)                        // feed to SlapDuelEngine.PressTimeForAccuracy

// Introspection (admin, tests, replay):
double[] MindBrain.FingerStrategy(MindProfile, MindView, histories)        // its probability per finger this round
double[] MindBrain.PredictFinger(MindProfile, MindView, opponentId, histories)
string   MindBrain.StyleFor(MindProfile, MindView)                         // "fixed" | "exploit" | "balanced" | "guarded"
void     MindBrain.ObserveFinger(OpponentHistory, MindView, opponentId, finger)   // low level, no payoff gap
```

* `ChooseTarget` only returns a target whose status in the snapshot is `Reachable`, so never a taken, reserved,
  in-auction or impossible number. It returns `null` only when nothing is available; then do what you do for a human who
  doesn't lock (auto-select at the deadline).
* `ChooseFinger` only returns a legal finger for `SelfId` (range, zero rule, no-repeat).
* Validate both anyway, as the orchestrator already does for bots (`ValidateTargetSelection`, `ValidateFingerSelection`).
  The tests check thousands of random states and every simulated match goes through validation, so a rejection would be a bug.
* `histories` maps an opponent's player id to their `OpponentHistory`. A missing entry means "nothing known yet".
  `ObserveRound` creates missing entries, so pass a mutable dictionary you keep for the whole match.

### OpponentHistory

A plain class with public get/set properties (arrays and a dictionary), safe for `System.Text.Json` and a Postgres
`jsonb` column:

```json
{ "Counts": [3,1,9,2,0,4], "Transitions": [[0,1,2,0,0,0], …6 rows…],
  "ModelScores": {"legal":-9.1,"frequency":-8.7,"markov":-7.9,"aim":-8.2,"aimSharp":-10.4,"mixture":-7.8},
  "ScoreWeight": 6.1, "PayoffGap": 0.04, "GapWeight": 9.3, "Observations": 57, "Matches": 4 }
```

* `history.CarryForward(weight = 0.5)` returns a copy for the player's next match: counts are scaled by `weight` so
  older matches fade, model scores are kept at a smaller weight, and `Matches` is incremented.
* `history.Clone()` returns a deep copy. `history.Normalize()` repairs shapes after deserialising old or hand-edited JSON
  (every `MindBrain` entry point also calls it).

### Whisper

```csharp
WhisperReport Whisper.FromSnapshot(RuleSnapshot snapshot, string myId, int myTarget,
                                   IReadOnlyDictionary<string, int>? targets = null, Ruleset? ruleset = null)
WhisperReport Whisper.Compute(IReadOnlyList<int> myLegal, int myTarget, IReadOnlyList<WhisperOpponent> opponents, Ruleset? ruleset = null)
```

* `WhisperReport.Opponents[]` has `PlayerId`, `LegalFingers`, `ForbiddenFinger` (their last finger; null in round 1 or
  under the no-repeat exception) and `Target` (if known). This is all the **Partial** hint level shows.
* `WhisperReport.Rows[]` has one row per legal finger `g` of mine:
  * `MyFinger`;
  * `NeededOthersTotal` (`T − g`);
  * `MyHitChance` (P of my number if every opponent plays uniformly among their legal fingers);
  * `HandsOpponent` and `HandChance` (P that some opponent hits their known number);
  * in 1v1 only, `Versus[0]` with `NeededFinger` (their finger for my number), `NeededIsLegal`, `TheirWinningFinger`
    (`U − g`) and `TheirWinningIsLegal`.
* `WhisperReport.Best` is the row with the highest `MyHitChance − HandChance`. That is exactly how the Smart baseline plays.
* Pass `targets` only with numbers that are public at that moment. The orchestrator publishes locked targets, so in the
  finger phase pass all of them.
* The frontend mirrors this arithmetic. The API can also expose it (e.g. `GET /story/matches/{id}/whisper`) and count
  uses for the "Whisper ×N" levels.

## 2. Wiring it into the match orchestrator

Names below are those of the current `MatchOrchestrator` (`RunBots`, `ScheduleBots`, `RefreshSnapshot`, `BotThirdEyeFinger`,
`s.Rng`). The calls stay the same after the API rewrite.

### Match start

```csharp
var profile = MindProfiles.ForLevel(level);                                   // finale: M16 for every god
var persisted = await store.LoadFingerHistory(humanId) ?? new OpponentHistory();
botState.Histories = new Dictionary<string, OpponentHistory> { [humanId] = persisted.CarryForward(0.5) };
botState.Salt = matchSeed;                                                    // MindView.MatchSalt
```

In the finale every god seat gets its own dictionary, with its own `CarryForward` copy of the player's history. The gods'
knowledge of each other starts empty and is not persisted.

### Target phase (with lock delay)

1. When the phase opens (`ScheduleBots`), schedule each mind with
   `dueAt = phaseStart + MindBrain.LockDelayMs(profile, s.Rng)` milliseconds. This replaces the Chill/Sharp/Oga windows for
   story bots. Fast minds (≈0.7–2 s) lock before most humans and take the best total. Slow ones (7–13 s) usually leave it to
   the player. Targets are unique per round, so this order matters.
2. When due: `RefreshSnapshot`, then

   ```csharp
   var view = new MindView(s.Ruleset, roster, bot.PlayerId, lockedTargets, round.Index) { MatchSalt = botState.Salt };
   int? target = MindBrain.ChooseTarget(profile, round.Snapshot!, view, botState.Histories, s.Rng);
   ```

   `lockedTargets` are the targets other players have **locked** (what the snapshot shows as taken). Don't pass a human's
   unlocked, tentative pick unless it is already public. If `target` is null, skip and let the deadline auto-select.
   Validate, lock and emit as today.

### Finger phase

1. Schedule with `MindBrain.FingerDelayMs(profile, s.Rng)` (cosmetic, since fingers are hidden until the reveal).
2. Third Eye stays as it is: if `BotThirdEyeFinger` returns a finger (an announced, public power use), use it. Otherwise:

   ```csharp
   var fingerView = new MindView(s.Ruleset, roster, bot.PlayerId, round.Targets /* all, locked */, round.Index) { MatchSalt = botState.Salt };
   int finger = MindBrain.ChooseFinger(profile, fingerView, botState.Histories, s.Rng);
   ```

   Keep `fingerView`, or rebuild it identically, for the reveal step. Validate, lock and emit as today.

### Reveal (after `ResolveRound`, before the next round)

```csharp
var revealed = result.Players.ToDictionary(p => p.PlayerId, p => p.FingerValue);   // what was revealed (after any Shapeshift)
MindBrain.ObserveRound(profile, fingerView, revealed, botState.Histories);
```

Use the **finger-phase view**: the roster must still carry each player's *previous* finger, because that is what the
transition counts and the no-repeat-aware models are conditioned on. Call it for every mind seat, every round, including
rounds nobody hit. `ObserveRound`:

* scores each prediction model on the player's finger (the mixture weights);
* records the payoff gap (whether the player is doing better against the mind than its model expected; this lowers a Mixed
  mind's trust);
* adds the finger to the counts and transitions.

### Slap duel

```csharp
var acc = MindBrain.DuelAccuracy(profile, s.Rng);
d.BotSlapperAtMs = SlapDuelEngine.PressTimeForAccuracy(d.Spec, d.Spec.Slapper, acc, d.StartsAtMs + BotBrain.DuelReactionMs(s.Rng), s.Rng);
```

The same applies for the defender side. Story gods keep their powers (Iron Palm, Slow Needle…) through the existing power code.

### Match end: persist

```csharp
await store.SaveFingerHistory(humanId, botState.Histories[humanId]);   // finale: any one god's copy
```

## 3. What to persist per player

| Field (story progress, Postgres) | Type | Notes |
|---|---|---|
| `finger_history` | `jsonb` (`OpponentHistory`) | One per player, shared by all minds. Written after every story match (win or lose); read and `CarryForward(0.5)` at the next story match start. ~1 KB |

There is no per-mind or per-level history and no per-match state to persist: style switching is derived from
`(SelfId, MatchSalt, RoundIndex)` and the rest lives in the dictionary you keep in memory for the match. For a replay or
audit, the inputs (the view, the histories at round start and the seed) reproduce every choice. Saving a
`history.Clone()` per round is optional.

The `Frequency`/`Markov` minds are the ones that use history across matches (§6 of docs/story-mode.md). With the carry
weight 0.5, a pattern the player showed in the last match is already partly known in round 1 of the next (tested in
`MindBrainTests.Observe_round_records_every_opponent_and_a_carried_history_helps_from_round_one`).

## 4. Notes for the story engineer

* **The finale's win condition.** In elimination the last player left is the loser. Against four M16 gods a random player is
  left last about 73% of the time, a casual player about 50%, a Smart player about 22% (a fair seat is 20%). The table
  says "last one standing". Pick a rule that counts escaping, for example "escape before the end" for ★, "escape first or
  second" for ★★ and "escape first" for ★★★. See docs/story-mode-balance.md §4.
* **Match length.** Against an unpredictable opponent no finger hits more than about one round in five, so a first-to-5
  story match lasts about 30 rounds. With 20 s + 15 s + 7 s phases that is 20 minutes. Consider shorter phases for story
  matches, a lower score to win in the later chapters, or lock-early bonuses.
* **Hints.** Full = `Opponents` plus `Rows`; Partial = `Opponents` only; Whisper ×N = Full on demand, counted server side;
  None = nothing.
* **Third Eye** is the only time a mind sees a hidden finger, and it is announced (existing code).
* **Cost.** About 20–120 µs per `ChooseFinger` and 30–200 µs per `ChooseTarget` for the mixed minds, a little more at a
  5-seat table. Nothing is cached between calls.

## 5. How the minds work (short)

* **Prediction** of each opponent's finger, restricted to their legal fingers:
  * `None`: uniform 0–5, ignoring no-repeat.
  * `Legal`: uniform over legal fingers.
  * `Frequency`: Laplace-smoothed counts.
  * `Markov`: transition counts from their previous finger, blended with Frequency by `n/(n+3)` so thin data backs off.
  * `Aim`: the player lays a finger that can make their own number against uniform opponents and avoids handing out
    others' numbers. It comes in a soft and a sharp version.
  * `Mixture`: Legal, Frequency, Markov and both Aim models, weighted by `exp(decayed log-likelihood)` (decay 0.85 per
    finger).
  * Non-mixture minds blend Aim in with weight `AimRead`.
* **Value of a finger** `f` = P(`f` + others = own target) − λ·P(`f` + others = an opponent's target). With several
  opponents the others' total is the convolution of their predictions.
* **Decision.**
  * `Random`.
  * `Weighted`: softmax of value / `Temperature`.
  * `BestResponse`: argmax, ties at random.
  * `Mixed` (1v1): a restricted Nash response. Regret matching+ (120 iterations, linear averaging) on the finger game, both
    targets and both legal sets, against an opponent who plays the prediction with weight `trust` and a free adversarial
    strategy otherwise. `trust = clamp(Trust + 1.5·(mixture − legal log-likelihood per finger)) · exp(−30·max(0, gap − 0.03))`,
    floored at 0.02.
  * `Mixed` at a group table: a low-temperature softmax over values.
  * Then the `Habit` weights multiply the distribution, and `Epsilon` mixes in uniform-legal.
* **Target.**
  * `Random`.
  * `Likely`: sampled ∝ P(total) under its prediction.
  * `BestResponse` (1v1): the target with the best value of the finger game that follows. Against the opponent's locked
    target, or, if they haven't locked yet, against the most likely remaining total (what a human tends to take). Mixed
    minds value it with a short regret-matching solve.
  * `BestResponse` (group): max value over its fingers.
* **Style (M15, M16).** Per round, from a stable hash of `(SelfId, MatchSalt, RoundIndex)`:
  * `exploit`: trust +0.2, deny −0.2;
  * `balanced`: as configured;
  * `guarded`: trust ×0.5, deny 1.
* **Group awareness (M16).** Models every opponent separately and denies all their numbers. Other minds at a group table
  treat opponents as uniform-legal, play only for their own number, and `Mixed` falls back to `Weighted`.

## 6. Changes from the first design (docs/story-mode.md §4.3, now updated)

* **New `AimRead` parameter and an Aim model in the mixture.** "They will lay the finger that makes their number" is the
  heart of the mind game, and without it the ladder had a cliff: M1–M9 never beat a player who simply aims, and M10 beat
  them almost always. Mid-ladder minds now read aim a little more at each level.
* **New `Trust` parameter and a "being read" signal (`PayoffGap`).** A plain mixed strategy over a confident model was as
  exploitable as best response. Restricted Nash with a trust that falls when the player beats the model fixes it.
* **ε re-tuned** (mid-ladder up to .33–.5, top unchanged at .03–.05). Trembling is the cleanest difficulty knob, and the
  top gods keep it low because uniform trembles are what a sharp player feeds on. With ε = 0, M12 beats even the oracle
  Exploiter about two times in three.
* **`ObserveRound` takes the profile and the whole round.** It needs the mind's own strategy to measure the payoff gap.
  `ObserveFinger` remains for profile-free tracking.
* **M16 = M15 in 1v1.** Group awareness only matters at a group table.
