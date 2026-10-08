import * as THREE from "three";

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

/** Round table top: concentric growth rings, grain, carved triangle band, groove and an adire medallion. */
export function tableTopTexture(size = 1024) {
  const [c, g] = canvas(size);
  const r = size / 2;
  const rnd = seeded(7);
  const base = g.createRadialGradient(r, r, 0, r, r, r);
  base.addColorStop(0, "#b8773a");
  base.addColorStop(0.55, "#9a5c2a");
  base.addColorStop(1, "#6e3c18");
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);

  // growth rings with wobble
  for (let rr = 6; rr < r; rr += 5 + rnd() * 9) {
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
    g.strokeStyle = rnd() > 0.5 ? `rgba(60,28,8,${0.08 + rnd() * 0.12})` : `rgba(255,210,150,${0.04 + rnd() * 0.06})`;
    g.lineWidth = 1 + rnd() * 2.5;
    g.stroke();
  }
  // fine grain specks
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(40,18,4,${rnd() * 0.12})`;
    g.fillRect(rnd() * size, rnd() * size, 1 + rnd() * 2, 1);
  }

  // carved triangle band near the rim
  const outer = r * 0.965;
  const inner = r * 0.865;
  g.save();
  g.translate(r, r);
  g.beginPath();
  g.arc(0, 0, outer, 0, Math.PI * 2);
  g.arc(0, 0, inner, 0, Math.PI * 2, true);
  g.fillStyle = "rgba(55,26,8,0.38)";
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
    g.fillStyle = up ? "rgba(200,140,80,0.45)" : "rgba(40,18,4,0.35)";
    g.fill();
    g.strokeStyle = "rgba(30,12,2,0.5)";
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
  mg.addColorStop(0, "#5a3014");
  mg.addColorStop(1, "#3e200c");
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
    g.fillStyle = i % 2 ? "rgba(217,164,65,0.35)" : "rgba(255,220,170,0.18)";
    g.fill();
    g.restore();
  }
  ring(m, 5, "rgba(217,164,65,0.55)");
  ring(m * 0.5, 3, "rgba(217,164,65,0.4)");
  g.restore();

  // varnish highlight
  const hl = g.createRadialGradient(r * 0.7, r * 0.55, 0, r * 0.7, r * 0.55, r * 0.9);
  hl.addColorStop(0, "rgba(255,240,210,0.16)");
  hl.addColorStop(1, "rgba(255,240,210,0)");
  g.fillStyle = hl;
  g.fillRect(0, 0, size, size);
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
