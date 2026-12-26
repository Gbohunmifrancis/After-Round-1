"use client";

import { HubConnection, HubConnectionBuilder, HubConnectionState, LogLevel } from "@microsoft/signalr";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, API_URL, ApiError } from "./api";
import { gameApi } from "./game-api";
import { getAccessToken } from "./http";
import { useSession } from "./session";
import type { ActionOutcome, DuelView, GameEvent, LeaderboardView, MatchEnvelope, MatchView, PresenceView, PrivateSelectionView } from "./types";
import { useVatar } from "./vatar";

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
    .withUrl(`${API_URL}/hubs/${path}?client=web`, { accessTokenFactory: async () => (await getAccessToken()) ?? "" })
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
  /** A Vatar world has paused the game: the clocks on the page stand still. */
  still: boolean;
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
    // The same state again (a poll or heartbeat with nothing new): no re-render of the whole match page.
    if (view.sequence === seqRef.current && phaseKeyRef.current !== null) return;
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
      // A slow response that arrives after newer state must not bring back the previous round's pick.
      const stale = env.match.sequence < seqRef.current;
      applyView(env.match);
      if (env.mine && !stale) setMine(env.mine);
    },
    [applyView],
  );

  const refreshing = useRef(false);
  const refresh = useCallback(async () => {
    // One request at a time: on a slow connection the 1.5 s poll and the heartbeat would otherwise pile up.
    if (!matchId || refreshing.current) return;
    refreshing.current = true;
    try {
      applyEnvelope(await api.match(matchId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the match.");
    } finally {
      refreshing.current = false;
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
    // Once the automatic reconnect gives up (a long background, a dropped network), keep trying with backoff instead of polling
    // for the rest of the match; coming back online or to the tab tries again at once.
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = async () => {
      if (cancelled || conn.state !== HubConnectionState.Disconnected) return;
      try {
        await conn.start();
        if (cancelled) return;
        applyEnvelope(await conn.invoke<MatchEnvelope>("JoinMatch", matchId));
        attempt = 0;
        setStatus("live");
      } catch {
        if (cancelled) return;
        setStatus("polling");
        await refresh();
        scheduleRetry();
      }
    };
    const scheduleRetry = () => {
      clearTimeout(retry);
      if (cancelled) return;
      retry = setTimeout(() => void connect(), Math.min(30_000, 1000 * 2 ** Math.min(attempt++, 5)));
    };
    const wake = () => {
      if (document.visibilityState === "visible" && conn.state === HubConnectionState.Disconnected) {
        attempt = 0;
        void connect();
      }
    };
    conn.onclose(() => {
      setStatus("polling");
      scheduleRetry();
    });
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    void connect();

    // Safety-net polling keeps the UI honest when events are dropped, and is the only path when sockets are blocked.
    const interval = setInterval(() => {
      if (conn.state !== HubConnectionState.Connected) void refresh();
    }, 1500);

    return () => {
      cancelled = true;
      clearInterval(interval);
      clearTimeout(retry);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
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

  // A Vatar world paused the game or lets it go on: so does the match, if nobody else at the table is waiting (docs/vatar.md). A match
  // that is still standing when the game is opened again goes on too.
  const paused = useVatar((s) => s.paused);
  const standing = !!match?.paused;
  const playing = !!match && !match.result;
  useEffect(() => {
    if (matchId && playing && paused !== standing) api.pauseMatch(matchId, paused).catch(() => undefined);
  }, [matchId, playing, paused, standing]);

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
      still: paused || standing,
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
    [match, mine, status, error, lastEvent, serverOffset, paused, standing, invoke, matchId, roundId, roundIndex, refresh],
  );

  return controller;
}

/** Lobby hub "presence" topic: the players whose status changed since the last batch (most recent first) and everyone online now. */
export interface PresenceBatch {
  players: PresenceView[];
  online: number;
}

export type LobbyEventPayloads = {
  PresenceBatch: PresenceBatch;
  LeaderboardUpdated: LeaderboardView;
  RoomInvite: { from: string; fromName: string; fromAvatarId?: string | null; roomCode: string; roomName: string; players?: number };
};

/**
 * Live topics a page can watch on the lobby hub. Broadcasts go only to the connections watching their topic (never to everyone), so a
 * page joins its topic while it is mounted: the players page and the home "who's around" panel watch "presence", the leaderboard page
 * watches its current scope, the story Clan Board watches "clanboard".
 */
export type LobbyTopic = "presence" | "clanboard" | "arrivals" | "tournament" | `leaderboard:${"weekly" | "season" | "all-time"}`;

type LobbyListener = (type: string, payload: unknown) => void;

/**
 * One lobby hub connection per signed-in session, shared by every page (challenge and match notifications reach whichever page is
 * open). Topics are reference-counted across the mounted pages and re-joined after a reconnect; the connection closes when the player
 * changes or signs out.
 */
class LobbyConnection {
  private conn: HubConnection | null = null;
  private owner: string | null = null;
  private readonly listeners = new Set<LobbyListener>();
  private readonly topics = new Map<string, number>();
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  /** After the connection was lost: who to reconnect for, and the pending retry (with backoff). */
  private lost: string | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;

  constructor() {
    if (typeof window === "undefined") return;
    const wake = () => {
      if (document.visibilityState === "visible" && this.lost && !this.conn) {
        this.attempt = 0;
        this.open(this.lost);
      }
    };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
  }

  /** Lost (server restart, long offline): reconnect for the same player with backoff; watched topics are kept and re-joined. */
  private reconnectLater(owner: string) {
    this.lost = owner;
    if (this.retry) clearTimeout(this.retry);
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.attempt++, 5));
    this.retry = setTimeout(() => {
      this.retry = null;
      if (this.lost === owner && !this.conn) this.open(owner);
    }, delay);
  }

  /** Ensures the connection for this player exists (a new player replaces the old connection). */
  open(owner: string) {
    if (this.conn && this.owner === owner) return;
    if (this.owner !== owner && this.lost !== owner) this.close();
    else this.drop();
    this.lost = null;
    this.owner = owner;
    const conn = buildConnection("lobby");
    this.conn = conn;
    conn.on("LobbyEvent", (e: { type: string; payload: unknown }) => {
      for (const fn of this.listeners) {
        try {
          fn(e.type, e.payload);
        } catch {
          /* a listener must never break the socket */
        }
      }
    });
    conn.onreconnected(() => this.rejoin());
    // Gave up reconnecting (server restart, long offline): try again by itself, so invites and "match found" keep arriving.
    conn.onclose(() => {
      if (this.conn !== conn) return;
      this.drop();
      this.reconnectLater(owner);
    });
    conn
      .start()
      .then(() => {
        this.attempt = 0;
        return this.rejoin();
      })
      .catch(() => {
        if (this.conn !== conn) return;
        this.drop();
        this.reconnectLater(owner);
      });
    this.heartbeat = setInterval(() => {
      if (conn.state === HubConnectionState.Connected) conn.invoke("Heartbeat").catch(() => undefined);
    }, 30000);
  }

  close() {
    const conn = this.conn;
    this.drop();
    this.lost = null;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.topics.clear();
    if (conn) void conn.stop();
  }

  private drop() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.conn = null;
    this.owner = null;
  }

  addListener(fn: LobbyListener) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  watch(topic: string) {
    const n = this.topics.get(topic) ?? 0;
    this.topics.set(topic, n + 1);
    if (n === 0) this.send("Watch", topic);
    return () => {
      const left = (this.topics.get(topic) ?? 1) - 1;
      if (left > 0) {
        this.topics.set(topic, left);
        return;
      }
      this.topics.delete(topic);
      this.send("Unwatch", topic);
    };
  }

  private send(method: "Watch" | "Unwatch", topic: string) {
    const conn = this.conn;
    // Not connected yet: start() (or the next reconnect) joins every watched topic.
    if (conn?.state === HubConnectionState.Connected) conn.invoke(method, topic).catch(() => undefined);
  }

  private async rejoin() {
    const conn = this.conn;
    if (conn?.state !== HubConnectionState.Connected) return;
    await Promise.all([...this.topics.keys()].map((t) => conn.invoke("Watch", t).catch(() => undefined)));
  }
}

const lobby = new LobbyConnection();
if (typeof window !== "undefined") {
  // Signing out (or switching accounts) closes the shared connection.
  useSession.subscribe((s, prev) => {
    if (!s.refreshToken || (prev.player?.id && s.player?.id && prev.player.id !== s.player.id)) lobby.close();
  });
}

/**
 * Lobby hub events for the mounted page: challenge notifications, matchmaking and room invites (to this player), plus the pushes of the
 * live topics the page watches ("PresenceBatch", "LeaderboardUpdated", "ClanBoardUpdated"). All pages share one connection.
 */
export function useLobbyEvents(onEvent: LobbyListener, topics: readonly LobbyTopic[] = []) {
  // Reconnect when the signed-in player changes, not every time the access token is refreshed.
  const playerId = useSession((s) => (s.refreshToken ? (s.player?.id ?? "me") : null));
  const handler = useRef(onEvent);
  useEffect(() => {
    handler.current = onEvent;
  });
  const topicKey = topics.join("|");
  useEffect(() => {
    if (!playerId) return;
    lobby.open(playerId);
    const removeListener = lobby.addListener((type, payload) => handler.current(type, payload));
    const unwatch = topicKey ? topicKey.split("|").map((t) => lobby.watch(t)) : [];
    return () => {
      removeListener();
      unwatch.forEach((u) => u());
    };
  }, [playerId, topicKey]);
}
