import * as THREE from "three";
import { tableKit, type TableKit } from "./themes";

/** Procedural canvas textures for the 3D scenes (no image downloads for wood, glows or tokens). */

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  return [c, c.getContext("2d")!];
}

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function tex(c: HTMLCanvasElement, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

export function fontFamily(varName: string, fallback: string) {
  if (typeof document === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  return v || fallback;
}

export async function fontsReady() {
  if (typeof document === "undefined" || !document.fonts) return;
  const heading = fontFamily("--font-lilita", "sans-serif");
  try {
    await Promise.race([document.fonts.load(`64px ${heading}`), new Promise((r) => setTimeout(r, 1500))]);
  } catch {
    /* draw with fallback */
  }
}

/**
 * Round table top for a room (its kit, see themes.ts): wood with growth rings and grain (or stage velvet), the carved triangle band,
 * groove, an adire medallion, and the marks of past games (bottle rings, chalk circles, gold leaf).
 */
export function tableTopTexture(size = 1024, kit: TableKit = tableKit(null, null)) {
  const [c, g] = canvas(size);
  const r = size / 2;
  const rnd = seeded(7);
  const W = kit.wood;
  const base = g.createRadialGradient(r, r, 0, r, r, r);
  base.addColorStop(0, W.centre);
  base.addColorStop(0.55, W.mid);
  base.addColorStop(1, W.edge);
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);

  // growth rings with wobble (velvet has none)
  for (let rr = 6; kit.top !== "velvet" && rr < r; rr += 5 + rnd() * 9) {
    g.beginPath();
    const wob = 1.5 + rnd() * 3;
    const ph = rnd() * Math.PI * 2;
    for (let a = 0; a <= Math.PI * 2 + 0.01; a += 0.05) {
      const rad = rr + Math.sin(a * 3 + ph) * wob + Math.sin(a * 7 + ph * 2) * wob * 0.4;
      const x = r + Math.cos(a) * rad;
      const y = r + Math.sin(a) * rad;
      if (a === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = rnd() > 0.5 ? `rgba(${W.ink},${0.08 + rnd() * 0.12})` : `rgba(${W.light},${0.04 + rnd() * 0.06})`;
    g.lineWidth = 1 + rnd() * 2.5;
    g.stroke();
  }
  // fine grain specks
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(${W.ink},${rnd() * 0.12})`;
    g.fillRect(rnd() * size, rnd() * size, 1 + rnd() * 2, 1);
  }
  drawScuffs(g, r, kit, rnd);

  // carved triangle band near the rim
  const outer = r * 0.965;
  const inner = r * 0.865;
  g.save();
  g.translate(r, r);
  g.beginPath();
  g.arc(0, 0, outer, 0, Math.PI * 2);
  g.arc(0, 0, inner, 0, Math.PI * 2, true);
  g.fillStyle = `rgba(${W.ink},0.38)`;
  g.fill("evenodd");
  const n = 48;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    const am = (a0 + a1) / 2;
    const up = i % 2 === 0;
    g.beginPath();
    g.moveTo(Math.cos(a0) * (up ? inner : outer), Math.sin(a0) * (up ? inner : outer));
    g.lineTo(Math.cos(am) * (up ? outer : inner), Math.sin(am) * (up ? outer : inner));
    g.lineTo(Math.cos(a1) * (up ? inner : outer), Math.sin(a1) * (up ? inner : outer));
    g.closePath();
    g.fillStyle = up ? `rgba(${W.light},0.45)` : `rgba(${W.ink},0.35)`;
    g.fill();
    g.strokeStyle = `rgba(${W.ink},0.5)`;
    g.lineWidth = 2;
    g.stroke();
  }
  // groove rings
  const ring = (rad: number, w: number, col: string) => {
    g.beginPath();
    g.arc(0, 0, rad, 0, Math.PI * 2);
    g.strokeStyle = col;
    g.lineWidth = w;
    g.stroke();
  };
  ring(outer + 3, 4, "rgba(255,215,160,0.25)");
  ring(inner - 3, 4, "rgba(30,12,2,0.55)");
  ring(r * 0.49, 6, "rgba(30,12,2,0.5)");
  ring(r * 0.49 + 4, 2, "rgba(255,215,160,0.2)");

  // center medallion: adire sunburst
  const m = r * 0.3;
  const mg = g.createRadialGradient(0, 0, 0, 0, 0, m);
  mg.addColorStop(0, W.edge);
  mg.addColorStop(1, `rgb(${W.ink})`);
  g.beginPath();
  g.arc(0, 0, m, 0, Math.PI * 2);
  g.fillStyle = mg;
  g.fill();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    g.save();
    g.rotate(a);
    g.beginPath();
    g.moveTo(m * 0.55, -m * 0.08);
    g.lineTo(m * 0.95, 0);
    g.lineTo(m * 0.55, m * 0.08);
    g.closePath();
    g.fillStyle = i % 2 ? hexA(kit.brand.accent, 0.38) : `rgba(${W.light},0.18)`;
    g.fill();
    g.restore();
  }
  ring(m, 5, hexA(kit.brand.accent, 0.6));
  ring(m * 0.5, 3, hexA(kit.brand.accent, 0.42));
  g.restore();

  // varnish highlight
  const hl = g.createRadialGradient(r * 0.7, r * 0.55, 0, r * 0.7, r * 0.55, r * 0.9);
  hl.addColorStop(0, "rgba(255,240,210,0.16)");
  hl.addColorStop(1, "rgba(255,240,210,0)");
  g.fillStyle = hl;
  g.fillRect(0, 0, size, size);
  return tex(c);
}

function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** How a table top is marked: gold leaf on velvet, chalk in the yard, cut and stained wood everywhere else. */
const marking = (kit: TableKit) => (kit.top === "velvet" ? "gold-leaf" : kit.top === "chalk" ? "chalk" : "carved");

/** Marks from past games, kept in the clear ring between the medallion and the tokens. */
function drawScuffs(g: CanvasRenderingContext2D, r: number, kit: TableKit, rnd: () => number) {
  const spot = () => {
    const a = rnd() * Math.PI * 2;
    const d = r * (0.36 + rnd() * 0.1);
    return [r + Math.cos(a) * d, r + Math.sin(a) * d] as const;
  };
  if (marking(kit) === "carved") {
    for (let i = 0; i < 4; i++) {
      const [x, y] = spot();
      g.beginPath();
      g.arc(x, y, r * (0.055 + rnd() * 0.02), rnd(), rnd() + Math.PI * (1.4 + rnd() * 0.5));
      g.strokeStyle = `rgba(${kit.wood.ink},0.32)`;
      g.lineWidth = 4 + rnd() * 3;
      g.stroke();
    }
  } else if (marking(kit) === "chalk") {
    // the painted target rings of the yard table, then tally marks
    for (const [rad, col] of [
      [0.47, "rgba(229,72,52,0.55)"],
      [0.42, "rgba(255,255,255,0.6)"],
      [0.37, "rgba(229,72,52,0.55)"],
    ] as const) {
      g.beginPath();
      g.arc(r, r, r * rad, 0, Math.PI * 2);
      g.strokeStyle = col;
      g.lineWidth = r * 0.04;
      g.stroke();
    }
    g.strokeStyle = "rgba(255,255,255,0.5)";
    g.lineWidth = 4;
    g.lineCap = "round";
    for (let i = 0; i < 3; i++) {
      const [x, y] = spot();
      for (let k = 0; k < 4; k++) {
        g.beginPath();
        g.moveTo(x + k * 12, y - 18);
        g.lineTo(x + k * 12 + 2, y + 18);
        g.stroke();
      }
      g.beginPath();
      g.moveTo(x - 8, y + 12);
      g.lineTo(x + 46, y - 12);
      g.stroke();
    }
  } else {
    for (let i = 0; i < 140; i++) {
      const [x, y] = spot();
      g.fillStyle = `rgba(255,${200 + Math.floor(rnd() * 40)},${110 + Math.floor(rnd() * 60)},${0.35 + rnd() * 0.4})`;
      g.beginPath();
      g.arc(x + (rnd() - 0.5) * 60, y + (rnd() - 0.5) * 60, 1 + rnd() * 3.5, 0, Math.PI * 2);
      g.fill();
    }
  }
}

/**
 * The table's edge band, wrapped round its side: a carved geometric frieze (the court and hill tables), a bright Ankara zigzag (the
 * carnival platform and the owambe stage), or plain wood with grain.
 */
export function bandTexture(kit: TableKit = tableKit(null, null)) {
  const [c, g] = canvas(512);
  const cols = kit.band.colors;
  g.fillStyle = cols[0];
  g.fillRect(0, 0, 512, 512);
  if (kit.band.style === "zigzag") {
    const n = 8;
    const w = 512 / n;
    cols.forEach((col, k) => {
      const y0 = (k / cols.length) * 512;
      const h = 512 / cols.length;
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(0, y0 + h);
      for (let i = 0; i <= n; i++) g.lineTo(i * w, y0 + (i % 2 ? 0 : h));
      g.lineTo(512, y0 + h);
      g.closePath();
      g.fill();
    });
  } else if (kit.band.style === "carved") {
    // triangles cut into the band, light on the upper faces
    const n = 12;
    const w = 512 / n;
    for (let i = 0; i < n; i++) {
      g.fillStyle = cols[1] ?? "#c08a4a";
      g.beginPath();
      g.moveTo(i * w, 400);
      g.lineTo(i * w + w / 2, 112);
      g.lineTo(i * w + w, 400);
      g.closePath();
      g.fill();
      g.fillStyle = "rgba(0,0,0,0.35)";
      g.beginPath();
      g.moveTo(i * w + w / 2, 112);
      g.lineTo(i * w + w, 400);
      g.lineTo(i * w + w / 2, 400);
      g.closePath();
      g.fill();
    }
    g.fillStyle = "rgba(0,0,0,0.4)";
    g.fillRect(0, 60, 512, 18);
    g.fillRect(0, 434, 512, 18);
  } else {
    const rnd = seeded(5);
    for (let y = 0; y < 512; y += 2 + rnd() * 5) {
      g.fillStyle = `rgba(${rnd() > 0.5 ? "0,0,0" : "255,220,170"},${0.06 + rnd() * 0.1})`;
      g.fillRect(0, y, 512, 1 + rnd() * 2);
    }
  }
  const t = tex(c);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

/** A round woven rug in the room's colours: rings of stripes and diamond motifs, a fringe of darker weave at the edge. */
export function rugTexture(colors: string[], size = 1024) {
  const [c, g] = canvas(size);
  const r = size / 2;
  const rnd = seeded(13);
  g.fillStyle = colors[0];
  g.fillRect(0, 0, size, size);
  g.translate(r, r);
  for (let k = 0; k < 9; k++) {
    const rad = r * (0.98 - k * 0.1);
    g.beginPath();
    g.arc(0, 0, rad, 0, Math.PI * 2);
    g.lineWidth = r * 0.045;
    g.strokeStyle = colors[1 + (k % (colors.length - 1))];
    g.stroke();
    // diamonds round every other ring
    if (k % 2 === 1) {
      const n = Math.max(8, Math.round(rad / 22));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        g.save();
        g.rotate(a);
        g.translate(rad - r * 0.05, 0);
        g.fillStyle = colors[(k + i) % colors.length];
        g.beginPath();
        g.moveTo(0, -r * 0.02);
        g.lineTo(r * 0.02, 0);
        g.lineTo(0, r * 0.02);
        g.lineTo(-r * 0.02, 0);
        g.closePath();
        g.fill();
        g.restore();
      }
    }
  }
  // woven texture
  g.setTransform(1, 0, 0, 1, 0, 0);
  for (let i = 0; i < 12000; i++) {
    g.fillStyle = `rgba(${rnd() > 0.5 ? "0,0,0" : "255,255,255"},${rnd() * 0.07})`;
    g.fillRect(rnd() * size, rnd() * size, 3, 1);
  }
  return tex(c);
}

export function woodSideTexture() {
  const [c, g] = canvas(512);
  const rnd = seeded(3);
  g.fillStyle = "#5a3216";
  g.fillRect(0, 0, 512, 512);
  for (let x = 0; x < 512; x += 2 + rnd() * 6) {
    g.fillStyle = `rgba(${rnd() > 0.5 ? "30,12,2" : "160,100,50"},${0.08 + rnd() * 0.14})`;
    g.fillRect(x, 0, 1 + rnd() * 3, 512);
  }
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 1);
  return t;
}

export function glowTexture(inner = "rgba(255,255,255,1)", outer = "rgba(255,255,255,0)") {
  const [c, g] = canvas(128);
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, inner);
  gr.addColorStop(0.35, inner.replace(/[\d.]+\)$/, "0.45)"));
  gr.addColorStop(1, outer);
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  return tex(c, false);
}

/** The board's halo: dark under the table, still strong just past the rim, gone by the edge of the disc. */
export function tableShadowTexture() {
  const [c, g] = canvas(256);
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, "rgba(0,0,0,0.85)");
  gr.addColorStop(0.68, "rgba(0,0,0,0.75)");
  gr.addColorStop(0.8, "rgba(0,0,0,0.35)");
  gr.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 256, 256);
  return tex(c, false);
}

export function shadowTexture() {
  const [c, g] = canvas(128);
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, "rgba(0,0,0,0.65)");
  gr.addColorStop(0.6, "rgba(0,0,0,0.25)");
  gr.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  return tex(c, false);
}

export type TokenState = "free" | "selected" | "taken" | "disabled" | "auction" | "hover";

const tokenCache = new Map<string, THREE.Texture>();

/** Number token face. Engraved digits for wood, glowing digits for the selected state. */
export function tokenTexture(n: number, state: TokenState) {
  const key = `${n}:${state}`;
  const hit = tokenCache.get(key);
  if (hit) return hit;
  const S = 256;
  const [c, g] = canvas(S);
  const h = S / 2;
  const palette: Record<TokenState, [string, string, string, string]> = {
    free: ["#e0a868", "#a8692f", "#5a3014", "#4d2c12"],
    hover: ["#f0bd80", "#bb7a3a", "#6a3a18", "#3e200c"],
    selected: ["#6bf5bb", "#0e9f6e", "#f6c744", "#ffffff"],
    taken: ["#3a3a48", "#1e1e28", "#55556a", "#8a8aa0"],
    disabled: ["#2e2e3a", "#16161e", "#3a3a4a", "#5d5d70"],
    auction: ["#e0a868", "#a8692f", "#f6c744", "#4d2c12"],
  };
  const [c0, c1, ring, digit] = palette[state];
  const gr = g.createRadialGradient(h * 0.8, h * 0.7, 0, h, h, h);
  gr.addColorStop(0, c0);
  gr.addColorStop(1, c1);
  g.fillStyle = gr;
  g.beginPath();
  g.arc(h, h, h, 0, Math.PI * 2);
  g.fill();
  // wood grain on wooden states
  if (state === "free" || state === "hover" || state === "auction") {
    const rnd = seeded(n * 13);
    for (let i = 0; i < 26; i++) {
      g.beginPath();
      const y = rnd() * S;
      g.moveTo(0, y);
      g.bezierCurveTo(S * 0.3, y + (rnd() - 0.5) * 30, S * 0.7, y + (rnd() - 0.5) * 30, S, y + (rnd() - 0.5) * 20);
      g.strokeStyle = `rgba(80,40,10,${0.06 + rnd() * 0.1})`;
      g.lineWidth = 1 + rnd() * 2;
      g.stroke();
    }
  }
  // bevel rings
  g.lineWidth = state === "auction" || state === "selected" ? 16 : 10;
  g.strokeStyle = ring;
  g.beginPath();
  g.arc(h, h, h - g.lineWidth / 2, 0, Math.PI * 2);
  g.stroke();
  g.lineWidth = 3;
  g.strokeStyle = "rgba(255,255,255,0.25)";
  g.beginPath();
  g.arc(h, h, h - 22, Math.PI * 1.05, Math.PI * 1.75);
  g.stroke();

  const family = fontFamily("--font-lilita", "sans-serif");
  const label = String(n);
  const fs = n === 10 ? 118 : 140;
  g.font = `${fs}px ${family}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const ty = state === "disabled" ? h + 22 : h + 8;
  if (state === "selected") {
    g.shadowColor = "rgba(0,60,30,0.8)";
    g.shadowBlur = 12;
    g.fillStyle = digit;
    g.fillText(label, h, ty);
    g.shadowBlur = 0;
  } else {
    // engraved: light lower edge, dark fill
    g.fillStyle = "rgba(255,230,190,0.35)";
    g.fillText(label, h + 2, ty + 3);
    g.fillStyle = digit;
    g.fillText(label, h, ty);
  }
  if (state === "disabled") {
    // padlock
    g.fillStyle = "#6e6e85";
    g.fillRect(h - 18, 46, 36, 28);
    g.lineWidth = 7;
    g.strokeStyle = "#6e6e85";
    g.beginPath();
    g.arc(h, 46, 12, Math.PI, 0);
    g.stroke();
  }
  if (state === "auction") {
    g.fillStyle = "#f6c744";
    g.beginPath();
    g.arc(h + 66, 62, 20, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#8a5a06";
    g.font = `26px ${family}`;
    g.fillText("₦", h + 66, 64);
  }
  const t = tex(c);
  tokenCache.set(key, t);
  return t;
}

export function coinFaceTexture() {
  const [c, g] = canvas(256);
  const gr = g.createRadialGradient(100, 90, 10, 128, 128, 128);
  gr.addColorStop(0, "#fff3b0");
  gr.addColorStop(0.45, "#f6c744");
  gr.addColorStop(1, "#b07f12");
  g.fillStyle = gr;
  g.beginPath();
  g.arc(128, 128, 128, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 14;
  g.strokeStyle = "#d99a1b";
  g.beginPath();
  g.arc(128, 128, 112, 0, Math.PI * 2);
  g.stroke();
  g.font = `150px ${fontFamily("--font-lilita", "sans-serif")}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = "#9a6a0c";
  g.fillText("₦", 128, 138);
  g.fillStyle = "rgba(255,240,180,0.6)";
  g.fillText("₦", 125, 134);
  return tex(c);
}

const loader = typeof window !== "undefined" ? new THREE.TextureLoader() : null;
const imageCache = new Map<string, Promise<THREE.Texture>>();

export function loadTexture(url: string): Promise<THREE.Texture> {
  let p = imageCache.get(url);
  if (!p) {
    p = new Promise((resolve, reject) =>
      loader!.load(
        url,
        (t) => {
          t.colorSpace = THREE.SRGBColorSpace;
          t.anisotropy = 4;
          resolve(t);
        },
        undefined,
        (err) => {
          // Don't remember a failure: a dropped connection must not break the 3D table for the rest of the visit.
          imageCache.delete(url);
          reject(err);
        },
      ),
    );
    imageCache.set(url, p);
  }
  return p;
}

/** The six hand images, retried on a patchy connection; a hand that still won't load is drawn blank rather than losing the 3D table. */
/** A hand skin's own renders (fingers 0..5 with its cuff and bracelets), or null when that skin has no armory art. */
export async function loadArmoryHands(key: string): Promise<THREE.Texture[] | null> {
  try {
    return await Promise.all([0, 1, 2, 3, 4, 5].map((n) => loadTexture(`/assets/armory/${key}/fingers-${n}.webp`)));
  } catch {
    return null;
  }
}

export async function loadHands(): Promise<THREE.Texture[]> {
  const load = async (url: string) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await loadTexture(url);
      } catch {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
    }
    return new THREE.Texture();
  };
  return Promise.all([0, 1, 2, 3, 4, 5].map((n) => load(`/assets/hands/hand-${n}.webp`)));
}

let webglSupport: boolean | null = null;

/**
 * Whether WebGL works here. Checked once per page and the probe context is released at once: browsers allow only a few live WebGL
 * contexts (iPhone Safari especially), and leaked probes used to crowd out the real 3D table so it fell back to 2D.
 */
export function canUseWebGL(): boolean {
  if (typeof document === "undefined") return false;
  if (webglSupport !== null) return webglSupport;
  try {
    const c = document.createElement("canvas");
    const gl = (c.getContext("webgl2") || c.getContext("webgl")) as WebGLRenderingContext | null;
    webglSupport = !!gl;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webglSupport = false;
  }
  return webglSupport;
}
