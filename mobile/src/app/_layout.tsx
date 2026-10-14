import { LilitaOne_400Regular } from "@expo-google-fonts/lilita-one";
import { LuckiestGuy_400Regular } from "@expo-google-fonts/luckiest-guy";
import { Nunito_700Bold, Nunito_900Black } from "@expo-google-fonts/nunito";
import { PermanentMarker_400Regular } from "@expo-google-fonts/permanent-marker";
import * as Sentry from "@sentry/react-native";
import * as Crypto from "expo-crypto";
import { useFonts } from "expo-font";
import { Stack, type ErrorBoundaryProps } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, AppState, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Intro } from "@/components/Intro";
import { releaseSounds } from "@/lib/feedback";
import { watchNetwork } from "@/lib/net";
import { startOfflineSync } from "@/lib/offline";
import { startPush } from "@/lib/push";
import { useLocal } from "@/lib/session";
import { onForeground, startSessionKeeper } from "@/shared/http";
import { storesHydrated, useSession, usePrefs } from "@/shared/session";
import { OfflineBar } from "@/ui/chrome";
import { Adire, Btn, Body, Logo } from "@/ui/kit";
import { SideMenu } from "@/ui/menu";
import { OverlayHost } from "@/ui/overlays";
import { C } from "@/ui/theme";

void SplashScreen.preventAutoHideAsync();

// Crash and error reports to Sentry, only when EXPO_PUBLIC_SENTRY_DSN is set (EAS build env). Nothing personal is sent (no user details,
// IP addresses, headers or bodies), and performance is sampled lightly.
const SENTRY_DSN = process.env.EXPO_PUBLIC_SENTRY_DSN;
if (SENTRY_DSN) {
  Sentry.init({
    dsn: SENTRY_DSN,
    environment: process.env.EXPO_PUBLIC_SENTRY_ENVIRONMENT ?? (__DEV__ ? "development" : "production"),
    sendDefaultPii: false,
    tracesSampleRate: 0.05,
    enabled: !__DEV__,
  });
  Sentry.setTag("platform", "android");
  // Crash reports carry only a scrambled player id, the same as the server's and the web's: the first 16 hex characters of
  // SHA-256("ar1:" + playerId). Never a name, email or address.
  let tagged: string | null | undefined;
  const tagPlayer = (playerId: string | null) => {
    if (playerId === tagged) return;
    tagged = playerId;
    if (!playerId) return Sentry.setUser(null);
    void Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `ar1:${playerId}`).then((hex) => tagged === playerId && Sentry.setUser({ id: hex.slice(0, 16) }));
  };
  tagPlayer(useSession.getState().player?.id ?? null);
  useSession.subscribe((st) => tagPlayer(st.player?.id ?? null));
}

function RootLayout() {
  // A font that fails to load falls back to the system font rather than keeping the app on the splash.
  const [fontsReady, fontError] = useFonts({ LuckiestGuy_400Regular, LilitaOne_400Regular, Nunito_700Bold, Nunito_900Black, PermanentMarker_400Regular });
  const fontsLoaded = fontsReady || !!fontError;
  const [stores, setStores] = useState(false);
  const localReady = useLocal((s) => s.hydrated);
  const signedIn = useSession((s) => !!s.refreshToken);
  const ready = fontsLoaded && stores && localReady;
  const [intro, setIntro] = useState<"sound" | "quiet" | null>(null);
  const wasSignedIn = useRef<boolean | null>(null);

  useEffect(() => {
    // Stored state that never finishes loading must not keep the app on the splash: go on after 6 s (signed out at worst).
    const giveUp = setTimeout(() => setStores(true), 6000);
    void storesHydrated().then(() => {
      clearTimeout(giveUp);
      setStores(true);
    });
    return () => clearTimeout(giveUp);
  }, []);

  useEffect(() => {
    if (!ready) return;
    setIntro(useLocal.getState().introHeard ? "quiet" : "sound");
    void SplashScreen.hideAsync();
  }, [ready]);

  // The phone's own "remove animations" setting turns the in-app reduce motion on (and keeps following it).
  useEffect(() => {
    if (!stores) return;
    const follow = (on: boolean) => {
      if (on && !usePrefs.getState().reducedMotion) usePrefs.getState().toggleReducedMotion();
    };
    void AccessibilityInfo.isReduceMotionEnabled().then(follow).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", follow);
    return () => sub.remove();
  }, [stores]);

  // The intro sound plays once more on the very first sign-in.
  useEffect(() => {
    if (!ready) return;
    if (wasSignedIn.current === false && signedIn && !useLocal.getState().welcomed) {
      useLocal.getState().set({ welcomed: true });
      setIntro("sound");
    }
    wasSignedIn.current = signedIn;
  }, [ready, signedIn]);

  useEffect(() => {
    if (!ready) return;
    const stopNet = watchNetwork();
    const stopKeeper = startSessionKeeper();
    const stopSync = startOfflineSync();
    startPush();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") onForeground();
      else releaseSounds();
    });
    return () => {
      stopNet();
      stopKeeper();
      stopSync();
      sub.remove();
    };
  }, [ready]);

  const introDone = useCallback(() => {
    useLocal.getState().set({ introHeard: true });
    setIntro(null);
  }, []);

  if (!ready) return null;
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.indigoBg }, animation: "slide_from_right" }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="login" options={{ animation: "fade" }} />
      </Stack>
      <OfflineBar />
      <SideMenu />
      <OverlayHost />
      {intro && <Intro withSound={intro === "sound"} onDone={introDone} />}
    </SafeAreaProvider>
  );
}

/** Any screen that crashes shows this instead of an error (nothing technical, a way back). */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    if (SENTRY_DSN) Sentry.captureException(error);
  }, [error]);
  return (
    <View style={s.error}>
      <Adire />
      <Logo width={200} />
      <Text style={{ fontSize: 46 }}>🙈</Text>
      <Body style={{ textAlign: "center", fontSize: 16 }}>Something went wrong on this screen.</Body>
      <Body muted style={{ textAlign: "center" }}>
        Your coins and progress are safe. Try again, or go back home.
      </Body>
      <Btn label="Try again" onPress={() => void retry()} style={{ alignSelf: "stretch" }} />
    </View>
  );
}

const s = StyleSheet.create({
  error: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14, padding: 28, backgroundColor: C.indigoBg },
});

export default SENTRY_DSN ? Sentry.wrap(RootLayout) : RootLayout;
