import Storage from "expo-sqlite/kv-store";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { LocationKey } from "@/constants/locations";

/**
 * What the app keeps on the phone. Accounts, coins and everything online live in the web game (shown in the WebView, which keeps its
 * own session); the page reports the player's name, avatar and room here (components/GameWeb.tsx) so offline play looks like theirs.
 */
type Local = {
  name: string | null;
  avatarId: string | null;
  /** The table's location: the player's equipped room on the web, or one picked offline. */
  room: LocationKey;
  signedIn: boolean;
  /** The intro sound plays on the very first launch and once more on the first sign-in. */
  introHeard: boolean;
  welcomed: boolean;
  sound: boolean;
  haptics: boolean;
  difficulty: "chill" | "sharp" | "oga";
  scoreTarget: number;
  hydrated: boolean;
  set: (p: Partial<Omit<Local, "set" | "hydrated">>) => void;
};

export const useLocal = create<Local>()(
  persist(
    (set) => ({
      name: null,
      avatarId: null,
      room: "lagos-night-rooftop",
      signedIn: false,
      introHeard: false,
      welcomed: false,
      sound: true,
      haptics: true,
      difficulty: "sharp",
      scoreTarget: 3,
      hydrated: false,
      set: (p) => set(p),
    }),
    {
      name: "ar1.local",
      storage: createJSONStorage(() => Storage),
      partialize: ({ hydrated: _h, set: _s, ...rest }) => rest,
      onRehydrateStorage: () => () => useLocal.setState({ hydrated: true }),
    },
  ),
);
