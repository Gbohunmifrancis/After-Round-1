# After Round 1 — Slap Duel & Hand Armory: Build Document

**Status:** Draft v1.0 for engineering, design, product and legal review
**Date:** 4 October 2026
**Depends on:** BRD, TRD, `game-modes-and-number-economy.md`, the current .NET 10 API and Next.js client in this repo
**Assets:** `frontend/public/assets/armory/` (generated), `docs/slap-duel/` (sheets and mockups), `tools/armory/` (generator)

![Mockups: Armory, hand detail, slap gauge, hit, dodge](mockups/overview.jpg)

---

## 0. Owner decisions (October 2026): these override the sections below

The game owner settled the open questions. The code in `backend/` implements this version. Where an older section disagrees, this one wins.

| Topic | Decision | Where in code |
|---|---|---|
| When slaps happen | **Only at the end of a match, and only because someone lost.** There are no per-round duels. | `MatchOrchestrator.Duel.cs` `BeginSlapPhaseOrComplete` |
| 1v1 | The match winner slaps the loser once. | same |
| Group rooms | **Elimination.** Whoever hits the target "escapes": they leave the table and spectate. Play continues until one player is left (or the round cap, 40 by default). Then the **champion** (first to escape) slaps every loser, last place first. | `RulesEngine.ResolveElimination` |
| Coins | **Paid to the slapper** (taken from the loser) in every duel, people and bots alike (Stakes is the default everywhere; Practice is opt-in per room). Bots pay from a house purse (topped up to 10,000) and a player's winnings from bots and guests share a cap of 300 a day. The per-duel cap (60), daily loss cap (300) and protected floor (50) still apply. | `ResolveDuel`, ledger reasons `slap_loss` / `slap_win` |
| Default mode | Stakes everywhere: rooms, challenges, computer and story matches. Ranked rooms have powers off. | `Ruleset` |
| Win prize | Scales with the weight of the room: each human opponent counts 1, each bot 0.5, minimum 1. Prize = base 1v1 prize × weight. | `MatchOrchestrator.RoomWeight` |
| Target board | Proportional to the table: raw totals **0 to 5 × active players** (two players 0–10, five players 0–25). The last-digit mapping is gone from the default rulesets (ruleset version 2). | `Ruleset.OneVsOne` / `Group` |
| Diabolical characters and hands | Some characters and hands carry special powers that bend the rules (table below). Powers work in **casual rooms only**, are **off in ranked**, and **every use is announced to the whole table**. | `Rules/Powers.cs` |
| Bots | Every computer opponent is a named **character** that admins create, rename and retire. One persistent bot player per character; it appears in the directory and on the leaderboard. | `ContentService.BotFor` |

Switches: `FeatureFlags:SlapDuelEnabled` turns duels off everywhere; a room's `slapDuel: "Practice"` makes that room coin-free. Sections 2–4 below are the original draft and are superseded where they disagree with this table (Practice default, burning coins, Practice-only computer matches).

### 0.0 Needle speed comes from the hand (owner decision)

The green (Perfect) band is ±1.5% of the gauge (Great ±5%, Good ±12%), so a perfect press is extremely hard. Each player's needle sweeps at the speed of **their own hand**, for the slapper and the dodger alike: one sweep takes 280 ms on the free Classic Palm, rising with the square root of the hand's price to 1,100 ms at 25,000 coins, and hands with powers are a further 15% slower (`Rules.HandNeedle`; repricing a hand in the admin changes its speed). Slow Needle slows its holder's own needle by a further 35%. The shop and the duel label each hand Insane, Fast, Quick, Steady or Calm.

Bots time their presses like people: they aim for the middle of the green and miss by a timing wobble set by their skill (≈30 ms for a sharp bot, ≈60 ms for a chill one), so a cheap hand is as hard for them as for a person. Simulated perfect-press rates (person with ±45 ms timing / best bot): Classic 7% / 12%, Chalk Dust 12% / 18%, Adire Indigo 19% / 30%, Benin Bronze 28% / 45%, Nsibidi Ebony 32% / 51%.

### 0.1 Powers

| Power | Type | Effect | Default uses per match |
|---|---|---|---|
| Third Eye | Active | After an opponent locks their finger, see the value they locked. | 1 |
| Shapeshift | Passive | If your total is one away from your target, your finger silently changes by ±1 (legal values only) to make it hit. | 1 |
| Iron Palm | Passive, in duels | A slap that would land against you is turned into a dodge. | 1 |
| Double Slap | Passive, in duels | Your landed slap counts 1.5× intensity (capped at 1). | 2 |
| Coin Leech | Passive, in duels | Your landed slap takes 1.5× coins, and the per-duel cap is 1.5× too. | 1 |
| Slow Needle | Passive, in duels | Your opponent's gauge runs 1.35× faster. | 3 |

Seeded diabolical content: The Conductor (Third Eye, Shapeshift), Madam Koi-Koi (Iron Palm, Coin Leech), Sukur Iron hand (Iron Palm), Nsibidi Ebony hand (Slow Needle, Double Slap). Admins add more from the dashboard.

---

## 1. Summary

When a round ends, the winner slaps the loser's hands. The loser holds both hands out pressed palm to palm, as in prayer, but pushed forward sideways: fingers straight and together pointing at the slapper, thumbs on top, the back of the hand facing out (the owner's reference pose, see `preview/`). The winner slaps the back of the hand. Both players then race a fast-moving timing gauge. The slapper presses to strike, the loser presses to dodge, and whoever times their press better wins the exchange.

- If the **slapper** times better, the slap lands. The loser is debited Game Coins in proportion to the slap's intensity and to the two players' hands.
- If the **loser** times better, they pull their hands away. The slap hits the table and nobody loses coins.

Players collect **heritage hands** from across Nigeria's six geopolitical zones. Hands come in five tiers, from Common to Mythic. Higher tiers hit harder (**Power**) and absorb more (**Guard**). The first set of 15 hands, with all their poses, is generated and in the repo.

---

## 2. Decisions leadership must make before this ships

This feature collides with two principles already written into the BRD. The build below is designed so each risk can be switched off by configuration, but someone has to own the call.

| # | Risk | Why it matters | What this build does about it | Decision needed |
|---|---|---|---|---|
| R1 | **Pay-to-win.** Hands bought with Game Coins (and so with money) hit harder and lose less. | BRD §7: *"The business will not sell … hidden probability advantages."* A paid edge in a coin contest undermines trust. | Power and Guard affect **coins only, never Round Points or leaderboard rank**. Stats are shown openly. The tier advantage is capped at about 1.55× and is smaller than the timing skill swing of 4× plus dodging. Every hand can also be **earned through play**. An optional "fair hands" bracket can match players by tier. | Accept the coin-only edge, or ship duels with stats equalised (cosmetic hands only). |
| R2 | **Wagering.** Players lose purchased currency based on the outcome of a contest with a timing element. | BRD out-of-scope: *real-money wagering*. In Nigeria, staking items of value on outcomes may fall under lottery or gaming regulation (federal National Lottery Regulatory Commission; state bodies such as the Lagos State Lotteries and Gaming Authority). | By default, debited coins are **burned** (removed from the economy), not paid to the winner. Coins remain non-redeemable. Losses are capped per duel and per day, and a protected balance floor is never touched. Coin stakes are an opt-in room mode, off in ranked and in computer matches. | Legal sign-off on: stakes mode at all; burn vs. pay the winner; minimum age for stakes rooms (recommend 18+, while the current sign-up allows 13+). |
| R3 | **Cultural content.** Hands are named after living heritage: Benin Bronze, Nok, Uli, Nsibidi, Lalle, Durbar, Adire, Sukur, Akwete and Tiv Anger cloth. | The design system already requires local creative review. Some of these, such as Nsibidi, Benin Bronzes and Uli, are sacred, restricted or tied to restitution debates. | The glyphs, lines and patterns are **original and invented**, not copies of real Nsibidi signs or specific artefacts. Names and blurbs are drafts. | Cultural consultant review of names, blurbs and visuals before release. |
| R4 | **Slapping as a mechanic.** | It is a beloved childhood game, but "slap the loser" content needs a light, playful tone. | Cartoon clay hands, comic "PAH!" effects, no faces hit, no pain imagery. Duels can be turned off per room. | Confirm the tone with marketing and moderation. |

**Recommended launch path:** ship **Practice duels** (no coins) together with the **Armory** first. Turn on **Stakes** only after R1, R2 and R3 are signed off.

---

## 3. Player experience

### 3.1 Timeline of one round

```
… Reveal (7.0s) ─▶ Duel intro (1.2s) ─▶ Gauge live (≤2.5s) ─▶ Resolve (1.8s) ─▶ next round
                     hands rise          both press once        PAH! or WHIFF!
                     slapper winds up                           coins fly, rating stamp
```

A duel adds about 5.5 seconds per round. Rounds where nobody hit the total have no duel.

### 3.2 Room setting: `Slap Duel`

| Value | Who can pick it | Coins | Notes |
|---|---|---|---|
| **Off** | Any room; forced in ranked | – | Today's game, unchanged. |
| **Practice** (default) | Casual rooms, 1v1 challenges, computer matches | No debit | Full animation, ratings and stats; no economy effect. |
| **Stakes** | Casual human-only rooms, behind `SlapDuel:StakesEnabled` | Debit with caps | Shown on room cards with a coin badge. Each player confirms "Slap Stakes on" when joining. Age-gated per R2. |

### 3.3 Who slaps whom

- **1v1:** the round winner slaps the loser. Unique targets mean at most one player can hit.
- **Group:** each loser is paired with one winner. Losers are dealt to winners round-robin in seat order, starting after the last winner who slapped. Extra winners sit the duel out. All duels run **at the same time**, each pair with its own gauges. Other players watch the duel nearest to them.
- **Nobody hit:** no duel.
- **Left or disconnected loser:** counts as pressing nothing (accuracy 0), so the slap lands if the slapper presses.
- **Left or disconnected slapper:** no slap.

### 3.4 Screens

Mockups are in `docs/slap-duel/mockups/`. Open `mockups.html?screen=armory|detail|duel|hit|dodge`, or view the JPGs. The layouts follow the existing 9:16 frame from `wireframes.md`.

**S1 — Hand Armory (shop tab).**
- *Top:* HUD with coins and level, then the eyebrow "Hands of Nigeria" and the title "Hand Armory".
- *Main:* tier filter tabs (All, Common, Rare, Epic, Legendary, Mythic) over a two-column grid of hand cards. Each card shows tier ribbon, hand art with a tier-coloured aura, name, region and zone, Power and Guard bars, and price or "Owned/Equipped".
- *Sort:* by tier (default), price or zone.
- *States:* owned, equipped, locked by level, event-only, can't afford.

**S2 — Hand detail.**
- *Top:* back button, tier chip, name and region.
- *Main:* a large 3D-tilting hand, with a pose strip below (fist, 2, guard, slap) that previews each pose on tap.
- *Stats panel:* Power and Guard with a plain-language explanation that timing still decides who lands the hit.
- *Copy:* a heritage blurb (one line, culturally reviewed).
- *Bottom:* `Buy · 12,000` or `Equip`, plus an "Earn it" line naming the free unlock path.

**S3 — Duel: slapper view.**
- *Top:* round chip "Round 3 · You won", title **"Oya, slap am!"** and a one-line instruction.
- *Main:* the 3D table, with the duel played side-on across its centre. The guard (hands held out sideways, fingers pointing at the slapper) is on the right with the defender's name, hand and Guard value. The slap hand is wound up on the left with the slapper's name, hand and Power value. The positions stay the same in both views; the name tags say who is who.
- *Gauge:* a wide bar with zones Weak, Good, Great, Perfect, Great, Good, Weak. A white needle sweeps back and forth. The Perfect zone is centred at a server-chosen point, so it moves each duel. Below it, a thin read-only bar shows the opponent's needle and the time left.
- *Bottom:* one huge **SLAP!** button. Tapping anywhere on the gauge also counts.

**S4 — Duel: loser view.** Same layout, mirrored:
- Title **"Hold your hands out…"** with the instruction "Dodge when the needle hits the green".
- The guard is yours; the layout is unchanged.
- The button is a blue **DODGE!**

**S5 — Resolution.**
- *Hit:* the slap lands with a "PAH!" burst, screen shake, a red flash on the back of the hand and a rating stamp (Perfect, Great, Good or Weak). A coin-loss chip flies off the loser's HUD, for example "−24". A breakdown panel shows the timing comparison and the formula with real numbers.
- *Dodge:* the defender's hands snap back with a "WHIFF!" swoosh, the slapper's hand hits the table, and "0 coins lost" appears.
- *Glancing (tie):* a small "pap" and half intensity.
- *Bottom:* `Next round ›`. The next round also starts automatically from server time.

**S6 — Result screen addition.** A "Slap record" row shows slaps landed, dodges, and coins lost or burned this match.

**S7 — Room / challenge setup addition.** A `Slap Duel: Off / Practice / Stakes` selector with a fairness note. Stakes is hidden when disabled or not permitted.

---

## 4. Rules

### 4.1 The gauge

The gauge position is a pure function of server time, so the server can recompute any press exactly.

```
phase(t) = ((t − startsAt) / periodMs) mod 2
p(t)     = phase < 1 ? phase : 2 − phase          // triangle wave in [0,1]
```

| Parameter | Default | Notes |
|---|---|---|
| `periodMs` | 900 | One sweep from left to right. Identical for both players in a duel. Never varies by hand. |
| `windowMs` | 2,500 | How long the gauge stays live. |
| `zoneCenter` | uniform in [0.30, 0.70] | Drawn from the duel seed so players can't learn one fixed spot. Shared by both players' gauges. |
| Rating bands (distance from centre) | Perfect ≤ 0.05 · Great ≤ 0.14 · Good ≤ 0.26 · otherwise Weak | Shown on the bar. |
| Presses | exactly one per player per duel | Later presses are rejected. |

**Accuracy** for a press at position `p` is `a = 1 − |p − c| / max(c, 1 − c)`, which falls between 0 and 1. No press means `a = 0` and the rating "Frozen".

### 4.2 Resolution

Let `aS` be the slapper's accuracy and `aD` the defender's.

| Condition | Outcome | Intensity `I` |
|---|---|---|
| `aD > aS + 0.01` | **Dodged** | 0 |
| `|aS − aD| ≤ 0.01` | **Glancing** | `aS × 0.5` |
| `aS > aD + 0.01` | **Hit** | `aS` |
| Slapper did not press (`aS = 0`) | **No slap** | 0 |

"The user with the most perfect and timely gauge gets to hit or dodge" is exactly the first and third rows.

### 4.3 Coin debit

```
raw    = BaseCoins × I × Power(slapper hand) ÷ Guard(defender hand)
debit  = min( round(raw), PerDuelCap, DailyCap − lostToday, balance − ProtectedFloor )   (never below 0)
```

| Config (`SlapDuel` section) | Default |
|---|---|
| `BaseCoins` | 20 |
| `PerDuelCap` | 60 |
| `DailyLossCap` | 300 per player per UTC day |
| `ProtectedFloor` | 50 coins that duels can never take |
| `CoinDestination` | `Burn` (alternatives `Winner` and `Split:50`, which need legal sign-off; see R2) |
| `MinStakesBalance` | 100 to join a Stakes room |

**Worked examples** (Base 20):

| Slapper hand / timing | Defender hand / timing | Outcome | Debit |
|---|---|---|---|
| Durbar Royal (P 1.42), 0.96 Perfect | Tiv Anger (G 1.12), 0.71 | Hit | 20 × 0.96 × 1.42 ÷ 1.12 = **24** |
| Classic (P 1.00), 0.55 Good | Benin Bronze (G 1.50), 0.30 | Hit | 20 × 0.55 × 1.00 ÷ 1.50 = **7** |
| Nsibidi Ebony (P 1.55), 1.00 Perfect | Classic (G 1.00), 0.00 frozen | Hit | 20 × 1.0 × 1.55 = 31 → **31** (cap 60) |
| Benin Bronze, 0.64 | Durbar Royal, 0.88 Great | Dodged | **0** |
| Ankara (P 1.12), 0.70 | Ankara (G 1.12), 0.70 | Glancing | 20 × 0.35 × 1.0 = **7** |

**Skill vs. spend.** Across the whole catalog, the hand factor `P/G` ranges from 0.67 (Classic hitting Benin Bronze) to 1.55 (Nsibidi hitting Classic). Timing changes intensity by up to 4× and can cancel the slap entirely through a dodge. A skilled player with the free Classic hand will regularly out-earn a careless Mythic owner.

### 4.4 Computer opponents

Bots use the same server press path as humans. Their accuracy is sampled from the difficulty, clamped to [0, 1], with a reaction delay of at least 250 ms after the gauge goes live.

| Difficulty | Accuracy distribution | Hand |
|---|---|---|
| Chill | N(0.45, 0.20) | Classic |
| Sharp | N(0.65, 0.15) | Rare tier, by seed |
| Oga | N(0.80, 0.10) | Epic tier, by seed |

Computer matches always run duels in **Practice**, so bots never take coins.

---

## 5. Hand Armory catalog

All 15 hands are generated. Stats and prices live in `frontend/public/assets/armory/manifest.json`, which the catalog seed should read.

| Tier | Hand | Heritage (region · zone) | Power | Guard | Price (coins) | Free unlock path (proposal) |
|---|---|---|---|---|---|---|
| Common | Classic Palm | Lagos · South-West | 1.00 | 1.00 | owned | starter |
| Common | Chalk Dust | School compounds · nationwide | 1.05 | 1.05 | 800 | Level 3 |
| Rare | Tiv Anger Palm | Benue · North-Central | 1.10 | 1.12 | 1,800 | 7-day check-in streak |
| Rare | Akwete Weaver | Abia · South-East | 1.12 | 1.10 | 2,000 | Win 10 matches |
| Rare | Ankara Palm | Lagos · South-West | 1.12 | 1.12 | 2,200 | Level 8 |
| Rare | Danfo Night | Lagos · South-West | 1.15 | 1.08 | 2,500 | Land 25 slaps |
| Epic | Lalle Henna | Kano · North-West | 1.20 | 1.22 | 4,500 | Dodge 25 slaps |
| Epic | Uli Artist | Anambra & Enugu · South-East | 1.22 | 1.20 | 5,000 | Level 15 |
| Epic | Adire Indigo | Abeokuta, Ogun · South-West | 1.25 | 1.18 | 5,500 | 10 Perfect slaps |
| Epic | Sukur Iron | Adamawa · North-East | 1.18 | 1.30 | 6,000 | Level 20 |
| Legendary | Owambe Gold | Lagos parties · South-West | 1.32 | 1.30 | 9,000 | Season top 100 |
| Legendary | Nok Terracotta | Plateau & Kaduna · North-Central | 1.28 | 1.42 | 10,000 | Level 25 |
| Legendary | Durbar Royal | Kano & Katsina · North-West | 1.42 | 1.28 | 12,000 | Durbar season event |
| Mythic | Benin Bronze | Edo · South-South | 1.50 | 1.50 | 25,000 | Level 40 or season champion |
| Mythic | Nsibidi Ebony | Cross River · South-South | 1.55 | 1.45 | 25,000 | Level 40 or event |

**Design rules for future hands:**
- Power and Guard must stay within [1.00, 1.60].
- Each tier band increases by about 0.10.
- Every hand must have a free unlock path.
- New hands must preserve zone coverage: every zone already has at least one hand.

**Pricing reality check.** The current coin packs give about 1.5 coins per ₦1. A Mythic at 25,000 coins is therefore roughly ₦16,700. Finance should confirm the price bands; BRD §14 lists "first-year cosmetic catalogue and target price bands" as a leadership decision.

**Migration of the existing shop.** Map `hand-classic` → `classic`, `hand-chalk-dust` → `chalk-dust`, `hand-ankara-palm` → `ankara`, `hand-danfo-night` → `danfo-night` and `hand-gold-palm` → `owambe-gold`. Current owners keep their hands. Anyone who paid less than the new price keeps the item at no extra charge.

---

## 6. Technical design

### 6.1 Rules engine (`AfterRound1.Rules`, pure and deterministic)

New file `SlapDuel.cs`:

```csharp
public sealed record HandStats(string HandId, decimal Power, decimal Guard);
public sealed record DuelConfig(int PeriodMs, int WindowMs, double PerfectBand, double GreatBand, double GoodBand,
                                int BaseCoins, int PerDuelCap, int DailyLossCap, int ProtectedFloor, double TieEpsilon);
public sealed record DuelSpec(string DuelId, string SlapperId, string DefenderId, HandStats Slapper, HandStats Defender,
                              long StartsAtMs, double ZoneCenter, DuelConfig Config);
public enum PressRating { Frozen, Weak, Good, Great, Perfect }
public sealed record PressScore(double Position, double Accuracy, PressRating Rating);
public enum DuelOutcome { NoSlap, Dodged, Glancing, Hit }
public sealed record DuelResult(DuelOutcome Outcome, double Intensity, PressScore Slapper, PressScore Defender, int RawDebit);

public static class SlapDuelEngine
{
    double GaugePosition(long tMs, long startsAtMs, int periodMs);
    double ZoneCenterFromSeed(int seed);                         // uniform in [0.30, 0.70]
    PressScore ScorePress(long? pressMs, DuelSpec spec);          // null = Frozen
    DuelResult Resolve(DuelSpec spec, long? slapperPressMs, long? defenderPressMs);
    int ApplyCaps(int rawDebit, int lostTodaySoFar, long balance, DuelConfig cfg);
    IReadOnlyList<(string Slapper, string Defender)> PairDuels(IReadOnlyList<string> seatOrder, IReadOnlyList<string> winners, int rotationOffset);
    BotPress SampleBotPress(BotDifficulty d, DuelSpec spec, Random rng); // returns a press time, not an accuracy
}
```

### 6.2 Match orchestrator

- Add a new phase **`Duel`** between `Reveal` and the next `TargetSelection`, entered only when `SlapDuel != Off` and the round had a winner.
- On entering, create one `SlapDuelState` per pair with seed, `startsAt = now + 1200ms` (the intro) and `endsAt = startsAt + windowMs`. Then emit `SlapDuelStarted`.
- `PressGauge` stores the first valid press per player. When both have pressed, or at `endsAt + 150ms` grace, resolve, write ledger entries, and emit `SlapDuelResolved`.
- The phase deadline is `max(endsAt) + 1800ms` for the resolve animation, after which the next round starts.
- `deferCelebrations` in the client already holds level-ups until the result screen. Duel coin losses use the same rule and do not show a modal mid-round.

### 6.3 Server-authoritative timing and anti-cheat

Presses are judged on **server time**:

1. The client keeps a clock offset from the `serverTime` on each event (already in `useMatch`), plus an RTT estimate from a SignalR ping every 5 seconds.
2. The client sends `PressGauge(matchId, duelId, clientPressAtServerMs, clientActionId)`.
3. The server computes the accepted time: `t = clamp(clientPressAtServerMs, receivedAt − min(rttEstimate, 250ms), receivedAt)`. A client can claim up to one round-trip of compensation and never more. A press stamped in the future counts as `receivedAt`.
4. A press before `startsAt` is rejected (`DUEL_TOO_EARLY`). A press after `endsAt + 150ms` is rejected (`DUEL_CLOSED`). A second press is rejected (`DUEL_ALREADY_PRESSED`).
5. Analytics flag improbable timing: more than 60% Perfect over 50 or more duels, or press-time variance below human norms. Moderation reviews flagged players; the system never auto-bans.

### 6.4 Data model

| Entity | Fields |
|---|---|
| `HandDefinition` (catalog) | `Id`, `Name`, `Region`, `Zone`, `Tier`, `Power`, `Guard`, `PriceCoins`, `UnlockRule`, `AssetBase`, `Version`, `Enabled` |
| Ownership | Reuses `InventoryItem` (category `HandSkin`). The equipped hand stays `Player.EquippedHandSkin`. |
| `SlapDuel` | `DuelId`, `MatchId`, `RoundIndex`, `SlapperId`, `DefenderId`, `SlapperHandId`, `DefenderHandId`, `HandStatsVersion`, `Seed`, `ZoneCenter`, `PeriodMs`, `StartsAt`, `EndsAt`, `SlapperPress{ServerMs, ClientMs, Accuracy, Rating}`, `DefenderPress{…}`, `Outcome`, `Intensity`, `RawDebit`, `Debit`, `CapApplied`, `Destination`, `LedgerEntryIds`, `Mode (Practice/Stakes)`, `EconomyVersion` |
| `SlapDailyTotals` | `PlayerId`, `DateUtc`, `CoinsLost`, `CoinsBurned`, `CoinsWon` (if transfers are enabled) |
| Ledger reason codes | `slap_debit` (Debit, reference `slap_duel/{DuelId}`, idempotency `slap:{DuelId}:debit`) and `slap_credit` (only when `CoinDestination` pays the winner) |

### 6.5 Real-time protocol

| Direction | Name | Payload |
|---|---|---|
| server → match group | `SlapDuelStarted` | `duelId, slapperId, defenderId, slapperHand{id,power}, defenderHand{id,guard}, startsAt, endsAt, periodMs, zoneCenter, bands, mode` |
| client → server | `PressGauge` | `matchId, duelId, clientPressAtServerMs, clientActionId` → `ActionOutcome` with the player's own `PressScore` |
| server → match group | `SlapDuelPressed` | `duelId, playerId` only (no accuracy, so opponents can't react to it) |
| server → match group | `SlapDuelResolved` | `duelId, outcome, intensity, slapper{accuracy, rating}, defender{…}, debit, destination, formula` |
| server → player | `ActionRejected` | `DUEL_NOT_ACTIVE`, `DUEL_TOO_EARLY`, `DUEL_CLOSED`, `DUEL_ALREADY_PRESSED`, `NOT_IN_DUEL` |

**Opponent-needle privacy.** Each player's needle follows the same shared function, so showing the opponent's needle reveals nothing. Showing their *press* before resolution would, which is why `SlapDuelPressed` carries no position.

**REST additions:**
- `GET /api/v1/armory` returns the catalog with ownership and unlock progress.
- `GET /api/v1/matches/{id}/duels` returns the duel history.
- Admin: `GET /api/v1/admin/slap-duels` (filters: mode, hand, outcome) and `PUT /admin/feature-flags` with `slapDuelEnabled`, `slapStakesEnabled` and `coinDestination`.

### 6.6 Configuration and flags

- `appsettings: SlapDuel { Enabled, StakesEnabled, BaseCoins, PerDuelCap, DailyLossCap, ProtectedFloor, MinStakesBalance, CoinDestination, PeriodMs, WindowMs, Bands {...}, StakesMinAge }`.
- Admin kill switches: `SlapDuelEnabled` turns off all duels; `SlapStakesEnabled` forces Practice everywhere.

### 6.7 Frontend (Next.js)

| Piece | Where | Notes |
|---|---|---|
| Hand catalog and assets | `src/lib/armory.ts` | Typed import of `/assets/armory/manifest.json`. `handPose(id, pose)` returns sprite URLs. Replaces CSS tints with real per-hand art. |
| Armory screens | `src/app/shop/armory/page.tsx`, `src/app/shop/armory/[id]/page.tsx` | Card grid uses `card.webp`; detail uses `fingers-5.webp` with `Tilt` and the pose strip. |
| In-match fingers | `Hand.tsx`, `TableWorld.ts` | Load `fingers-{n}.webp` of each seat's equipped hand instead of the shared renders; `loadHands(handId)` caches per hand. |
| Duel overlay | `src/components/SlapDuel.tsx` | Gauge rendered on canvas at 60 fps from `p(serverNow)`. One big button plus tap-anywhere, and the Space key on desktop. Haptics via `navigator.vibrate(20)` on press and `[30,40,60]` on hit. |
| 3D duel staging | `TableWorld.ts` | New stage `duel`: the defender seat swaps to the `guard` sprite; the slapper seat rises with `slap`. On hit, tween the slapper to the defender with squash, dust burst and camera shake. On dodge, the defender slides back 0.6 units and the slapper hits the board. FX sprites from `/assets/armory/fx`. |
| Sound | `src/lib/sound.ts` | New effects `slapWindup`, `slapCrack` (bright noise burst + body thump), `dodgeWhoosh`, `glancing`, `coinDrain` and a gauge `tick` loop pitched by needle speed. All synthesized, like the existing effects. |
| Accessibility | | Reduced motion keeps the gauge but drops shake, trails and confetti. Ratings are shown as text as well as colour. A "Larger gauge" setting widens the bar. **No difficulty change for accessibility in Stakes** (fairness); Practice can offer a slower sweep. |

---

## 7. Asset inventory (generated)

Location: `frontend/public/assets/armory/` (143 files, about 4.8 MB, lazy-loaded per hand). Preview sheets: `docs/slap-duel/hand-cards.jpg`, `hand-poses.jpg` and `fx-sprites.jpg`.

| Asset | Per hand | Size | Use |
|---|---|---|---|
| `fingers-0.webp` … `fingers-5.webp` | 6 | 384×384, transparent | Finger picker, 3D table seats, reveal |
| `guard-two.webp` | 1 | ≤900 px wide | **Duel guard (default)**: both hands pressed together, held out sideways, fingers pointing left at the slapper, thumbs on top, back of the hand to the camera |
| `guard-one.webp` | 1 | ≤900 px wide | Same pose with one hand (exactly the reference photo) |
| `slap-side.webp` | 1 | ≤900 px wide | Slapper's flat hand, fingers pointing right; animated by rotating about the wrist |
| `duel-anchors.json` | shared | – | Per hand and sprite: wrist pivot, strike point, top edge, fingertips, aspect (fractions of the sprite) |
| `guard.webp` | 1 | ≤640 px wide | *Superseded*: the earlier palms-out guard the owner rejected; kept until the duel ships |
| `slap.webp` | 1 | ≤560 px | Slapper's wind-up and strike, with motion trail |
| `card.webp` | 1 | 600×840 | Armory grid and detail, share card |
| `fx/impact-pah.webp`, `fx/dodge-whiff.webp`, `fx/rating-{perfect,great,good,weak}.webp`, `fx/coin-loss.webp` | shared | – | Duel resolution effects |
| `manifest.json` | – | – | Names, regions, zones, tiers, stats, prices, asset paths |

**How the hands were made** (`tools/armory/`). Every hand starts from the same clay renders, so the poses line up exactly. The generator:
1. Separates the cuff from the skin.
2. Re-maps the skin through a material ramp: chalk, indigo, iron, gold, terracotta, bronze or ebony.
3. Draws a new cuff textile and re-lights it with the original cuff's shading: Anger stripes, Akwete diamonds, Ankara circles, danfo stripes, babban riga embroidery, Uli lines, Adire resist, leather studs, gele weave, terracotta incisions, Durbar embroidery, coral beads or a glyph band.
4. Adds overlays: lalle fingertips and palm bloom, Uli spirals, resist dots, ember sparks, gold foil, firing cracks, bronze patina or glowing invented glyphs.
5. Adds wrist jewellery: brass, silver or gold bangles, or a coral bead strand.

The duel guard pose comes from `duel_pose.py`:
1. It cuts the open-palm render into fingers, thumb and palm.
2. It rotates each finger about its base until the fingers lie parallel and touching, and tucks the thumb along the top.
3. It removes the palm creases, adds knuckle bumps and grafts real nails from the fist render, which turns the palm view into the back of the hand.

`gen.py --duel-only` then applies each hand's skin recipe to it. An animated preview is in [`preview/`](preview/).

Visual hierarchy follows the tier. Commons are plain skin. Rares change the cuff. Epics change the material and add patterns. Legendaries and Mythics get metal or clay finishes, jewellery, aura and particles on the card.

**Still to commission** (not generated here):
1. Rigged 3D hand with the palm-down slap and pull-back animation, to replace the 2D sprites on the table.
2. A recorded "slap" foley pack and crowd reactions for the premium feel.
3. Short heritage notes for the hand detail page, written with the cultural consultants.
4. Event banners for Durbar season and similar events.

---

## 8. Analytics and admin

- **Events:** `slap_duel_started`, `slap_press` (rating, accuracy, latency compensation used), `slap_duel_resolved` (outcome, intensity, debit, cap applied, hand ids, mode), `armory_view`, `hand_purchase`, `hand_equip`, `hand_unlock_earned`.
- **Dashboards:**
  - **Fairness:** win rate of the exchange by tier gap, controlling for timing.
  - **Economy:** coins burned by duels vs. coins issued, daily-cap hit rate, share of players hitting the protected floor.
  - **Engagement:** duel skips, Practice vs. Stakes, rounds per minute before and after launch.
  - **Integrity:** Perfect-rate outliers, latency compensation distribution.
- **Alerts:**
  - Perfect rate above 60% for any account with 50 or more duels.
  - Daily burn above 2× its 7-day average.
  - Debit total in the ledger ≠ duel table total (reconciliation job).

---

## 9. Test plan

**Unit** (`AfterRound1.Rules.Tests`):
- Gauge position at the edges, mid-sweep and the turning point.
- Zone centre range from the seed.
- Accuracy and rating band boundaries.
- Resolution matrix: hit, dodge, glancing, no slap and frozen defender.
- Debit formula against the §4.3 examples.
- Caps: per duel, daily, floor and zero balance.
- Group pairing with 1 or more winners, rotation, and more winners than losers.
- Bot press distributions per difficulty.
- Determinism: same inputs give the same result and the same hash.

**Property tests:**
- A debit is never negative and never above any cap.
- `Dodged` always means zero debit.
- An accuracy of 1.0 versus 0.0 always hits.

**API integration:**
- Full 1v1 duel over SignalR with both presses, one press and no press.
- Rejected presses: early, late, double, wrong player.
- Latency clamp: a forged `clientPressAt` far in the past is clamped.
- Ledger idempotency on duplicate resolve.
- Practice mode writes no ledger rows.
- Ranked and computer matches never debit.
- Kill switch takes effect at the next round.

**Client:**
- Gauge renders at 60 fps on a mid-range Android.
- Tap and keyboard input work.
- Reduced motion works.
- Every hand's six finger sprites load in the finger picker and on the 3D table.

**Load:** 500 concurrent rooms, each with an 8-player group, running simultaneous duels, with press bursts within 50 ms of the window close.

---

## 10. Milestones

| Milestone | Scope | Estimate |
|---|---|---|
| M1 Armory | Catalog from manifest, migration of the 5 existing skins, Armory grid and detail, per-hand sprites in picker and table, unlock rules | 5–7 dev days |
| M2 Practice duels | Rules engine, orchestrator `Duel` phase, SignalR events, gauge UI, 3D staging, FX, sounds, bots, tests | 10–12 dev days |
| M3 Stakes | Ledger debit, caps, burn, daily totals, room setting, age gate, admin views, alerts, reconciliation | 6–8 dev days, **after R1–R3 sign-off** |
| M4 Polish | Rigged 3D hand, recorded foley, event banners, fairness bracket matchmaking | Art-dependent |

---

## 11. Open questions

1. Burn vs. paying the winner (R2). Paying the winner turns duels into a coin transfer between players and needs legal advice.
2. Should Guard also widen the defender's Perfect band? This build says **no**: hands never change timing, only coin magnitude, so skill stays the decider.
3. Should duels be skippable by mutual consent, for example "No slap today"?
4. Should spectators in group rooms be able to react with emotes to a landed slap?
5. The minimum age for Stakes rooms and how it is verified.
