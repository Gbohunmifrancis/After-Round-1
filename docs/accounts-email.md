# Accounts: security, branded email and moderation

Code: `backend/src/AfterRound1.Api/Auth/` (codes, backoff, reset), `Email/` (outbox, templates, renderer, feature updates),
`Moderation/` (suspensions, device and network limits), `Endpoints/AccountEndpoints.cs`; tests in `AccountSecurityTests.cs`.
Web: `/reset-password`, `/unsubscribe`, the verify-email banner (`components/VerifyEmail.tsx`), profile email card, and the admin
**Emails** and **Moderation** tabs. Deploying email: [`deploy-ec2.md#email`](deploy-ec2.md#email).

## Email

* **Transport.** SMTP through MailKit, so any provider works: `SMTP_HOST`, `SMTP_PORT` (587 STARTTLS, 465 TLS), `SMTP_USER`,
  `SMTP_PASSWORD`, `EMAIL_FROM` (or `Email:Smtp:*`, `Email:From`). Without a host, emails are still queued and "sent" to the log.
  Locally, `docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d mailpit` and run the API with `SMTP_HOST=localhost`
  (Development uses port 1025 without TLS); the inbox is http://localhost:8025.
* **Outbox.** Every email is a row in `email_outbox`, inserted in the same transaction as the action that sends it, with a unique
  idempotency key (`welcome:{player}`, `campaign:{id}:{player}`, …). `EmailOutboxWorker` claims due rows with
  `FOR UPDATE SKIP LOCKED`, sends them (at most `Email:MaxPerSecond`), and records the result. A failure is retried after 30 s,
  1 min, 2 min … (±25% jitter, capped at `Email:RetryMaxSeconds`, 1 h) up to `Email:MaxAttempts` (8); a 5xx SMTP answer fails at once.
  A crashed send is picked up again when its 2-minute claim runs out. Bodies that carried a code are wiped after sending.
  Admins retry failed emails from the delivery log. Sent/failed rows are pruned after `Email:RetentionDays` (90).
* **Templates.** `Email/EmailTemplates.cs` holds the default copy of: welcome (with the verification code), verify email,
  password reset, password changed, account suspended, account reinstated, new-device sign-in, and the feature-update frame.
  Admins edit subject, preview text, heading, body (small markdown: paragraphs, `- ` bullets, `## `, `**bold**`, `[link](url)`)
  and button label; placeholders like `{name}`, `{code}`, `{minutes}`, `{until}`, `{reason}`. The renderer (`EmailRenderer.cs`)
  produces table-based HTML with inline styles (navy `#0a0e22`, gold `#f6c744`, green `#2ed38f`, coral, the kente strip, Luckiest
  Guy with Arial Black fallbacks, the hosted logo `/email/logo.png` and icon from `WEB_ORIGIN`) plus a plain-text part.
* **Feature updates** (Emails → Feature update): title, markdown body, optional uploaded image, button; audience = every verified
  account that wants updates, those seen in the last N days, or one email. Preview, test to yourself, then send with a confirmation;
  the history shows sent / pending / failed per update. Every update has an unsubscribe link (web page that asks first) and
  `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058) to `POST /api/v1/email/unsubscribe?token=…`
  (HMAC-signed player token). Players switch updates on or off from their profile. Account emails ignore the opt-out.

## One-time codes, verification and reset

* 6 digits, stored as HMAC-SHA256 (keyed by `AUTH_SECRET` and the code id), 15 minutes (`Accounts:CodeMinutes`), single use,
  invalidated after 5 wrong tries (`Accounts:CodeMaxAttempts`) or when a newer code is sent.
* Resend cooldown per email: 30 s after a send, then 60 s, 120 s … capped at 15 min (`Accounts:ResendBaseSeconds`,
  `ResendMaxSeconds`); per address the first 10 sends an hour are free (shared mobile addresses), then the same doubling. Counters
  live in `auth_throttles` and are counted the same way for emails without an account.
* **Verification.** Sign-up (and a guest signing up) sends one email: the welcome, with the code in it. One friendly email instead
  of a welcome plus a separate code; the code is the first thing in it. Unverified accounts play everything but need to verify
  before buying coins or premium usernames (403 `EMAIL_NOT_VERIFIED`, the app opens the code sheet) and don't get feature updates.
  The app shows a banner on the main tabs until it is done.
* **Forgot / reset.** `POST /auth/password/forgot {email}` always answers `{sent, resendAfterSeconds, expiresInMinutes}` and takes at
  least `Accounts:MinResponseMs` (350 ms), whether or not the email has an account. `POST /auth/password/reset {email, code,
  newPassword}` checks the code (unknown emails get the same `INVALID_CODE`), applies the usual password rules, revokes every
  refresh-token family, clears sign-in backoff, marks the email verified, emails "password changed" and returns a fresh session.

## Sign-in backoff

Replaces the 5-failures / 15-minute lockout. Wrong passwords are counted per address + account and per account (from anywhere), in
`auth_throttles`. After 3 failures from one address the next try must wait 1 s, then 2, 4, 8 … up to 15 min; the account-wide
counter starts after 5 (so a stranger guessing from one address can't easily lock the owner out elsewhere). A success clears the
account counter and that address's counter; 24 h without failures clears them too. Too soon: `429 LOGIN_BACKOFF` with
`retryAfterSeconds` (and a `Retry-After` header); the `401` for a wrong password also carries `retryAfterSeconds` once a delay
applies, and the login page counts down. The per-IP and per-account rate limits stay. Settings: `Accounts:LoginBackoff:*`.

## Suspensions

Moderation → find a player (or `/admin/moderation?player=<id>`) → reason + 1/3/7/30 days, a date, or indefinitely. Bots, admins and
yourself can't be suspended. At once: refresh tokens revoked, the access token rejected on every request and hub call (the cached
player is checked after the JWT signature), live SignalR connections closed, the player taken out of matchmaking and live matches,
and the "account suspended" email sent. Sign-in and refresh answer `403 ACCOUNT_SUSPENDED` with the reason and `suspendedUntil`
(only after a correct password at sign-in). Suspended players are hidden from the directory, online list and leaderboards. A
suspension with an end date lifts by itself; `AccountMaintenance` clears it within a minute and sends the welcome-back email.
Reinstating by hand does the same. Every action is in the audit log.

## Multiple accounts from one device or network

The web app makes a random device id (localStorage + a first-party cookie) and a light fingerprint hash (browser family, platform,
screen, time zone, language; no canvas), sent as `X-Device-Id` / `X-Device-Fp` on sign-up, sign-in, guest and reset. The API
records them with the IP, its /24 (IPv4) or /64 (IPv6) network and the user agent in `device_sightings`. Policy (defaults in
`AccountGuard:*`, then edited in Moderation → Policy):

| Limit | Default | Answer |
| --- | --- | --- |
| Accounts created on one device (guests count; upgrading your own guest doesn't) | 1 | 409 `DEVICE_ACCOUNT_LIMIT`: "This device already has an account. Sign in instead." |
| New accounts from one address (IPv4) or /64 in 24 h | 3 | 409 `NETWORK_ACCOUNT_LIMIT` |
| New accounts with the same fingerprint on the same network in 24 h | 2 | 409 `DEVICE_ACCOUNT_LIMIT` |

Admins allowlist a device id, an address or a network (a family tablet, a school's wifi). Moderation → Linked shows devices,
browser+network pairs and networks used by several accounts, and each player's linked accounts and sign-in history. A sign-in from
a device the account never used sends a "new sign-in" email.

**Honest limits.** This stops casual duplicate accounts. Someone determined gets around it with another browser, cleared storage
plus a different network, or a VPN; addresses are deliberately a soft signal because Nigerian mobile networks put many people behind
one address. Treat linked accounts as a lead for a human decision, not proof.
