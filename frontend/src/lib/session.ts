"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Balance, PlayerView } from "./types";

interface SessionState {
  token: string | null;
  player: PlayerView | null;
  balance: Balance | null;
  setSession: (token: string, player: PlayerView, balance: Balance) => void;
  setPlayer: (player: PlayerView) => void;
  setBalance: (balance: Balance) => void;
  clear: () => void;
}

export const useSession = create<SessionState>()(
  persist(
    (set) => ({
      token: null,
      player: null,
      balance: null,
      setSession: (token, player, balance) => set({ token, player, balance }),
      setPlayer: (player) => set({ player }),
      setBalance: (balance) => set({ balance }),
      clear: () => set({ token: null, player: null, balance: null }),
    }),
    { name: "ar1-session", skipHydration: true },
  ),
);

interface PrefsState {
  reducedMotion: boolean;
  muted: boolean;
  music: boolean;
  volume: number;
  toggleReducedMotion: () => void;
  toggleMuted: () => void;
  toggleMusic: () => void;
  setVolume: (v: number) => void;
}

export const usePrefs = create<PrefsState>()(
  persist(
    (set) => ({
      reducedMotion: false,
      muted: false,
      music: true,
      volume: 0.8,
      toggleReducedMotion: () => set((s) => ({ reducedMotion: !s.reducedMotion })),
      toggleMuted: () => set((s) => ({ muted: !s.muted })),
      toggleMusic: () => set((s) => ({ music: !s.music })),
      setVolume: (volume) => set({ volume }),
    }),
    { name: "ar1-prefs", skipHydration: true },
  ),
);
