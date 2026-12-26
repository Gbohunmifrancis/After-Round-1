import { isPlaygama, playgamaBridge, type PlaygamaBridge } from "./host";

/**
 * Where the game keeps small things between visits (settings, "already seen" markers, the device id): the browser's localStorage on
 * the website and in Vatar's worlds, and Playgama's Bridge storage inside Playgama, whose rules forbid localStorage, sessionStorage and
 * cookies. On Playgama everything lives under one Bridge key, read once at start-up (loadBridgeStorage) and written back a moment after
 * it changes, so a burst of changes is one save. Same API as localStorage, so callers keep their try/catch habits.
 */
export interface KvStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const BRIDGE_KEY = "ar1";
const mem = new Map<string, string>();
const sessionMem = new Map<string, string>();
let bridge: PlaygamaBridge | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!bridge) return;
    void bridge.storage.set([BRIDGE_KEY], [JSON.stringify(Object.fromEntries(mem))]).catch(() => undefined);
  }, 1500);
}

let ready: Promise<void> | null = null;

/** Resolves once saved data can be read: at once on the website, after Playgama's storage answers inside Playgama. */
export function kvReady(): Promise<void> {
  const b = playgamaBridge();
  if (!b) return Promise.resolve();
  ready ??= loadBridgeStorage(b);
  return ready;
}

/** Inside Playgama: reads everything the game saved there, before any page shows. */
async function loadBridgeStorage(b: PlaygamaBridge): Promise<void> {
  bridge = b;
  try {
    const [raw] = await b.storage.get([BRIDGE_KEY]);
    const saved = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    for (const [k, v] of Object.entries(saved)) if (typeof v === "string" && !mem.has(k)) mem.set(k, v);
  } catch {
    // Nothing saved yet, or the platform's storage failed: start fresh rather than keep the player out.
  }
}

export const kv: KvStorage = {
  getItem(key) {
    if (isPlaygama()) return mem.get(key) ?? null;
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    if (isPlaygama()) {
      if (mem.get(key) === value) return;
      mem.set(key, value);
      scheduleSave();
      return;
    }
    try {
      localStorage.setItem(key, value);
    } catch {
      // Storage blocked: it holds for this visit only.
    }
  },
  removeItem(key) {
    if (isPlaygama()) {
      if (mem.delete(key)) scheduleSave();
      return;
    }
    try {
      localStorage.removeItem(key);
    } catch {
      // As above.
    }
  },
};

/** For this visit only: sessionStorage, or memory inside Playgama. */
export const kvSession: KvStorage = {
  getItem(key) {
    if (isPlaygama()) return sessionMem.get(key) ?? null;
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    if (isPlaygama()) {
      sessionMem.set(key, value);
      return;
    }
    try {
      sessionStorage.setItem(key, value);
    } catch {
      // As above.
    }
  },
  removeItem(key) {
    if (isPlaygama()) {
      sessionMem.delete(key);
      return;
    }
    try {
      sessionStorage.removeItem(key);
    } catch {
      // As above.
    }
  },
};
