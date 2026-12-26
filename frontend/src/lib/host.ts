import { VATAR_WORLDS } from "./vatar-worlds";

/**
 * Which host the game runs inside, worked out synchronously so that even code that runs at start-up (stores, device id) behaves right
 * from its first call. Vatar's worlds: see inVatar below. Playgama: Playgama opens public/playgama/index.html, which holds the Bridge SDK (window.bridge) and shows the game
 * in a frame on the same site, so the game reaches the Bridge as window.parent.bridge (lib/playgama.ts).
 */

/** The Playgama Bridge, typed for what the game uses (https://wiki.playgama.com/playgama/bridge-sdk/api.md). */
export interface PlaygamaBridge {
  platform: {
    id: string;
    language: string;
    isAudioEnabled: boolean;
    isExternalLinksAllowed?: boolean;
    sendMessage(message: string): void;
    on(event: string, fn: (value: boolean) => void): void;
  };
  player: {
    isAuthorized: boolean;
    id: string | null;
    name: string | null;
    extra: Record<string, unknown> | null;
  };
  storage: {
    get(keys: string[]): Promise<(string | null)[]>;
    set(keys: string[], values: string[]): Promise<unknown>;
  };
  advertisement: {
    isInterstitialSupported: boolean;
    showInterstitial(placement?: string): void;
  };
  payments: {
    isSupported: boolean;
    getCatalog(): Promise<Array<{ id: string; price?: string; priceCurrencyCode?: string; priceValue?: number }>>;
    getPurchases(): Promise<Array<{ id: string; jwt?: string } & Record<string, unknown>>>;
    purchase(id: string, options?: Record<string, unknown>): Promise<{ id: string; jwt?: string } & Record<string, unknown>>;
    consumePurchase(id: string): Promise<unknown>;
  };
  EVENT_NAME: Record<string, string>;
}

let cached: PlaygamaBridge | null | undefined;

/** The Bridge when the game runs inside Playgama's page (public/playgama/index.html), else null. */
export function playgamaBridge(): PlaygamaBridge | null {
  if (cached !== undefined) return cached;
  if (typeof window === "undefined") return null;
  try {
    const parent = window.parent;
    const bridge = parent !== window ? (parent as unknown as { bridge?: PlaygamaBridge }).bridge : undefined;
    // Same site only (reading the parent's location throws for any other site), and only from the Playgama page.
    cached = bridge && parent.location.pathname.startsWith("/playgama/") ? bridge : null;
  } catch {
    cached = null;
  }
  return cached;
}

/** True inside Playgama: no browser storage or cookies, no ads but the Bridge's, no sign-in screens. */
export const isPlaygama = () => playgamaBridge() !== null;

/** Shown inside another page, whoever's it is. */
export function framed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    // A page of another site around us can make the comparison throw: that is a frame too.
    return true;
  }
}

/** The game's address for Vatar's worlds: https://afterround1.tech/lagos in their dashboard (app/lagos/page.tsx). */
export const VATAR_ENTRY = "/lagos";
const VATAR_FLAG = "ar1-vatar";
let vatarSeen = false;

/**
 * True inside a Vatar world (lib/vatar.ts), on whatever page the frame opens. Chrome and Safari name the pages around the frame. Firefox
 * doesn't, and Vatar's frame sends no referrer: there the game's address for them tells, and the rest of the visit remembers it
 * (sessionStorage for a reload, so a normal visit never gets it; in memory where the frame's storage is blocked).
 */
export function inVatar(): boolean {
  if (vatarSeen) return true;
  if (!framed() || isPlaygama()) return false;
  const around = (window.location as Location & { ancestorOrigins?: ArrayLike<string> }).ancestorOrigins;
  if (around && around.length > 0) return (vatarSeen = Array.from(around).some((o) => VATAR_WORLDS.includes(o)));
  try {
    if (window.location.pathname.startsWith(VATAR_ENTRY)) {
      vatarSeen = true;
      sessionStorage.setItem(VATAR_FLAG, "1");
    } else vatarSeen = sessionStorage.getItem(VATAR_FLAG) !== null;
  } catch {
    // Storage blocked: this page load remembers it.
  }
  return vatarSeen;
}
