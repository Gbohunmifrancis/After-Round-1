import * as Device from "expo-device";
import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View, useWindowDimensions, type GestureResponderEvent } from "react-native";
import { armoryKey, skinOf } from "@/shared/assets";
import type { TargetAvailability } from "@/shared/types";
import { C, F } from "@/ui/theme";
import type { TokenState } from "./textures";
import { TableWorld, type RevealStage, type TablePhase } from "./TableWorld";

/** The web's three/TableScene.tsx: the same props and behaviour, drawn with expo-gl. */

export interface TableSeat {
  playerId: string;
  name: string;
  avatarId: string;
  isBot: boolean;
  isMe: boolean;
  skin: string;
  locked: boolean;
  color: string;
  score: number;
  target?: number | null;
}

export interface TableReveal {
  key: string;
  fingers: Record<string, number>;
  winners: string[];
  rawTotal: number;
  transformedTotal: number;
}

interface Props {
  phase: TablePhase;
  targets: TargetAvailability[] | null;
  range?: { min: number; max: number } | null;
  me: string;
  selected: number | null;
  interactive: boolean;
  inAuction: Set<number>;
  seats: TableSeat[];
  reveal: TableReveal | null;
  reducedMotion: boolean;
  onPick: (target: number) => void;
  onStage?: (stage: RevealStage, info: { running: number; index: number; playerId?: string }) => void;
  fallback: ReactNode;
  beatMs?: number;
  /** The screen's side padding: the board reaches past it to the screen's edges, so it is as big as the phone allows. */
  bleed?: number;
}

/** Phones with little memory draw the table lighter (no shadows, lower resolution, no antialiasing). */
const LITE = (Device.totalMemory ?? 4e9) <= 3.2e9;

export function TableScene(props: Props) {
  const { phase, targets, range, me, selected, interactive, inAuction, seats, reveal, reducedMotion, fallback } = props;
  const world = useRef<TableWorld | null>(null);
  const [failed, setFailed] = useState(false);
  const size = useRef({ w: 1, h: 1 });
  const cbRef = useRef({ onPick: props.onPick, onStage: props.onStage });
  // The board takes the height it is given (at least its classic 1 : 0.78 shape): a taller view lets group tables come closer.
  const { width: winW } = useWindowDimensions();
  const touch = useRef<{ x: number; y: number; t: number } | null>(null);
  useEffect(() => {
    cbRef.current = { onPick: props.onPick, onStage: props.onStage };
  });

  const rangeMin = range?.min ?? 1;
  const rangeMax = range?.max ?? 10;
  const tokenStates = useMemo(() => {
    const list: { target: number; state: TokenState }[] = [];
    const numbers = targets?.length ? targets.map((t) => t.target).sort((a, b) => a - b) : Array.from({ length: Math.max(0, rangeMax - rangeMin + 1) }, (_, i) => rangeMin + i);
    for (const n of numbers) {
      const t = targets?.find((x) => x.target === n);
      let state: TokenState = "free";
      if (!t || t.status === "DisabledByRule") state = "disabled";
      else if (selected === n || ((t.status === "Selected" || t.status === "Reserved") && t.heldBy === me)) state = "selected";
      else if (t.status === "Selected" || t.status === "Reserved") state = "taken";
      else if (t.status === "TemporarilyUnavailable" || inAuction.has(n)) state = "auction";
      list.push({ target: n, state });
    }
    return list;
  }, [targets, selected, me, inAuction, rangeMin, rangeMax]);

  function onContextCreate(gl: ExpoWebGLRenderingContext) {
    let w: TableWorld;
    try {
      w = new TableWorld(
        gl,
        {
          onPick: (t) => cbRef.current.onPick(t),
          onStage: (s, info) => cbRef.current.onStage?.(s, info),
        },
        LITE,
      );
    } catch (e) {
      console.warn("[table] could not start:", e instanceof Error ? e.message : e);
      setFailed(true);
      return;
    }
    // The screen closed before the GL context arrived: let this world go straight away instead of leaving it running unowned.
    if (!mounted.current) {
      w.dispose();
      return;
    }
    world.current = w;
    w.setSize(size.current.w, size.current.h);
    w.init().catch((e: unknown) => {
      console.warn("[table] could not load:", e instanceof Error ? e.message : e);
      setFailed(true);
    });
  }

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      world.current?.dispose();
      world.current = null;
    };
  }, []);

  useEffect(() => {
    world.current?.setState({
      phase,
      tokens: tokenStates,
      selected: phase === "targets" || phase === "fingers" ? selected : null,
      interactive,
      seats: seats.map((x) => ({ playerId: x.playerId, skinTint: skinOf(x.skin).tint, armory: armoryKey(x.skin), isMe: x.isMe, locked: x.locked, color: x.color })),
      reveal: reveal ? { key: reveal.key, fingers: reveal.fingers, winners: reveal.winners, rawTotal: reveal.rawTotal } : null,
      reducedMotion,
      beatMs: props.beatMs,
    });
  });

  if (failed) return <>{fallback}</>;
  const bleed = props.bleed ?? 0;

  // Nothing is drawn over the board (no name tags, avatars or totals): the hands and the numbers are the whole picture.

  const onStart = (e: GestureResponderEvent) => {
    touch.current = { x: e.nativeEvent.locationX, y: e.nativeEvent.locationY, t: Date.now() };
  };
  const onEnd = (e: GestureResponderEvent) => {
    const { locationX: x, locationY: y } = e.nativeEvent;
    // A tap, not a drag: pick the token under the finger.
    const start = touch.current;
    if (start && Math.hypot(x - start.x, y - start.y) < 14 && Date.now() - start.t < 600) world.current?.tap(x, y);
    world.current?.lean(0, 0);
    touch.current = null;
  };

  return (
    <View
      style={[s.wrap, { marginHorizontal: -bleed, maxWidth: 520 + 2 * bleed, minHeight: Math.min(winW, 520) * 0.78 }]}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        size.current = { w: width, h: height };
        world.current?.setSize(width, height);
      }}
    >
      <GLView style={StyleSheet.absoluteFill} onContextCreate={onContextCreate} />
      <View
        style={StyleSheet.absoluteFill}
        onStartShouldSetResponder={() => true}
        onResponderGrant={onStart}
        onResponderMove={(e) => world.current?.lean((e.nativeEvent.locationX / size.current.w) * 2 - 1, -((e.nativeEvent.locationY / size.current.h) * 2 - 1))}
        onResponderRelease={onEnd}
        accessible={interactive}
        accessibilityLabel={interactive ? "Number board: tap a number to call it" : "The table"}
      />
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flexGrow: 1, alignSelf: "stretch" },
  label: { position: "absolute" },
  seat: { flexDirection: "row", alignItems: "center", gap: 4, width: 130 },
  tag: { borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2, backgroundColor: "rgba(10,14,34,0.85)", maxWidth: 80 },
  tagName: { fontFamily: F.bodyBlack, fontSize: 10, color: C.cream },
  tagSub: { fontFamily: F.bodyBlack, fontSize: 9, color: C.muted },
  fingers: { width: 24, height: 24, borderRadius: 12, backgroundColor: C.yellow, alignItems: "center", justifyContent: "center", borderBottomWidth: 2, borderBottomColor: "#7a5208" },
  fingersText: { fontFamily: F.bodyBlack, fontSize: 12, color: C.ink },
});
