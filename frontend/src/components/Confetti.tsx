"use client";

import { useEffect, useRef } from "react";
import { useLite } from "@/lib/lite";
import { usePrefs } from "@/lib/session";

import { palette } from "@/lib/palette";
const COLORS = [palette.greenGlow, palette.yellow, palette.coral, palette.soft, palette.sky, palette.gold];

/** Lightweight canvas confetti burst. Re-fires whenever `fireKey` changes. */
export function Confetti({ fireKey, count = 140 }: { fireKey: string | number | null; count?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const lite = useLite();
  const reduced = usePrefs((s) => s.reducedMotion) || lite;
  useEffect(() => {
    if (fireKey === null || reduced) return;
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = (canvas.width = window.innerWidth * dpr);
    const h = (canvas.height = window.innerHeight * dpr);
    const parts = Array.from({ length: count }, (_, i) => ({
      x: w / 2 + (Math.random() - 0.5) * w * 0.3,
      y: h * 0.35,
      vx: (Math.random() - 0.5) * 22 * dpr,
      vy: (-Math.random() * 20 - 8) * dpr,
      r: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.4,
      s: (6 + Math.random() * 8) * dpr,
      c: COLORS[i % COLORS.length],
      shape: i % 3,
    }));
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const age = (now - t0) / 1000;
      ctx.clearRect(0, 0, w, h);
      for (const p of parts) {
        p.vy += 0.55 * dpr;
        p.vx *= 0.985;
        p.x += p.vx;
        p.y += p.vy;
        p.r += p.vr;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - age / 3.2);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.r);
        ctx.fillStyle = p.c;
        if (p.shape === 0) ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
        else if (p.shape === 1) {
          ctx.beginPath();
          ctx.arc(0, 0, p.s / 3, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.moveTo(0, -p.s / 2);
          ctx.lineTo(p.s / 2, p.s / 2);
          ctx.lineTo(-p.s / 2, p.s / 2);
          ctx.fill();
        }
        ctx.restore();
      }
      if (age < 3.4) raf = requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, w, h);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [fireKey, count, reduced]);
  return <canvas ref={ref} className="pointer-events-none fixed inset-0 z-(--z-float) h-full w-full" aria-hidden />;
}
