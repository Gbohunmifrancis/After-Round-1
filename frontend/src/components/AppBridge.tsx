"use client";

import { useEffect } from "react";
import { onNative, postToApp } from "@/lib/app-bridge";
import { useRoomBackdrop } from "@/lib/catalog";
import { gameApi } from "@/lib/game-api";
import { useSession } from "@/lib/session";

/**
 * The page's half of the Android app bridge (lib/app-bridge.ts): tells the app whether someone is signed in, and syncs the offline
 * matches the app hands over with this session. Renders nothing; does nothing outside the app.
 */
export function AppBridge() {
  const signedIn = useSession((s) => !!s.refreshToken && !!s.player);
  const player = useSession((s) => s.player);
  // The player's room backdrop, so offline play in the app sits in the same place.
  const room = useRoomBackdrop(player?.equippedRoomTheme);

  useEffect(() => {
    postToApp({ type: "session", signedIn, room, name: player?.displayName ?? null, avatarId: player?.avatarId ?? null });
  }, [signedIn, room, player?.displayName, player?.avatarId]);

  useEffect(
    () =>
      onNative((m) => {
        if (m.type === "back") {
          if (window.history.length > 1 && window.location.pathname !== "/") window.history.back();
          else postToApp({ type: "exit" });
          return;
        }
        if (m.type !== "offline-matches" || !useSession.getState().refreshToken) return;
        gameApi
          .syncOfflineMatches(m.matches)
          .then((r) => {
            useSession.getState().setBalance(r.balance);
            useSession.getState().setPlayer(r.player);
            postToApp({ type: "offline-synced", results: r.results });
          })
          .catch((e: Error) => postToApp({ type: "offline-sync-failed", error: e.message }));
      }),
    [],
  );

  return null;
}
