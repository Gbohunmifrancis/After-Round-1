import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LOCATIONS } from "@/constants/locations";
import { duoAvailable, duoDrop, duoForGuest, duoLegalFingers, duoNext, duoPick, newDuo, other, parseDuo, DUO_VERSION, type DuoMessage, type DuoProfile, type DuoState, type Side } from "@/game/duo";
import { success, tap, thud } from "@/lib/feedback";
import { askNearbyPermissions, nearby, nearbyReady } from "@/lib/nearby";
import { useLocal } from "@/lib/session";
import { sfx, sound as engine } from "@/lib/sound";
import { usePrefs, useSession } from "@/shared/session";
import type { TargetAvailability } from "@/shared/types";
import type { TableReveal, TableSeat } from "@/three/TableScene";
import { hands } from "@/ui/hands";
import { Avatar, Body, Btn, Heading, IconBtn, Panel, Title } from "@/ui/kit";
import { confirm } from "@/ui/overlays";
import { C, F } from "@/ui/theme";

const TableScene = lazy(() => import("@/three/TableScene").then((x) => ({ default: x.TableScene })));
const NO_AUCTION = new Set<number>();
/** How long the reveal stays on the table before the next drop. */
const REVEAL_MS = 2600;
/** A connection request that hears nothing back in this long has failed (Nearby only logs a refusal). */
const CONNECT_TIMEOUT_MS = 25_000;

type Stage =
  | { k: "intro" }
  | { k: "unavailable"; why: string; settings?: boolean }
  | { k: "hosting" }
  | { k: "finding" }
  | { k: "connecting"; peerId: string; name: string }
  | { k: "playing"; peerId: string }
  | { k: "lost"; why: string };

interface Peer {
  peerId: string;
  name: string;
}

/**
 * Challenge someone next to you, with no internet: one phone hosts a table, the other finds it and asks to join (Google Nearby
 * Connections, over Bluetooth or Wi-Fi Direct). The host is the referee (game/duo.ts): it checks every call and hand, keeps the
 * other hand secret until both are down, and sends both phones the same state. These games are just for fun: nothing is staked or
 * saved to the account.
 */
export default function Nearby() {
  const player = useSession((x) => x.player);
  const local = useLocal();
  const me: DuoProfile = useMemo(
    () => ({ name: (player?.displayName ?? local.name ?? "Player").slice(0, 24), avatarId: player?.avatarId ?? local.avatarId ?? null, skin: player?.equippedHandSkin ?? "hand-classic" }),
    [player, local.name, local.avatarId],
  );
  const [stage, setStage] = useState<Stage>({ k: "intro" });
  const [scoreTarget, setScoreTarget] = useState(3);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [rival, setRival] = useState<DuoProfile | null>(null);
  const [side, setSide] = useState<Side>("host");
  const [game, setGame] = useState<DuoState | null>(null);
  const [rematchAsked, setRematchAsked] = useState(false);

  // Refs for the event handlers (registered once): the latest stage, game and connected peer.
  const stageRef = useRef(stage);
  const gameRef = useRef(game);
  const peerRef = useRef<string | null>(null);
  const sideRef = useRef(side);
  const scoreTargetRef = useRef(scoreTarget);
  const meRef = useRef(me);
  useEffect(() => {
    stageRef.current = stage;
    gameRef.current = game;
    sideRef.current = side;
    scoreTargetRef.current = scoreTarget;
    meRef.current = me;
  });

  const send = useCallback((msg: DuoMessage) => {
    const id = peerRef.current;
    const m = nearby();
    if (id && m) void m.sendText(id, JSON.stringify(msg)).catch(() => undefined);
  }, []);

  /** Host: apply a change and send the guest its view. */
  const commit = useCallback(
    (next: DuoState) => {
      gameRef.current = next;
      setGame(next);
      send({ t: "state", s: duoForGuest(next) });
    },
    [send],
  );

  const stopAll = useCallback(async () => {
    const m = nearby();
    if (!m) return;
    await Promise.allSettled([m.stopAdvertise(), m.stopDiscovery()]);
  }, []);

  const hangUp = useCallback(async () => {
    const m = nearby();
    if (!m) return;
    if (peerRef.current) send({ t: "bye" });
    peerRef.current = null;
    await stopAll();
    await m.disconnect().catch(() => undefined);
  }, [send, stopAll]);

  // Nearby events, for the whole time the screen is open.
  useEffect(() => {
    const m = nearby();
    if (!m) return;
    const offs = [
      m.onPeerFound((p) => setPeers((list) => (list.some((x) => x.peerId === p.peerId) ? list : [...list, p]))),
      m.onPeerLost(({ peerId }) => setPeers((list) => list.filter((x) => x.peerId !== peerId))),
      m.onInvitationReceived(({ peerId, name }) => {
        if (stageRef.current.k !== "hosting" || peerRef.current) {
          void m.rejectConnection(peerId).catch(() => undefined);
          return;
        }
        sfx("notify");
        void confirm({ title: "A challenger!", message: `${name} wants to play you here, no internet needed. First to ${scoreTargetRef.current}.`, confirm: "Play", cancel: "Not now", emoji: "🤝" }).then((ok) =>
          ok ? m.acceptConnection(peerId).catch(() => undefined) : m.rejectConnection(peerId).catch(() => undefined),
        );
      }),
      m.onConnected(({ peerId }) => {
        peerRef.current = peerId;
        void stopAll();
        setStage({ k: "playing", peerId });
        // Hello both ways; the host also sets the match length.
        const host = sideRef.current === "host";
        void m.sendText(peerId, JSON.stringify({ t: "hello", v: DUO_VERSION, profile: meRef.current, ...(host ? { scoreTarget: scoreTargetRef.current } : {}) } satisfies DuoMessage)).catch(() => undefined);
        if (host) {
          const fresh = newDuo(scoreTargetRef.current);
          gameRef.current = fresh;
          setGame(fresh);
          void m.sendText(peerId, JSON.stringify({ t: "state", s: duoForGuest(fresh) } satisfies DuoMessage)).catch(() => undefined);
        }
      }),
      m.onDisconnected(({ peerId }) => {
        if (peerId !== peerRef.current) return;
        peerRef.current = null;
        if (gameRef.current?.phase !== "done") setStage({ k: "lost", why: "The connection to the other phone dropped. Stay close together and try again." });
      }),
      m.onTextReceived(({ peerId, text }) => {
        if (peerId !== peerRef.current) return;
        const msg = parseDuo(text);
        if (!msg) return;
        const host = sideRef.current === "host";
        if (msg.t === "hello") setRival(msg.profile);
        else if (msg.t === "bye") {
          peerRef.current = null;
          if (gameRef.current?.phase !== "done") setStage({ k: "lost", why: "The other player left the table." });
        } else if (!host && msg.t === "state") {
          gameRef.current = msg.s;
          setGame(msg.s);
          setRematchAsked(false);
        } else if (host && gameRef.current) {
          const g = gameRef.current;
          if (msg.t === "pick") commit(duoPick(g, "guest", msg.target));
          else if (msg.t === "drop") commit(duoDrop(g, "guest", msg.fingers));
          else if (msg.t === "rematch" && g.phase === "done") setRematchAsked(true);
        }
      }),
    ];
    return () => {
      offs.forEach((off) => off());
      void hangUp();
    };
    // Registered once: the handlers read the latest values through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Host: the reveal stays up, then the next drop (or fresh numbers).
  useEffect(() => {
    if (side !== "host" || game?.phase !== "reveal") return;
    const t = setTimeout(() => gameRef.current && commit(duoNext(gameRef.current)), REVEAL_MS);
    return () => clearTimeout(t);
  }, [side, game?.phase, game?.drops, commit]);

  // A request that never connects (refused, out of range).
  useEffect(() => {
    if (stage.k !== "connecting") return;
    const t = setTimeout(() => {
      if (stageRef.current.k === "connecting") {
        setStage({ k: "finding" });
        sfx("error");
      }
    }, CONNECT_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [stage]);

  // Music: the room's while playing, the finale for the winner.
  const mine = game ? game.score[side] : 0;
  const theirs = game ? game.score[other(side)] : 0;
  useEffect(() => {
    if (stage.k !== "playing" || !game) return;
    engine.setTrack(game.phase === "done" ? (mine > theirs ? "finale" : null) : "room");
  }, [stage.k, game, mine, theirs]);
  useEffect(() => () => engine.setTrack("lobby"), []);

  const leave = useCallback(async () => {
    if (stageRef.current.k === "playing" && gameRef.current && gameRef.current.phase !== "done") {
      const ok = await confirm({ title: "Leave the table?", message: "The game ends for both of you.", confirm: "Leave", cancel: "Keep playing", emoji: "🏃🏾" });
      if (!ok) return;
    }
    await hangUp();
    router.back();
  }, [hangUp]);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      void leave();
      return true;
    });
    return () => sub.remove();
  }, [leave]);

  async function begin(as: Side) {
    const m = nearby();
    if (!m || !(await nearbyReady())) {
      setStage({ k: "unavailable", why: m ? "Nearby play needs Google Play services, which this phone doesn't have." : "Update the app to play nearby." });
      return;
    }
    const perm = await askNearbyPermissions();
    if (perm !== "granted") {
      setStage({
        k: "unavailable",
        why: "Nearby play needs Bluetooth, nearby devices and location permission to find the other phone. Nothing about where you are is saved or sent.",
        settings: perm === "blocked",
      });
      return;
    }
    setSide(as);
    sideRef.current = as;
    setPeers([]);
    try {
      if (as === "host") {
        await m.startAdvertise(me.name);
        setStage({ k: "hosting" });
      } else {
        await m.startDiscovery(me.name);
        setStage({ k: "finding" });
      }
    } catch {
      setStage({ k: "unavailable", why: "Couldn't start. Turn on Bluetooth (and Wi-Fi if you can), then try again." });
    }
  }

  async function join(p: Peer) {
    const m = nearby();
    if (!m) return;
    tap();
    setStage({ k: "connecting", peerId: p.peerId, name: p.name });
    try {
      await m.requestConnection(p.peerId);
    } catch {
      setStage({ k: "finding" });
      sfx("error");
    }
  }

  // Actions: the host applies them; the guest sends them to the host.
  function pick(n: number) {
    if (!game) return;
    tap();
    sfx("lock");
    if (side === "host") commit(duoPick(game, "host", n));
    else send({ t: "pick", target: n });
  }
  function drop(f: number) {
    if (!game) return;
    thud(true);
    if (side === "host") commit(duoDrop(game, "host", f));
    else {
      // Shown at once; the host's state confirms it.
      setGame({ ...game, fingers: { ...game.fingers, guest: f } });
      send({ t: "drop", fingers: f });
    }
  }
  function rematch() {
    if (!game) return;
    setRematchAsked(false);
    if (side === "host") commit(newDuo(game.scoreTarget));
    else {
      send({ t: "rematch" });
      setRematchAsked(true);
    }
  }

  const room = LOCATIONS[local.room as keyof typeof LOCATIONS] ?? Object.values(LOCATIONS)[0];
  return (
    <View style={{ flex: 1, backgroundColor: C.ink }}>
      <Image source={room.full} style={StyleSheet.absoluteFill} contentFit="cover" />
      <LinearGradient colors={["rgba(10,14,34,0.8)", "rgba(10,14,34,0.3)", "rgba(10,14,34,0.9)"]} locations={[0, 0.4, 0.8]} style={StyleSheet.absoluteFill} />
      <SafeAreaView style={{ flex: 1, paddingHorizontal: 14 }}>
        <View style={s.top}>
          <IconBtn name="back" label="Leave" onPress={() => void leave()} />
          <Text style={s.place}>Play nearby</Text>
          <Text style={s.badge}>No internet</Text>
        </View>

        {stage.k === "intro" && (
          <View style={{ flex: 1, justifyContent: "center", gap: 14 }}>
            <Panel style={{ gap: 12 }}>
              <Title size={30}>Challenge someone next to you</Title>
              <Body>One phone hosts the table, the other finds it. Your phones connect over Bluetooth or Wi-Fi, so it works with no data or internet. Just for fun: no coins are staked.</Body>
              <Text style={s.label}>First to</Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                {[3, 5, 7].map((n) => (
                  <Pressable key={n} onPress={() => setScoreTarget(n)} style={[s.choice, scoreTarget === n && s.choiceOn]} accessibilityRole="radio" accessibilityState={{ selected: scoreTarget === n }}>
                    <Text style={[s.choiceText, scoreTarget === n && { color: C.ink }]}>{n}</Text>
                  </Pressable>
                ))}
              </View>
              <Btn label="Host a table" sub="Wait for a friend to join" icon="users" tone="yellow" align="left" onPress={() => void begin("host")} />
              <Btn label="Find a table" sub="Join a friend's table" icon="search" align="left" onPress={() => void begin("guest")} />
            </Panel>
          </View>
        )}

        {stage.k === "unavailable" && (
          <View style={{ flex: 1, justifyContent: "center" }}>
            <Panel style={{ gap: 12, alignItems: "center" }}>
              <Heading style={{ textAlign: "center" }}>Can&apos;t play nearby yet</Heading>
              <Body style={{ textAlign: "center" }}>{stage.why}</Body>
              {stage.settings && <Btn label="Open Settings" tone="yellow" onPress={() => void Linking.openSettings()} />}
              <Btn label="Back" tone="dark" onPress={() => setStage({ k: "intro" })} />
            </Panel>
          </View>
        )}

        {stage.k === "hosting" && (
          <View style={{ flex: 1, justifyContent: "center" }}>
            <Panel style={{ gap: 12, alignItems: "center" }}>
              <ActivityIndicator color={C.yellow} size="large" />
              <Heading style={{ textAlign: "center" }}>Your table is open</Heading>
              <Body style={{ textAlign: "center" }}>Ask your friend to open After Round 1, tap Play nearby, then Find a table. Keep your phones close. First to {scoreTarget}.</Body>
              <Btn label="Cancel" tone="dark" onPress={() => void stopAll().then(() => setStage({ k: "intro" }))} />
            </Panel>
          </View>
        )}

        {stage.k === "finding" && (
          <View style={{ flex: 1, justifyContent: "center" }}>
            <Panel style={{ gap: 12 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <ActivityIndicator color={C.greenGlow} />
                <Heading>Looking for tables nearby…</Heading>
              </View>
              {peers.length === 0 ? (
                <Body muted>Ask your friend to tap Host a table. Keep your phones close, with Bluetooth on.</Body>
              ) : (
                peers.map((p) => (
                  <Pressable key={p.peerId} onPress={() => void join(p)} style={({ pressed }) => [s.peer, pressed && { opacity: 0.8 }]} accessibilityRole="button" accessibilityLabel={`Join ${p.name}'s table`}>
                    <Text style={{ fontSize: 26 }}>🎲</Text>
                    <Text style={s.peerName} numberOfLines={1}>
                      {p.name}&apos;s table
                    </Text>
                    <Text style={s.join}>Join</Text>
                  </Pressable>
                ))
              )}
              <Btn label="Cancel" tone="dark" onPress={() => void stopAll().then(() => setStage({ k: "intro" }))} />
            </Panel>
          </View>
        )}

        {stage.k === "connecting" && (
          <View style={{ flex: 1, justifyContent: "center" }}>
            <Panel style={{ gap: 12, alignItems: "center" }}>
              <ActivityIndicator color={C.yellow} size="large" />
              <Heading style={{ textAlign: "center" }}>Asking {stage.name} to play…</Heading>
              <Body muted style={{ textAlign: "center" }}>They need to tap Play on their phone.</Body>
            </Panel>
          </View>
        )}

        {stage.k === "lost" && (
          <View style={{ flex: 1, justifyContent: "center" }}>
            <Panel style={{ gap: 12, alignItems: "center" }}>
              <Heading style={{ textAlign: "center" }}>Game over</Heading>
              <Body style={{ textAlign: "center" }}>{stage.why}</Body>
              <Btn label="Play nearby again" tone="yellow" onPress={() => setStage({ k: "intro" })} />
            </Panel>
          </View>
        )}

        {stage.k === "playing" && !game && (
          <View style={{ flex: 1, justifyContent: "center", alignItems: "center", gap: 10 }}>
            <ActivityIndicator color={C.yellow} size="large" />
            <Body>Setting the table…</Body>
          </View>
        )}

        {stage.k === "playing" && game && (
          <Game game={game} side={side} me={me} rival={rival} onPick={pick} onDrop={drop} onRematch={rematch} rematchAsked={rematchAsked} onLeave={() => void leave()} />
        )}
      </SafeAreaView>
    </View>
  );
}

function Game({
  game,
  side,
  me,
  rival,
  onPick,
  onDrop,
  onRematch,
  rematchAsked,
  onLeave,
}: {
  game: DuoState;
  side: Side;
  me: DuoProfile;
  rival: DuoProfile | null;
  onPick: (n: number) => void;
  onDrop: (f: number) => void;
  onRematch: () => void;
  rematchAsked: boolean;
  onLeave: () => void;
}) {
  const them = other(side);
  const rivalName = rival?.name ?? "Your friend";
  const myTarget = game.targets[side];
  const theirTarget = game.targets[them];
  const can = duoAvailable(game);
  const r = game.phase === "reveal" || game.phase === "done" ? game.reveal : null;
  const won = game.score[side] > game.score[them];

  useEffect(() => {
    if (r?.winner === side) success();
  }, [r, side]);

  if (game.phase === "done") {
    return (
      <View style={{ flex: 1, justifyContent: "center" }}>
        <Panel style={{ alignItems: "center", gap: 12 }}>
          <Title size={48} tone={won ? "gold" : "coral"}>
            {won ? "You win!" : "You lose"}
          </Title>
          <Heading>
            {game.score[side]} – {game.score[them]}
          </Heading>
          {r && (
            <Body muted style={{ textAlign: "center" }}>
              Last drop: you {r.fingers[side]} + {rivalName} {r.fingers[them]} = {r.total}
            </Body>
          )}
          <Body muted style={{ textAlign: "center" }}>
            {side === "host" && rematchAsked ? `${rivalName} wants a rematch!` : side === "guest" && rematchAsked ? `Waiting for ${rivalName} to start the rematch…` : "A friendly game: nothing is staked or saved."}
          </Body>
          <Btn label={side === "host" ? "Rematch" : "Ask for a rematch"} tone="yellow" disabled={side === "guest" && rematchAsked} onPress={onRematch} />
          <Btn label="Leave the table" tone="dark" onPress={onLeave} />
        </Panel>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, justifyContent: "center", gap: 10, paddingBottom: 8 }}>
      <Seat name={rivalName} avatar={rival?.avatarId} score={game.score[them]} ring={C.coral} called={theirTarget} note={game.phase === "drop" ? (game.fingers[them] !== null ? "Hand down" : "Choosing…") : null} />
      <Board game={game} side={side} me={me} rival={rival} onPick={onPick} />
      <Seat name={me.name} avatar={me.avatarId} score={game.score[side]} ring={C.greenGlow} called={myTarget} note={null} />
      <View>
        {game.phase === "pick" &&
          (myTarget === null ? (
            <Panel style={{ gap: 10, padding: 12 }}>
              <Body style={{ textAlign: "center" }}>{theirTarget !== null ? `${rivalName} called ${theirTarget}. ` : ""}What will all the fingers add up to?</Body>
              <View style={s.grid}>
                {Array.from({ length: 11 }, (_, n) => {
                  const taken = n === theirTarget;
                  const ok = can.includes(n) && !taken;
                  return (
                    <Pressable key={n} disabled={!ok} onPress={() => onPick(n)} accessibilityLabel={taken ? `${n}, taken by ${rivalName}` : `Call ${n}`} style={({ pressed }) => [s.num, !ok && s.numOff, taken && s.numTaken, pressed && { transform: [{ scale: 0.9 }] }]}>
                      {taken ? <Avatar id={rival?.avatarId} size={30} ring={C.coral} /> : <Text style={[s.numText, !ok && { color: C.muted }]}>{n}</Text>}
                    </Pressable>
                  );
                })}
              </View>
            </Panel>
          ) : (
            <Panel style={{ padding: 14, alignItems: "center" }}>
              <Heading>You called {myTarget}</Heading>
              <Body muted>Waiting for {rivalName} to call…</Body>
            </Panel>
          ))}
        {game.phase === "drop" &&
          (game.fingers[side] === null ? (
            <Panel style={{ gap: 8, padding: 12 }}>
              <Text style={s.chant}>{game.drops > 0 && game.misses > 0 ? "Nobody hit. Same numbers, drop again!" : "Lay your hand on the gbede ooh!"}</Text>
              <View style={s.handGrid}>
                {hands.map((src, f) => {
                  const ok = duoLegalFingers(game, side).includes(f);
                  return (
                    <Pressable key={f} disabled={!ok} onPress={() => onDrop(f)} accessibilityLabel={ok ? `Lay ${f}` : `${f}: you showed it last time`} style={({ pressed }) => [s.hand, !ok && { opacity: 0.25 }, pressed && { transform: [{ scale: 0.88 }] }]}>
                      <Image source={src} style={{ width: 52, height: 52 }} contentFit="contain" />
                      <Text style={s.handNum}>{f}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </Panel>
          ) : (
            <Panel style={{ padding: 14, alignItems: "center" }}>
              <Heading>Hand down</Heading>
              <Body muted>Waiting for {rivalName}…</Body>
            </Panel>
          ))}
        {game.phase === "reveal" && r && (
          <Panel style={{ alignItems: "center", padding: 14 }}>
            <Heading style={{ color: r.winner === side ? C.greenGlow : r.winner === them ? C.coral : C.cream, textAlign: "center" }}>
              {r.winner === side ? `You hit ${r.targets[side]}!` : r.winner === them ? `${rivalName} hit ${r.targets[them]}.` : "Nobody hit. Keep your numbers!"}
            </Heading>
            <Body muted>
              You {r.fingers[side]} + {rivalName} {r.fingers[them]} = {r.total}
            </Body>
          </Panel>
        )}
      </View>
    </View>
  );
}

function Seat({ name, avatar, score, ring, called, note }: { name: string; avatar?: string | null; score: number; ring: string; called: number | null; note: string | null }) {
  return (
    <View style={s.seat}>
      <Avatar id={avatar} size={42} ring={ring} />
      <View style={{ flex: 1 }}>
        <Text style={s.seatName} numberOfLines={1}>
          {name}
        </Text>
        {note && <Body muted style={{ fontSize: 11 }}>{note}</Body>}
      </View>
      {called !== null && (
        <View style={[s.called, { borderColor: ring }]}>
          <Text style={s.calledText}>{called}</Text>
        </View>
      )}
      <Text style={s.seatScore}>{score}</Text>
    </View>
  );
}

/** The same 3D table as every other game: you and your friend as two seats. */
function Board({ game, side, me, rival, onPick }: { game: DuoState; side: Side; me: DuoProfile; rival: DuoProfile | null; onPick: (n: number) => void }) {
  const reducedMotion = usePrefs((p) => p.reducedMotion);
  const them = other(side);
  const can = duoAvailable(game);
  const targets: TargetAvailability[] = Array.from({ length: 11 }, (_, n) => ({
    target: n,
    status: n === game.targets[side] || n === game.targets[them] ? "Selected" : can.includes(n) ? "Reachable" : "DisabledByRule",
    heldBy: n === game.targets[side] ? "me" : n === game.targets[them] ? "rival" : null,
  }));
  const seats: TableSeat[] = [
    { playerId: "me", name: me.name, avatarId: me.avatarId ?? "avatar-1", isBot: false, isMe: true, skin: me.skin, locked: game.phase === "drop" ? game.fingers[side] !== null : game.targets[side] !== null, color: C.greenGlow, score: game.score[side], target: game.targets[side] },
    { playerId: "rival", name: rival?.name ?? "Friend", avatarId: rival?.avatarId ?? "avatar-2", isBot: false, isMe: false, skin: rival?.skin ?? "hand-classic", locked: game.phase === "drop" ? game.fingers[them] !== null : game.targets[them] !== null, color: C.coral, score: game.score[them], target: game.targets[them] },
  ];
  const r = game.phase === "reveal" ? game.reveal : null;
  const key = `${game.id}:${game.drops}`;
  const reveal: TableReveal | null = useMemo(
    () => (r ? { key, fingers: { me: r.fingers[side], rival: r.fingers[them] }, winners: r.winner ? [r.winner === side ? "me" : "rival"] : [], rawTotal: r.total, transformedTotal: r.total } : null),
    [r, key, side, them],
  );
  const phase = game.phase === "pick" ? "targets" : game.phase === "drop" ? "fingers" : "reveal";
  const flat = (
    <View style={s.flat}>
      <Text style={s.flatText}>{r ? `${r.fingers[side]} + ${r.fingers[them]} = ${r.total}` : game.phase === "pick" ? "Call your number" : "gbede ooh…"}</Text>
    </View>
  );
  return (
    <Suspense fallback={flat}>
      <TableScene
        phase={phase}
        targets={targets}
        range={{ min: 0, max: 10 }}
        me="me"
        selected={game.targets[side]}
        interactive={game.phase === "pick" && game.targets[side] === null}
        inAuction={NO_AUCTION}
        seats={seats}
        reveal={reveal}
        reducedMotion={reducedMotion}
        onPick={(n) => {
          if (game.phase !== "pick" || game.targets[side] !== null || !can.includes(n) || n === game.targets[them]) return;
          onPick(n);
        }}
        fallback={flat}
        bleed={14}
      />
    </Suspense>
  );
}

const s = StyleSheet.create({
  top: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 },
  place: { flex: 1, fontFamily: F.heading, fontSize: 18, color: C.cream },
  badge: { fontFamily: F.bodyBlack, fontSize: 11, color: C.greenGlow, borderWidth: 1.5, borderColor: "rgba(46,211,143,0.5)", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  label: { fontFamily: F.bodyBlack, fontSize: 12, color: C.muted, letterSpacing: 1 },
  choice: { flex: 1, minHeight: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)" },
  choiceOn: { backgroundColor: C.yellow },
  choiceText: { fontFamily: F.heading, fontSize: 20, color: C.cream },
  peer: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, borderRadius: 16, paddingHorizontal: 12, backgroundColor: "rgba(255,255,255,0.08)" },
  peerName: { flex: 1, fontFamily: F.heading, fontSize: 17, color: C.cream },
  join: { fontFamily: F.bodyBlack, fontSize: 13, color: C.ink, backgroundColor: C.greenGlow, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 6, overflow: "hidden" },
  seat: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "rgba(10,14,34,0.6)", borderRadius: 16, paddingHorizontal: 10, paddingVertical: 6 },
  seatName: { fontFamily: F.heading, fontSize: 16, color: C.cream },
  called: { minWidth: 36, height: 36, borderRadius: 18, borderWidth: 2, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  calledText: { fontFamily: F.heading, fontSize: 18, color: C.cream },
  seatScore: { fontFamily: F.title, fontSize: 28, color: C.yellow, minWidth: 30, textAlign: "right" },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 },
  num: { width: 48, minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: C.yellow },
  numOff: { backgroundColor: "rgba(255,255,255,0.08)" },
  numTaken: { backgroundColor: "rgba(240,93,78,0.25)" },
  numText: { fontFamily: F.heading, fontSize: 22, color: C.ink },
  chant: { fontFamily: F.heading, fontSize: 16, color: C.yellow, textAlign: "center" },
  handGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 6 },
  hand: { alignItems: "center", padding: 4, borderRadius: 14, backgroundColor: "rgba(255,255,255,0.06)" },
  handNum: { fontFamily: F.heading, fontSize: 16, color: C.cream },
  flat: { height: 230, alignItems: "center", justifyContent: "center", borderRadius: 24, backgroundColor: C.wood },
  flatText: { fontFamily: F.title, fontSize: 30, color: C.cream },
});
