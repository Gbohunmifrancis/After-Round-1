# Bachs.io Integration Notes

These notes capture the external assumptions used in the After Round 1 PRD and BRD.

## Official references

- [Bachs introduction](https://docs.bachs.io/introduction)
- [Bachs API overview](https://docs.bachs.io/api-reference/overview)
- [Bachs checkout sessions](https://docs.bachs.io/guides/checkout/checkout-sessions)
- [Bachs pricing](https://bachs.io/pricing)

## Confirmed from public documentation

- Sandbox base URL: `https://sandbox-api.bachs.io`
- Production base URL: `https://api.bachs.io`
- Sandbox keys use the `sk_sandbox_` prefix; production keys use `sk_live_`.
- Hosted checkout sessions return a checkout URL.
- Checkout sessions can be created from a product cart or raw pricing, but exactly one pricing source must be supplied.
- Customer redirects are not sufficient for fulfilment.
- A verified `collection.succeeded` webhook is the source of truth for fulfilment.
- Money is represented as a decimal string paired with an ISO 4217 currency.
- Bachs documents products, checkouts, customers, subscriptions, payouts, and reconciliation.
- Bachs documents local and international payment corridors and settlement in supported currencies.
- Public pricing currently lists no setup fee and no monthly fee, with separate local, international, and stablecoin transaction pricing.

## Must be validated before production

- Whether the specific merchant account can accept NGN cards and/or NGN bank transfer.
- Settlement currency, settlement timing, and payout account requirements.
- Refund and dispute API details and operational SLA.
- Webhook signature verification procedure and retry semantics.
- Rate limits, timeout guidance, and incident escalation.
- Tax, KYC, AML, consumer-protection, and digital-goods obligations for the launch entity.
- Whether Game Coin purchases require special terms or restrictions.
- Supported currencies and payment corridors available to the intended customer segments.

## Product integration rule

The client may show payment progress, but only the backend can issue Game Coins or cosmetics. The backend must verify webhook authenticity, check the internal order and amount, enforce idempotency, and write an immutable ledger entry before confirming fulfilment.
