# After Round 1 — Technical Requirements Document (TRD)

**Status:** Draft v1.0  
**Backend:** C# / .NET 10  
**Frontend:** Next.js  
**Product:** Mobile-first multiplayer web game  
**Date:** 4 October 2026

## 1. Technical objectives

The system must provide a server-authoritative, real-time multiplayer game with deterministic rule evaluation, resilient reconnection, auditable rewards, optional bot play, number-feasibility validation, and Bachs.io payment fulfilment. The frontend must be fast on mobile networks and must never be trusted for game outcomes, balances, bids, or entitlements.

## 2. Proposed architecture

### Client layer

- Next.js application with responsive mobile-first UI.
- TypeScript for all client code.
- Server-rendered or statically rendered marketing and help surfaces where appropriate.
- Client-side real-time game shell for room state, countdowns, selections, reveal animation, score, and chat-lite reactions.
- WebSocket/SignalR client for real-time state updates.
- Local asset cache for 3D hand renders and lightweight animation states.
- Accessible fallback UI when motion, sound, or WebGL-like effects are unavailable.

### Backend layer

- .NET 10 Web API for authentication, profiles, catalog, inventory, leaderboards, admin, and payment endpoints.
- ASP.NET Core SignalR for room and match events.
- Dedicated Rules Engine library in C# with pure deterministic functions.
- Match Orchestrator for room lifecycle, timing, reconnects, and score updates.
- Economy service for Round Points, Game Coins, bids, reservations, and immutable ledger entries.
- Bachs adapter for products, checkout sessions, webhook verification, refunds, and reconciliation.
- Bot service using the same rules engine and server-side action APIs as humans.
- Background workers for leaderboard aggregation, payment retries, webhook retries, season settlement, and analytics processing.

### Data layer

Recommended relational database: PostgreSQL or an approved equivalent.

Recommended supporting components:

- Redis for distributed SignalR backplane, presence, short-lived locks, countdown state, and rate limiting.
- Durable object storage for assets, win-card images, moderation evidence, and exports.
- Queue or bus for payment events, analytics events, and long-running jobs.
- Columnar analytics store or warehouse when event volume justifies it.

## 3. Core domain model

### Player

`PlayerId`, display name, profile, avatar, account state, privacy settings, consent state, moderation state, device/session signals, created/updated timestamps.

### Room

`RoomId`, room type, host, mode, maximum players, current players, ruleset version, target policy, reservation policy, status, created time, and expiry time.

### Match

`MatchId`, room, mode, player roster, bot roster, ruleset version, score target, state, start/end timestamps, final result, abandonment status, and replay hash.

### Round

`RoundId`, match ID, round index, feasible targets, selected targets, finger values, transformed total, winners, eliminations, auction state, start/lock/reveal timestamps, and result hash.

### Ruleset

`RulesetId`, version, player-count constraints, zero policy, finger range, no-repeat policy, target transformation, duplicate-target policy, score target, tie handling, and reservation settings.

### Target reservation auction

`AuctionId`, round ID, target value, feasible state, opening price, current high bid, bidder, bid history, start/end time, settlement state, refund state, economy-version, and ruleset-version.

### Economy ledger entry

`LedgerEntryId`, player ID, currency type, amount, direction, reason code, reference type, reference ID, idempotency key, balance before/after, actor/source, and timestamp.

### Payment order

`OrderId`, player ID, product ID, Bachs checkout ID, Bachs charge ID, currency, amount, status, reference, metadata, webhook state, fulfilment state, refund state, and audit timestamps.

## 4. Rules Engine requirements

The Rules Engine must be a pure, deterministic C# library with no network or database dependency. Given the same ruleset, player roster, prior values, selected targets, and submitted finger values, it must return the same feasible set, transformed total, outcome, score changes, and exceptions.

### Required functions

- `GetFeasibleFingerValues(playerState, ruleset)`
- `GetReachableRawTotals(playerRoster, ruleset)`
- `GetFeasibleTargets(playerRoster, ruleset)`
- `ValidateTargetSelection(selection, roundState)`
- `ValidateFingerSelection(selection, playerState, roundState)`
- `ValidateNoRepeat(previousFingerValue, nextFingerValue, ruleset)`
- `TransformTotal(rawTotal, ruleset)`
- `ResolveRound(roundInput)`
- `ResolveMatchScore(matchState, roundResult)`
- `ResolveReservationAuction(auctionState, bids, ruleset)`
- `BuildRuleSnapshot(roomState)`

### Rules

- Finger values are integers 0–5.
- Zero is represented by a fist in the UI.
- No-repeat is evaluated per player across consecutive rounds.
- Target uniqueness is enforced per round in standard modes.
- The server rejects impossible targets even if the client submits them.
- Ruleset and economy versions are attached to every result.
- A deterministic exception is required if no legal next finger value exists.
- All timestamps used for lock/reveal are server timestamps.

### Feasibility implementation

For simple modes, the engine may calculate raw totals from the Cartesian product of legal finger values. For larger rooms or complex constraints, use dynamic programming or set-based reachability rather than enumerating every combination.

The feasibility result must distinguish:

- `reachable`: target can occur under current player count and values.
- `reserved`: target is currently held by another player or auction winner.
- `selected`: target has been selected in the current round.
- `disabled_by_rule`: target is outside the active ruleset.
- `temporarily_unavailable`: target is in an active auction or pending settlement.

## 5. Real-time protocol

SignalR hubs should expose separate concerns:

- `LobbyHub`: matchmaking, room join/leave, ready state.
- `MatchHub`: round start, rule snapshot, lock deadline, reveal, result, score update, reconnect.
- `AuctionHub`: feasible numbers, bid updates, bid acceptance/rejection, auction close, refund/settlement state.
- `AdminHub` or server-sent updates for operational dashboards where needed.

### Example client-to-server commands

- `JoinRoom(roomCode)`
- `ReadyForMatch(matchId)`
- `SelectTarget(roundId, target, clientActionId)`
- `SelectFingerValue(roundId, value, clientActionId)`
- `LockSelections(roundId, clientActionId)`
- `PlaceBid(auctionId, target, amount, clientActionId)`
- `RequestReconnect(matchId, lastKnownSequence)`
- `RequestRematch(matchId)`

### Example server-to-client events

- `RuleSnapshotPublished`
- `PlayerPresenceChanged`
- `TargetStateChanged`
- `FingerSelectionLocked`
- `RoundLockClosed`
- `RevealStarted`
- `RoundResolved`
- `ScoreUpdated`
- `AuctionStateChanged`
- `AuctionSettled`
- `MatchCompleted`
- `ReconnectState`
- `ActionRejected`

Every event should include a monotonic sequence number, server timestamp, match/round ID, and ruleset version. Clients must discard stale sequence numbers.

## 6. 1v1 challenge implementation

- Create a challenge record with challenger, challenged player, expiry, and acceptance state.
- Accepting a challenge creates a private room and match.
- Support challenge links with short-lived tokens and permission checks.
- Default score target: first to 5 round points.
- Store score after every resolved round.
- Display current score and target score to both clients.
- Prevent a client from locally incrementing its own score.
- Define outcome for disconnect, timeout, and refusal.
- Support rematch as a new match with a reference to the prior match.

## 7. Bot implementation

- Bots enter the same room and match state model as human players.
- Bots submit actions through an internal trusted command path, not a separate result shortcut.
- Bot decisions must respect feasible targets, no-repeat finger values, zero, target uniqueness, and auction policy.
- Difficulty must change decision selection, not the rules.
- Mark bot participation in analytics and match records.
- Do not present bots as human players.
- Provide deterministic seed support for automated tests and replay debugging.

## 8. Number reservation auction

### Service responsibilities

- Calculate feasible target set.
- Calculate opening and minimum bids from configurable economy rules.
- Accept bids atomically.
- Reject bids that exceed available spendable balance.
- Prevent double spending with distributed locks and database constraints.
- Close auctions at server time.
- Award the highest valid bidder.
- Release or refund losing bids according to policy.
- Write ledger entries for holds, releases, charges, refunds, and settlement.
- Publish auction changes in real time.

### Pricing inputs

The pricing service may use player count, feasible target count, bid demand, remaining time, historical transformed-total frequency, mean/average finger assumptions, target rarity, and configured caps. It must expose a human-readable reason code and store the formula/version used.

Do not calculate the final price exclusively in the browser. Do not use a mutable client balance. Do not let a payment completion event directly settle an auction without server verification.

### Fairness controls

- Display the auction rule before bidding.
- Show current high bid and minimum next bid.
- Show whether bids are refundable if lost.
- Apply per-player and per-round spend caps.
- Do not offer this mechanism in ranked mode by default.
- Provide an admin kill switch and auction audit view.

## 9. Payments and Bachs adapter

The Bachs adapter must isolate provider-specific logic from the domain layer.

### Required flows

- Create one-time product checkout.
- Return hosted checkout URL.
- Persist internal order before redirect.
- Receive and verify signed webhook.
- Idempotently process `collection.succeeded`.
- Grant Game Coins or an entitlement through the economy service.
- Handle cancellation, expiration, failure, refund, and dispute states.
- Reconcile provider records against internal orders.

Use Bachs sandbox first and production only after account verification. Amounts must be decimal strings with ISO 4217 currency codes. The redirect is not proof of payment; a verified webhook is required for fulfilment.

### Idempotency

Use an internal idempotency key for each purchase intent and a unique constraint on provider event ID. A duplicate webhook must return success without creating a second ledger entry.

## 10. API requirements

Representative REST endpoints:

- `POST /api/v1/rooms`
- `POST /api/v1/rooms/{roomId}/join`
- `POST /api/v1/matches/{matchId}/ready`
- `GET /api/v1/matches/{matchId}/rules`
- `POST /api/v1/rounds/{roundId}/target`
- `POST /api/v1/rounds/{roundId}/finger`
- `POST /api/v1/auctions/{auctionId}/bids`
- `GET /api/v1/players/{playerId}/balances`
- `GET /api/v1/leaderboards`
- `POST /api/v1/orders`
- `GET /api/v1/orders/{orderId}`
- `POST /api/v1/webhooks/bachs`
- `GET /api/v1/admin/analytics/overview`
- `GET /api/v1/admin/matches/{matchId}/replay`

Use problem-details responses with stable error codes such as:

- `TARGET_NOT_FEASIBLE`
- `TARGET_ALREADY_SELECTED`
- `FINGER_VALUE_REPEATED`
- `INSUFFICIENT_CREDITS`
- `BID_TOO_LOW`
- `AUCTION_CLOSED`
- `STALE_ACTION`
- `MATCH_NOT_ACTIVE`
- `WEBHOOK_ALREADY_PROCESSED`

## 11. Frontend requirements for Next.js

- TypeScript strict mode.
- Shared domain types generated from API contracts where practical.
- Real-time state store with sequence-number reconciliation.
- Optimistic UI only for reversible visual feedback; authoritative state replaces it.
- Disable impossible target buttons from `RuleSnapshot`.
- Show reason tooltips for disabled targets.
- Show no-repeat disabled finger state with last-round indicator.
- Represent zero with a clear closed-fist asset.
- Display human/computer opponent label.
- Support reduced-motion and muted-audio modes.
- Never store secret Bachs keys in the client.
- Use server routes or backend API for checkout creation.

## 12. Admin analytics implementation

Track event IDs, UTC timestamps, player/match/room IDs, ruleset version, economy version, platform, app version, and event properties. Dashboard views must distinguish human and bot matches, casual and ranked modes, paid and free rooms, and auction-enabled versus auction-disabled sessions.

Required operational alerts:

- Match-resolution error rate
- Stale room count
- Reconnect failure rate
- Webhook failure or lag
- Duplicate fulfilment attempt
- Abnormal balance grants
- Auction settlement failures
- High disconnect concentration by app version or region

## 13. Security and anti-cheat

- Validate every selection server-side.
- Sign or authenticate SignalR commands.
- Rate-limit target actions, bid actions, room creation, and checkout creation.
- Use server time for every deadline.
- Apply optimistic concurrency to round state and auction state.
- Store audit records for admin changes and economy adjustments.
- Detect impossible action timing, repeated account creation, coordinated bidding, and abnormal reward farming.
- Keep PII separate from public leaderboard data.

## 14. Testing requirements

### Rules tests

- Zero through five values.
- One player, two players, and maximum room size.
- Consecutive no-repeat enforcement.
- No-repeat exception behavior.
- Duplicate target rejection.
- Feasible and infeasible target sets.
- Last-digit and room-scaled target transformations.
- Ties and score-to-win completion.
- Bot compliance with all rules.

### Integration tests

- SignalR reconnect and stale sequence handling.
- Challenge creation, acceptance, expiry, and rematch.
- Auction bid race conditions.
- Balance hold, release, refund, and settlement.
- Bachs checkout success, cancel, failure, expired session, duplicate webhook, refund, and reconciliation.

### Load tests

- Concurrent room joins.
- Synchronized reveals across many rooms.
- Auction bursts near close time.
- Leaderboard reads during season reset.
- Webhook event bursts.

### Client tests

- Mobile viewport layouts.
- Disabled target explanation.
- Closed-fist zero state.
- Human versus computer label.
- Reduced motion and muted sound.
- Slow network and reconnect UI.

## 15. Deployment and observability

- Separate development, test, staging, Bachs sandbox, and production environments.
- Infrastructure as code and repeatable migrations.
- Structured logs with correlation IDs.
- Metrics for room lifecycle, rule rejection, result latency, SignalR connections, payment states, and ledger operations.
- Distributed tracing across API, rules engine, workers, database, and Bachs adapter.
- Feature flags for auction mode, bots, target rule versions, and 1v1 rollout.
- Safe rollback for frontend and backend releases.

## 16. Technical open questions

- PostgreSQL versus another relational database.
- Redis and queue provider.
- Whether SignalR is hosted in the main API or a separate real-time service.
- Exact auction pricing formula and whether it is enabled outside casual mode.
- Score target and tie-break design for 1v1.
- Guest identity and guest-to-account merge.
- Bachs webhook signature library and refund endpoint details.
- WebGL versus pre-rendered 3D hand animation strategy.
- Initial concurrency target and regional hosting strategy.
