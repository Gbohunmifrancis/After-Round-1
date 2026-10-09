"use client";

import { useEffect, useRef } from "react";
import { createDuelEngine } from "@/duel/engine";
import "@/duel/duel.css";

const hand = (key: string, name: string) => ({ key, name });

export function DevDuel() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!root.current) return;
    const q = new URLSearchParams(location.search);
    const scene = q.get("s") ?? "slap";
    const stop = q.get("at");
    const engine = createDuelEngine(root.current, { sound: false, music: false });
    const { bus, clock } = engine;
    const you = scene === "slap" ? "slapper" : "defender";
    const now = clock.now();
    const spec = {
      you,
      index: 0,
      count: 2,
      stakes: 40,
      startsAt: now + 600,
      window: 4000,
      periodMs: { slapper: 1400, defender: 1200 },
      zoneCenter: 0.8,
      bands: { perfect: 0.04, great: 0.09, good: 0.16 },
      slapper: { name: "Chike", isYou: you === "slapper", hand: hand("owambe-gold", "Owambe Gold"), powers: scene === "carried" ? ["CarriedAway"] : [] },
      defender: { name: "Tunde", isYou: you === "defender", hand: hand("ankara", "Ankara"), powers: [] },
      powersUsed: scene === "carried" ? ["Chike carried the defender away: no dodging this slap"] : [],
      nextNote: "Next: Tunde slaps Chike",
      watchNote: "",
    };
    bus.emit("duel:config", { hands: { slapper: spec.slapper.hand, defender: spec.defender.hand } });
    bus.emit("duel:wallet", { balance: 420, delta: 0 });
    bus.emit("duel:phase", { phase: "intro", at: now, spec });
    clock.after(600, (t) => bus.emit("duel:phase", { phase: "live", at: t, spec }));
    if (stop === "live") return () => engine.dispose();
    const outcome = scene === "dodge" ? "Dodged" : "Hit";
    clock.after(2200, (t) => {
      bus.emit("duel:press", { role: "slapper", who: you === "slapper" ? "you" : "opp", at: t, score: { rating: "Perfect", position: 0.8 } });
      if (scene === "dodge") bus.emit("duel:press", { role: "defender", who: "you", at: t, score: { rating: "Great", position: 0.74 } });
    });
    clock.after(2600, (t) => {
      const result = { outcome };
      bus.emit("duel:phase", { phase: "resolve", at: t, spec, result });
      const beats: [number, string, Record<string, unknown>][] = [
        [0, "windup", {}],
        [200, "dodgeYank", {}],
        [350, "swing", {}],
        [520, "impact", { kind: outcome === "Dodged" ? "whiff" : "hit" }],
        [700, "stamp", { rating: "Perfect" }],
        [900, "coins", { amount: outcome === "Hit" ? 40 : 0 }],
      ];
      for (const [ms, name, extra] of beats) {
        if (name === "dodgeYank" && outcome !== "Dodged") continue;
        clock.after(ms, () => bus.emit("duel:beat", { name, outcome, intensity: 1, ...extra }));
      }
      if (stop !== "result")
        clock.after(1600, (t2) => bus.emit("duel:phase", { phase: "result", at: t2, spec, result }));
    });
    return () => engine.dispose();
  }, []);
  return <div ref={root} className="sd-root" />;
}
