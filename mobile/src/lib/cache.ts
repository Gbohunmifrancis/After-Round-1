import Storage from "expo-sqlite/kv-store";
import { useCallback, useState } from "react";
import { ApiError, OFFLINE_MESSAGE } from "@/shared/http";
import { useSession } from "@/shared/session";
import { useNet, useLiveLoad } from "./net";

/**
 * Cached screens (wallet history, friends, matches, invites) belong to the account that loaded them: when the account signs out
 * or another one signs in on this phone, they are wiped.
 */
let cacheOwner = useSession.getState().player?.id ?? null;
useSession.subscribe((s) => {
  const now = s.player?.id ?? null;
  if (now === cacheOwner) return;
  if (cacheOwner !== null) {
    try {
      for (const k of Storage.getAllKeysSync()) if (k.startsWith("cache:")) Storage.removeItemSync(k);
    } catch {
      /* storage unavailable: nothing to wipe */
    }
  }
  cacheOwner = now;
});

/**
 * Screen data that also works offline: the last good response is kept on the phone and shown straight away (and whenever the
 * connection is down); a fresh copy replaces it as soon as it arrives. Reloads when the connection comes back, the app returns to the
 * foreground, or the deps change.
 */
export function useCached<T>(key: string | null, load: () => Promise<T>, deps: unknown[] = [], everyMs?: number) {
  const [data, setData] = useState<T | null>(() => (key ? read<T>(key) : null));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const run = useCallback(() => {
    if (!key) return;
    if (!useNet.getState().online) {
      setError(read<T>(key) ? null : OFFLINE_MESSAGE);
      return;
    }
    setLoading(true);
    load()
      .then((d) => {
        setData(d);
        setError(null);
        write(key, d);
      })
      .catch((e: unknown) => {
        // Keep showing what we had; only say something when there is nothing to show.
        if (!read<T>(key)) setError(e instanceof ApiError ? e.message : OFFLINE_MESSAGE);
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ...deps]);

  useLiveLoad(run, [run], everyMs);
  return { data, setData, error, loading, reload: run };
}

function read<T>(key: string): T | null {
  try {
    const raw = Storage.getItemSync(`cache:${key}`);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  try {
    Storage.setItemSync(`cache:${key}`, JSON.stringify(value));
  } catch {
    /* storage full: the screen still works online */
  }
}
