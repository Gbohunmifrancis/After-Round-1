import {
  GoogleSignin,
  isSuccessResponse,
  statusCodes,
} from "@react-native-google-signin/google-signin";
import { LinearGradient } from "expo-linear-gradient";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import {
  Linking,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import Svg, { Path } from "react-native-svg";
import {
  GUEST_CARRY_OVER,
  GUEST_DISCLAIMER,
  cleanUsername,
  usernameHint,
  usernameShapeOk,
  useUsernameCheck,
} from "@/components/username";
import { success } from "@/lib/feedback";
import {
  ApiError,
  authProviders,
  googleSignIn,
  identityCheck,
  login,
  playAsGuest,
  register,
} from "@/shared/api";
import { img, avatars } from "@/shared/assets";
import { isGuestSession, useSession } from "@/shared/session";
import {
  Avatar,
  Body,
  Btn,
  Coin,
  ErrorLine,
  Field,
  Logo,
  Marker,
  Panel,
  WoodTile,
} from "@/ui/kit";
import { Icon } from "@/ui/Icon";
import { Page } from "@/ui/Page";
import { Sheet } from "@/ui/overlays";
import { C, F } from "@/ui/theme";

const MIN_AGE = 13;
const MIN_PASSWORD = 8;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s.]{2,}$/;
type Mode = "create" | "login";

/** Sign up, log in, Google, or play as a guest (the web's app/login/page.tsx). */
export default function Login() {
  const params = useLocalSearchParams<{ mode?: string }>();
  const session = useSession();
  const guest = !!session.refreshToken && isGuestSession(session);
  const [mode, setMode] = useState<Mode>(
    params.mode === "login" ? "login" : "create",
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [avatarPick, setAvatarPick] = useState<string | null>(null);
  const [agree, setAgree] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guestOpen, setGuestOpen] = useState(false);
  const [googleId, setGoogleId] = useState<string | null>(null);
  const [googleSignup, setGoogleSignup] = useState<{
    credential: string;
    email: string;
  } | null>(null);
  const [gUser, setGUser] = useState("");
  const [gAgree, setGAgree] = useState(false);
  const [idCheck, setIdCheck] = useState<{
    question: string | null;
    method: string;
    message: string;
  } | null>(null);
  const [idAnswer, setIdAnswer] = useState("");

  const cleanUser = cleanUsername(username);
  const check = useUsernameCheck(username, mode === "create");
  const hint = usernameHint(username, check, { signup: true });
  const gCheck = useUsernameCheck(gUser, !!googleSignup);
  const gHint = usernameHint(gUser, gCheck, { signup: true });
  const cleanEmail = email.trim();
  const emailOk = EMAIL.test(cleanEmail);
  const avatarId =
    avatarPick ?? (guest ? session.player?.avatarId : null) ?? "avatar-1";

  useEffect(() => {
    authProviders()
      .then((p) => {
        if (!p.google) return;
        GoogleSignin.configure({ webClientId: p.google.webClientId });
        setGoogleId(p.google.webClientId);
      })
      .catch(() => undefined);
  }, []);

  function done() {
    success();
    router.replace("/");
  }

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      done();
    } catch (e) {
      if (e instanceof ApiError && e.code === "IDENTITY_CHECK") {
        setIdCheck({
          question: (e.extra.question as string | null) ?? null,
          method: (e.extra.method as string) ?? "question",
          message: e.message,
        });
      } else
        setError(
          e instanceof Error ? e.message : "Something went wrong. Try again.",
        );
    } finally {
      setBusy(false);
    }
  }

  async function onGoogle() {
    setError(null);
    setBusy(true);
    try {
      await GoogleSignin.hasPlayServices({
        showPlayServicesUpdateDialog: true,
      });
      await GoogleSignin.signOut().catch(() => undefined);
      const res = await GoogleSignin.signIn();
      if (!isSuccessResponse(res) || !res.data.idToken) return;
      const credential = res.data.idToken;
      try {
        await googleSignIn({ credential });
        done();
      } catch (e) {
        if (e instanceof ApiError && e.code === "GOOGLE_DETAILS_REQUIRED") {
          setGUser((e.extra.suggestedUsername as string) ?? "");
          setGAgree(false);
          setGoogleSignup({
            credential,
            email: (e.extra.email as string) ?? "",
          });
        } else if (e instanceof ApiError && e.code === "IDENTITY_CHECK") {
          setIdCheck({ question: null, method: "email", message: e.message });
        } else
          setError(
            e instanceof Error ? e.message : "Google sign-in didn't work.",
          );
      }
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (
        code !== statusCodes.SIGN_IN_CANCELLED &&
        code !== statusCodes.IN_PROGRESS
      )
        setError("Google sign-in didn't work. Try again or use email.");
    } finally {
      setBusy(false);
    }
  }

  const resetUrl = `https://afterround1.tech/reset-password${cleanEmail ? `?email=${encodeURIComponent(cleanEmail)}` : ""}`;

  return (
    <Page
      backdrop={img("/assets/generated/locations/lagos-night-rooftop.webp")}
    >
      <View style={{ alignItems: "center", marginTop: 8 }}>
        <Logo width={250} />
      </View>

      <Panel>
        {guest && (
          <View style={s.guestBox}>
            <Text style={s.guestTitle}>
              <Text style={s.guestTag}> GUEST </Text> You&apos;re playing as{" "}
              {session.player?.displayName}
            </Text>
            <Text style={s.guestSub}>
              Sign up to keep your{" "}
              {session.balance?.gameCoinsAvailable?.toLocaleString() ?? ""}{" "}
              coins. {GUEST_CARRY_OVER}
            </Text>
          </View>
        )}
        <WoodTile style={s.tabs}>
          {(["create", "login"] as const).map((m) => (
            <Pressable
              key={m}
              onPress={() => {
                setMode(m);
                setError(null);
              }}
              style={[s.tab, mode === m && s.tabOn]}
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === m }}
            >
              <Text style={[s.tabText, mode === m && { color: C.woodDark }]}>
                {m === "create" ? "Create account" : "Log in"}
              </Text>
            </Pressable>
          ))}
        </WoodTile>

        {googleId && (
          <View style={{ marginTop: 14 }}>
            <GoogleButton
              label={
                mode === "create"
                  ? "Sign up with Google"
                  : "Sign in with Google"
              }
              disabled={busy}
              onPress={() => void onGoogle()}
            />
            <Text style={s.or}>— or use email —</Text>
          </View>
        )}

        <View style={{ gap: 12, marginTop: googleId ? 0 : 14 }}>
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            placeholder="you@email.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            invalid={!!email && !emailOk && mode === "create"}
            hint={
              mode === "create"
                ? email && !emailOk
                  ? "That email doesn't look right."
                  : "You sign in with it. We never show it to other players."
                : null
            }
            hintTone={email && !emailOk ? "bad" : "muted"}
          />
          <Field
            label="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry={!showPw}
            autoCapitalize="none"
            autoComplete={
              mode === "create" ? "new-password" : "current-password"
            }
            hint={
              mode === "create"
                ? `At least ${MIN_PASSWORD} characters. Skip the obvious ones (password123, qwerty…).`
                : null
            }
            hintTone={
              password && password.length < MIN_PASSWORD ? "bad" : "muted"
            }
            right={
              <Pressable
                onPress={() => setShowPw((v) => !v)}
                accessibilityLabel={showPw ? "Hide password" : "Show password"}
                hitSlop={8}
              >
                <Icon
                  name={showPw ? "eye-off" : "eye"}
                  size={20}
                  color={C.muted}
                />
              </Pressable>
            }
          />
          {mode === "create" ? (
            <>
              <Field
                label="Username"
                value={username}
                onChangeText={setUsername}
                placeholder="tolu_eko"
                autoCapitalize="none"
                maxLength={21}
                hint={hint.text}
                hintTone={hint.tone === "gold" ? "muted" : hint.tone}
                invalid={!!username && hint.tone === "bad"}
                right={
                  check?.available ? (
                    <Icon name="check" size={18} color={C.greenGlow} />
                  ) : null
                }
              />
              <Field
                label="Display name"
                value={displayName}
                onChangeText={setDisplayName}
                placeholder="e.g. Tolu Adebayo"
                maxLength={24}
                hint={
                  guest
                    ? "Leave it empty to keep your guest name."
                    : "What the table calls you. You can change it later."
                }
              />
              <View style={{ gap: 6 }}>
                <Text style={s.label}>Pick your player</Text>
                <View style={s.avatars}>
                  {avatars.map((a) => (
                    <Pressable
                      key={a.id}
                      onPress={() => setAvatarPick(a.id)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: avatarId === a.id }}
                      accessibilityLabel={a.name}
                      style={[s.avatarPick, avatarId === a.id && s.avatarOn]}
                    >
                      <Avatar id={a.id} size={48} />
                    </Pressable>
                  ))}
                </View>
              </View>
              <Terms value={agree} onChange={setAgree} />
            </>
          ) : (
            <Pressable
              onPress={() => void Linking.openURL(resetUrl)}
              style={{ alignSelf: "flex-end" }}
            >
              <Text style={s.link}>Forgot password?</Text>
            </Pressable>
          )}
          {guest && mode === "login" && (
            <ErrorLine message="Logging in to another account leaves this guest behind: its coins and progress will be lost. To keep them, create an account instead." />
          )}
          {error && <ErrorLine message={error} />}
          <Btn
            label={
              busy
                ? mode === "create"
                  ? "Setting your seat…"
                  : "Opening the door…"
                : mode === "create"
                  ? guest
                    ? "Sign up · keep my coins"
                    : "Sign up · it's free"
                  : "Log in"
            }
            size="xl"
            busy={busy}
            disabled={
              mode === "create"
                ? !emailOk ||
                  !usernameShapeOk(cleanUser) ||
                  password.length < MIN_PASSWORD ||
                  check?.available === false ||
                  !agree
                : !cleanEmail || !password
            }
            onPress={() =>
              void run(() =>
                mode === "create"
                  ? register({
                      email: cleanEmail,
                      password,
                      username: cleanUser,
                      displayName: displayName.trim() || undefined,
                      avatarId: guest && !avatarPick ? undefined : avatarId,
                      acceptTerms: agree,
                    })
                  : login(cleanEmail, password),
              )
            }
          />
        </View>

        <Body
          muted
          style={{ textAlign: "center", fontSize: 12, marginTop: 12 }}
        >
          {mode === "create" ? "Already playing? " : "New here? "}
          <Text
            style={s.link}
            onPress={() => setMode(mode === "create" ? "login" : "create")}
          >
            {mode === "create" ? "Log in" : "Create an account"}
          </Text>
          {mode === "login" &&
            (guest
              ? " · your coins and progress come with you."
              : " · you start with 300 Game Coins.")}
        </Body>
        {!guest && (
          <View style={{ gap: 8, marginTop: 14 }}>
            <Text style={s.or}>— or —</Text>
            <Btn
              label="Play as guest"
              tone="dark"
              icon="play"
              disabled={busy}
              onPress={() => setGuestOpen(true)}
            />
            <Body muted style={{ textAlign: "center", fontSize: 12 }}>
              No account needed. Sign up any time to keep your coins.
            </Body>
          </View>
        )}
      </Panel>

      <Btn
        label="Play the computer offline"
        tone="wood"
        icon="robot"
        onPress={() => router.push("/computer")}
      />
      <View style={s.links}>
        <Text style={s.link} onPress={() => router.push("/rules")}>
          How to play
        </Text>
        <Text
          style={s.link}
          onPress={() => void Linking.openURL("https://afterround1.tech/about")}
        >
          About
        </Text>
        <Text
          style={s.link}
          onPress={() =>
            void Linking.openURL("https://afterround1.tech/privacy")
          }
        >
          Privacy
        </Text>
        <Text
          style={s.link}
          onPress={() => void Linking.openURL("https://afterround1.tech/terms")}
        >
          Terms
        </Text>
      </View>
      <Marker style={{ textAlign: "center" }}>
        Nigerian childhood lives on
      </Marker>

      <Sheet
        open={guestOpen}
        onClose={() => setGuestOpen(false)}
        title="Play as guest"
      >
        <View style={s.disclaimer}>
          <Coin size={26} />
          <Body style={{ flex: 1 }}>{GUEST_DISCLAIMER}</Body>
        </View>
        {[
          [
            "check",
            "Play computer matches, quick match, rooms, challenges and Story Mode",
          ],
          ["check", "Start with 300 Game Coins and win more"],
          [
            "lock",
            "Buying coins, shop items, premium names and auction bids need an account",
          ],
          ["lock", "Guests don't appear on the public leaderboards"],
        ].map(([icon, text]) => (
          <View
            key={text}
            style={{ flexDirection: "row", gap: 8, alignItems: "center" }}
          >
            <Icon
              name={icon as "check" | "lock"}
              size={14}
              color={icon === "check" ? C.greenGlow : C.yellow}
            />
            <Body muted style={{ flex: 1, fontSize: 12 }}>
              {text}
            </Body>
          </View>
        ))}
        <Btn
          label={busy ? "Finding you a seat…" : "Got it, let's play"}
          size="xl"
          busy={busy}
          onPress={() =>
            void run(async () => {
              await playAsGuest();
              setGuestOpen(false);
            })
          }
        />
        {error && <ErrorLine message={error} />}
      </Sheet>

      <Sheet
        open={!!googleSignup}
        onClose={() => setGoogleSignup(null)}
        title="Almost in"
      >
        {googleSignup && (
          <>
            <Body>
              Signing up as{" "}
              <Text style={{ color: C.yellow }}>{googleSignup.email}</Text>.
              Pick the username other players will see.
            </Body>
            <Field
              label="Username"
              value={gUser}
              onChangeText={setGUser}
              autoCapitalize="none"
              maxLength={21}
              hint={gHint.text}
              hintTone={gHint.tone === "gold" ? "muted" : gHint.tone}
              invalid={!!gUser && gHint.tone === "bad"}
              right={
                gCheck?.available ? (
                  <Icon name="check" size={18} color={C.greenGlow} />
                ) : null
              }
            />
            <Terms value={gAgree} onChange={setGAgree} />
            {error && <ErrorLine message={error} />}
            <Btn
              label={
                busy
                  ? "Setting your seat…"
                  : guest
                    ? "Sign up · keep my coins"
                    : "Sign up · it's free"
              }
              size="xl"
              busy={busy}
              disabled={
                !usernameShapeOk(cleanUsername(gUser)) ||
                gCheck?.available === false ||
                !gAgree
              }
              onPress={() =>
                void run(async () => {
                  await googleSignIn({
                    credential: googleSignup.credential,
                    username: cleanUsername(gUser),
                    avatarId: guest && !avatarPick ? undefined : avatarId,
                    acceptTerms: true,
                  });
                  setGoogleSignup(null);
                })
              }
            />
          </>
        )}
      </Sheet>

      <Sheet
        open={!!idCheck}
        onClose={() => setIdCheck(null)}
        title="Is it really you?"
      >
        {idCheck && (
          <>
            <Body>{idCheck.message}</Body>
            {idCheck.method === "question" && idCheck.question ? (
              <>
                <WoodTile style={{ padding: 10 }}>
                  <Text
                    style={[s.label, { color: C.yellow, textAlign: "center" }]}
                  >
                    {idCheck.question}
                  </Text>
                </WoodTile>
                <Field
                  value={idAnswer}
                  onChangeText={setIdAnswer}
                  placeholder="Your answer"
                  autoCapitalize="none"
                  maxLength={80}
                  accessibilityLabel="Your answer"
                  hint="Capitals, spaces and punctuation don't matter."
                />
                <Btn
                  label={busy ? "Checking…" : "Confirm it's me"}
                  busy={busy}
                  disabled={idAnswer.trim().length < 2}
                  onPress={() =>
                    void run(async () => {
                      await identityCheck(cleanEmail, password, idAnswer);
                      setIdCheck(null);
                    })
                  }
                />
                <Text
                  style={[s.link, { textAlign: "center" }]}
                  onPress={() => void Linking.openURL(resetUrl)}
                >
                  Forgot the answer? Reset your password by email instead
                </Text>
              </>
            ) : (
              <>
                <Body muted>
                  This account has no secret question yet, so we&apos;ll confirm
                  it&apos;s you through your email.
                </Body>
                <Btn
                  label="Send me a code by email"
                  onPress={() => void Linking.openURL(resetUrl)}
                />
              </>
            )}
          </>
        )}
      </Sheet>
    </Page>
  );
}

function Terms({
  value,
  onChange,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <View style={s.terms}>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ true: C.green, false: "rgba(255,255,255,0.15)" }}
        thumbColor="#fff"
        accessibilityLabel={`I'm ${MIN_AGE} or older and accept the Terms and Privacy Policy`}
      />
      <Body style={{ flex: 1, fontSize: 13 }}>
        I&apos;m{" "}
        <Text style={{ fontFamily: F.bodyBlack }}>{MIN_AGE} or older</Text> and
        I agree to the{" "}
        <Text
          style={s.link}
          onPress={() => void Linking.openURL("https://afterround1.tech/terms")}
        >
          Terms
        </Text>{" "}
        and{" "}
        <Text
          style={s.link}
          onPress={() =>
            void Linking.openURL("https://afterround1.tech/privacy")
          }
        >
          Privacy Policy
        </Text>
        .
      </Body>
    </View>
  );
}

/** The game's cream button (like the web's) carrying Google's unmodified "G" in a white badge, with Google's wording. */
function GoogleButton({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        s.googleLip,
        pressed && { transform: [{ translateY: 3 }], marginBottom: -3 },
        disabled && { opacity: 0.6 },
      ]}
    >
      <LinearGradient colors={[C.cream, "#e6d6ad"]} style={s.google}>
        <View style={s.googleBadge}>
          <Svg width={20} height={20} viewBox="0 0 48 48">
            <Path
              fill="#EA4335"
              d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
            />
            <Path
              fill="#4285F4"
              d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
            />
            <Path
              fill="#FBBC05"
              d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
            />
            <Path
              fill="#34A853"
              d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
            />
          </Svg>
        </View>
        <Text style={s.googleText}>{label}</Text>
      </LinearGradient>
    </Pressable>
  );
}

const s = StyleSheet.create({
  guestBox: {
    borderRadius: 16,
    padding: 12,
    backgroundColor: "rgba(10,14,34,0.7)",
    borderWidth: 2,
    borderColor: C.yellow,
    marginBottom: 14,
    gap: 4,
  },
  guestTitle: { fontFamily: F.bodyBlack, fontSize: 14, color: C.cream },
  guestTag: { backgroundColor: C.yellow, color: C.ink, fontSize: 10 },
  guestSub: { fontFamily: F.bodyBlack, fontSize: 12, color: C.greenGlow },
  tabs: { flexDirection: "row", gap: 4 },
  tab: { flex: 1, alignItems: "center", paddingVertical: 10, borderRadius: 11 },
  tabOn: {
    backgroundColor: C.cream,
    borderBottomWidth: 3,
    borderBottomColor: "#8a5529",
  },
  tabText: {
    fontFamily: F.heading,
    fontSize: 16,
    color: "rgba(244,235,208,0.8)",
  },
  or: {
    fontFamily: F.bodyBlack,
    fontSize: 11,
    letterSpacing: 2.5,
    color: C.muted,
    textAlign: "center",
    textTransform: "uppercase",
    marginVertical: 12,
  },
  label: {
    fontFamily: F.bodyBlack,
    fontSize: 14,
    color: "rgba(244,235,208,0.9)",
  },
  avatars: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  avatarPick: { borderRadius: 30, padding: 2, opacity: 0.7 },
  avatarOn: {
    opacity: 1,
    backgroundColor: C.yellow,
    transform: [{ scale: 1.08 }],
  },
  terms: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 16,
    backgroundColor: "rgba(10,14,34,0.6)",
    padding: 10,
  },
  link: {
    fontFamily: F.bodyBlack,
    fontSize: 12,
    color: C.greenGlow,
    textDecorationLine: "underline",
  },
  links: { flexDirection: "row", justifyContent: "center", gap: 16 },
  disclaimer: {
    flexDirection: "row",
    gap: 10,
    alignItems: "flex-start",
    borderRadius: 16,
    padding: 12,
    backgroundColor: "rgba(10,14,34,0.7)",
    borderWidth: 2,
    borderColor: C.yellow,
  },
  googleLip: {
    borderRadius: 16,
    backgroundColor: "#8a5529",
    paddingBottom: 4,
    elevation: 6,
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 9,
    shadowOffset: { width: 0, height: 4 },
  },
  google: {
    height: 48,
    borderRadius: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingLeft: 52,
    paddingRight: 18,
  },
  googleBadge: {
    position: "absolute",
    left: 6,
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    elevation: 2,
  },
  googleText: { fontFamily: F.heading, fontSize: 17, color: C.woodDark },
});
