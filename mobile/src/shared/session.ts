import * as SecureStore from "expo-secure-store";
import Storage from "expo-sqlite/kv-store";
import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import type { Balance, PlayerView } from "./types";

/** The same session and preference stores as the web (lib/session.ts), persisted on the phone. */

export interface AccountInfo {
  email?: string | null;
  role: "player" | "admin" | "guest";
  isAdmin: boolean;
  isGuest?: boolean;
  createdAt?: string;
  lastLoginAt?: string | null;
  emailVerified?: boolean;
  featureUpdates?: boolean;
  hasSecretQuestion?: boolean;
  secretQuestion?: string | null;
}

export interface AuthResult {
  tokenType: "Bearer";
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  player: PlayerView;
  balance: Balance;
  account: AccountInfo;
}

interface SessionState {
  token: string | null;
  accessTokenExpiresAt: string | null;
  refreshToken: string | null;
  player: PlayerView | null;
  balance: Balance | null;
  account: AccountInfo | null;
  setSession: (auth: AuthResult) => void;
  setPlayer: (player: PlayerView) => void;
  setBalance: (balance: Balance) => void;
  setAccount: (account: AccountInfo) => void;
  clear: () => void;
}

const signedOut = { token: null, accessTokenExpiresAt: null, refreshToken: null, player: null, balance: null, account: null };

/** Tokens go to the Android Keystore (SecureStore); the rest of the session to SQLite. */
const sessionStorage: StateStorage = {
  getItem: async (name) => {
    const [base, secret] = await Promise.all([Storage.getItem(name), SecureStore.getItemAsync(`${name}.tokens`).catch(() => null)]);
    if (!base) return null;
    // A damaged copy (an interrupted write, a storage bug) starts signed out instead of leaving the app stuck on the splash.
    try {
      const parsed = JSON.parse(base) as { state: Record<string, unknown>; version?: number };
      if (secret) Object.assign(parsed.state, JSON.parse(secret));
      return JSON.stringify(parsed);
    } catch {
      return null;
    }
  },
  setItem: async (name, value) => {
    const parsed = JSON.parse(value) as { state: Record<string, unknown>; version?: number };
    const { token, refreshToken, ...rest } = parsed.state;
    await Promise.all([
      Storage.setItem(name, JSON.stringify({ ...parsed, state: rest })),
      SecureStore.setItemAsync(`${name}.tokens`, JSON.stringify({ token: token ?? null, refreshToken: refreshToken ?? null })),
    ]);
  },
  removeItem: async (name) => {
    await Promise.all([Storage.removeItem(name), SecureStore.deleteItemAsync(`${name}.tokens`)]);
  },
};

export const useSession = create<SessionState>()(
  persist(
    (set) => ({
      ...signedOut,
      setSession: (a) =>
        set({ token: a.accessToken, accessTokenExpiresAt: a.accessTokenExpiresAt, refreshToken: a.refreshToken, player: a.player, balance: a.balance, account: a.account ?? null }),
      setPlayer: (player) => set({ player }),
      setBalance: (balance) => set({ balance }),
      setAccount: (account) => set({ account }),
      clear: () => set(signedOut),
    }),
    { name: "ar1-session", version: 2, storage: createJSONStorage(() => sessionStorage), partialize: ({ setSession: _a, setPlayer: _b, setBalance: _c, setAccount: _d, clear: _e, ...s }) => s },
  ),
);

export const isGuestSession = (s: { account: AccountInfo | null; player: PlayerView | null }) => !!(s.account?.isGuest || s.account?.role === "guest" || s.player?.isGuest);
export const useIsGuest = () => useSession(isGuestSession);

export type GameSpeed = "Relaxed" | "Normal" | "Quick";

interface PrefsState {
  speed: GameSpeed | null;
  setSpeed: (speed: GameSpeed) => void;
  arrivals: boolean;
  toggleArrivals: () => void;
  reducedMotion: boolean;
  muted: boolean;
  music: boolean;
  volume: number;
  haptics: boolean;
  /** Push notifications the player wants (all on by default; the server also caps how often they come). */
  notify: { challenges: boolean; friends: boolean; reminders: boolean; news?: boolean };
  lite: boolean | null;
  setLite: (lite: boolean | null) => void;
  toggleReducedMotion: () => void;
  toggleMuted: () => void;
  toggleMusic: () => void;
  toggleHaptics: () => void;
  setNotify: (n: Partial<PrefsState["notify"]>) => void;
  setVolume: (v: number) => void;
}

export const usePrefs = create<PrefsState>()(
  persist(
    (set) => ({
      speed: null,
      setSpeed: (speed) => set({ speed }),
      arrivals: true,
      toggleArrivals: () => set((x) => ({ arrivals: !x.arrivals })),
      reducedMotion: false,
      muted: false,
      music: true,
      volume: 0.7,
      haptics: true,
      notify: { challenges: true, friends: true, reminders: true, news: true },
      lite: null,
      setLite: (lite) => set({ lite }),
      toggleReducedMotion: () => set((s) => ({ reducedMotion: !s.reducedMotion })),
      toggleMuted: () => set((s) => ({ muted: !s.muted })),
      toggleMusic: () => set((s) => ({ music: !s.music })),
      toggleHaptics: () => set((s) => ({ haptics: !s.haptics })),
      setNotify: (n) => set((s) => ({ notify: { ...s.notify, ...n } })),
      setVolume: (volume) => set({ volume }),
    }),
    { name: "ar1-prefs", storage: createJSONStorage(() => Storage) },
  ),
);

/** Both stores read back from the phone (the app waits for this before its first screen). */
export function storesHydrated(): Promise<void> {
  const ready = () => useSession.persist.hasHydrated() && usePrefs.persist.hasHydrated();
  if (ready()) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (!ready()) return;
      a();
      b();
      resolve();
    };
    const a = useSession.persist.onFinishHydration(check);
    const b = usePrefs.persist.onFinishHydration(check);
    check();
  });
}
