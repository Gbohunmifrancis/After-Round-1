import * as Network from "expo-network";
import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { create } from "zustand";

/**
 * Connectivity for the whole app. `online` follows the phone's network; `epoch` goes up every time the connection comes back (and when
 * the app returns to the foreground), and every screen that loads data refetches on it, so the whole UI fills in again by itself.
 */
type NetState = { online: boolean; epoch: number };
export const useNet = create<NetState>(() => ({ online: true, epoch: 0 }));

const isOnline = (n: Network.NetworkState) => n.isConnected !== false && n.isInternetReachable !== false;

function set(online: boolean) {
  const was = useNet.getState().online;
  useNet.setState((s) => ({ online, epoch: online && !was ? s.epoch + 1 : s.epoch }));
}

/** Starts watching (once, from the root layout). Returns the stop function. */
export function watchNetwork(): () => void {
  void Network.getNetworkStateAsync()
    .then((n) => set(isOnline(n)))
    .catch(() => undefined);
  const sub = Network.addNetworkStateListener((n) => set(isOnline(n)));
  const app = AppState.addEventListener("change", (state) => {
    if (state === "active") useNet.setState((s) => ({ epoch: s.epoch + 1 }));
  });
  return () => {
    sub.remove();
    app.remove();
  };
}

/**
 * Runs `load` now, again whenever the connection comes back or the app returns to the foreground, and (optionally) every `everyMs`
 * while online. `load` should catch its own errors.
 */
export function useLiveLoad(load: () => void, deps: unknown[], everyMs?: number) {
  const epoch = useNet((s) => s.epoch);
  const online = useNet((s) => s.online);
  const fn = useRef(load);
  useEffect(() => {
    fn.current = load;
  });
  useEffect(() => {
    fn.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch, ...deps]);
  useEffect(() => {
    if (!everyMs || !online) return;
    const t = setInterval(() => fn.current(), everyMs);
    return () => clearInterval(t);
  }, [everyMs, online]);
}
