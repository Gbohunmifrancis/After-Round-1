# After Round 1 mobile app (React Native + Expo)

The cross-platform app lives in `mobile/`. Android ships first; iOS reuses the same code later.

## Architecture (rebuilt 2026-10-07): fully native

The WebView shell was replaced by a **native app that mirrors every web screen**, with the same layout, art, fonts, sounds and rules. Screens live in `mobile/src/app/` with the same routes as the web: home, play, match, rooms, challenge, players, leaderboard, shop, profile, story, rules and login.

- **Shared code.** `src/shared/` holds the web's `lib/` files (types, api, game-api, story-api, account-api, story, realtime) copied unchanged. Only `http.ts`, `session.ts`, `device.ts`, `assets.ts` and `events.ts` are React Native versions.
- **The web's art is bundled.** `tools/mobile/sync_assets.py` copies it into `assets/web/**` and writes `src/shared/asset-index.ts`. `img(path)` returns the bundled file, so nothing breaks offline, and falls back to the site for uploads.
- **3D table.** The web's three.js table runs on `expo-gl` (`src/three/`). Its canvas textures are pre-rendered by `tools/mobile/bake_textures.ts`. Devices with 3.2 GB of RAM or less get a lighter version.
- **Sounds.** The web's WebAudio effects and grooves are recorded to WAV files (`tools/mobile/bake_sounds.ts`), so they sound identical.
- **Offline and back online.**
  - Every screen caches its last good data (`lib/cache.ts`) and reloads when the connection returns or the app comes back to the front (`lib/net.ts`).
  - Error messages never show server internals (`friendlyMessage` in `shared/http.ts`).
- **Native UI.** Confirms, toasts and sheets are the app's own (`ui/overlays.tsx`), and Android back uses the same confirm as the Leave buttons. The keyboard covers the bottom of the screen instead of pushing the whole screen up: `Page` pads for it, so fields stay reachable by scrolling.
- **Coins** are bought with Google Play Billing. See "Coins through Google Play" below.
- **Push notifications** are described under "Notifications" below.

## Coins through Google Play

- The coin packs are the same catalog items with the same prices. Each Play product id is the catalog id with `_` in place of `-` (`coins-500` becomes `coins_500`).
- The app buys through `expo-iap` (`lib/billing.ts`). It sends the purchase token to `POST /api/v1/purchases/google`, which:
  - checks the token with the Android Publisher API (`Payments/GooglePlayBilling.cs`, using a service account);
  - credits the pack once (ledger key `gplay:{token}`);
  - then the app consumes the purchase.
- An unfinished purchase is recovered on the next launch.
- Owner setup:
  - Play Console → Monetize → In-app products: create `coins_500`, `coins_1200`, `coins_3000`, `coins_10000` and `coins_25000` as consumables at the web prices.
  - Create a Google Cloud service account, grant it access in Play Console (Users and permissions → financial data / orders), and set its JSON key (raw or base64) as `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` on Railway.

## Notifications

- **Challenges** while you're away, and **a friend came online**, come from the server (`Social/PushService.cs`) through Expo's push service. To keep them from being disturbing:
  - nothing is sent while the game is open;
  - at most one challenge push per challenger every 10 minutes;
  - at most one friend-online push every 3 hours;
  - no friend-online pushes from 22:00 to 08:00 (Lagos time).
- **Reminders** are scheduled on the phone (`lib/push.ts`): one the day after you last opened the game and one three days after, at 7pm. Opening the game moves them on, so a regular player never sees one.
- Each kind follows its switch in Settings.
- Permission is asked once, after a short explainer, a few seconds after an account reaches the home screen. It is never asked on first launch, and guests are never asked.
- Endpoints:
  - `POST /api/v1/me/push-devices` `{ token, platform, challenges, friends }`;
  - `DELETE /api/v1/me/push-devices?token=` (sent on sign-out).
- Tokens that Expo reports as gone are deleted.
- Owner setup for remote pushes:
  - Create a Firebase project with the Android app `com.afterround1.com`.
  - Put its `google-services.json` in `mobile/`. `app.config.js` picks it up, and git ignores the file.
  - Upload the FCM V1 service-account key to EAS (`eas credentials` → Android → Push Notifications).
  - Without these, local reminders still work.

## Stack

| Concern | Choice | Why |
| --- | --- | --- |
| Framework | Expo SDK 57, React Native 0.86, TypeScript, React Compiler | Expo is the recommended RN framework; one codebase for Android and iOS |
| Navigation | Expo Router (file routes in `src/app/`) | Same mental model as the Next.js web app |
| Offline storage | `expo-sqlite` (match queue, history) and `expo-sqlite/kv-store` (cached profile, boards, prefs) | Durable and synchronous, works with no network |
| Secrets | `expo-secure-store` (access and refresh tokens, Android Keystore) | Tokens never sit in plain storage |
| Connectivity | `expo-network` (listener drives the sync) | Expo module, no extra native dependency |
| Google sign-in | `@react-native-google-signin/google-signin` | Native Android account picker; returns the ID token the API verifies |
| Look and feel | `@expo-google-fonts`, `expo-linear-gradient`, `expo-image`, `react-native-svg`, `@react-native-masked-view/masked-view` | The web app's fonts, colours (`src/ui/theme.ts` mirrors `globals.css`) and art |
| 3D table | `expo-gl` + `three` | The web's table, natively |
| Realtime | `@microsoft/signalr` | Same hubs as the web |
| Payments | `expo-iap` (Google Play Billing) | Required for digital goods in Android apps |
| Notifications | `expo-notifications` (Expo push → FCM) | Challenges, friends, reminders |
| Feedback | `expo-haptics`, `expo-audio` (no background playback) | Slap and dodge sounds stop when the app leaves the screen |
| State | `zustand` (persisted) | Same as the web app |
| Builds | Local Gradle (`expo prebuild`) or EAS Build (`eas.json`: `preview` APK, `production` AAB) | |

## Offline play against the computer

1. The rules are ported from `backend/src/AfterRound1.Rules` to `mobile/src/game/rules.ts`, and the match flow to `match.ts`. That covers legal hands, no-repeat, reachable and unique numbers, bot brains for each difficulty, the drop again after a miss with the same numbers, the loop breaker at 8 misses, and the slap duel maths.
2. Every finished match is written to SQLite (`pending_matches` and `match_history`) before the slap duel, so quitting never loses it.
3. `src/lib/offline.ts` sends the queue to **`POST /api/v1/me/offline-matches`**. It runs whenever the connection comes back, when the app comes to the front, after sign-in and after each match. It sends up to 50 matches at a time, oldest first.
4. The server (`Game/OfflineMatchService.cs`) does not trust the phone. It replays every drop through the C# `RulesEngine`, and the match must end exactly on its last drop. It also checks the times: at least 1.5 s per drop, no future end time, no more than 30 days old. Then it pays the same rewards as an online computer match, under the same daily caps (`Rewards:ComputerDailyGameCoins` and `ComputerDailyRoundPoints`, ledger codes `reward_cpu_*`), and updates wins, losses and streaks.
5. Each match is stored once in `offline_matches`, keyed by player and client match id, so a resend comes back as `duplicate`. Matches that fail the checks come back as `rejected` and are dropped from the queue.
6. Parity check: 150 simulated matches (4,940 drops) from the TypeScript engine all synced through the C# engine with no rejections.

Playing offline needs no account. Matches wait on the phone until the player signs in or starts a guest session, then sync to that player.

## Google sign-in (web and Android)

- API: `POST /api/v1/auth/google` takes a Google ID token. The token's signature, issuer, audience and expiry are checked against Google's published keys, and the email must be verified.
  - A known Google id, or a matching verified email, signs straight in. A matching email account gets linked and keeps its password.
  - A new account answers `428 GOOGLE_DETAILS_REQUIRED` with the email and a suggested username. The client then sends the username and `acceptTerms`.
  - From a guest session, sign-up upgrades the guest in place.
  - Admin accounts stay email and password only.
- `GET /api/v1/auth/providers` returns `{ google: { webClientId } }` once Google is configured. Until then both clients hide the button.
- Configuration: Railway variable `GOOGLE_CLIENT_IDS` = `<web client id>,<android client id>` (comma-separated; the first must be the **web** client).
- Web: Google's own branded button, rendered by Google Identity Services (`frontend/src/components/GoogleButton.tsx`).
- Android: the native button and account picker. `GoogleSignin.configure({ webClientId })` makes the returned ID token's audience the web client, which the API accepts.

### One-time Google Cloud setup (owner)

1. Google Cloud console → APIs & Services → OAuth consent screen. Set the app name "After Round 1", the support email, and the authorised domain `afterround1.tech`.
2. Credentials → Create OAuth client ID → **Web application**.
   - Authorised JavaScript origins: `https://afterround1.tech`, `https://www.afterround1.tech`, `http://localhost:3000`.
3. Credentials → Create OAuth client ID → **Android**.
   - Package `com.afterround1.com`.
   - SHA-1 of the signing key. For a local build it is in `cd mobile/android && ./gradlew signingReport`. For EAS it is `eas credentials`; for Play it is App integrity → App signing key.
4. Set `GOOGLE_CLIENT_IDS=<web id>,<android id>` on the Railway `api` service.

## Building Android

Local build (Android Studio's JDK and SDK):

```bash
cd mobile
npx expo prebuild --platform android
cd android && ./gradlew assembleRelease
```

The APK is written to `android/app/build/outputs/apk/release/app-release.apk`.

- The generated `android/` folder is not committed; configure the app in `app.json`.
- The local release build is signed with the debug key. Use EAS or a real upload keystore for the Play Store.

Cloud build: run `npx eas-cli@latest build -p android --profile preview` for an installable APK, or `--profile production` for a Play Store AAB. The owner logs in to Expo first.

To point a build at a local API, set `EXPO_PUBLIC_API_URL`. From the emulator that is `http://10.0.2.2:5080`.

## Phases

1. **Done:**
   - Native rebuild of every web screen, including the online match, rooms, challenges, Story Mode, shop and profile.
   - Offline computer matches with sync.
   - Google sign-in.
   - Play Billing coins.
   - Push notifications and reminders.
2. **Next:**
   - Play Store listing and internal testing track.
   - Profile extras still to port: username change, email preferences, secret question, the daily hunt.
3. **Then:**
   - iOS build: the Apple bundle id is set, and it needs an iOS OAuth client for `iosUrlScheme` in `app.json`.
