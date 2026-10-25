"use client";

import { useMemo, useState } from "react";
import { TableScene, type TableReveal, type TableSeat } from "@/three/TableScene";
import type { TablePhase } from "@/three/TableWorld";

import { palette } from "@/lib/palette";
/** The shop's rooms: catalog id, location plate and brand theme (backend Economy/CatalogSeed.cs). */
const ROOMS: [string, string, string][] = [
  ["room-lagos-night", "lagos-night-rooftop", "lagos-night"],
  ["room-yard-game-day", "yard-game-day", "yard-game-day"],
  ["room-owambe-gold", "owambe-gold-hall", "owambe-gold"],
  ["room-lagos-lagoon", "lagos-lagoon-boardwalk", "lagos-night"],
  ["room-ibadan-cocoa-hill", "ibadan-cocoa-hill", "yard-game-day"],
  ["room-enugu-udi-hills", "enugu-udu-hills", "yard-game-day"],
  ["room-abeokuta-olumo", "abeokuta-olumo-rock", "yard-game-day"],
  ["room-port-harcourt-riverside", "port-harcourt-riverside", "lagos-night"],
  ["room-jos-plateau", "jos-plateau-night", "lagos-night"],
  ["room-kano-city-gate", "kano-city-gate", "owambe-gold"],
  ["room-abuja-zuma-rock", "abuja-zuma-rock", "lagos-night"],
  ["room-calabar-carnival", "calabar-carnival-street", "owambe-gold"],
  ["room-benin-bronze-court", "benin-city-bronze-court", "owambe-gold"],
];
const SKINS = ["hand-classic", "hand-ankara-palm", "hand-benin-bronze", "hand-gold-palm", "hand-adire-indigo", "hand-nok-terracotta"];
const COLORS = [palette.greenGlow, palette.yellow, palette.coral, palette.sky, "#c084fc", "#fb923c"];

export function DevTable({ tilted = false }: { tilted?: boolean }) {
  const [room, setRoom] = useState(0);
  const [roomId, plate, theme] = ROOMS[room];
  const [players, setPlayers] = useState(4);
  const [phase, setPhase] = useState<TablePhase>("targets");
  const [reveal, setReveal] = useState<TableReveal | null>(null);
  const seats = useMemo<TableSeat[]>(
    () =>
      Array.from({ length: players }, (_, i) => ({
        playerId: `p${i}`,
        name: i === 0 ? "You" : `Bot ${i}`,
        avatarId: `avatar-${i + 1}`,
        isBot: i > 0,
        isMe: i === 0,
        skin: SKINS[i % SKINS.length],
        locked: phase === "targets" && i % 2 === 0,
        color: COLORS[i],
        score: 0,
      })),
    [players, phase],
  );
  const drop = () => {
    const fingers = Object.fromEntries(seats.map((s, i) => [s.playerId, (i * 2 + 1 + Math.floor(Math.random() * 3)) % 6]));
    const total = Object.values(fingers).reduce((a, b) => a + b, 0);
    setPhase("reveal");
    setReveal({ key: `r${Date.now()}`, fingers, winners: ["p0"], rawTotal: total, transformedTotal: total });
  };
  const reset = () => {
    setPhase("targets");
    setReveal(null);
  };

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-cover bg-center" style={{ backgroundImage: `url(/assets/generated/locations/${plate}.webp)` }}>
      <div className="absolute inset-0 flex items-center justify-center">
        <TableScene
          tilted={tilted}
          room={roomId}
          theme={theme}
          phase={phase}
          targets={Array.from({ length: players * 5 + 1 }, (_, n) => ({ target: n, status: "Reachable" as const }))}
          range={{ min: 0, max: players * 5 }}
          me="p0"
          selected={phase === "targets" ? 7 : null}
          interactive={phase === "targets"}
          inAuction={new Set()}
          seats={seats}
          reveal={reveal}
          reducedMotion={false}
          onPick={() => undefined}
          fallback={<p className="p-6 text-cream">No WebGL</p>}
          beatMs={625}
        />
      </div>
      <div className="absolute left-2 top-2 z-10 flex flex-wrap gap-2">
        <select className="chip !text-ink" value={room} onChange={(e) => setRoom(Number(e.target.value))} aria-label="Room">
          {ROOMS.map(([id], i) => (
            <option key={id} value={i}>
              {id.replace(/^room-/, "")}
            </option>
          ))}
        </select>
        {[2, 4, 6].map((n) => (
          <button key={n} className={`chip ${n === players ? "!bg-yellow text-ink" : ""}`} onClick={() => setPlayers(n)}>
            {n} players
          </button>
        ))}
        <button className="chip !bg-coral" onClick={drop}>
          Drop!
        </button>
        <button className="chip" onClick={reset}>
          Reset
        </button>
      </div>
    </div>
  );
}
