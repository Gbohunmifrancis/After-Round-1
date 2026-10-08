# After Round 1: Google Play coin packs

![The six coin pack icons](preview.jpg)

Six one-time products, one per Game Coin pack. The art is the game's own gold ₦ coin (the 3D coin from the lobby,
`frontend/src/three/textures.ts`, `coinFaceTexture`) rendered in 3D. It grows with the pack: a handful, a stack,
stacks, a calabash, a kente-banded chest, and the Owambe pile.

## The packs

| # | Product ID | Name (Play Console) | Coins | Nigeria price | Coins per ₦1 | Other countries (USD base) |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `coins_500` | 500 Game Coins | 500 | ₦500 | 1.00 | $0.99 |
| 2 | `coins_1200` | 1,200 Game Coins | 1,200 | ₦1,000 | 1.20 | $1.99 |
| 3 | `coins_3000` | 3,000 Game Coins | 3,000 | ₦2,000 | 1.50 | $3.99 |
| 4 | `coins_6500` | 6,500 Game Coins | 6,500 | ₦4,000 | 1.63 | $7.99 |
| 5 | `coins_14000` | 14,000 Game Coins | 14,000 | ₦8,000 | 1.75 | $14.99 |
| 6 | `coins_30000` | 30,000 Game Coins | 30,000 | ₦15,000 | 2.00 | $29.99 |

**Why these numbers:**
- **Same prices as the website:** packs 1–3 match the web shop exactly (`CatalogSeed.cs`: 500 for ₦500, 1,200 for ₦1,000, 3,000 for ₦2,000). A player gets the same deal on the app and the site.
- **Bigger packs get better value:** every pack gives more coins per naira than the one below it, from 1.00 to 2.00.
- **Packs that match the shop:** the top three are sized to what's sold in the game.
  - Pack 4 buys most outfits (2,500–4,000 coins).
  - Pack 5 buys most heritage hands.
  - Pack 6 buys the 25,000-coin hands with change left over.
- **Play's price limits:** for Nigeria they're ₦25 to ₦610,000, so every price above fits. Check the live table in Play Console.
- **Other countries:** set a USD price and let Play convert it locally. The USD ladder is higher than the Nigerian prices on purpose, to match local spending power. To use one price everywhere instead, set NGN as the base and let Play convert from that.

**What you keep:** Google keeps 15% of each sale under the reduced service fee, which you must enrol in once, under **Monetisation setup → Service fee**. Without it the fee is 30%. Tax comes out on top in countries where Google collects it.

| Pack | ₦ price | You receive at 15% (before tax) |
| --- | --- | --- |
| 500 coins | ₦500 | about ₦425 |
| 1,200 coins | ₦1,000 | about ₦850 |
| 3,000 coins | ₦2,000 | about ₦1,700 |
| 6,500 coins | ₦4,000 | about ₦3,400 |
| 14,000 coins | ₦8,000 | about ₦6,800 |
| 30,000 coins | ₦15,000 | about ₦12,750 |

## Files

| Folder | What | Use |
| --- | --- | --- |
| `play-icons-512/coins_*.png` | 512×512 PNG, full square, opaque | The optional icon field on each one-time product in Play Console |
| `icons-1024/coins_*.png` | 1024×1024 PNG | The same tiles at double size (website shop, promos) |
| `shop-art/coins_*.webp` / `.png` | The art alone, transparent, up to 512 px | The in-app shop cards. The game draws the price and the amount itself. |

## Setting up each product in Play Console

**Go to:** Play Console → After Round 1 → **Monetise with Play → Products → One-time products → Create one-time product**.

**For each pack:**
1. **Product ID:** from the table, for example `coins_500`.
   - Allowed: lowercase letters, numbers, underscores and full stops, starting with a letter or number. (This is the long-standing rule; Google's current help page doesn't spell it out.)
   - It can never be changed or reused, even after you delete the product. Use exactly these IDs: the app and the server match on them.
2. **Name:** for example `500 Game Coins`.
3. **Description:** `500 Game Coins for After Round 1. Spend them on hand skins, characters, outfits and premium usernames. Game Coins have no cash value.`
4. **Icon (optional):** the matching file from `play-icons-512/`.
5. **Tax and compliance:** choose **Digital content**, and the category for in-game virtual currency (Digital app sales / in-app purchases).
6. **Purchase option:**
   - ID `buy`, type **Buy**.
   - Leave it **backwards compatible**, which is needed if the app uses Play Billing Library 7 or older.
   - Turn **Quantities and limits** off: one pack per purchase.
7. **Prices:** set the Nigeria price and a USD base price for everyone else, review Play's converted local prices, then **Activate**.

Coins are **consumable** (a player can buy the same pack again). There is no Play Console switch for this. The app or server
*consumes* each purchase after the coins are granted, and that's what lets the player buy the pack again.

## What else you need before players can buy

### 1. In Play Console (once)
- **A payments profile (merchant account)** linked to the developer account, with the bank account and tax details filled in. Play won't activate paid products without one.
- **The 15% service fee enrolment** (see above).
- **A build that includes Play Billing,** uploaded to a testing track (the billing permission comes with the library). Play only shows the product pages once a build with billing exists.
- **Content rating and Data safety:** answer **yes** to in-app purchases. The store listing then shows "In-app purchases".
- **License testers:** under **Settings → License testing**, add test Google accounts so you can buy without being charged.

### 2. In the Android app (the build on Play)
- **Use Play Billing only.** Google Play's payments policy requires Play Billing for digital goods bought inside an app installed from Play. The Android build must not show the Bachs checkout.
- **Leave the website alone:** afterround1.tech in a browser keeps Bachs.
- **Which approach depends on how the app is built.** The Android project isn't in this repository, and afterround1.tech has no `/.well-known/assetlinks.json`, so I can't tell how it wraps the site.
  - **Trusted Web Activity (Bubblewrap or PWABuilder):** turn on Play Billing in the TWA and buy through the **Digital Goods API** and **Payment Request API** from the web app.
  - **WebView or Capacitor app:** add the **Play Billing Library** (v8) natively, with a small JavaScript bridge to the web app.
- **The purchase flow:**
  1. List the six products.
  2. The player buys.
  3. Send the **purchase token** to the API.
  4. The API grants the coins.
  5. **Consume** the purchase.
  - **Always restore at startup:** query any unfinished purchases on launch and resend them, in case the app closed mid-purchase.

### 3. In the API (the server grants the coins, never the app)
- **A verification endpoint,** for example `POST /payments/google-play/verify` with `{ productId, purchaseToken }`. For each purchase it must:
  1. Check the token with Google (the Android Publisher API's product purchase lookup) for package `com.afterround1.com`.
  2. Confirm it's purchased and not yet consumed.
  3. Credit the pack's coins through the ledger, using the order ID as the idempotency key so a retry never pays twice.
  4. Consume the purchase (or acknowledge it). Purchases left unacknowledged for 3 days are refunded automatically.
- **Refunds and chargebacks:**
  - Subscribe to **Real-time developer notifications** (a Google Cloud Pub/Sub topic set under Monetisation setup).
  - Poll the **Voided Purchases API** as well.
  - Take the coins back the same way Bachs refunds already do.
- **Keep the existing rules:**
  - **Guests can't buy;** they must sign up first.
  - **Pack sizes come from the catalog:** packs 4–6 need adding to `CatalogSeed.cs`, plus the web shop if you want them there too.
- **New secrets:**
  - **`GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`:** a Google Cloud service account with the Android Publisher API enabled, invited in Play Console under **Users and permissions** with *View financial data* and *Manage orders and subscriptions*.
  - **`GOOGLE_PLAY_PACKAGE_NAME`:** `com.afterround1.com`.
  - **`GOOGLE_PLAY_RTDN_TOPIC`:** the Pub/Sub topic for real-time developer notifications.

### 4. Testing before launch
- **Test buys:** buy each pack with a license-tester account on the internal testing track (test cards, no charge).
- **Check the result:**
  - The coins arrive once.
  - Buying the same pack again works.
  - A refund in **Order management** takes the coins back.
  - A guest is sent to sign up.

## Rebuild

```bash
cd frontend && npm install && cd ../marketing/brand && npm install && cd ../..   # three.js and Playwright
node marketing/play-store/in-app-products/tools/render.mjs
```

`tools/coins3d.html?tier=1..6` builds each pile in three.js; the coin positions and the camera per tier are at the top of
its script. `tools/iap-tile.html` lays out the 512 px tile: colour, art size, amount and name per tier are in its `T` table.
SwiftShader renders the 3D, so it takes a few minutes.
