// The edit: 30.0 s at 110 BPM (55 beats). Every cut lands on a beat. Clips point into the recorded footage (.work/footage/<src>,
// footage seconds = frame / 30); `cam` frames the phone screen inside the trailer's window: y = CSS px at the window's top,
// z = zoom (1 = the full 390 px width), x = horizontal centre. Cues drive the soundtrack (music.js), on the same clock.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const BPM = 110;
export const BEAT = 60 / BPM;
export const b = (n) => +(n * BEAT).toFixed(4);
const here = path.dirname(fileURLToPath(import.meta.url));
const FOOT = path.join(here, "..", ".work", "footage");
const ev = (src) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(FOOT, `${src}.json`), "utf8")).events;
  } catch {
    return [];
  }
};
/** Footage time (s) of the n-th event called `name` in a recording. */
const at = (src, name, n = 0, d = 0) => {
  const e = ev(src).filter((x) => x.name === name)[n];
  return e ? e.f / 30 + d : null;
};

/** Lay clips end to end from `start`; each { src, in, dur, … } gets `at`. */
function seq(start, clips) {
  let t = start;
  return clips.map((c) => {
    const o = { speed: 1, ...c, at: +t.toFixed(4) };
    t += c.dur;
    return o;
  });
}

export function timeline() {
  // Match footage: the round we filmed (record.mjs replay) and the duel.
  const tapNum = at("match-target", "tap-number") ?? 1.0;
  const tapLock = at("match-target", "tap-lock") ?? 2.4;
  const tapFinger = at("match-fingers", "tap-finger") ?? 0.5;
  const reveal = at("match-fingers", "reveal") ?? 1.6;
  const win = at("match-fingers", "win") ?? 3.9;
  const live = at("duel", "live") ?? 2.6;
  const press = at("duel", "press") ?? 4.2;

  const S = [];
  // 1 · Hook: kente wipes in, the fists slam on the beat, two captions, then the app's own loading screen slams in.
  S.push({ id: "hook", from: 0, to: b(3), caption: [{ text: "SAME GAMES.", at: b(1) - 0.05 }, { text: "BIGGER VIBES.", tone: "gold", at: b(2) - 0.05 }], capBox: "hook" });
  S.push({ id: "logo", from: b(3), to: b(5), caption: [{ text: "AFTER", at: 0 }, { text: "ROUND 1", tone: "gold", at: 0.06 }], clips: seq(b(3), [{ src: "splash", in: 0.62, dur: b(2), inFx: "slam", outFx: "whip", cam: [{ t: 0, y: 96, z: 1 }, { t: b(2), y: 96, z: 1.06 }] }]) });
  // 2 · Call your number: the 3D table, a number tapped, a scroll down past the Oracle's Whisper, Lock Number, Locked!
  // (played at 0.8× so the whole real sequence fits the 8 beats)
  const callIn = Math.max(0, tapNum - 0.75);
  const callSpeed = 0.8;
  const lc = (ft) => (ft - callIn) / callSpeed; // footage time → clip time
  S.push({
    id: "call", from: b(5), to: b(13), caption: [{ text: "CALL YOUR" }, { text: "NUMBER.", tone: "gold" }],
    clips: seq(b(5), [{
      src: "match-target", in: callIn, speed: callSpeed, dur: b(8), inFx: "whip", outFx: "whip",
      cam: [{ t: 0, y: 40, z: 1 }, { t: lc(tapNum) - 0.2, y: 70, z: 1.1 }, { t: lc(tapNum + 0.45), y: 70, z: 1.1 }, { t: lc(tapNum + 1.05), y: 190, z: 1.0 }, { t: lc(tapLock + 0.5), y: 190, z: 1.04 }],
    }]),
  });
  // 3 · Count what they can't play: the Oracle's Whisper and the finger tiles, a finger laid → the drop, the count, the win.
  const slamF = reveal + 1.1; // the hands hit the table about 1.1 s after the reveal starts (Ready, Set, Drop!)
  const fA = { src: "match-fingers", in: Math.max(0, tapFinger - 0.2), dur: 1.25, inFx: "whip", cam: [{ t: 0, y: 25, z: 1 }, { t: 1.25, y: 40, z: 1.05 }] };
  const fB = { src: "match-fingers", in: slamF - 0.3, dur: b(7) - 1.25, inFx: "slam", outFx: "whip", cam: [{ t: 0, y: 50, z: 1.0 }, { t: 0.5, y: 60, z: 1.16 }, { t: 2.5, y: 60, z: 1.2 }], shake: [{ t: 0.3, a: 12 }] };
  S.push({ id: "count", from: b(13), to: b(20), caption: [{ text: "COUNT WHAT" }, { text: "THEY CAN'T PLAY.", tone: "gold" }], clips: seq(b(13), [fA, fB]) });
  // 4 · Lose? Take the slap: GO!, the needle, a Perfect press, PAH!, the coins move.
  const impact = at("duel", "impact") ?? press + 0.7;
  const duelIn = Math.max(live - 0.1, press - 1.55);
  S.push({ id: "slap", from: b(20), to: b(28), caption: [{ text: "LOSE?", tone: "coral" }, { text: "TAKE THE SLAP.", tone: "gold" }],
    clips: seq(b(20), [{ src: "duel", in: duelIn, dur: b(8), inFx: "whip", cam: [{ t: 0, y: 150, z: 1.0 }, { t: press - duelIn, y: 170, z: 1.04, x: 195 }, { t: impact - duelIn, y: 160, z: 1.07, x: 182 }, { t: b(8), y: 165, z: 1.05, x: 185 }], shake: [{ t: impact - duelIn, a: 18 }] }]) });
  // 5 · Face the gods. Save your clan: clan banners → the journey map → Kpàtá's entrance.
  S.push({ id: "gods", from: b(28), to: b(36), caption: [{ text: "FACE THE GODS." }, { text: "SAVE YOUR CLAN.", tone: "gold" }],
    clips: seq(b(28), [
      { src: "clans", in: 0.25, dur: 1.2, inFx: "cut", cam: [{ t: 0, y: 70, z: 1.0 }, { t: 1.2, y: 80, z: 1.06 }] },
      { src: "story", in: 1.1, dur: 1.0, inFx: "whip", cam: [{ t: 0, y: 180, z: 1.0 }, { t: 1.0, y: 230, z: 1.08, x: 230 }] },
      { src: "story", in: 3.75, dur: b(8) - 2.2, inFx: "slam", outFx: "whip", cam: [{ t: 0, y: 175, z: 1.0 }, { t: 2.16, y: 185, z: 1.04 }] },
    ]) });
  // 6 · Collect heritage hands: the shop's hands (needle-speed chips) → the 7-day streak unlocks Mai Gadi Sule.
  S.push({ id: "hands", from: b(36), to: b(42), caption: [{ text: "COLLECT" }, { text: "HERITAGE HANDS.", tone: "gold" }],
    clips: seq(b(36), [
      { src: "shop", in: 4.25, dur: 1.6, inFx: "whip", cam: [{ t: 0, y: 120, z: 1.0 }, { t: 1.6, y: 130, z: 1.06 }] },
      { src: "streak", in: (at("streak", "claim") ?? 2.6) - 0.15, dur: b(6) - 1.6, inFx: "slam", outFx: "whip", cam: [{ t: 0, y: 300, z: 1.0 }, { t: 0.42, y: 300, z: 1.0 }, { t: 1.05, y: 105, z: 1.0 }, { t: 1.67, y: 110, z: 1.04 }] },
    ]) });
  // 7 · Play your people. Climb the yard: who's online → the live leaderboard.
  S.push({ id: "people", from: b(42), to: b(48), caption: [{ text: "PLAY YOUR PEOPLE." }, { text: "CLIMB THE YARD.", tone: "green" }],
    clips: seq(b(42), [
      { src: "players", in: 0.2, dur: 1.6, inFx: "whip", cam: [{ t: 0, y: 30, z: 1.0 }, { t: 1.6, y: 60, z: 1.06 }] },
      { src: "leaderboard", in: 0.95, dur: b(6) - 1.6, inFx: "slam", cam: [{ t: 0, y: 40, z: 1.0 }, { t: 1.67, y: 55, z: 1.1 }] },
    ]) });
  // 8 · End card.
  S.push({ id: "end", from: b(48), to: 30 });

  // ---------------------------------------------------------------- soundtrack
  const clipT = (scene, i, footageT) => {
    const c = S.find((s) => s.id === scene).clips[i];
    return c.at + (footageT - c.in) / (c.speed ?? 1);
  };
  const cues = [
    { t: 0.0, name: "whoosh" },
    { t: 0.02, name: "ready" },
    { t: b(1), name: "boom" },
    { t: b(1.5), name: "set", gain: 0.6 },
    { t: b(2), name: "boom" },
    { t: b(2.5), name: "set" },
    { t: b(3), name: "logo" },
    // splash hands slam inside the phone
    { t: b(4), name: "slam", gain: 0.7 },
    // section cuts
    ...[5, 13, 20, 36, 42].map((n) => ({ t: b(n), name: "cut" })),
    { t: b(28), name: "swish" },
    { t: b(28), name: "boom", p: { level: 0.8 } },
    // call your number
    { t: clipT("call", 0, tapNum), name: "select", p: 7 },
    { t: clipT("call", 0, tapLock), name: "lock" },
    // count: finger, drop, count, win
    { t: clipT("count", 0, tapFinger), name: "select", p: 5 },
    { t: clipT("count", 1, slamF - 0.55), name: "set", gain: 0.7 },
    { t: clipT("count", 1, slamF), name: "slam" },
    { t: clipT("count", 1, slamF + 0.3), name: "count", p: 2 },
    { t: clipT("count", 1, slamF + 0.55), name: "count", p: 5 },
    { t: clipT("count", 1, win), name: "win" },
    // the duel
    { t: clipT("slap", 0, live), name: "introRoll", p: { lead: 0, stepMs: (60000 / BPM) / 4 } },
    { t: clipT("slap", 0, press), name: "lockSlapper" },
    { t: clipT("slap", 0, impact - 0.16), name: "swing", p: { intensity: 1 } },
    { t: clipT("slap", 0, impact), name: "pah", p: { intensity: 0.98 }, duck: { depth: 0.15, hold: 0.45, release: 0.25 } },
    { t: clipT("slap", 0, impact + 0.1), name: "stingPerfect" },
    { t: clipT("slap", 0, impact + 0.4), name: "coins" },
    { t: clipT("slap", 0, impact + 0.85), name: "coin" },
    // gods
    { t: S.find((s) => s.id === "gods").clips[0].at + 0.15, name: "select", p: 3 },
    { t: S.find((s) => s.id === "gods").clips[1].at + 0.55, name: "open" },
    { t: S.find((s) => s.id === "gods").clips[2].at, name: "power", gain: 0.8 },
    // hands
    { t: S.find((s) => s.id === "hands").clips[1].at + 0.3, name: "chest" },
    { t: S.find((s) => s.id === "hands").clips[1].at + 1.2, name: "levelUp" },
    // people
    { t: S.find((s) => s.id === "people").clips[1].at, name: "notify" },
    // riser into the end card, then the end card hits
    { t: b(44), name: "riser", p: { dur: b(4) } },
    { t: b(48), name: "logo" },
    { t: b(48.5), name: "slam", gain: 0.8 },
    { t: b(49.25), name: "coins" },
    { t: b(54), name: "final" },
  ].filter((c) => Number.isFinite(c.t) && c.t >= 0 && c.t < 30);
  const sections = [
    { from: 0, to: b(5), style: "hook" },
    { from: b(5), to: b(20), style: "groove" },
    { from: b(20), to: b(28), style: "duel" },
    { from: b(28), to: b(36), style: "gods" },
    { from: b(36), to: b(44), style: "groove" },
    { from: b(44), to: b(48), style: "lift" },
    { from: b(48), to: b(54), style: "end" },
  ];

  return {
    beat: BEAT,
    bpm: BPM,
    scenes: S,
    hookHits: [b(1), b(2)],
    hookHandsOut: b(3) - 0.12,
    hookEnd: b(3),
    finalHit: b(54),
    wipes: [{ t: b(28), d: 0.36 }, { t: b(48), d: 0.42 }],
    poster: 28.6,
    thumbnail: 28.6,
    sections,
    cues,
  };
}

export function soundtrack() {
  const tl = timeline();
  return { seconds: 30, bpm: BPM, sections: tl.sections, cues: tl.cues };
}
