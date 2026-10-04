"use client";

import { usePrefs } from "./session";

let ctx: AudioContext | null = null;

function context(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    ctx ??= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq: number, duration: number, type: OscillatorType, gain = 0.08) {
  if (usePrefs.getState().muted) return;
  const c = context();
  if (!c) return;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(gain, c.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + duration);
  osc.connect(g).connect(c.destination);
  osc.start();
  osc.stop(c.currentTime + duration);
}

/** Original synthesized cues (no sampled chant audio ships with the prototype). */
export const sfx = {
  tap: () => tone(620, 0.06, "triangle", 0.05),
  lock: () => {
    tone(440, 0.08, "square", 0.05);
    setTimeout(() => tone(660, 0.1, "square", 0.05), 70);
  },
  beat: () => tone(180, 0.09, "sine", 0.12),
  slap: () => {
    tone(120, 0.12, "sawtooth", 0.1);
    tone(90, 0.16, "sine", 0.1);
  },
  win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.18, "triangle", 0.07), i * 90)),
  lose: () => [392, 330, 262].forEach((f, i) => setTimeout(() => tone(f, 0.22, "sine", 0.06), i * 140)),
};
