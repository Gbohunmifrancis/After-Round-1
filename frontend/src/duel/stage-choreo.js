// Duel choreography: pure pose functions of time (no three.js, no state), so every frame, ghost trail and
// capture is exactly reproducible. Units are "plane units" in a camera-facing plane through the table centre
// (x right, y up). A pose is the WRIST position of a sprite plus its rotation/scale; sprites pivot at the wrist.
//
// Easing and numbers follow frontend/src/three/TableWorld.ts: easeOut/easeIn cubic, the impact spring
// exp(-k*5)*cos(k*14) over 260 ms, the Set shiver sin(el/30)*0.05, the 110 BPM idle bob, the winner bounce.
import { TIMING } from "./rules.js";

export const easeOut = (t) => 1 - Math.pow(1 - t, 3);
export const easeIn = (t) => t * t * t;
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
export const lerp = (a, b, k) => a + (b - a) * k;

const B = TIMING.beats;
const T_SET = 450; // TableWorld's "Set" cue
const DODGE_HOLD = 720; // the dodged guard stays down until the whiffed swing has pulled back clear of it
const SETTLE_MS = 650;

/** The impact spring from TableWorld. Reduced motion: a plain decay, no oscillation. */
export function spring(k, rm) {
  return rm ? Math.exp(-k * 6) : Math.exp(-k * 5) * Math.cos(k * 14);
}

export const L = {
  // Hand size = wrist-to-fingertip length (plane units), so a re-cropped sprite keeps the same hand size.
  guardLen: 2.44,
  slapLen: 2.34,
  // Setup/idle: the guard is presented in the pose, held up almost as high as the Set so its outline sits on
  // the navy above the table; the slapper rests lower and further back, tilted up at it (never its mirror).
  home: { guard: { x: 2.42, y: 0.44, rot: -0.07 }, slapper: { x: -2.6, y: -0.5, rot: 0.3 } },
  // The guard's Ready/Set rise is small: held up past its resting pose it went under its name tag.
  ready: { guard: { x: 2.42, y: 0.48, rot: -0.07 }, slapper: { x: -2.6, y: -0.02, rot: 0.42 } },
  set: { x: 2.36, y: 0.5, rot: -0.075 },
  // Wind-ups rotate back about the wrist, fingers toward the sky. "above" is held higher and further in
  // than "side" (it chops down onto the top edge), but left of the space over the guard (its name tag).
  wind: { side: { x: -2.55, y: 0.62, rot: 1.25 }, above: { x: -2.3, y: 1.05, rot: 1.0 } },
  creep: { side: { x: -0.08, y: 0.04, rot: 0.15 }, above: { x: -0.1, y: 0.05, rot: 0.12 } },
  // "close" frames tighter: the wind-ups come in a little (above comes DOWN, under the frame top; pulled in
  // toward the guard it lay on the guard's fingers), and an above whiff smacks the table nearer the centre.
  closeShift: { side: { x: 0.5, y: -0.05 }, above: { x: 0.1, y: -0.3 }, smack: 0.45 },
  // Landing angle. Side comes ACROSS from the left (a forehand, fingers a little down); above comes DOWN onto
  // the top edge, steep, with the fingers hanging over the front of the guard.
  hitRot: { side: -0.55, above: -1.2 },
  // Side lands a touch toward the knuckles, so the guard's fingers AND its cuff show on both sides.
  sideAim: 0.12,
  // Hit recoil direction per unit of push: side drives it right and down, above drives it down.
  recoil: { side: { x: 0.22, y: -0.3, rot: 0.1 }, above: { x: 0.08, y: -0.46, rot: 0.06 } },
  // Dodge: the guard snaps back toward the defender, mostly DOWN, at least a hand height clear of the swing.
  yank: { side: { x: 0.15, y: -1.3, rot: -0.12 }, above: { x: 0.2, y: -1.1, rot: 0.1 } },
  // Where a side whiff aims, relative to the strike point (above the yanked guard), and the slapper's rotation.
  whiff: { side: { x: -0.1, y: 0.65, rot: -0.3 } },
  // After a whiff the slapper carries on (over), then pulls back to here, well left of the returning guard.
  over: { x: 0.55, y: 0.55, rot: -0.5 },
  retreat: { x: -2.66, y: 0.05, rot: 0.3 },
  lift: { x: -1.85, y: 1.0, rot: 0.6 },
  // Framing boxes (plane units) that must stay inside the free band, covering the wind-ups, the dodge yank,
  // the hit recoil and the whiffs.
  // - closeIdle: setup, settle and result on the "close" camera: the resting hands with their cuffs.
  // - closeAct: Ready to settle on the "close" camera: pushes in on the fingers-to-wrist span of the action
  //   (about 1.4x the table), so the cuffs crop at the frame edges only while the hands are in action.
  boxes: {
    table: { x0: -3.6, x1: 3.6, y0: -1.75, y1: 3.4 },
    closeIdle: { x0: -3.62, x1: 3.38, y0: -1.7, y1: 3.0 },
    closeAct: { x0: -2.5, x1: 2.6, y0: -1.45, y1: 2.85 },
  },
};

const P = (x, y, rot, sx = 1, sy = 1, red = 0, dim = 1) => ({ x, y, rot, sx, sy, red, dim });
const clone = (p) => ({ x: p.x, y: p.y, rot: p.rot, sx: p.sx ?? 1, sy: p.sy ?? 1, red: p.red ?? 0, dim: p.dim ?? 1 });
export function mix(a, b, k) {
  return {
    x: lerp(a.x, b.x, k),
    y: lerp(a.y, b.y, k),
    rot: lerp(a.rot, b.rot, k),
    sx: lerp(a.sx ?? 1, b.sx ?? 1, k),
    sy: lerp(a.sy ?? 1, b.sy ?? 1, k),
    red: lerp(a.red ?? 0, b.red ?? 0, k),
    dim: lerp(a.dim ?? 1, b.dim ?? 1, k),
  };
}

// ------------------------------------------------------------------ sprite geometry

/** Size of a sprite in plane units for a wrist-to-fingertip length `len`. */
export function sizeOf(A, len) {
  const w = len / Math.max(0.2, Math.abs(A.wrist[0] - A.tips[0]));
  return { w, h: w / A.aspect };
}

/** Plane position of an anchor ([u, v] fractions, v from the top) for a sprite pivoting at A.wrist. */
export function anchorAt(pose, A, size, uv) {
  const dx = (uv[0] - A.wrist[0]) * size.w * (pose.sx ?? 1);
  const dy = (A.wrist[1] - uv[1]) * size.h * (pose.sy ?? 1);
  const c = Math.cos(pose.rot);
  const s = Math.sin(pose.rot);
  return { x: pose.x + c * dx - s * dy, y: pose.y + s * dx + c * dy };
}

/** Wrist position that puts anchor `uv` exactly on `target` at rotation `rot`. */
export function solveWrist(target, rot, A, size, uv, sx = 1, sy = 1) {
  const o = anchorAt({ x: 0, y: 0, rot, sx, sy }, A, size, uv);
  return { x: target.x - o.x, y: target.y - o.y };
}

/** Extra guard anchors used by the choreography. */
export function guardUV(A, name) {
  if (name === "brush") return [lerp(A.strike[0], A.tips[0], 0.5), lerp(A.top[1], A.strike[1], 0.35)];
  if (name === "center") return [(A.tips[0] + A.wrist[0]) / 2, A.wrist[1]];
  return A[name];
}
export function slapUV(A, name) {
  if (name === "center") return [(A.tips[0] + A.wrist[0]) / 2, A.wrist[1]];
  return A[name];
}

// ------------------------------------------------------------------ helpers

const shiver = (el, rm, amp = 0.05) => (rm ? 0 : Math.sin(el / 30) * amp);
const bob = (now, rm) => (rm ? 0 : Math.sin((now / 1000) * Math.PI * 2 * (110 / 60) / 2) * 0.1);

function idle(role, now, rm) {
  const h = L.home[role];
  return P(h.x, h.y + bob(now, rm), h.rot);
}

function tension(el) {
  return clamp01(el / TIMING.windowMs);
}

const keyOf = (ctx) => (ctx.slapFrom === "above" ? "above" : "side");

function windPose(ctx, liveEl) {
  const key = keyOf(ctx);
  const w = L.wind[key];
  const c = L.creep[key];
  const z = ctx.close ? L.closeShift[key] : { x: 0, y: 0 };
  const k = easeOut(tension(liveEl));
  return P(w.x + z.x + c.x * k, w.y + z.y + c.y * k, w.rot + c.rot * k);
}

/** The guard's held pose from Set onward (before any resolve motion). */
function guardHeld() {
  return P(L.set.x, L.set.y, L.set.rot);
}

/** Recoil curve: snap out over 70 ms, then a decaying wobble back (reduced motion: plain ease back). */
function recoil(u, rm) {
  if (u < 0) return 0;
  if (u < 70) return easeOut(u / 70);
  const s = (u - 70) / 1000;
  return rm ? Math.exp(-s * 7) : Math.exp(-s * 4.2) * Math.cos(s * 12);
}

/**
 * Two legs, a -> b -> c, with the second (an easeOut pull) blended in while the first is still settling, so
 * the hand never parks at b: a miss flows straight into the retreat, a rebound straight into the lift.
 */
function flow(a, b, c, u, d1, s2, d2, blendMs, arc = 0) {
  const l1 = mix(a, b, easeOut(clamp01(u / d1)));
  if (u <= s2) return l1;
  const k2 = easeOut(clamp01((u - s2) / d2));
  const l2 = mix(b, c, k2);
  l2.y += Math.sin(Math.PI * k2) * arc; // the second leg bows up (over the other hand)
  return mix(l1, l2, easeInOut(clamp01((u - s2) / blendMs)));
}

/**
 * A rebound off the guard: one cubic Bezier from F to `to` (control points c1 = F + c1, c2 = to + c2), timed
 * with a decelerating curve that starts at a moderate speed (a hand bouncing off, not a dead stop and a jump).
 * The rotation leads (`peel` ms) so the fingers lift off the guard before the hand travels back over it.
 */
function rebound(F, to, u, o, rm) {
  const ms = rm ? o.ms * 0.7 : o.ms;
  // ease in over the first `ramp` ms (velocity grows from 0), then the decelerating curve
  const A = o.ramp ?? 50;
  u = u < A ? (u * u) / (2 * A) : u - A / 2;
  const t = clamp01(u / ms);
  const s = 1 - Math.pow(1 - t, o.pow ?? 2.2);
  const a = 1 - s;
  const b0 = a * a * a, b1 = 3 * a * a * s, b2 = 3 * a * s * s, b3 = s * s * s;
  const x = b0 * F.x + b1 * (F.x + o.c1[0]) + b2 * (to.x + o.c2[0]) + b3 * to.x;
  const y = b0 * F.y + b1 * (F.y + o.c1[1]) + b2 * (to.y + o.c2[1]) + b3 * to.y;
  // fingers up past the lift angle while clearing the guard, then settle onto it
  const kr = 1 - Math.pow(1 - clamp01(u / o.peel), 2);
  const over = 0.25 * Math.sin(Math.PI * clamp01(u / (o.peel * 2.2)));
  const rot = lerp(F.rot, to.rot, kr) + over;
  const ks = easeOut(clamp01(u / 140)); // the contact squash springs back to 1
  return P(x, y, rot, lerp(F.sx ?? 1, 1, ks), lerp(F.sy ?? 1, 1, ks));
}

// ------------------------------------------------------------------ guard

function guardIntro(ctx, el) {
  const rm = ctx.rm;
  const h = L.home.guard;
  const r = L.ready.guard;
  if (el < T_SET) {
    const k = easeOut(clamp01(el / 350));
    return P(lerp(h.x, r.x, k), lerp(h.y, r.y, k), lerp(h.rot, r.rot, k));
  }
  const k = easeOut(clamp01((el - T_SET) / 220));
  return P(lerp(r.x, L.set.x, k), lerp(r.y, L.set.y, k), lerp(r.rot, L.set.rot, k) + shiver(el, rm) * k);
}

function guardLive(ctx, el, opts = {}) {
  const p = guardHeld();
  if (!opts.still) p.rot += shiver(el + TIMING.introMs, ctx.rm, 0.05 + 0.025 * tension(el));
  const pressEl = ctx.press.defender != null ? ctx.press.defender - ctx.liveAt : null;
  if (!opts.still && pressEl != null && el >= pressEl) {
    // squeeze: sx 0.96 spring
    p.sx = 1 - 0.04 * spring((el - pressEl) / 260, ctx.rm);
    p.sy = 1 + 0.02 * spring((el - pressEl) / 260, ctx.rm);
  }
  return p;
}

/** The live shiver, faded out over the first frames of resolve so nothing snaps. */
function shiverTail(ctx, el, amp0, ampT) {
  const fade = 1 - easeOut(clamp01(el / 80));
  if (fade <= 0) return 0;
  return shiver(el + ctx.liveEl + TIMING.introMs, ctx.rm, amp0 + ampT * tension(ctx.liveEl)) * fade;
}

function guardResolve(ctx, el) {
  const rm = ctx.rm;
  const base = guardHeld();
  const p = clone(base);
  p.rot += shiverTail(ctx, el, 0.05, 0.025);
  const o = ctx.outcome;
  const I = ctx.intensity;
  const key = keyOf(ctx);
  if (o === "Hit" || o === "Glancing") {
    const u = el - B.impact;
    if (u >= 0) {
      const amt = o === "Hit" ? 0.55 + 0.45 * I : 0.28;
      const rec = recoil(u, rm) * amt * (rm ? 0.5 : 1);
      const R = L.recoil[key];
      p.x += R.x * rec;
      p.y += R.y * rec;
      p.rot += R.rot * rec;
      const sq = clamp01(u / 260);
      const s = spring(sq, rm) * (sq < 1 ? 1 : 0);
      const sAmp = o === "Hit" ? 0.7 + 0.3 * I : 0.35;
      p.sx = 1 + s * 0.22 * sAmp;
      p.sy = 1 - s * 0.2 * sAmp;
      p.red = (o === "Hit" ? 0.65 + 0.35 * I : 0.4) * Math.exp(-u / 420);
    }
  } else if (o === "Dodged") {
    // yank back and down with an easeOut in 150 ms, hold while the swing passes and pulls back, then wobble back
    const Y = L.yank[key];
    let a;
    if (el < 150) a = easeOut(clamp01(el / 150));
    else if (el < DODGE_HOLD) a = 1;
    else {
      const s = (el - DODGE_HOLD) / 1000;
      a = rm ? Math.exp(-s * 8) : Math.exp(-s * 6.5) * Math.cos(s * 10);
    }
    p.x += Y.x * a;
    p.y += Y.y * a;
    p.rot += Y.rot * a;
  } else {
    // NoSlap: the guard peeks (lifts, fingers tip up) and relaxes
    const k1 = easeOut(clamp01(el / 350));
    const k2 = easeInOut(clamp01((el - 600) / 450));
    const a = k1 * (1 - k2);
    p.y += 0.16 * a;
    p.x -= 0.06 * a;
    p.rot -= 0.1 * a;
  }
  return p;
}

// ------------------------------------------------------------------ slapper

// "close" pushes in at Ready: the slapper steps in with its lift, so it is not cut at the frame edge
const readySlapper = (ctx) => (ctx.close ? { ...L.ready.slapper, x: L.ready.slapper.x + 0.35 } : L.ready.slapper);

function slapperIntro(ctx, el) {
  const rm = ctx.rm;
  const h = L.home.slapper;
  const r = readySlapper(ctx);
  if (el < T_SET) {
    const k = easeOut(clamp01(el / 350));
    return P(lerp(h.x, r.x, k), lerp(h.y, r.y, k), lerp(h.rot, r.rot, k));
  }
  // Set: lift and rotate back about the wrist (fingers toward the sky), then hold with the shiver
  const k = easeOut(clamp01((el - T_SET) / 350));
  const w = windPose(ctx, 0);
  const p = mix(P(r.x, r.y, r.rot), w, k);
  p.rot += shiver(el, rm) * k;
  return p;
}

function slapperLive(ctx, el, opts = {}) {
  const p = windPose(ctx, el);
  if (opts.still) return p;
  p.rot += shiver(el + TIMING.introMs, ctx.rm, 0.05 + 0.03 * tension(el));
  const pressEl = ctx.press.slapper != null ? ctx.press.slapper - ctx.liveAt : null;
  if (pressEl != null && el >= pressEl) {
    // "cocked" pop: scale 1.08 spring
    const s = 1 + 0.08 * spring((el - pressEl) / 260, ctx.rm);
    p.sx = s;
    p.sy = s;
  }
  return p;
}

// A glance lands flatter than a full hit (it only brushes the top of the guard).
const GLANCE_ROT = { side: 0.45, above: 0.6 };

function guardSize(ctx) {
  return sizeOf(ctx.A.guard, L.guardLen);
}

/** The guard anchor a landed slap aims at: side = the back of the hand (a touch toward the knuckles), above = the top edge. */
export function hitUV(ctx) {
  const A = ctx.A.guard;
  if (keyOf(ctx) === "above") return A.top;
  return [lerp(A.strike[0], A.tips[0], L.sideAim), A.strike[1]];
}

const TABLE_ROT = -0.2; // an above whiff lands flat: the palm smacks the wood

/** Where an above whiff smacks the table: left of (in front of) the yanked guard's fingertips, on the wood. */
function tablePoint(ctx) {
  const Y = L.yank.above;
  const held = guardHeld();
  const yanked = P(held.x + Y.x, held.y + Y.y, held.rot + Y.rot);
  const tips = anchorAt(yanked, ctx.A.guard, guardSize(ctx), ctx.A.guard.tips);
  const sS = sizeOf(ctx.A.slap, L.slapLen);
  const reach = anchorAt(P(0, 0, TABLE_ROT), ctx.A.slap, sS, ctx.A.slap.tips);
  const palm = anchorAt(P(0, 0, TABLE_ROT), ctx.A.slap, sS, ctx.A.slap.palm);
  // the slapper's fingertips land 0.3 left of the guard's, a little below them, so the smack (and its trail)
  // never covers the guard. ctx.tableY (from the stage camera) is the highest plane y that is on the wood
  // there: the palm never stops in the air above the far rim. The stage puts the dust and shadow on the wood.
  const y = tips.y - 0.3;
  const x = tips.x - 0.3 - (reach.x - palm.x) + (ctx.close ? L.closeShift.smack : 0);
  return { x, y: ctx.tableY != null ? Math.min(y, ctx.tableY) : y };
}

/** Where the swing aims (plane units) and the slapper's rotation there. */
export function swingTarget(ctx) {
  const key = keyOf(ctx);
  const held = guardHeld();
  const gSize = guardSize(ctx);
  if (ctx.outcome === "Dodged") {
    if (key === "above") {
      // the miss passes the guard's old top edge on its way down to the table
      const pose = slapperResolve(ctx, B.impact);
      return { point: anchorAt(pose, ctx.A.slap, sizeOf(ctx.A.slap, L.slapLen), ctx.A.slap.palm), rot: pose.rot };
    }
    // a side whiff aims above the guard's old strike point: it already yanked down and away
    const w = L.whiff.side;
    const pt = anchorAt(held, ctx.A.guard, gSize, ctx.A.guard.strike);
    return { point: { x: pt.x + w.x, y: pt.y + w.y }, rot: w.rot };
  }
  const rot = L.hitRot[key] + (ctx.outcome === "Glancing" ? GLANCE_ROT[key] : 0);
  const uv = ctx.outcome === "Glancing" ? guardUV(ctx.A.guard, "brush") : hitUV(ctx);
  return { point: anchorAt(held, ctx.A.guard, gSize, uv), rot };
}

function slapperResolve(ctx, el) {
  const rm = ctx.rm;
  const A = ctx.A.slap;
  const sSize = sizeOf(A, L.slapLen);
  const palm = slapUV(A, "palm");
  const W = windPose(ctx, ctx.liveEl);
  const o = ctx.outcome;
  const key = keyOf(ctx);
  const above = key === "above";
  if (o === "NoSlap") {
    // the wind-up sags slowly and the hand droops back to rest
    const k = easeInOut(clamp01(el / 1000));
    const h = L.home.slapper;
    const p = mix(W, P(h.x + 0.1, h.y + 0.05, h.rot - 0.55), k);
    p.rot += shiverTail(ctx, el, 0.05, 0.03) + shiver(el, rm) * (1 - k) * clamp01(el / 80);
    return p;
  }
  const A0 = P(W.x - 0.05, W.y + 0.03, W.rot + 0.08); // anticipation: cock back a touch more
  if (el < B.swing) {
    const p = mix(W, A0, easeOut(clamp01(el / B.swing)));
    p.rot += shiverTail(ctx, el, 0.05, 0.03);
    return p;
  }
  const S = P(L.home.slapper.x + (ctx.close ? 0.45 : 0.1), L.home.slapper.y + 0.2, L.home.slapper.rot - 0.3); // sheepish
  if (o === "Dodged" && above) {
    // one easeIn dive from the wind-up, past the guard's old top edge, down onto the table at tableHit
    const T = tablePoint(ctx);
    const tw = solveWrist(T, TABLE_ROT, A, sSize, palm);
    if (el < B.tableHit) {
      const k = easeIn(clamp01((el - B.swing) / (B.tableHit - B.swing)));
      const p = mix(A0, P(tw.x, tw.y, TABLE_ROT), k);
      p.x += Math.sin(Math.PI * k) * 0.25; // a slight bow out toward the guard
      p.sx = 1 + 0.1 * k;
      return p;
    }
    const v = el - B.tableHit;
    const q = spring(clamp01(v / 240), rm) * (v < 240 ? 1 : 0);
    const sx = 1 + 0.1 * (1 - clamp01(v / 60)) + 0.14 * q;
    const sy = 1 - 0.14 * q;
    const w = solveWrist(T, TABLE_ROT, A, sSize, palm, sx, sy);
    const onTable = P(w.x, w.y, TABLE_ROT, sx, sy);
    if (el < 620) return onTable;
    return mix(P(tw.x, tw.y, TABLE_ROT), S, easeInOut(clamp01((el - 620) / 430)));
  }
  const tgt = swingTarget(ctx);
  const wb = solveWrist(tgt.point, tgt.rot, A, sSize, palm);
  const Wb = P(wb.x, wb.y, tgt.rot);
  if (el < B.impact) {
    const k = easeIn(clamp01((el - B.swing) / (B.impact - B.swing)));
    const sx = 1 + 0.1 * k; // stretch along the swing (TableWorld stretches on the drop)
    // aim with the stretch included, so the palm lands exactly on the target as k -> 1
    const end = solveWrist(tgt.point, tgt.rot, A, sSize, palm, sx, 1);
    const p = mix(A0, P(end.x, end.y, tgt.rot), k);
    p.y += Math.sin(Math.PI * k) * (ctx.close ? 0.1 : above ? 0.2 : 0.25); // arc over (flatter when framed close)
    p.sx = sx;
    return p;
  }
  const u = el - B.impact;
  const lift = P(L.lift.x, L.lift.y, L.lift.rot);
  if (o === "Hit") {
    const glued = (t) => {
      const g = guardResolve(ctx, B.impact + t);
      const pt = anchorAt(g, ctx.A.guard, guardSize(ctx), hitUV(ctx));
      const q = spring(clamp01(t / 200), rm);
      const sx = 1 - 0.1 * q;
      const sy = 1 + 0.06 * q;
      const rot = tgt.rot - 0.05 * easeOut(clamp01(t / 80));
      const w = solveWrist(pt, rot, A, sSize, palm, sx, sy);
      return P(w.x, w.y, rot, sx, sy);
    };
    // contact (squash) with a short follow-through push along the swing, then it rebounds UP first and only
    // then back to the left, so it never sweeps across the guard's fingers
    const ft = above ? { x: 0.06, y: -0.16, rot: -0.1 } : { x: 0.16, y: -0.1, rot: -0.14 };
    const FT = 45; // contact + follow-through (ms)
    if (u < FT) {
      const g = glued(u);
      const k = easeOut(u / FT);
      return { ...g, x: g.x + ft.x * k, y: g.y + ft.y * k, rot: g.rot + ft.rot * k };
    }
    const g = glued(FT);
    const F = P(g.x + ft.x, g.y + ft.y, g.rot + ft.rot, g.sx, g.sy);
    // the rebound: fingers peel up off the guard first, the hand springs up and to the left, then curves
    // back over to the lift pose. One decelerating path: no park, no second lurch.
    return rebound(F, lift, u - FT, { c1: above ? [-0.3, 1.35] : [-0.4, 1.45], c2: [0.7, 0.35], ms: 580, peel: 200, ramp: 60, pow: 3 }, rm);
  }
  if (o === "Glancing") {
    // only brushes: a small squash on the guard's top edge, then it deflects up and back, fingers tipping
    // up, and carries straight on to the lift (it never rests on the guard)
    const q = spring(clamp01(u / 160), rm);
    const F = P(Wb.x, Wb.y, Wb.rot, 1 - 0.05 * q, 1 + 0.03 * q);
    return rebound(F, lift, u, { c1: [-0.35, 1.25], c2: [0.6, 0.45], ms: 520, peel: 180, ramp: 20 }, rm);
  }
  // Side whiff: carried on by its own momentum, forward over the ducked guard, over-rotating, and pulled
  // straight back (blended in before it stops) to well left of the guard, before the guard wobbles back.
  const z = ctx.close ? L.closeShift.side.x : 0;
  const over = P(Wb.x + L.over.x - z * 0.8, Wb.y + L.over.y, Wb.rot + L.over.rot, 1.04, 0.97);
  const back = P(L.retreat.x, L.retreat.y, L.retreat.rot); // not pulled in when close: it must clear the guard
  return flow(Wb, over, back, u, 150, 40, 540, 140, 0.35);
}

// ------------------------------------------------------------------ public

/**
 * Pose of `role` ("guard" | "slapper") at absolute time `now` for the duel context `ctx`:
 * { phase, at, slapFrom, outcome, intensity, winner, liveAt, liveEl, press:{slapper, defender}, A:{guard, slap}, close, rm, tableY }
 */
export function poseFor(role, ctx, now) {
  const el = now - ctx.at;
  const rm = ctx.rm;
  switch (ctx.phase) {
    case "intro":
      return role === "guard" ? guardIntro(ctx, el) : slapperIntro(ctx, el);
    case "live":
      return role === "guard" ? guardLive(ctx, el) : slapperLive(ctx, el);
    case "resolve": {
      const p = role === "guard" ? guardResolve(ctx, el) : slapperResolve(ctx, el);
      if (el < B.settle) return p;
      // settle: both ease back to their setup idle
      const k = easeOut(clamp01((el - B.settle) / (rm ? 300 : SETTLE_MS)));
      return mix(p, idle(role, now, rm), k);
    }
    case "result": {
      const p = idle(role, now, rm);
      const won = ctx.winner === (role === "guard" ? "defender" : "slapper");
      const k = easeOut(clamp01(el / 300));
      if (won && !rm) p.y += Math.abs(Math.sin((now / 1000) * 5)) * 0.18 * k;
      if (!won && ctx.winner) p.dim = lerp(1, 0.72, k);
      return p;
    }
    default:
      return idle(role, now, rm);
  }
}

/**
 * Representative poses of `role` ("guard" | "slapper") while it is held in the duel (Ready, Set and the
 * whole live window, shiver and press pops included), for name-tag bounds.
 */
export function heldPoses(role, ctx) {
  const amp = 0.05 + 0.03;
  const out = [];
  if (role === "guard") {
    const h = guardHeld();
    for (const d of [-amp, 0, amp]) out.push(P(h.x, h.y, h.rot + d, 1, 1.02));
    const r = L.ready.guard;
    out.push(P(r.x, r.y, r.rot));
  } else {
    for (const el of [0, TIMING.windowMs]) {
      const w = windPose(ctx, el);
      for (const d of [-amp, 0, amp]) out.push(P(w.x, w.y, w.rot + d, 1.08, 1.08));
    }
    const r = readySlapper(ctx);
    out.push(P(r.x, r.y, r.rot));
  }
  return out;
}

/** Ghost-trail visibility (0..1) for the slapper at `el` ms into resolve. */
export function ghostEnvelope(ctx, el) {
  if (ctx.phase !== "resolve" || ctx.rm || ctx.outcome === "NoSlap") return 0;
  const on = clamp01((el - B.swing - 4) / 30);
  // a landed palm stops dead: the trail is gone 40 ms after contact
  if (ctx.outcome === "Hit" || ctx.outcome === "Glancing") return on * (1 - clamp01((el - B.impact) / 40));
  // an above whiff: the trail is gone by the time the palm smacks the table (it never smears over the guard)
  if (ctx.slapFrom === "above") return on * (1 - clamp01((el - B.impact) / (B.tableHit - B.impact)));
  // a side whiff trails on through the miss
  return on * (1 - clamp01((el - B.impact - 170) / 90));
}

/** Who won the timing for the glow: "slapper" | "defender" | null. */
export function winnerOf(outcome) {
  if (outcome === "Hit" || outcome === "Glancing") return "slapper";
  if (outcome === "Dodged" || outcome === "NoSlap") return "defender";
  return null;
}
