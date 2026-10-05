# Story Mode: When the Gods Came Down to Count

**Status:** design contract for engineering, art and writing. Owner brief: *"Add a story mode about some gods that came to earth to organize duels and the users must participate in the game to save their clans. The user will face a different opponent in each level, each one more difficult than the other. The beauty of the game is in the mind game: knowing that your opponent can't repeat their last move, and calculating their possible fingers to match the number the user chooses."*

## 1. Premise

Every hundred harmattans the sky over the land thins, and the gods remember how much they love a good count. This year five of them step down through the dust, bored of eternity, and announce a tournament: **the Count of the Gods**. Every clan must send a champion. A clan whose champion falls has its name "counted into silence": its songs, its market days and its drums go quiet until a champion wins them back.

The player is that champion. They pick a clan, face the gods' heralds and then the gods themselves, and slap their way, one finger at a time, to the Council of the Count, where all the gods sit at one table.

The gods are **original characters**, inspired by the feel of Nigerian storytelling. They are not the deities of any living religion; do not use the names of real orishas, alusi or other worshipped figures. (Cultural review, BUILD.md R3, applies to this content too.)

## 2. Clans (the player picks one; it can be changed before Chapter 2 only)

| Id | Clan | Their craft | Colour | Saved-clan reward |
|---|---|---|---|---|
| `clan-indigo` | Indigo Clan | dyers of the hill pits | indigo `#3B4BA8` | Adire Indigo hand |
| `clan-bronze` | Bronze Clan | casters of the old city | bronze `#B07A3A` | Benin Bronze hand |
| `clan-palmwine` | Palm-Wine Clan | tappers of the tall palms | palm green `#2E8B57` | Owambe Gold hand |
| `clan-harmattan` | Harmattan Clan | riders of the dry wind | dust ochre `#C9A25C` | Durbar Royal hand |
| `clan-creek` | Creek Clan | fishers of the mangrove creeks | creek teal `#1F8A8A` | Akwete hand |
| `clan-kola` | Kola Clan | traders of the long roads | kola red `#B2443A` | Uli Artist hand |

The clan shows on the profile, in the match HUD and on a **Clan Board**: a live ranking of clans by the total story stars of their members (Redis sorted set, pushed in real time like the leaderboard).

## 3. The gods and their ladder (16 levels)

Each chapter has two **heralds** (champions of clans that already fell, now bound to serve the god) and then the **god**. The finale is a five-seat elimination table against four of the gods.

| # | Level | Opponent | Mind (see §4) | Score to win | Hints | Powers (opponent) |
|---|---|---|---|---|---|---|
| 1 | Ch.1 The Market Gate | Herald **Dimeji the Drum Boy** | M1 | first to 2 | Full | – |
| 2 | | Herald **Iya Bisi of the Stalls** | M2 | first to 2 | Full | – |
| 3 | | God **Kpàtá, the Gecko of Small Lies** | M3 | first to 3 | Full | Shapeshift ×1 |
| 4 | Ch.2 The Dusk Creek | Herald **Tamuno the Ferryman** | M4 | first to 3 | Full | – |
| 5 | | Herald **Ebiere of the Nets** | M5 | first to 3 | Full | – |
| 6 | | God **Ìrọ̀lẹ́, Lady of the Dusk Tide** | M6 | first to 3 | Partial | Third Eye ×1 |
| 7 | Ch.3 The Forge Hills | Herald **Garba the Bellows** | M7 | first to 3 | Partial | – |
| 8 | | Herald **Hauwa of the Anvil** | M8 | first to 3 | Partial | Iron Palm ×1 |
| 9 | | God **Sarkin Yatsu, King of Fingers** | M9 | first to 3 | Partial | Slow Needle ×2, Iron Palm ×1 |
| 10 | Ch.4 The Harmattan Court | Herald **Obinna the Scribe** | M10 | first to 3 | Partial | – |
| 11 | | Herald **Adaeze of the Scales** | M11 | first to 3 | Whisper ×3 | Double Slap ×1 |
| 12 | | God **Ẹlẹ́rìí Mẹ́ta, the Three-Eyed Witness** | M12 | first to 3 | Whisper ×3 | Third Eye ×2 |
| 13 | Ch.5 The Hall of Numbers | Herald **The Twin Counters** | M13 | first to 3 | Whisper ×2 | Shapeshift ×1 |
| 14 | | Herald **Ọ̀rẹ́, the Last Champion** | M14 | first to 3 | Whisper ×2 | Coin Leech ×1 |
| 15 | | God **Nna Ọnụọgụ, Father of Numbers** | M15 | first to 3 | Whisper ×1 | Third Eye ×1, Shapeshift ×1, Iron Palm ×1 |
| 16 | Finale: The Council of the Count | Kpàtá, Ìrọ̀lẹ́, Sarkin Yatsu, Ẹlẹ́rìí Mẹ́ta (group elimination, board 0–25) | M16 for all | last one standing | None | each god's own powers |

Level *n+1* unlocks when level *n* is won. Losing costs nothing but the duel (the god slaps you, and that is played for coins, see §6) and you can retry at once.

### 3.1 Personalities (for writers and the bot "tells")

- **Kpàtá, the Gecko of Small Lies.** A chatty trickster with a tail that grows back after every lie. Talks constantly, gives away his plans, and is mostly lying. His tell: he loves the closed fist (0) and the full hand (5) and pretends he doesn't.
- **Ìrọ̀lẹ́, Lady of the Dusk Tide.** Calm and patient. She watches what you do and gives it back to you: she learns your favourite fingers.
- **Sarkin Yatsu, King of Fingers.** A proud, booming king who wears a ring on every finger. He reads rhythms: if you answer a 2 with a 4, he notices.
- **Ẹlẹ́rìí Mẹ́ta, the Three-Eyed Witness.** A silent judge with a third eye. She has no tells; she plays the best mixed strategy and grabs the likeliest totals first.
- **Nna Ọnụọgụ, Father of Numbers.** The oldest god, gentle and terrifying. He combines everything, changes style between rounds, and only rarely makes mistakes.

Each god and herald needs: a one-line title, a 2–3 line intro speech, a taunt shown when they win a round, a line when they lose a round, a defeat speech, and (gods only) a "bow" line when the player wins, which unlocks the god as a playable character (§6).

## 4. The mind game

### 4.1 What the player can know

Everything here is public information under the existing rules; the server already exposes it in `RuleSnapshot` and the round results:

- An opponent **cannot repeat their last finger**, so after round 1 each opponent has five legal fingers, not six.
- My target **T** is hit when `my finger + their finger = T`. For each of my legal fingers `g`, the opponent finger that would hit my number is `T − g`. That finger may be **impossible** (outside 0–5, or the one they just played).
- The opponent's target **U** is hit when `my finger + their finger = U`. For each of my fingers, `U − g` is the opponent finger that would give *them* the round.

The player's skill is choosing `T` and `g` so that the opponent's likely fingers land on `T` and avoid `U`.

### 4.2 The Oracle's Whisper (hint panel)

A panel in story matches (and, smaller, in normal 1v1 matches as a toggle) that teaches this:

- **Full** (levels 1–5): shows the opponent's forbidden finger ("Dimeji can't play 3 this round"), their legal fingers, and for each of my legal fingers: the opponent finger needed for my number, whether it is legal, my hit chance if they play uniformly among their legal fingers, and a red warning when that finger hands them their number.
- **Partial** (levels 6–10): shows only the forbidden finger and the opponent's legal fingers. The player does the arithmetic.
- **Whisper ×N** (levels 11–15): no panel; the player can open the Full panel N times per match.
- **None** (finale).

### 4.3 Opponent minds (the bot AI)

A **mind** is a set of parameters for a decision policy that works from the same `RuleSnapshot` a human gets and goes through the same validation path. It never sees hidden information (the only exception is the announced Third Eye power, which is a public, logged use). Difficulty comes from how well a mind models the player, how little it leaks, and how fast it claims the best totals.

| Parameter | Meaning |
|---|---|
| `Epsilon` | chance of a uniformly random legal move |
| `Habit` | weights on its own fingers (its "tell"), e.g. Kpàtá favours 0 and 5 |
| `Model` | how it predicts the player's finger: `None` (ignores them), `Legal` (uniform over the player's legal fingers, so it knows the no-repeat rule), `Frequency` (learns the player's finger frequencies in this match and across the player's story history), `Markov` (conditions on the player's previous finger: "after a 2 they play 4"), `Mixture` (blend of the above plus an "Aim" model, weighted by how well each has predicted so far) |
| `Decision` | how it turns predictions into a move: `Random`, `Weighted` (softmax over expected value with temperature `Temperature`), `BestResponse` (argmax), `Mixed` (an equilibrium-style mixed strategy: regret matching over the finger game, given both targets and both legal sets, against a player who follows the prediction with weight `Trust` and plays adversarially otherwise; hard to exploit) |
| `Deny` | weight λ on not handing the player their number: value of finger `f` = P(hit own target) − λ·P(player hits theirs) |
| `AimRead` | for the non-mixture minds: how much it assumes you lay a finger that can make *your* number (blended into its prediction once targets are locked). The mixture minds learn this weight from your play |
| `Trust` | `Mixed` only: how much it believes its prediction (restricted Nash response: it best-responds to the prediction with this weight and guards against an adversary otherwise). Rises when the player proves predictable, falls when the player does better against it than its model expected |
| `TargetPolicy` | `Random`, `Likely` (most probable totals), `BestResponse` (target with the best value of the finger game that follows, given its finger options and the player model) |
| `LockSpeed` | how quickly it locks its target; fast minds grab the best totals before the player (targets are unique per round). Slow 7–13 s, medium 3.5–7.5 s, fast 1.8–4 s, fastest 0.7–2 s |
| `DuelAccuracy` | mean and spread of its slap-duel timing |

The 16 minds, tuned by simulation (results and how to rerun: docs/story-mode-balance.md; code: `backend/src/AfterRound1.Rules/Bots/MindProfile.cs`; API contract: docs/story-mode-minds.md). Habit weights multiply its finger probabilities (strong ×4, medium ×2.5, weak ×1.3–1.5). ε is the main difficulty knob: the mid-ladder minds read well but tremble often; the top gods barely tremble.

| Mind | Epsilon | Habit | Model | AimRead | Decision (T) | Deny | Target | Lock | Trust | Duel acc. (sd) |
|---|---|---|---|---|---|---|---|---|---|---|
| M1 | 1.0 | – | None | 0 | Random | 0 | Random | slow | – | .40 (.20) |
| M2 | .5 | strong (2, 3) | None | 0 | Weighted (.10) | 0 | Random | slow | – | .45 (.19) |
| M3 | .3 | strong (0, 5) | Legal | 0 | Weighted (.08) | 0 | Likely | slow | – | .50 (.18) |
| M4 | .25 | medium (1, 4) | Legal | 0 | Weighted (.07) | .2 | Likely | medium | – | .52 (.17) |
| M5 | .2 | medium (3) | Frequency | .1 | Weighted (.06) | .3 | Likely | medium | – | .55 (.16) |
| M6 | .5 | weak (2) | Frequency | .2 | Weighted (.04) | .4 | BestResponse | medium | – | .60 (.15) |
| M7 | .4 | weak (4) | Markov | .3 | Weighted (.05) | .4 | BestResponse | medium | – | .60 (.15) |
| M8 | .38 | weak (1) | Markov | .4 | Weighted (.03) | .5 | BestResponse | medium | – | .63 (.14) |
| M9 | .33 | weak (4, 5: ringed fingers) | Markov (backs off to Frequency) | .5 | BestResponse | .5 | BestResponse | fast | – | .68 (.12) |
| M10 | .25 | – | Mixture | learned | Weighted (.03) | .6 | BestResponse | fast | – | .68 (.12) |
| M11 | .2 | – | Mixture | learned | Mixed | .6 | BestResponse | fast | .6 | .70 (.11) |
| M12 | .12 | – | Mixture | learned | Mixed | .7 | BestResponse | fastest | .6 | .75 (.10) |
| M13 | .08 | – | Mixture | learned | Mixed | .7 | BestResponse | fastest | .65 | .75 (.10) |
| M14 | .05 | – | Mixture | learned | Mixed | .8 | BestResponse | fastest | .65 | .78 (.09) |
| M15 | .03 | – | Mixture, switches style each round (exploit / balanced / guarded) | learned | Mixed | .8 | BestResponse | fastest | .7 | .82 (.08) |
| M16 | .03 | – | Mixture (group-aware), switches style | learned | Mixed | .8 | BestResponse | fastest | .7 | .82 (.08) |

The `Mixture` blends five predictors of the player's next finger, weighted by how well each has predicted them recently: Legal, Frequency, Markov, and two "Aim" models (the player lays a finger that can make their own number against a uniform opponent; a soft and a sharp version).

Group play (finale): the expected-value calculation runs over every opponent's predicted finger distribution (convolution, as `TargetDistribution` already does).

## 5. Screens

1. **Story hub**: a journey map across five regions (market, creek, forge hills, harmattan court, hall of numbers) with level nodes, stars, locks and the current clan banner. A "Clan Board" tab.
2. **Clan choice**: six banners with a line each; confirm.
3. **Level intro**: a dialogue scene (portrait, name, typewriter text, tap to continue), then the opponent card: mind hint ("Kpàtá loves the closed fist… or says he does"), powers, score to win, hint level, and stakes notice.
4. **Match**: the normal match screen plus the Oracle's Whisper panel and the opponent's taunts as speech bubbles on round results.
5. **Result**: win or lose dialogue, stars, rewards, unlocks, next level or retry.
6. **Epilogue**: after level 16: the clan's name is sung again; credits roll over the gods bowing.

Every dialogue line is skippable; text is data (seeded in code, served by the API) so it can be edited later.

## 6. Rules, rewards and stakes

- Story levels are 1v1 computer matches (finale: group elimination) using the standard rules: board 0–5×players, no repeated finger, unique targets. Story phases are quicker (15 s target, 10 s finger) and scores to win are 2–4, so a level takes about 5–10 minutes. Admins can tune each level (mind, score to win, timers) without a code change.
- **Finale win:** escaping the table at all wins (★); escaping first or second ★★; escaping first ★★★. The last player left loses and is slapped by the champion.
- **Stars:** ★ win; ★★ win with the opponent on at most half the score to win; ★★★ win with the opponent on at most one round. With a score to win of 2 or 3 every win would be ★★★, so there ★★★ needs a clean sheet (2–0 or 3–0) and 2–1 / 3–1 are ★★.
- **First clear:** Game Coins `40 + 20 × chapter` (gods ×2), Round Points as for a computer match win. Replays pay normal computer-match rewards. Rewards go through the ledger with idempotency keys (`story:{player}:{level}:first`).
- **Gods bow:** beating a god for the first time unlocks that god as a playable (diabolical) character in the player's inventory.
- **Saving the clan:** beating the finale grants the clan's hand (§2) and marks the clan as saved on the player's profile.
- **Slap duels are on, for coins (Stakes).** When the player loses, the god or herald slaps them and takes coins (normal caps, protected floor). When the player wins, they slap the god and take coins from the gods' purse (daily bot-winnings cap).
- **Story progress** (clan, unlocked level, stars and best score per level, first-clear flags, finger history used by `Frequency`/`Markov` minds) is stored in Postgres per player.
