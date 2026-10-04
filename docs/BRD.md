# After Round 1 — Business Requirements Document (BRD)

**Status:** Draft v1.0  
**Business:** Nigerian-inspired social games platform  
**Product:** After Round 1  
**Primary market:** Nigeria  
**Document owner:** Operations / Business  
**Date:** 4 October 2026

## 1. Executive summary

After Round 1 is intended to become the first title in a Nigerian-inspired social games platform. It converts familiar childhood-game energy into quick mobile multiplayer sessions with cultural identity, competitive progression, cosmetics, seasonal leaderboards, and shareable moments.

The commercial opportunity is not only the first game. The long-term value is a reusable platform containing player accounts, friends, rooms, inventory, economy, leaderboards, moderation, analytics, and payments. Future games can then reuse the same audience and infrastructure.

The initial commercial model is free-to-play. Revenue comes from optional Game Coin purchases, direct cosmetic items, room customisation, seasonal content, sponsorships, and later subscriptions or season passes. Bachs.io is the planned payment infrastructure for hosted checkout, local/global payment acceptance, payment confirmation, and reconciliation.

## 2. Business problem

Many digital games aimed at African audiences either lack local cultural identity or treat regional players as an afterthought in payment, connectivity, language, and community design. There is an opportunity to build a product that feels locally recognisable, works on practical devices and networks, and uses Nigerian social energy as a core product advantage rather than a theme applied at the end.

The business also needs a controlled monetisation model that does not undermine trust. A paid leaderboard or paid competitive advantage would create reputational, fairness, and potentially regulatory risk. The business requires a clear separation between competitive achievement and purchasable value.

## 3. Business objectives

### Year-one objectives

1. Validate repeat demand for a Nigerian-inspired multiplayer game.
2. Establish a reliable, low-latency round-based game loop.
3. Build a reusable player and social platform.
4. Reach sustainable retention before scaling paid acquisition.
5. Convert a portion of engaged users into cosmetic or currency purchasers.
6. Create a credible weekly and seasonal competitive community.
7. Establish admin visibility into product, revenue, payments, economy, and risk.
8. Prove Bachs.io payment acceptance and reconciliation in the Nigerian launch market.

### Strategic objectives

- Become a recognisable home for Nigerian childhood games.
- Expand into other African markets with local payment and cultural adaptations.
- Create sponsorship inventory around rooms, tournaments, events, and cosmetics.
- Build a reusable live-ops capability.
- Maintain the option for additional titles without rebuilding the account, wallet, shop, or analytics stack.

## 4. Scope

### In scope

- After Round 1 multiplayer game
- Public and private rooms
- Player accounts and profiles
- Round and match progression
- Round Points and Game Coins
- Friends and shareable results
- Weekly, seasonal, friends, and all-time leaderboards
- Cosmetic shop and inventory
- Bachs.io hosted checkout integration
- Payment webhooks, fulfilment, refunds, and reconciliation
- Admin dashboard and analytics
- Moderation and support tooling
- Privacy, consent, audit, and data-retention foundations

### Out of scope for initial launch

- Real-money wagering
- Paid entry to win cash
- Cash-out of Game Coins
- Direct sale of leaderboard points
- Native apps before web validation
- Full voice chat
- Camera gesture play as the only input
- Multiple game titles before the core loop has product-market evidence
- Unreviewed brand sponsorship or trademark use

## 5. Stakeholders

| Stakeholder | Interest / responsibility |
|---|---|
| Founder / sponsor | Vision, investment, partnerships, major decisions |
| Product | Roadmap, prioritisation, player experience |
| Engineering | Game, backend, payment, security, operations systems |
| Design | Visual identity, UI, 3D hand system, interaction design |
| Operations | Support, moderation, live-ops, admin workflows |
| Finance | Settlement, reconciliation, refunds, revenue reporting |
| Marketing / growth | Acquisition, social sharing, campaigns, partnerships |
| Legal / compliance | Terms, privacy, age policy, payments, promotions |
| Bachs.io | Payment infrastructure, checkout, webhooks, settlement |
| Players | Gameplay, social participation, purchases, feedback |

## 6. Business model

### Free-to-play base

Players should be able to play the core game without payment. This is essential for network effects, social room filling, and fair competition.

### Game Coin revenue

Players may buy Game Coins through Bachs.io hosted checkout. Game Coins are used for cosmetics and carefully controlled convenience features. They do not determine leaderboard rank and are not redeemable for cash in the initial model.

Potential bundles should be priced and tested in NGN first, with additional currencies added only when supported and commercially justified. Bachs documentation states that local and international payment corridors, currencies, settlement, and account enablement must be confirmed for the specific merchant account.

### Direct cosmetics

Offer visible, understandable items with direct prices:

- Ankara Palm
- Gold Palm
- Chalk Dust
- Danfo Night
- Owambe Gold room
- Lagos Night board
- Victory poses
- Chant packs
- Profile badges

Direct pricing is preferred over opaque paid randomness for the first release.

### Seasonal content

A season can include leaderboard rewards, limited cosmetics, themed rooms, challenges, and sponsored events. A paid season pass can be evaluated after the free progression loop is proven.

### Sponsorships

Potential sponsorship inventory:

- Branded or co-branded rooms
- Tournament naming rights
- Cosmetic collections
- Sponsored reward challenges
- Share-card placements
- Event hubs

All brands, music, slogans, and assets require commercial clearance. The product should not depend on a sponsor before the core game is viable.

## 7. Currency and fairness policy

The business must maintain two distinct concepts:

- **Round Points:** competitive rank, earned from play, never sold.
- **Game Coins:** spendable value, earned or purchased, never counted toward leaderboard rank.

If the commercial team wants “points” to be purchasable, the purchased balance should be renamed in the user interface to avoid confusing it with rank. A credible leaderboard is a business asset; it drives status, retention, community, and sponsorship value.

The business will not sell guaranteed wins, extra fingers, hidden probability advantages, or direct rank increases in the initial model.

## 8. Business KPIs

### Acquisition

- New visitors
- Account registrations
- Guest-to-account conversion
- Referral/share-link conversion
- Cost per activated player, once paid acquisition begins

### Activation

- First-match start rate
- First-match completion rate
- Time from landing to first round
- Private-room creation rate
- Invite acceptance rate

### Engagement

- DAU, WAU, MAU
- Matches per active player
- Rounds per session
- Session length
- Rematch rate
- D1, D7, D30 retention
- Weekly streak participation
- Leaderboard views and shares

### Monetisation

- Payer conversion
- First-purchase conversion
- Average revenue per paying user
- Average revenue per monthly active user
- Game Coin purchase volume
- Cosmetic attachment rate
- Checkout initiation-to-success rate
- Bachs payment failure rate
- Refund and dispute rate
- Net revenue after payment fees and refunds

### Economy health

- Game Coins issued, purchased, spent, and outstanding
- Round Points issued by source
- Reward claim rate
- Currency velocity
- Median balance by cohort
- Item sell-through
- Inflation or hoarding indicators
- Suspicious account activity

### Operational quality

- Match disconnect rate
- Match completion rate
- Server decision latency
- Crash/error rate
- Webhook delivery success and lag
- Support first-response time
- Moderation resolution time
- Admin action audit completeness

## 9. Bachs.io business requirements

The business requires Bachs.io to support the planned launch model and must confirm the following during onboarding:

1. Merchant account verification and production approval.
2. NGN collection and settlement capability for the target launch structure.
3. Enabled payment corridors relevant to Nigerian customers.
4. Hosted checkout for one-time Game Coin and cosmetic purchases.
5. Signed webhook delivery for successful collections and failures.
6. Refund and dispute procedures.
7. Reporting and reconciliation fields.
8. Settlement timing and payout process.
9. Currency conversion and international-customer treatment.
10. API limits, uptime expectations, support process, and incident communication.

Bachs official documentation indicates sandbox and production environments, product/catalog objects, hosted checkout sessions, webhook-confirmed fulfilment, local/global payment methods, settlement, and reconciliation. The technical team must treat these as integration assumptions to validate, not as substitutes for a signed commercial agreement.

### Commercial model assumptions

The public Bachs pricing page currently presents no setup fee and no monthly cost, with separate local, international, and stablecoin transaction pricing. These are planning assumptions only and must be revalidated before financial modelling or launch.

## 10. Admin and governance requirements

The business needs a single operational view of:

- Who is playing
- How matches are performing
- Where players drop off
- Which rewards are being issued
- What users buy
- Whether payments are fulfilled correctly
- Whether the economy is inflating
- Which rooms or accounts need intervention
- Whether a live event is healthy

The admin dashboard must provide role-based access, approval workflows, exports, audit history, and privacy controls. Financial and balance adjustments require stricter permissions than content changes.

## 11. Risk register

| Risk | Impact | Mitigation |
|---|---|---|
| Game rule is confusing | Low activation and retention | Prototype, observe playtests, use one clear default rule |
| Leaderboard can be bought | Loss of trust and competitive credibility | Keep Round Points non-purchasable |
| Payment webhook failure | Players pay without receiving value | Idempotent ledger, retries, reconciliation, support workflow |
| Bachs corridor unavailable | Failed Nigerian checkout | Confirm enabled corridors before launch; maintain fallback plan only if approved |
| Payment/refund abuse | Direct financial loss | Purchase limits, fraud signals, ledger, review workflow |
| Chance-like mechanics create legal risk | Regulatory or platform exposure | No wagering/cash-out; legal review of promotions and paid randomness |
| Low-end device performance | Poor retention | Asset budgets, device testing, reduced-motion and low-quality modes |
| Network instability | Match frustration | Reconnect grace, server authority, clear state recovery |
| Cultural misrepresentation | Reputational damage | Local creative review, original assets, avoid unauthorised brands/music |
| Toxicity or harassment | Player loss and safety risk | Reporting, mute, moderation, room controls |
| Economy inflation | Loss of item value | Faucet/sink monitoring, configurable rewards, controlled grants |
| Fraudulent multi-accounting | Ranking and reward abuse | Device/session signals, rate limits, anomaly detection |

## 12. Launch recommendation

Launch as a controlled beta rather than a broad public release. The beta should contain one polished mode, public/private rooms, the core reward loop, a small cosmetic catalog, friends or share links, and enough admin analytics to observe behaviour.

Do not scale paid acquisition until the following are proven:

- Players understand the game without support.
- The majority of started matches complete.
- Players return after the first session.
- Leaderboard participation creates repeat behaviour.
- Bachs payment success and fulfilment are reliable.
- The economy does not create an unfair advantage.

## 13. Business acceptance criteria

The business is ready to approve launch when:

1. The core game is enjoyable and culturally coherent in moderated playtests.
2. The product has a measurable acquisition-to-retention funnel.
3. Round Points and Game Coins are clearly separated.
4. There is at least one viable revenue stream that does not compromise fairness.
5. Bachs sandbox flows pass purchase, success, cancellation, expiration, failure, duplicate webhook, refund, and reconciliation tests.
6. The team can answer customer payment and entitlement questions from the admin dashboard.
7. Terms, privacy, purchase, refund, age, and promotion policies are approved.
8. A support and incident process exists for game, payment, moderation, and data issues.
9. Financial projections include payment fees, refunds, taxes, sponsorship revenue assumptions, and operating costs.
10. The launch market, supported currencies, and settlement arrangements are confirmed in writing.

## 14. Decisions required from leadership

- Confirm product name and legal entity for payments.
- Confirm whether the initial launch is Nigeria-only or includes other African markets.
- Approve the free-to-play and non-pay-to-win policy.
- Approve Game Coins as the purchasable currency name.
- Approve first-year cosmetic catalogue and target price bands.
- Approve Bachs.io as primary payment provider after commercial and technical due diligence.
- Approve whether a fallback payment provider is required.
- Approve support, moderation, and compliance staffing.
- Approve beta success thresholds and launch budget.
