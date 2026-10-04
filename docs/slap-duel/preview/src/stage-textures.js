// Procedural canvas textures for the duel stage. A plain-JS port of frontend/src/three/textures.ts
// (table top, wood side, glow, blob shadow), plus a cached sprite loader for the duel hands.
import * as THREE from "three";

function canvas(size) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  return [c, c.getContext("2d")];
}

// Same LCG as the app, so the table grain is identical.
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function tex(c, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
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
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(40,18,4,${rnd() * 0.12})`;
    g.fillRect(rnd() * size, rnd() * size, 1 + rnd() * 2, 1);
  }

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
  const ring = (rad, w, col) => {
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

const halos = new WeakMap();

/**
 * A glow that hugs a hand sprite: its silhouette, dilated and blurred, in white (tinted by the material).
 * TableWorld's round glow works because its seat sprites have air around the hand; the duel sprites are
 * cropped tight, so a round glow only showed as a faint haze past the fingers. Returns the texture and its
 * padding as fractions of the sprite's width and height (the glow sprite is that much larger).
 */
export function haloTexture(img) {
  let e = halos.get(img);
  if (e) return e;
  const w = 256;
  const h = Math.max(8, Math.round((w * img.height) / img.width));
  const p = Math.round(h * 0.2);
  const c = document.createElement("canvas");
  c.width = w + 2 * p;
  c.height = h + 2 * p;
  const g = c.getContext("2d");
  // Only the shadows land on the canvas (the copies are drawn off to the left): a ring of copies dilates
  // the silhouette, the shadow blur softens it. The shadow takes the image's alpha, in white.
  const off = c.width + 64;
  g.shadowColor = "#ffffff";
  g.shadowBlur = p * 0.5;
  g.shadowOffsetX = off;
  const r = p * 0.25;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    g.drawImage(img, p + Math.cos(a) * r - off, p + Math.sin(a) * r, w, h);
  }
  e = { tex: tex(c, false), pad: [p / w, p / h] };
  halos.set(img, e);
  return e;
}

const loader = new THREE.TextureLoader();
const cache = new Map(); // url -> { promise, tex }

/** Load (once) a sprite texture. Returns a promise; `peekTexture(url)` gives it synchronously once loaded. */
export function loadTexture(url) {
  let e = cache.get(url);
  if (!e) {
    e = { tex: null, promise: null };
    e.promise = new Promise((resolve, reject) =>
      loader.load(
        url,
        (t) => {
          t.colorSpace = THREE.SRGBColorSpace;
          t.anisotropy = 4;
          e.tex = t;
          resolve(t);
        },
        undefined,
        reject,
      ),
    );
    cache.set(url, e);
  }
  return e.promise;
}

export function peekTexture(url) {
  return cache.get(url)?.tex || null;
}
