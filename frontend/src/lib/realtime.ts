"use client";

import { HubConnection, HubConnectionBuilder, HubConnectionState, LogLevel } from "@microsoft/signalr";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, API_URL, ApiError } from "./api";
import { gameApi } from "./game-api";
import { getAccessToken } from "./http";
import { useSession } from "./session";
import type { ActionOutcome, DuelView, GameEvent, LeaderboardView, MatchEnvelope, MatchView, PresenceView, PrivateSelectionView } from "./types";

/** Match event types beyond StateChanged that the UI reacts to. Payload shapes mirror backend Realtime/GameEvents.cs. */
export interface PlayerEscapedPayload {
  playerId: string;
  placement: number;
  remaining: string[];
}
export interface PowerUsedPayload {
  playerId: string;
  power: string;
  name: string;
  detail: string;
  targetPlayerId?: string | null;
  usesLeft: number;
}
export interface SlapDuelPressPayload {
  duelId: string;
  role: "slapper" | "defender";
  playerId: string;
  serverMs: number;
}
export type SlapDuelPayload = DuelView;

export type ConnectionStatus = "connecting" | "live" | "polling" | "offline";

function buildConnection(path: string): HubConnection {
  return new HubConnectionBuilder()
    // Called on every (re)connect: always a fresh access token (refreshed first if it is about to expire).
    .withUrl(`${API_URL}/hubs/${path}`, { accessTokenFactory: async () => (await getAccessToken()) ?? "" })
    .withAutomaticReconnect([0, 1000, 2000, 5000, 10000])
    .configureLogging(LogLevel.Warning)
    .build();
}

export interface MatchController {
  match: MatchView | null;
  mine: PrivateSelectionView | null;
  status: ConnectionStatus;
  error: string | null;
  lastEvent: GameEvent | null;
  /** Milliseconds to add to Date.now() to approximate server time. */
  serverOffset: number;
  selectTarget: (target: number) => Promise<ActionOutcome>;
  selectFinger: (value: number) => Promise<ActionOutcome>;
  lock: () => Promise<ActionOutcome>;
  placeBid: (auctionId: string, amount: number) => Promise<ActionOutcome>;
  rematch: () => Promise<string | null>;
  leave: () => Promise<void>;
  refresh: () => Promise<void>;
  /** Slap duel: one press per duel, timed by the server on arrival. */
  pressGauge: (duelId: string) => Promise<ActionOutcome>;
  /** Manual diabolical power (Third Eye) on an opponent. */
  usePower: (power: string, targetPlayerId: string) => Promise<ActionOutcome>;
  /** Every match event from the socket, in arrival order (StateChanged included). Returns an unsubscribe. */
  subscribe: (fn: (evt: GameEvent) => void) => () => void;
}

/**
 * Real-time match state: joins the MatchHub, applies StateChanged events in sequence order, and falls back to REST polling when
 * the socket is unavailable. Authoritative state always replaces optimistic UI.
 */
export function useMatch(matchId: string | null): MatchController {
  const [match, setMatch] = useState<MatchView | null>(null);
  const [mine, setMine] = useState<PrivateSelectionView | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [lastEvent, setLastEvent] = useState<GameEvent | null>(null);
  const [serverOffset, setServerOffset] = useState(0);
  const connRef = useRef<HubConnection | null>(null);
  const seqRef = useRef(0);
  const actionCounter = useRef(0);

  const phaseKeyRef = useRef<string | null>(null);
  const refreshRef = useRef<() => void>(() => undefined);
  const listeners = useRef(new Set<(evt: GameEvent) => void>());

  const applyView = useCallback((view: MatchView) => {
    if (view.sequence < seqRef.current) return; // stale
    seqRef.current = view.sequence;
    // Socket events carry the shared view only; the private selection must be refetched when the round or phase moves on.
    const key = `${view.roundIndex}:${view.phase}`;
    if (phaseKeyRef.current !== null && phaseKeyRef.current !== key) {
      setMine(null);
      setTimeout(() => refreshRef.current(), 0);
    }
    phaseKeyRef.current = key;
    setMatch(view);
    const serverNow = Date.parse(view.serverTime);
    if (!Number.isNaN(serverNow)) setServerOffset(serverNow - Date.now());
  }, []);

  const applyEnvelope = useCallback(
    (env: MatchEnvelope) => {
      applyView(env.match);
      if (env.mine) setMine(env.mine);
    },
    [applyView],
  );

  const refresh = useCallback(async () => {
    if (!matchId) return;
    try {
      applyEnvelope(await api.match(matchId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the match.");
    }
  }, [matchId, applyEnvelope]);

  useEffect(() => {
    refreshRef.current = () => void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!matchId) return;
    let cancelled = false;
    seqRef.current = 0;
    phaseKeyRef.current = null;
    const conn = buildConnection("match");
    connRef.current = conn;

    conn.on("GameEvent", (evt: GameEvent) => {
      if (evt.matchId !== matchId) return;
      setLastEvent(evt);
      if (evt.type === "StateChanged") applyView(evt.payload as MatchView);
      for (const fn of listeners.current) {
        try {
          fn(evt);
        } catch {
          /* a listener must never break the socket */
        }
      }
    });
    conn.onreconnecting(() => setStatus("polling"));
    conn.onreconnected(async () => {
      try {
        applyEnvelope(await conn.invoke<MatchEnvelope>("RequestReconnect", matchId, seqRef.current));
        setStatus("live");
      } catch {
        setStatus("polling");
      }
    });
    conn.onclose(() => setStatus("polling"));

    (async () => {
      try {
        await conn.start();
        if (cancelled) return;
        applyEnvelope(await conn.invoke<MatchEnvelope>("JoinMatch", matchId));
        setStatus("live");
      } catch {
        if (!cancelled) {
          setStatus("polling");
          await refresh();
        }
      }
    })();

    // Safety-net polling keeps the UI honest when events are dropped, and is the only path when sockets are blocked.
    const interval = setInterval(() => {
      if (conn.state !== HubConnectionState.Connected) void refresh();
    }, 1500);

    return () => {
      cancelled = true;
      clearInterval(interval);
      connRef.current = null;
      void conn.stop();
    };
  }, [matchId, applyView, applyEnvelope, refresh]);

  // Keep the player "seen" while the tab is open, even on the live socket, so reconnect grace works off server time.
  useEffect(() => {
    if (!matchId) return;
    const heartbeat = setInterval(() => void refresh(), 8000);
    return () => clearInterval(heartbeat);
  }, [matchId, refresh]);

  const invoke = useCallback(
    async (method: string, rest: () => Promise<ActionOutcome>, ...args: unknown[]): Promise<ActionOutcome> => {
      const clientActionId = `a${Date.now()}-${++actionCounter.current}`;
      const conn = connRef.current;
      let outcome: ActionOutcome;
      try {
        if (conn && conn.state === HubConnectionState.Connected) {
          outcome = await conn.invoke<ActionOutcome>(method, ...args, clientActionId);
        } else {
          outcome = await rest();
        }
      } catch (e) {
        if (e instanceof ApiError) {
          outcome = { ok: false, code: e.code, message: e.message };
          if (e.status === 409 || e.status === 402) {
            // problem-details carrying an ActionOutcome body
            try {
              const body = JSON.parse(e.message) as ActionOutcome;
              if (body && typeof body.ok === "boolean") outcome = body;
            } catch {
              /* keep ApiError mapping */
            }
          }
        } else {
          outcome = { ok: false, code: "NETWORK", message: "Connection hiccup. Try again." };
        }
      }
      if (outcome.mine) setMine(outcome.mine);
      if (!outcome.ok) void refresh();
      return outcome;
    },
    [refresh],
  );

  const roundIndex = match?.roundIndex ?? 0;
  const roundId = match?.roundId ?? "";

  const controller = useMemo<MatchController>(
    () => ({
      match,
      mine,
      status,
      error,
      lastEvent,
      serverOffset,
      selectTarget: (target) => invoke("SelectTarget", () => api.selectTarget(roundId, target), matchId, roundIndex, target),
      selectFinger: (value) => invoke("SelectFingerValue", () => api.selectFinger(roundId, value), matchId, roundIndex, value),
      lock: () => invoke("LockSelections", () => api.lock(roundId), matchId, roundIndex),
      placeBid: async (auctionId, amount) => {
        // Bids go through the REST mirror of the AuctionHub; the result is the same server-side path.
        try {
          const o = await api.bid(auctionId, amount);
          if (o.mine) setMine(o.mine);
          return o;
        } catch (e) {
          void refresh();
          return { ok: false, code: e instanceof ApiError ? e.code : "NETWORK", message: e instanceof Error ? e.message : "Bid failed." };
        }
      },
      rematch: async () => {
        if (!matchId) return null;
        const r = await api.rematch(matchId);
        return r.newMatchId ?? null;
      },
      leave: async () => {
        if (matchId) await api.leaveMatch(matchId);
      },
      refresh,
      pressGauge: (duelId) => invoke("PressGauge", () => gameApi.pressGauge(matchId ?? "", duelId), matchId, duelId),
      usePower: (power, targetPlayerId) => invoke("UsePower", () => gameApi.usePower(matchId ?? "", power, targetPlayerId), matchId, power, targetPlayerId),
      subscribe: (fn) => {
        listeners.current.add(fn);
        return () => {
          listeners.current.delete(fn);
        };
      },
    }),
    [match, mine, status, error, lastEvent, serverOffset, invoke, matchId, roundId, roundIndex, refresh],
  );

  return controller;
}

export type LobbyEventPayloads = {
  PresenceChanged: PresenceView;
  LeaderboardUpdated: LeaderboardView;
  RoomInvite: { from: string; fromName: string; roomCode: string; roomName: string };
};

/** Lobby hub: challenge notifications, matchmaking, presence ("PresenceChanged") and the live leaderboard ("LeaderboardUpdated"). */
export function useLobbyEvents(onEvent: (type: string, payload: unknown) => void) {
  // Reconnect when the signed-in player changes, not every time the access token is refreshed.
  const playerId = useSession((s) => (s.refreshToken ? (s.player?.id ?? "me") : null));
  const handler = useRef(onEvent);
  useEffect(() => {
    handler.current = onEvent;
  });
  useEffect(() => {
    if (!playerId) return;
    const conn = buildConnection("lobby");
    conn.on("LobbyEvent", (e: { type: string; payload: unknown }) => handler.current(e.type, e.payload));
    conn.start().catch(() => undefined);
    const hb = setInterval(() => {
      if (conn.state === HubConnectionState.Connected) conn.invoke("Heartbeat").catch(() => undefined);
    }, 30000);
    return () => {
      clearInterval(hb);
      void conn.stop();
    };
  }, [playerId]);
}
