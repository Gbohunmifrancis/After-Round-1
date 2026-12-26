# After Round 1 in Vatar's worlds (Lagos Life and others)

The game also runs inside the virtual worlds of [Vatar](https://vatarverse.com/developers/docs), the first of which is Lagos Life: their
Games app opens it in a frame, signs the player in, sells our coin packs through its own pay sheet and shows our leaderboard. This page is
what their documentation and Developer Agreement (v1.0, 11 October 2026) ask for, and where the code does it.

## What to enter at Vatar, and the secrets

In the developer dashboard (vatarverse.com/developers) the game has:

| Field | Value |
| --- | --- |
| Game address | `https://afterround1.tech/lagos` |
| Webhook | `https://api.afterround1.tech/api/v1/webhooks/vatar` |
| Products (consumable) | `coins_600` ₦500 · `coins_1500` ₦1,000 · `coins_3500` ₦2,000 · `coins_10000` ₦5,000 · `coins_25000` ₦10,000 |

Ids and prices must be the same as in `VatarBilling.Products` (`Payments/Vatar.cs`): the shop shows our price and the pay sheet theirs.

The API reads its secrets from the environment. On Cloudflare they are secrets of the Worker `afterround1-api` (dashboard: Settings →
Variables and Secrets, type *Secret*; or `npx wrangler secret put <NAME>` in `backend/cloudflare`). A running container keeps the
environment it started with, so deploy afterwards.

| Secret | For |
| --- | --- |
| `VATAR_TEST_SECRET`, `VATAR_LIVE_SECRET` | Sign-in and purchases, sandbox and live. Without the one for a mode, `/auth/vatar` answers `VATAR_DISABLED` there and nobody gets in |
| `VATAR_TEST_WEBHOOK_SECRET`, `VATAR_LIVE_WEBHOOK_SECRET` | Checking the webhook's signature |
| `VATAR_TEST_RESULTS_SECRET`, `VATAR_RESULTS_SECRET` | Signing match results. Without it matches are off for that mode |

Vatar shows a secret once. *Rotate* in their dashboard makes a new one, and the old one stops at once.

## What the game does there

| Their rule | Where |
| --- | --- |
| Only their worlds may frame the game (`frame-ancestors`), and no `X-Frame-Options` | `frontend/src/lib/vatar-worlds.ts`, `next.config.ts`. A new address of theirs goes into that list |
| Their script is loaded from them, never copied, and only inside a frame of theirs | `lib/vatar.ts` (`loadSdk`), `lib/host.ts` (`inVatar`) |
| Players are signed in by `Vatar.init()`; no accounts, passwords, emails or sign-in forms of ours | `Auth/VatarSignIn.cs`, `components/VatarBridge.tsx`. Calls that come before the sign-in is through wait for it (`lib/http.ts`) |
| Money only through `Vatar.purchase`. The server asks Vatar whether it is paid and whose it is, credits it once per purchase id, then marks it delivered | `VatarBilling` in `Payments/Vatar.cs`. The webhook and `Vatar.purchases()` at start do the same for purchases the page missed |
| No ads, no links or pictures of other sites, no installing, no sharing outside | `lib/hosted.ts` (`useHosted`, `useOutsideLinks`), `components/Hosted.tsx` |
| `onPause` / `onResume`: timers and sound stop until the game goes on | `lib/vatar.ts` (`pause`), see *Pause* below. Sound only ever starts after the first tap |
| `onTheme`: dark or light | The screens between the world and the game (loading, errors) follow it. The game itself always is a night in Lagos |
| No tracking, fingerprinting or profiling, no personal data | No device id, no fingerprint, no cookies, no analytics or error reports with the player's id (`lib/device.ts`, `lib/telemetry.ts`). The API keeps nothing about their device, browser, network, sittings or days (`Persistence/VatarRules.cs`). What stays: the player id Vatar gave for this game, the name, and the game itself. Cloudflare's visitor counter, which it adds to every page of the site, stays away from pages in a frame (`no-transform` in `next.config.ts`), and its hosting keeps no record of single requests (`invocation_logs` in both `wrangler.jsonc`). |
| No gambling. Stakes only in the world's own game money and through its own matches | Duels are for practice only and never move coins (`Player.NoCoinStakes`), tournaments are free and the prize is the house's, no coin auctions. `Payments/LagosStakedMatches.cs` for matches through the world |
| Nobody and nothing is impersonated | Famous people's names aren't sold to these players (`UsernameService.OnSaleTo`). Names that pass for Vatar or its worlds are reserved everywhere (`UsernamePolicy.PosesAsWorld`) |
| Their names and logos aren't used, except to say "available in Lagos Life" | The crown, its kente band and the colours are our own (`components/CrownBrand.tsx`). `frontend/tests/names.test.mjs` fails when the names turn up in a text |
| Keep the game free of vulnerabilities we know about, and tell them within 72 hours about anything that touches their players | On 26 December 2026 none were known: `npm audit` in `frontend` and `backend/cloudflare`, and `dotnet list backend/AfterRound1.slnx package --vulnerable --include-transitive`. Run them again before a new version |
| What we hold about a player goes when they or Vatar ask for it, and when the game leaves their worlds | See *Deleting a player* below |

## Deleting a player

Their agreement (8.2 e) and our privacy page promise it. In the admin area under *Moderation*, search for the name, or for the id Vatar gives
(`p_…`), and press *Delete*. A purchase through Vatar doesn't stand in the way. While the result of a match of theirs is still on its way to
Vatar, the page asks to try again later: the others at that table are paid by it.

Then the account is gone with everything in it, and so are the id and the name everywhere else (`Moderation/PlayerDeletionService.cs`). Two
things stay, and neither says who it was: the sale in `vatar_purchases`, for the books and so that the same purchase can't be credited again
to somebody who comes back, and matches that others played too, where the name is now "Deleted player".

The daily copies of the database (`db/daily/` in the bucket `afterround1-backups`) still hold the old state until they are deleted. A lifecycle
rule on the bucket can do that by itself, for example after 30 days.

If the game leaves Vatar's worlds, all their players go. `GET /api/v1/admin/moderation/players?filter=vatar&take=200` lists them, and
`POST /api/v1/admin/moderation/players/delete` takes up to 200 `playerIds` at a time; repeat both until the list is empty.

## Pause

The world pauses the game when the phone goes to the background or a sheet opens over it. Then sound stops, everything on the screen stands
still, and the page tells the API (`POST /matches/{id}/pause`). A match in which no other person is waiting stands still too: the round's
clock, the match's clock, the auction's, the bots (`Game/MatchOrchestrator.Pause.cs`), for ten minutes at most. With other people at the
table the match goes on, as it does when somebody loses their connection.

## Matches through the world

*Play → Match with friends* creates one (`Vatar.match`), joins one by its code, or pairs two players. When the table is full, every
player's page asks the API for the match of ours that plays it. The API checks it with Vatar, seats the same players, and posts the winner
(or a draw) at the end, signed with the results secret. It is retried until Vatar takes it.

Vatar switches matches on for a game first and their stakes later. Until then:

- no matches yet (`not_available`, which their script passes on as a plain `error`): the panel isn't shown;
- friendlies only (`friendly_only`): the player is told once, and the choice of stakes goes away.

In the sandbox Vatar's test bot can take the other seat. It never opens our game, so after eight seconds the computer plays for it. That is
for test mode only: in a live match a missing player is waited for.

## Going live, and checking it

1. Set the secrets, then deploy (merge, or run the workflow *Deploy API (Cloudflare)* by hand).
2. Open the sandbox at Vatar and go through their checklist: the game opens, a test purchase is paid, checked and delivered, and a test
   match is created, joined and its result posted.
3. Send the game to review. After the approval, set the live secrets and deploy once more.

A change of the code goes live with its deploy, without a new review. A new address, webhook, listing or product goes back to them first.

Tests: `VatarTests`, `VatarPrivacyTests`, `VatarDeletionTests`, `VatarPauseTests`, `VatarNamesTests`, `LagosStakedMatchTests` (API), `npm test` (web app).

| What players see | Why |
| --- | --- |
| The world shows an empty frame | The world's address is missing in `vatar-worlds.ts` |
| "After Round 1 isn't connected here yet." (`VATAR_DISABLED`) | The secret for that mode isn't set, or the container still runs with the old environment |
| "This coin pack isn't on sale yet" | The product isn't in the dashboard under this id, or still waits for approval |
| Matches never start | The results secret isn't set, or Vatar hasn't switched matches on |
