"use client";

import { useSyncExternalStore } from "react";
import { inVatar, isPlaygama, playgamaBridge } from "./host";

/** Where the game is shown never changes while a page is open. */
const never = () => () => undefined;

/**
 * Shown inside another site, a Vatar world or Playgama: no stakes in our coins (the server plays those players' duels as practice), no
 * cookies to choose, no sharing of our address. For rendering: false on the server and during hydration.
 */
export function useHosted(): boolean {
  return useSyncExternalStore(never, () => inVatar() || isPlaygama(), () => false);
}

/**
 * Links to other sites and pictures from them: never in a Vatar world, inside Playgama only where it allows them
 * (bridge.platform.isExternalLinksAllowed). Not in the HTML from the server either: a frame would load them before the page knows where
 * it is.
 */
export function useOutsideLinks(): boolean {
  return useSyncExternalStore(never, () => !inVatar() && (!isPlaygama() || !!playgamaBridge()?.platform.isExternalLinksAllowed), () => false);
}
