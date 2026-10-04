# After Round 1 — Wireframe and UI Layout Specification

## Shared mobile frame

All game screens use a portrait-first 9:16 layout. The top zone holds navigation, room/match identity, and connection status. The central zone holds the decision or reveal mechanic. The bottom zone contains the primary action and supporting controls. Use large tap targets, clear state changes, and a dark indigo base with Nigerian green, warm yellow, coral, adire geometry, and tactile wood surfaces.

## Screen 01 — Challenge a player

**Purpose:** Start a direct online 1v1 match.

**Top:** Back button, title `Challenge Player`, online indicator.

**Main:** Challenged player card with avatar, display name, current league, recent form, and mutual wins. Under it, a mode selector with `First to 3`, `First to 5`, and `First to 10`; default to `First to 5`.

**Secondary:** Optional toggle for `Use number reservation auction`, disabled by default for ranked matches. Show a small fairness explanation.

**Bottom:** Primary button `Send Challenge`, secondary `Copy Challenge Link`.

**States:** Challenge sent, accepted, declined, expired, player offline, player blocked.

## Screen 02 — 1v1 score lobby

**Purpose:** Establish the match state before the first round.

**Top:** Match label `1v1 Challenge`, room code, connection state, and settings icon.

**Main:** Two large player cards facing each other. Each card shows avatar, display name, status, and score. Between them, a large `FIRST TO 5` badge.

**Middle:** Match rules chips: `Zero allowed`, `No repeat fingers`, `Unique targets`, and `Server timed`.

**Bottom:** Ready button, invite/rematch action, and a small line showing `Opponent: Human` or `Opponent: Computer`.

## Screen 03 — Computer opponent fallback

**Purpose:** Make bot play feel intentional when no online player is available.

**Top:** `No player found` notice with connection indicator.

**Main:** Friendly bot card with name, avatar, difficulty selector `Chill / Sharp / Oga`, and explanation: `Computer follows the same rules as you.`

**Rule strip:** `Zero allowed`, `No repeat fingers`, `Feasible targets only`.

**Bottom:** Primary `Play Computer`, secondary `Keep Searching`.

**Trust requirement:** Never label the bot as a human or hide that it is computer-controlled.

## Screen 04 — Feasible target picker

**Purpose:** Let a player choose only valid targets.

**Top:** `Choose your number`, round counter, countdown, and current player count.

**Main:** Circular 1–10 selector or responsive number grid. Feasible numbers are bright and selectable. Infeasible numbers are dimmed with lock icons. A selected number gets a green-gold ring. A number selected by another player shows `Taken` and an avatar chip.

**Helper panel:** `Possible totals this round: 0–20` or `Reachable last digits: 0, 1, 2, 4, 6, 7, 9`. Explain disabled choices with a tooltip or bottom sheet.

**Bottom:** `Reserve with Credits` opens the auction only for eligible numbers. Primary `Lock Number` appears after a valid selection.

## Screen 05 — Number reservation auction

**Purpose:** Make optional target bidding explicit and understandable.

**Top:** `Reserve a target`, round number, auction timer, available Game Coins / Spendable Credits.

**Main:** Feasible target cards show number, demand label, current bid, minimum next bid, and status. Example labels: `Low demand`, `Popular`, `Rare this round`. Selected/locked targets are unavailable.

**Bid sheet:** Number, current high bid, bid increment, projected balance, and explanation of whether losing bids are refunded.

**Bottom:** `Place Bid` and `Skip Auction`.

**Fairness warning:** In ranked mode, show `Auction disabled in ranked matches` or clearly label the match as casual strategy mode.

## Screen 06 — Finger-value picker with zero

**Purpose:** Select the player’s finger value while enforcing no-repeat.

**Top:** Round, previous value, countdown, and opponent score.

**Main:** Six large hand buttons: Fist `0`, One, Two, Three, Four, Five. The previous round’s value is visibly marked `Used last round` and disabled. The fist must be visually distinct from the open-hand assets.

**Bottom:** `Lock Fingers`, with a small rule reminder `You cannot repeat your last value.`

## Screen 07 — 1v1 reveal and live score

**Purpose:** Deliver the dramatic head-to-head reveal.

**Top:** Two score cards, e.g. `You 3 — 2 Opponent`, and a round progress indicator.

**Main:** Circular wooden board with two 3D hands landing from opposite sides. Center counter shows total, target, and result. Use green for the winning side and coral/grey for the losing side.

**Bottom:** Beat meter, reveal state, and `Next Round` after resolution.

## Screen 08 — Match result and rematch

**Purpose:** Close the match and drive another session.

**Top:** `You Don Win!` or `Better luck next time` with celebratory or subdued treatment.

**Main:** Final score, rounds won, streak, Round Points, Game Coins, and reservation spend/refund summary.

**Bottom:** `Rematch`, `Challenge Someone Else`, `Share Result`, and `Return Home`.

## Admin wireframe — auction and feasibility analytics

**Desktop layout:** Left navigation with Overview, Matches, Players, Economy, Payments, Auctions, Moderation, and Settings.

**Auction page:** Filters for date, mode, ruleset, room size, and target. Main chart shows feasible-target frequency, average bid, highest bid, win rate by target, refund rate, and auction settlement failures. A detail table shows round ID, target, bidders, bids, winner, rule version, economy version, and ledger references.

**Rules page:** Shows active ruleset versions, player-count feasibility tables, zero policy, no-repeat policy, target transformation, duplicate-target policy, and feature flags. Changes require reason, approval, and audit record.
