"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { kv } from "./kv";
import type { Balance, PlayerView } from "./types";

/** Private account details returned to the signed-in player (never shown to others). */
export interface AccountInfo {
  email?: string | null;
  /** "guest": plays without an account (no email/password) until they sign up. */
  role: "player" | "admin" | "guest";
  isAdmin: boolean;
  isGuest?: boolean;
  createdAt?: string;
  lastLoginAt?: string | null;
  /** The email was proved with a code (needed to buy coins and premium names, and for feature-update emails). */
  emailVerified?: boolean;
  /** Feature-update emails (account emails are always sent). */
  featureUpdates?: boolean;
  /** A secret question is set: it is asked to confirm it's you after unusual activity on the account. */
  hasSecretQuestion?: boolean;
  secretQuestion?: string | null;
  /** Signed in through Lagos Life (no email or password here). */
  lagosLife?: boolean;
  /** "test:t_…" / "live:p_…": which Lagos Life player this account is (lib/vatar.ts reuses the session for the same player). */
  lagosLifeId?: string | null;
}

/** POST /auth/guest | /auth/register | /auth/login | /auth/refresh. */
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
  /** Short-lived access JWT (sent as Bearer and as the SignalR access_token). */
  token: string | null;
  accessTokenExpiresAt: string | null;
  /** Rotating refresh token: each use returns a new one. */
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
    // v2: email + password sessions with refresh tokens (v1 guest/username sessions are dropped).
    {
      name: "ar1-session",
      version: 2,
      migrate: () => signedOut as unknown as SessionState,
      skipHydration: true,
      // Browser storage, or Playgama's storage inside Playgama (lib/kv.ts).
      storage: createJSONStorage(() => kv),
      // What a script on the page could read from storage is kept to a minimum (lib/http.ts adoptSession):
      // - the refresh token in the HttpOnly cookie: only its placeholder is stored, and the access token stays in memory (a reload
      //   refreshes through the cookie);
      // - inside Lagos Life's or Playgama's frame: no tokens at all (each launch signs in again through Vatar or Playgama).
      // Left-out keys (not nulls), so re-reading storage in another tab's refresh keeps this tab's in-memory tokens.
      partialize: ({ token, accessTokenExpiresAt, refreshToken, player, balance, account }) => {
        const framed = typeof window !== "undefined" && window.self !== window.top;
        if (framed) return { player, balance, account };
        if (refreshToken === "cookie") return { refreshToken, player, balance, account };
        return { token, accessTokenExpiresAt, refreshToken, player, balance, account };
      },
    },
  ),
);

/** True while the session is a guest (no account yet). */
export const isGuestSession = (s: { account: AccountInfo | null; player: PlayerView | null }) => !!(s.account?.isGuest || s.account?.role === "guest" || s.player?.isGuest);

/** Reactive guest flag for components. */
export const useIsGuest = () => useSession(isGuestSession);

/** How fast a table plays (picked while onboarding; sent with every match request as X-Game-Speed). */
export type GameSpeed = "Relaxed" | "Normal" | "Quick";

interface PrefsState {
  /** Null until the player picks one (the how-to-play guide asks). Matches play at the slowest speed of the people at the table. */
  speed: GameSpeed | null;
  setSpeed: (speed: GameSpeed) => void;
  /** "Someone came online" popups for everybody (friends always pop up). */
  arrivals: boolean;
  toggleArrivals: () => void;
  reducedMotion: boolean;
  muted: boolean;
  music: boolean;
  volume: number;
  /** Lite mode: null = automatic (lib/lite.ts decides from the device and connection), true = always on, false = always off. */
  lite: boolean | null;
  setLite: (lite: boolean | null) => void;
  toggleReducedMotion: () => void;
  toggleMuted: () => void;
  toggleMusic: () => void;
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
      volume: 0.8,
      lite: null,
      setLite: (lite) => set({ lite }),
      toggleReducedMotion: () => set((s) => ({ reducedMotion: !s.reducedMotion })),
      toggleMuted: () => set((s) => ({ muted: !s.muted })),
      toggleMusic: () => set((s) => ({ music: !s.music })),
      setVolume: (volume) => set({ volume }),
    }),
    { name: "ar1-prefs", skipHydration: true, storage: createJSONStorage(() => kv) },
  ),
);
