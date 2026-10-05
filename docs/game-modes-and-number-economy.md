

## 14. Expanded game modes and advanced number economy

### 14.1 One-on-one challenge mode

Players can challenge another online player directly from a profile, friends list, leaderboard, recent-match card, or shared challenge link.

The 1v1 mode uses a score-to-win structure rather than immediate elimination. The room configuration must define a target score, such as first to 3, first to 5, or first to 10 round wins. The default MVP configuration should be **first to 5 points**, with a two-point lead requirement only for special tournament variants.

The 1v1 screen must show both players’ names, avatars, current score, target score, round number, connection status, and the next-round state. A rematch can reuse the same room while creating a new match ID.

The server must own score increments, round outcomes, tie-break rules, abandonment handling, and the final winner state. A player who disconnects receives a configurable reconnect grace period; repeated abandonment may affect matchmaking and challenge eligibility.

### 14.2 Computer opponent mode

When no suitable online opponent is available, the player may start a computer match. The UI must clearly label the opponent as a computer-controlled player and must not imply that the player is facing a human.

The computer must obey the same rules as a human:

- It can choose zero through five fingers.
- It cannot show the same finger value consecutively.
- It cannot select a target number that is infeasible under the active rule configuration.
- It cannot reserve a target number outside the active reservation window.
- Its decision is made on the server or in a trusted game service, not in the browser.

The computer should have configurable difficulty profiles based on decision quality, timing, and risk tolerance—not by secretly changing the game rules or probability after the player locks a choice.

### 14.3 Zero-finger play

Zero is a valid finger value and is represented visually by a closed fist. The selector must show five finger values plus a distinct **Fist / 0** state. Zero must be included in all feasibility calculations, event logs, replay data, and result summaries.

The product must not use “zero” as a hidden special case. The game rules must explicitly state whether a total of zero maps to target zero, target ten, or another configured representation.

### 14.4 No consecutive finger-value rule

In both group and individual modes, the same player cannot lay the same finger value in consecutive rounds. This applies to human players and computer opponents.

The rule is per player, not global: two different players may use the same finger value in the same round unless another rule prevents it. The player’s previous value must be visible to the player before the next selection, and unavailable values must be visibly disabled with an explanation.

If the rule would leave no legal value, the rules engine must define a deterministic exception. Recommended default: allow the full 0–5 set when the player has no legal alternative, record a `no_repeat_exception`, and display it in the match event log.

### 14.5 Feasible target-number selection

A player may not choose a target number that cannot occur under the active room configuration and standard rules.

The rules engine must calculate the reachable total range from:

- Number of active players
- Minimum and maximum finger value
- Whether zero is allowed
- Any no-repeat constraints
- Target transformation, such as last-digit mapping
- Any table or round-specific restrictions

For a simple room with `N` active players and values from 0 to 5, the raw total range is 0 to `5N`. If zero is disallowed, the range is `N` to `5N`. If the active target rule is last-digit mode, the feasible target set is derived from the transformed totals rather than the raw range.

Feasibility must be calculated by the authoritative server and returned to the client as a versioned `RuleSnapshot`. The client may disable impossible numbers for usability, but the server must reject an invalid target even if a modified client submits it.

The UI must explain unavailable numbers with short copy such as `Not possible with 3 players` or `Unavailable under this round rule`.

A target number selected by another player in the same round is unavailable unless the active mode explicitly allows duplicates. In the standard group and 1v1 modes, target reservations are unique per round.

### 14.6 Number reservation and bidding

Players may reserve an available target number by paying from their Game Coin / points-credit balance. The product should present this as an **optional number auction**, not as a hidden fee.

The reservation flow is:

1. The server publishes the feasible target set for the round.
2. Each feasible number has a current bid, minimum next bid, and time remaining.
3. Players submit bids using spendable credits.
4. A player cannot bid on a number already selected or reserved by another player unless the mode explicitly allows an outbid window.
5. When the reservation window closes, the highest valid bidder receives the number for that round.
6. The final bid is held or charged only according to the configured policy.
7. Losing bids are released or refunded automatically, except for clearly disclosed non-refundable fees.
8. The selected number is locked and cannot be changed after the lock deadline.

The bid price must be calculated by the rules/economy service using:

- Active player count
- Number of feasible target values
- Current bids and bid history
- Historical frequency of transformed totals
- Estimated mean and average finger values for the current room configuration
- Remaining reservation time
- Number rarity or perceived strategic value
- Economy safety caps

The UI must show why a number is expensive in plain language, for example `High demand`, `Few players can reach this total`, or `Popular target this round`. The exact probability model must be explainable in the admin dashboard.

The reservation auction must not be used in ranked leaderboard matches in the first release unless fairness testing and legal review approve it. Recommended first use is casual rooms, events, or a clearly labelled strategy variant. In ranked play, use a free reservation or fixed non-purchasable claim to preserve competitive integrity.

The reservation ledger must record bidder, number, round, bid amount, currency, auction start/end, winner, refund, charge, and rule/economy versions. No client-side balance is authoritative.

### 14.7 Points-credit naming decision

The existing economy uses Round Points for leaderboard progression and Game Coins for spending. The reservation feature must not allow players to buy leaderboard rank. Therefore:

- **Round Points:** earned through play, non-purchasable, used for leaderboards.
- **Game Coins / Credits:** earned through play or purchased with money, used for cosmetics and optional reservation auctions.

If the business requires the phrase `points credits`, the UI must label them as `Spendable Credits` and separately show `Round Points` to prevent confusion.

### 14.8 Group versus individual mode rules

The rules engine must use the same core rule objects for group rooms, 1v1 matches, and computer matches. Mode-specific settings include player count, target range, score target, duplicate-target policy, reservation policy, and tie handling.

Every match stores a versioned ruleset so that historic results can be replayed and audited even after the game balance changes.

### 14.9 Elimination group rooms (owner decision, October 2026)

Group rooms default to elimination. Each round, every player whose target equals the total escapes. Escaped players leave the table, keep watching as spectators and take the next placement (first out is first place). The board shrinks with the table: with `N` active players the targets are 0 to `5N`. The match ends when one player is left (last place) or the round cap is reached, in which case the remaining players share the bottom places in seat order. The champion then slaps every loser, last place first (see `slap-duel/BUILD.md` §0). The original fixed-round format is still available as `format: "rounds"`.

### 14.10 Usernames

Usernames are unique, case-insensitive, 3–20 characters of letters, digits, `_` and `.`. Uniqueness is checked on a skeleton that ignores separators and common look-alikes (`0→o`, `1→i`, `3→e`, `4→a`, `5→s`, `7→t`, `8→b`), so `j0hn_doe` collides with `johndoe`.

- **System names** (admin, support, bachs, bot, ...) can never be taken.
- **Game words** (otungbede, oga, wahala, juju, ...) are premium: 5,000 Game Coins.
- **Celebrity names**, Nigerian and international, are premium: 25,000 Game Coins. Decorated forms (`realdavido`, `davido_ng`, `davido123`) are blocked too.

Premium names are bought with coins by registered players and can be added, repriced or taken off sale from the admin dashboard. Selling well-known people's names carries personality-rights and trademark risk. The safer launch setting is to keep the celebrity list reserved and off sale (admins can flip `forSale` per name) until legal review.
