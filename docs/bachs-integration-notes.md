# Bachs.io Integration Notes

How After Round 1 takes real money through [Bachs.io](https://docs.bachs.io), what was checked against the public docs (October 2026), and what still has to be done before going live.

## Official references

- [Accept a payment with Checkout](https://docs.bachs.io/guides/checkout/checkout-sessions) and [the checkout session object](https://docs.bachs.io/api-reference/checkout-sessions/object)
- [Setting up webhooks](https://docs.bachs.io/guides/webhooks/overview) and the event pages for [`collection.succeeded`](https://docs.bachs.io/guides/webhooks/events/collection-succeeded), [`collection.failed`](https://docs.bachs.io/guides/webhooks/events/collection-failed), [`collection.underpaid`](https://docs.bachs.io/guides/webhooks/events/collection-underpaid), [`checkout.completed`](https://docs.bachs.io/guides/webhooks/events/checkout-completed), [`checkout.expired`](https://docs.bachs.io/guides/webhooks/events/checkout-expired), `refund.*`, `dispute.*`
- [Issue a refund](https://docs.bachs.io/guides/refunds), [Authentication](https://docs.bachs.io/authentication), [Permissions](https://docs.bachs.io/api-reference/permissions), [Idempotency](https://docs.bachs.io/guides/idempotency), [Errors](https://docs.bachs.io/errors), [API standards](https://docs.bachs.io/api-reference/api-standards), [Sandbox](https://docs.bachs.io/integrate/sandbox)
- OpenAPI spec: **`https://docs.bachs.io/docs/openapi/openapi.json`**. Note that `https://docs.bachs.io/api-reference/openapi.json` currently serves a Mintlify sample ("Plant Store"), not the Bachs API.

## What is implemented

| Area | Behaviour | Code |
| - | - | - |
| Checkout | `POST /v1/checkout-sessions` with `pricing {currency, amount}` (never `product_cart`), `success_url`, `cancel_url`, `reference` = our order id, `metadata` (`order_id`, `player_id`, `product_id`), `expires_in_minutes`, optional `payment_method_types` corridors and `customer_creation`. `customer {email, name}` is sent only when the player has an email; otherwise the hosted page collects it. | `Payments/PaymentService.cs`, `Payments/BachsClient.cs` |
| Idempotency | `Idempotency-Key: order_{orderId}` on checkout creation, `refund_{orderId}` on refunds (also sent as the body `idempotency_key`). Retries reuse the same key and the identical body. | `HttpBachsClient` |
| Retries | Up to 3 attempts on 5xx, 429 (honours `Retry-After`, capped at 10 s) and timeouts, exponential backoff with jitter. 4xx (including `409 IDEMPOTENCY_CONFLICT`) is never retried. Per-attempt timeout: `Bachs:RequestTimeoutSeconds` (20 s). | `HttpBachsClient` |
| Errors | Bachs' flat `{detail, error_code, doc_url, errors?}` becomes `ApiException("PAYMENT_PROVIDER_ERROR", "Bachs returned {status} {error_code}: {detail}")` (HTTP 502 to our client; 404 for an unknown checkout). The `error_code`, `x-request-id` and field errors are logged. | `HttpBachsClient` |
| Base URL | Inferred from the key: `sk_live_` → `https://api.bachs.io`, anything else → `https://sandbox-api.bachs.io`. `Bachs__BaseUrl` overrides it; a live key against a sandbox URL (or the reverse) refuses to start. | `BachsOptions` |
| Fake mode | Automatic when no API key is configured. Checkouts point at the local `/checkout/sandbox` page, which delivers a webhook signed with the configured (dev) secret, so the full verify → fulfil path runs without Bachs. | `FakeBachsClient`, `/api/v1/dev/bachs/simulate` |
| Webhook verification | Raw request bytes are verified before parsing. `X-Bachs-Signature-V2: t=…,v1=…[,v1=…]` is preferred and accepted if **any** `v1` matches **any** configured secret (current + previous, for rotation); unknown schemes are ignored. The legacy `X-Bachs-Signature` + `X-Bachs-Timestamp` pair is the fallback. HMAC-SHA256 of `"{timestamp}.{raw_body}"`, hex, constant-time comparison, ±300 s tolerance. | `BachsWebhookVerifier` |
| Webhook processing | Deduplicated on the envelope `id` (at-least-once delivery), parsed leniently (unknown fields ignored, money as string or number), processed under a per-player lock. Fulfilment is guarded by the order status and the ledger key `fulfil:{orderId}`, so neither a duplicate nor a replay with a new event id can grant twice. Unknown event types get `200` and are logged. | `PaymentService.ProcessWebhook` |
| Return page | Bachs redirects to `SuccessUrl?checkout_id=…`. `/checkout/return` calls `GET /api/v1/orders/by-checkout/{checkoutId}`, which re-reads `GET /v1/checkout-sessions/{id}` (throttled to once per 5 s per order) and shows "processing" until the webhook decides. GET never fulfils; it only records status and marks Expired/Cancelled. | `PaymentService.ReconcileAsync`, `frontend/src/app/checkout/return` |
| Reconciler | Every 2 minutes (real client only), open orders older than 2 minutes are refreshed from GET checkout-session (max 20 per pass, within the 100 req/min sandbox limit). It marks expired checkouts and warns when a checkout completed more than 10 minutes ago without a verified `collection.succeeded` (usually a webhook URL or secret problem). | `BachsReconciler` |
| Refunds | Admin-only, full refunds only (a Bachs payment takes one refund). Coins are reversed when `refund.paid` arrives, not when the refund is requested. After `refund.failed` a new attempt uses a new reference (`refund_{orderId}_2`). | `PaymentService.RequestRefundAsync` |
| Admin | `GET /api/v1/admin/orders?status=&flagged=&take=`, `GET /api/v1/admin/orders/{id}` (order + its webhook events), `POST /api/v1/admin/orders/{id}/refund {reason}`, `POST /api/v1/admin/orders/{id}/reconcile`, `GET /api/v1/admin/payments/webhooks?orderId=&take=`. All need an admin access token (sign in with an account that has the `admin` role). | `Endpoints/ApiEndpoints.cs` |

### Event handling

Orders are found by `data.reference` (our order id) and then by `data.checkout_id`. Refund events are matched by `refund_id`, the refund `reference` or `charge_id`; dispute events by `charge_id`.

| Event | What we do |
| - | - |
| `collection.succeeded` | Fulfil only if `data.status` is `SUCCEEDED`, `ACCEPTED` or `OVERPAID`, the currency equals the order's, and the amount received is at least the order amount. For `OVERPAID`, `received_amount` is used; otherwise `amount`. Fulfilled overpayments are flagged so someone can refund the difference. Anything else moves the order to `NeedsReview` with a reason. |
| `collection.failed` | Order `Failed`, `FailureReason` = `data.reason`. Ignored if the order is already fulfilled. |
| `collection.underpaid` | Never fulfils. Order `NeedsReview`, flagged with the paid/expected amounts. |
| `checkout.completed` | Records `payment_status` (and the charge id). Does not fulfil. |
| `checkout.expired` | Order `Expired` if it was still open. |
| `refund.created` | Refund status `processing`. |
| `refund.paid` | Reverses the grant (see below) and sets the order to `Refunded`. Idempotent. |
| `refund.failed` | Refund status `failed`, order flagged; coins stay. |
| `dispute.created` / `dispute.updated` | Order `Disputed`; the purchased coins are frozen. `won` unfreezes them and restores the previous status; `lost` turns the freeze into a reversal. |
| anything else | `200`, logged, recorded in the webhook log as `ignored`. |

### Reversals, debts and frozen coins (the policy we chose)

- **Refund paid or dispute lost:** we debit the purchased coins with a `coin_purchase_refund` (or `coin_purchase_chargeback`) ledger entry, keyed `reverse:{orderId}`. Balances never go below zero. If the player already spent some of the coins, we debit what is available and record the rest on the order as `CoinsDebt`, then flag the order (`Flagged = true`, `ReviewReason` says how much). Nothing is automatically collected from future earnings; the admin order list (`?flagged=true`) is the queue for these cases.
- **Dispute open:** the purchased coins (up to what the player still has) are moved out of the available balance with a `dispute_freeze` debit and recorded as `CoinsFrozenAmount`. `won` credits them back with `dispute_unfreeze`. On `lost` or a later `refund.paid`, the frozen amount counts as reversed and only the remainder is debited.
- **Cosmetics** bought with money (none in the seed catalog today) are removed from the inventory on reversal.

## Configuration

Standard ASP.NET mapping: section `Bachs`, env var `Bachs__Name`.

| Setting | Env var | Default | Notes |
| - | - | - | - |
| `ApiKey` | `Bachs__ApiKey` or **`BACHS_API_KEY`** | empty | Empty = fake mode. Never logged. |
| `WebhookSecret` | `Bachs__WebhookSecret` or **`BACHS_WEBHOOK_SECRET`** | `dev-webhook-secret` | The endpoint's signing secret from the Bachs developer portal. |
| `WebhookSecretPrevious` | `Bachs__WebhookSecretPrevious` or **`BACHS_WEBHOOK_SECRET_PREVIOUS`** | empty | Set during a rotation, remove afterwards. |
| `BaseUrl` | `Bachs__BaseUrl` | inferred from key | Leave unset. |
| `UseFake` | `Bachs__UseFake` | automatic | Unset = fake without a key, real with one. `true` forces fake; `false` without a key refuses to start. |
| `SuccessUrl` | `Bachs__SuccessUrl` | `http://localhost:3000/checkout/return` | Public URL of the frontend return page. Must not contain a query string (Bachs appends `?checkout_id=`). |
| `CancelUrl` | `Bachs__CancelUrl` | `http://localhost:3000/checkout/cancel` | We append `?order_id=`. |
| `Currency` | `Bachs__Currency` | `NGN` | Fallback when a product has no currency. |
| `PaymentMethodTypes` | `Bachs__PaymentMethodTypes` | empty (all enabled corridors) | Comma-separated corridors, e.g. `NGN_CARD,NGN_BANK_TRANSFER`. |
| `CustomerCreation` | `Bachs__CustomerCreation` | empty (Bachs default `if_required`) | `always` to put every buyer in the customer directory. |
| `CheckoutExpiresInMinutes` | `Bachs__CheckoutExpiresInMinutes` | `60` | 1–1440. |
| `WebhookToleranceSeconds` | `Bachs__WebhookToleranceSeconds` | `300` | |
| `RequestTimeoutSeconds`, `MaxAttempts`, `RetryBaseDelayMilliseconds` | `Bachs__…` | `20`, `3`, `400` | |
| `ReconcileIntervalSeconds`, `ReconcileMinGapSeconds` | `Bachs__…` | `120`, `5` | `0` disables the reconciler. |

The plain names (`BACHS_API_KEY`, `BACHS_WEBHOOK_SECRET`, `BACHS_WEBHOOK_SECRET_PREVIOUS`) are mapped in `Payments/BachsSetup.cs`. If both forms are set, the `Bachs__` form wins.

**Startup checks** (the API refuses to start, with a `crit` log line explaining why):

- a live key with the default dev webhook secret, or with no webhook secret;
- a key that does not start with `sk_sandbox_` or `sk_live_`;
- a key whose prefix contradicts an explicit `Bachs__BaseUrl`;
- `UseFake=false` without a key.

At startup the log says `Bachs payments: FAKE mode …` or `SANDBOX/LIVE mode against https://…; webhook secrets configured: N`, and `/health` reports `"bachs": "fake" | "sandbox" | "live"`.

## GitHub secrets and runtime configuration

Set these under **Settings → Secrets and variables → Actions** (secrets of the `production` GitHub Environment used by the deploy workflow; `scripts/setup-github-aws.sh` sets them):

| Secret | Required | Becomes (runtime env var) | Used for |
| - | - | - | - |
| `BACHS_API_KEY` | yes, for real payments | `BACHS_API_KEY` → `Bachs:ApiKey` | Creating checkouts, reading them back, refunds. `sk_live_…` for production. |
| `BACHS_WEBHOOK_SECRET` | yes, with a key | `BACHS_WEBHOOK_SECRET` → `Bachs:WebhookSecret` | Verifying webhooks. Copy it from the endpoint page in the Bachs developer portal. |
| `BACHS_WEBHOOK_SECRET_PREVIOUS` | only during a rotation | `BACHS_WEBHOOK_SECRET_PREVIOUS` → `Bachs:WebhookSecretPrevious` | Keeps old-secret deliveries verifying while you deploy the new one. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | first deploy | `ADMIN_EMAIL`, `ADMIN_PASSWORD` (or `Admin__Email`, `Admin__Password`) | Bootstrap admin account for `/admin` and `/api/v1/admin/*` (orders, refunds). Admins sign in with email + password; `ADMIN_EMAILS` promotes more accounts. |
| `DATABASE_URL` | required | `DATABASE_URL` (or `ConnectionStrings__Postgres`) | PostgreSQL: orders, the ledger and the webhook log are durable. |
| `REDIS_URL` | recommended | `REDIS_URL` (or `ConnectionStrings__Redis`) | Leaderboards and the SignalR backplane. |
| `AUTH_SECRET` | required | `AUTH_SECRET` → `Auth:Secret` | Signing access JWTs (players and admins). At least 32 characters; the API refuses to start outside Development without it. |
| `BACHS_SANDBOX_API_KEY` | optional | (CI only) | Lets the smoke workflow run with a sandbox key while `BACHS_API_KEY` holds the live key. |

On the AWS deploy the secrets above live in the `production` GitHub Environment (`scripts/setup-github-aws.sh` sets them); `DATABASE_URL` and `REDIS_URL` are not needed there, because PostgreSQL and Redis run inside the stack. The return URLs are derived from the `WEB_ORIGIN` variable (`<WEB_ORIGIN>/checkout/return` and `/checkout/cancel`). Other non-secret settings such as `Bachs__PaymentMethodTypes` are SSM parameters under `/after-round-1/production/env/`; every parameter there reaches the API as an environment variable ([`deploy-aws.md`](deploy-aws.md), "Changing settings").

**How the values reach the API.** GitHub secrets exist only inside workflow runs. They are never build arguments and never baked into the image. The deploy workflow (`.github/workflows/deploy-aws.yml`):

1. builds `backend/Dockerfile` and pushes it to ECR tagged with the commit SHA;
2. starts that exact image on the runner with the secrets passed as runtime environment variables (`docker run -e BACHS_API_KEY -e BACHS_WEBHOOK_SECRET -e AUTH_SECRET …`, against throwaway Postgres and Redis containers). It checks `/health`, fails if the API refused to start, and checks that the key never appears in the logs;
3. copies the secrets into AWS SSM Parameter Store (SecureString), and the instance's deploy script writes them into the stack's `.env` (root-only, mode 0600), from which compose passes them to the API container.

Running the image on another host instead? Set the same variables in that host's secret store:

```bash
docker run -p 8080:8080 \
  -e BACHS_API_KEY=sk_live_... -e BACHS_WEBHOOK_SECRET=... \
  -e DATABASE_URL=postgres://... -e REDIS_URL=redis://... -e AUTH_SECRET=... -e ADMIN_EMAIL=... -e ADMIN_PASSWORD=... \
  -e Bachs__SuccessUrl=https://play.example.com/checkout/return \
  -e Bachs__CancelUrl=https://play.example.com/checkout/cancel \
  -e Cors__Origins__0=https://play.example.com \
  <registry>/after-round-1-api:<sha>
```

Examples: a Fly/Render secret, an ECS task-definition secret, or a Kubernetes `Secret` mounted as env.

**Sandbox smoke test.** `.github/workflows/bachs-sandbox-smoke.yml` runs on manual dispatch, and on pushes that touch payment code. It uses `BACHS_SANDBOX_API_KEY`, or `BACHS_API_KEY` when that holds an `sk_sandbox_` key, and runs the `BachsSandbox` test category. That test creates a real 5-minute NGN 1,500.00 checkout, asserts an `https` `checkout_url` comes back, and reads the session back. With no key, or a live key, the workflow skips with a notice. Run it locally with:

```bash
cd backend && BACHS_SANDBOX_SMOKE=1 BACHS_API_KEY=sk_sandbox_... dotnet test --filter Category=BachsSandbox
```

## Bachs dashboard setup

1. **API key** (Developer Portal → API keys) with scopes:
   - `payments:write`: create checkout sessions;
   - `payments:read`: `GET /v1/checkout-sessions/{id}` (covered by `payments:write`, since write includes read);
   - `refunds:write`: `POST /v1/refunds` (Beta in the permissions table).

   Nothing else is needed. In particular, no `payouts:*`, `customers:*`, `products:*` or `webhooks:*`.
2. **Webhook endpoint** (Developer Portal → Webhooks → Add destination): `https://<api-host>/api/v1/webhooks/bachs`.
3. **Events to subscribe to:**
   - `collection.succeeded`, `collection.failed`, `collection.underpaid`
   - `checkout.completed`, `checkout.expired`
   - `refund.created`, `refund.paid`, `refund.failed`
   - `dispute.created`, `dispute.updated`
4. Copy the endpoint's **signing secret** into `BACHS_WEBHOOK_SECRET`.

Sandbox and production are separate accounts, each with its own keys, webhook endpoints and secrets. Set them up twice.

## Go-live checklist

- [x] **Durable storage.** Orders, the ledger and the webhook log are in PostgreSQL (`payment_orders`, `ledger_entries` with a unique idempotency key, `processed_webhooks` keyed by event id). One webhook is one transaction; a restart between checkout and webhook is fine, and redelivery after a restart is a duplicate. See `docs/persistence.md`.
- [ ] Production business verification approved and an `sk_live_` key issued with the scopes above.
- [ ] Production webhook endpoint created, the 10 events selected, signing secret stored as `BACHS_WEBHOOK_SECRET` (the API refuses to start with a live key and the dev secret).
- [ ] `AUTH_SECRET` set to a strong value; `ADMIN_EMAIL` / `ADMIN_PASSWORD` set for the first deploy (then rotate the password from a signed-in session or remove `ADMIN_PASSWORD`).
- [ ] `Bachs__SuccessUrl` / `Bachs__CancelUrl` point at the production frontend over HTTPS, and `Cors__Origins__0` matches it.
- [ ] Confirm which corridors the account can accept (Payment method support page) and set `Bachs__PaymentMethodTypes` if needed. NGN bank transfers cannot be refunded through the API.
- [ ] Sandbox end to end: smoke workflow green, then a manual purchase on the sandbox hosted page shows `collection.succeeded` → `fulfilled` in `GET /api/v1/admin/orders/{id}`. Also run a sandbox refund (`simulated_outcome` can force success or failure) and check `refund.paid` reverses the coins.
- [ ] Rotation drill: rotate the sandbox secret with an overlap, deploy the new secret as `BACHS_WEBHOOK_SECRET` with the old one as `BACHS_WEBHOOK_SECRET_PREVIOUS`, confirm deliveries still verify, then remove the previous one.
- [ ] Alerting on `Rejected Bachs webhook` warnings, `order_not_found` outcomes, flagged orders, and the reconciler's "completed … but no collection.succeeded" warning.
- [ ] Legal and compliance: tax, KYC/AML, consumer protection and digital-goods terms for Game Coins; refund policy shown to players.

## Not confirmed by the docs (check with Bachs)

- **`ACCEPTED` amounts.** For `collection.succeeded`, `data.amount` is documented as the original charged amount, and only `OVERPAID` documents `received_amount`. An `ACCEPTED` payment "on terms other than the exact amount requested" may therefore report the full amount even if less arrived. We fulfil `ACCEPTED` when `received_amount` (if present) or `amount` covers the order. Confirm what `ACCEPTED` means for a hosted NGN checkout.
- **Charge id vs payment id.** Webhooks carry `charge_id`; `GET /v1/checkout-sessions/{id}` returns `charge.payment_id`; `POST /v1/refunds` takes `charge_id`, described as "the ID of the payment to refund". We treat them as the same identifier. The webhook id is preferred and the GET value is only a fallback.
- **Refund status strings.** The refund guide's `refund.paid` example and the refund object use `success`, but the `refund.paid` event page shows `paid`. We key off the event type, so either works.
- **Dispute delivery.** The `dispute.*` event pages say they are delivered to endpoints with `event_source` `connect` or `all`. It is unclear whether disputes on our own account need `event_source: all`. Ask Bachs, or set `all`: connected-account events simply match no order.
- **Webhook retry schedule.** Only "at least once" is documented. We return `401` on a bad signature, `400` on a malformed verified body, `500` when processing throws (so Bachs retries), and `200` otherwise, including unknown types and unmatched orders.
- **Rate limits.** 500 req/min live and 100 req/min sandbox, per the API standards. The reconciler stays well under this, but return-page polling across many concurrent buyers is only throttled per order.
- **`success_url` with a query string.** The docs say `?checkout_id=` is appended, not how an existing query is handled. We avoid the question by never putting one on `success_url`.

Verified live: a request to `https://sandbox-api.bachs.io` with an invalid key returns `401 {"detail":"Invalid API key","error_code":"UNAUTHORIZED"}` with an `x-request-id` header, which the client maps to `PAYMENT_PROVIDER_ERROR`. A successful sandbox checkout has **not** been created from this environment (no sandbox key was available). The smoke workflow does that once `BACHS_API_KEY` or `BACHS_SANDBOX_API_KEY` is set.

## Product integration rule

The client may show payment progress, but only the backend can issue Game Coins or cosmetics. The backend verifies webhook authenticity, checks the internal order, amount and currency, enforces idempotency on the event id and the ledger key, and writes an immutable ledger entry before confirming fulfilment.
