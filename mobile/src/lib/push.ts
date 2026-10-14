import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import Storage from "expo-sqlite/kv-store";
import { AppState, Platform } from "react-native";
import { API_URL, authFetch, onBeforeLogout } from "@/shared/http";
import { isGuestSession, usePrefs, useSession } from "@/shared/session";
import { confirm } from "@/ui/overlays";

/**
 * Notifications, kept gentle:
 * - challenges while you're away and "a friend is online" come from the server (Social/PushService.cs), which only sends them when you
 *   don't have the game open, rarely, and never at night;
 * - news and events, sent by the team from the admin dashboard;
 * - the reminder is local: one the day after you last opened the game and one three days after, at 7pm. Opening the game moves them on,
 *   so a regular player never sees one.
 * Each kind follows the switches in Settings. The phone is asked for permission once, after a short explainer, never on first launch.
 */

const PROJECT_ID = (Constants.expoConfig?.extra?.eas?.projectId as string | undefined) ?? "01b28b3e-5a2e-4837-9f64-7dc899e0380d";
const ASKED_KEY = "push.asked";
const TOKEN_KEY = "push.token";
const REMINDER_HOUR = 19;
// The screens an admin notification may open (Social/PushService.Links on the server).
const NEWS_LINKS = new Set(["/", "/play", "/shop", "/story", "/leaderboard", "/players", "/challenge"]);
const REMINDERS: { id: string; days: number; title: string; body: string }[] = [
  { id: "reminder-1", days: 1, title: "The table is waiting 🖐🏾", body: "One quick round? Your daily chest is ready too." },
  { id: "reminder-3", days: 3, title: "We miss your hands!", body: "Your rivals have been practising. Come and show them how it's done." },
];

Notifications.setNotificationHandler({
  // In the app the live popups already cover it: no banner, no sound.
  handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

/**
 * Android channels (the server picks one per message: Social/PushService.cs). Challenges and room invites, and news, are heads-up alerts
 * (HIGH: a banner over whatever is on screen, with sound); friends coming online stay in the tray. A channel's importance can't be
 * raised once created, so the first builds' quiet "social" and "news" channels are replaced by these.
 */
async function channels() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync("invites", { name: "Challenges and invites", importance: Notifications.AndroidImportance.HIGH, vibrationPattern: [0, 160, 80, 160], lightColor: "#f6c744", sound: "default" });
  await Notifications.setNotificationChannelAsync("friends", { name: "Friends coming online", importance: Notifications.AndroidImportance.DEFAULT, vibrationPattern: [0, 120], lightColor: "#2ed38f" });
  await Notifications.setNotificationChannelAsync("announcements", { name: "News and events", importance: Notifications.AndroidImportance.HIGH, sound: "default" });
  await Notifications.setNotificationChannelAsync("reminders", { name: "Reminders", importance: Notifications.AndroidImportance.LOW });
  await Notifications.deleteNotificationChannelAsync("social").catch(() => undefined);
  await Notifications.deleteNotificationChannelAsync("news").catch(() => undefined);
}

/** Whether this phone lets the app show notifications at all (they can be switched off in the phone's settings). */
export async function notificationsAllowed(): Promise<boolean> {
  return granted();
}

async function granted() {
  const p = await Notifications.getPermissionsAsync();
  return p.granted;
}

function signedInAccount() {
  const s = useSession.getState();
  return !!s.refreshToken && !!s.player && !isGuestSession(s);
}

/** Registers this phone's push token with the account (with which kinds it wants). Quietly does nothing if push isn't available. */
async function register() {
  if (!signedInAccount() || !(await granted())) return;
  try {
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: PROJECT_ID });
    const { notify } = usePrefs.getState();
    const res = await authFetch(`${API_URL}/api/v1/me/push-devices`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, platform: Platform.OS, challenges: notify.challenges, friends: notify.friends, announcements: notify.news !== false }),
    });
    if (res.ok) await Storage.setItem(TOKEN_KEY, token);
  } catch {
    /* no Firebase on this build, offline, or the server said no: local reminders still work */
  }
}

async function unregister() {
  const token = await Storage.getItem(TOKEN_KEY).catch(() => null);
  if (!token) return;
  await Storage.removeItem(TOKEN_KEY).catch(() => undefined);
  // In a header, not the URL: URLs end up in proxy logs and crash-report breadcrumbs.
  await authFetch(`${API_URL}/api/v1/me/push-devices`, { method: "DELETE", headers: { "x-push-token": token } }).catch(() => undefined);
}

/** Moves the reminders on: the next one is tomorrow at 7pm, then three days from now. */
async function scheduleReminders() {
  for (const r of REMINDERS) await Notifications.cancelScheduledNotificationAsync(r.id).catch(() => undefined);
  if (!usePrefs.getState().notify.reminders || !(await granted())) return;
  for (const r of REMINDERS) {
    const at = new Date();
    at.setDate(at.getDate() + r.days);
    at.setHours(REMINDER_HOUR, 0, 0, 0);
    await Notifications.scheduleNotificationAsync({
      identifier: r.id,
      content: { title: r.title, body: r.body, data: { type: "reminder" }, sound: false },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: "reminders" },
    }).catch(() => undefined);
  }
}

/** Notification taps already handled (the launch tap can arrive both as a listener event and as the last response). */
const handled = new Set<string>();

function open(data: Record<string, unknown> | undefined, id?: string) {
  if (id) {
    if (handled.has(id)) return;
    handled.add(id);
  }
  if (!data || !useSession.getState().refreshToken) return;
  if (data.type === "challenge" && typeof data.token === "string" && /^[A-Za-z0-9_-]{6,80}$/.test(data.token)) router.push(`/challenge/${data.token}`);
  else if (data.type === "room" && typeof data.roomCode === "string" && /^[A-Z0-9]{4,10}$/.test(data.roomCode)) router.push(`/room/${data.roomCode}`);
  else if (data.type === "friend") router.push("/players");
  else if (data.type === "news" && typeof data.link === "string" && NEWS_LINKS.has(data.link)) router.push(data.link as "/");
}

/**
 * Asks for notification permission once, with our own explainer first, when an account is signed in and has settled in (called a
 * little after the home screen shows). Guests aren't asked: they can't get challenges or friends yet.
 */
export async function askForPushOnce() {
  if (!signedInAccount()) return;
  if ((await Storage.getItem(ASKED_KEY).catch(() => "1")) === "1") return;
  const current = await Notifications.getPermissionsAsync();
  await Storage.setItem(ASKED_KEY, "1");
  if (current.granted) return void register().then(scheduleReminders);
  if (!current.canAskAgain) return;
  const ok = await confirm({
    title: "Want a nudge?",
    message: "We'll tell you when a friend challenges you or comes online while you're away. Never at night, never spammy. You can change it in Settings.",
    confirm: "Yes, notify me",
    cancel: "Not now",
    emoji: "🔔",
  });
  if (!ok) return;
  const asked = await Notifications.requestPermissionsAsync();
  if (asked.granted) {
    await register();
    await scheduleReminders();
  }
}

let started = false;

/** Starts notifications for the app's lifetime: channels, taps, re-registering when the account or the switches change. */
export function startPush() {
  if (started) return;
  started = true;
  void channels().then(() => register()).then(() => scheduleReminders());

  Notifications.addNotificationResponseReceivedListener((r) => open(r.notification.request.content.data, r.notification.request.identifier));
  void Notifications.getLastNotificationResponseAsync().then(
    (r) => r && setTimeout(() => open(r.notification.request.content.data, r.notification.request.identifier), 800),
  );

  onBeforeLogout(unregister);

  let account = signedInAccount();
  useSession.subscribe(() => {
    const now = signedInAccount();
    if (now && !account) void register();
    account = now;
  });
  let prefs = JSON.stringify(usePrefs.getState().notify);
  usePrefs.subscribe((s) => {
    const next = JSON.stringify(s.notify);
    if (next === prefs) return;
    prefs = next;
    void register();
    void scheduleReminders();
  });
  AppState.addEventListener("change", (state) => {
    if (state === "active") void scheduleReminders();
  });
}
