# After Round 1: mobile app

Expo (SDK 57) and React Native app for Android first, then iOS. The plan, the architecture and the Google setup are in [`../docs/mobile-plan.md`](../docs/mobile-plan.md).

```bash
npm install
npx expo start                      # Metro; the app needs a dev or release build (Google sign-in is native code)
npx tsc --noEmit && npx expo lint   # typecheck and lint
npx expo prebuild --platform android && (cd android && ./gradlew assembleRelease)   # local APK
```

- `src/app/`: screens (Expo Router).
- `src/game/`: the rules and computer opponents, ported from `backend/src/AfterRound1.Rules`. Keep them in step with the server; it replays every synced match.
- `src/lib/`: API client, session (tokens in SecureStore), offline queue and sync, sound and haptics.
- `src/components/ui.tsx`: brand UI (3D buttons, panels, avatars, the AR1 logo).
