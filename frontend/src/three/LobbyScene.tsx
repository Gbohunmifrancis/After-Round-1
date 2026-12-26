"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { standsStill } from "@/lib/idle";
import { sfx } from "@/lib/sound";
import { canUseWebGL, coinFaceTexture, fontsReady, glowTexture, loadHands, tableTopTexture, tokenTexture } from "./textures";

interface FloatingHand {
  sprite: THREE.Sprite;
  glow: THREE.Sprite;
  base: THREE.Vector3;
  phase: number;
  spin: number;
  fingers: number;
  scale: number;
}

interface Coin {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  burst: boolean;
}

/** Ambient 3D backdrop for login and home: floating clay hands, gold coins, a turning game board, fireflies. */
class LobbyWorld {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  private clock = new THREE.Clock();
  private raf = 0;
  private disposed = false;
  private visible = true;
  private hands: FloatingHand[] = [];
  private coins: Coin[] = [];
  private board = new THREE.Group();
  private sparks!: { points: THREE.Points; pos: Float32Array; vel: Float32Array; life: Float32Array; next: number };
  private fireflies!: { points: THREE.Points; base: Float32Array };
  private pointer = new THREE.Vector2();
  private parallax = new THREE.Vector2();
  private raycaster = new THREE.Raycaster();
  private cleanup: (() => void)[] = [];
  private glowTex = glowTexture();
  private coinGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.08, 40);
  private coinMats: THREE.Material[] = [];

  constructor(private container: HTMLElement, private canvas: HTMLCanvasElement, private opts: { reduced: boolean; board: boolean; handCount: number }) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.setClearColor(0x000000, 0);
    this.camera.position.set(0, 0, 10);
  }

  async init() {
    await fontsReady();
    const handTex = await loadHands();
    if (this.disposed) return;
    this.scene.add(new THREE.HemisphereLight(0xb8c6ff, 0x2a1808, 1.1));
    const key = new THREE.DirectionalLight(0xffe2b0, 2.4);
    key.position.set(3, 6, 8);
    this.scene.add(key);
    const green = new THREE.PointLight(0x2ed38f, 30, 20, 1.5);
    green.position.set(-5, -2, 3);
    this.scene.add(green);
    const coral = new THREE.PointLight(0xf05d4e, 22, 20, 1.5);
    coral.position.set(5, 3, 2);
    this.scene.add(coral);

    // Floating hands
    const spots = [
      [-2.6, 3.1, -1.5],
      [2.7, 2.2, -0.5],
      [-2.9, -0.6, 0.2],
      [2.5, -2.4, -1.2],
      [-1.4, -3.6, -2.2],
      [0.6, 4.4, -3.2],
    ];
    const glowCols = [0x2ed38f, 0xf6c744, 0xf05d4e, 0x38bdf8, 0xf6c744, 0x2ed38f];
    for (let i = 0; i < Math.min(6, this.opts.handCount); i++) {
      const fingers = [5, 2, 0, 3, 1, 4][i];
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: handTex[fingers], transparent: true, depthWrite: false }));
      const scale = 2.6 - Math.abs(spots[i][2]) * 0.25;
      sprite.scale.set(scale, scale, 1);
      sprite.userData.index = i;
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: glowCols[i], transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }));
      glow.scale.set(scale * 1.3, scale * 1.3, 1);
      const base = new THREE.Vector3(...(spots[i] as [number, number, number]));
      sprite.position.copy(base);
      glow.position.copy(base).add(new THREE.Vector3(0, 0, -0.05));
      this.scene.add(glow, sprite);
      this.hands.push({ sprite, glow, base, phase: i * 1.7, spin: 0, fingers, scale });
    }

    // Coins
    const face = new THREE.MeshStandardMaterial({ map: coinFaceTexture(), metalness: 0.55, roughness: 0.32, emissive: 0x3a2400, emissiveIntensity: 0.6 });
    const edge = new THREE.MeshStandardMaterial({ color: 0xd99a1b, metalness: 0.7, roughness: 0.3, emissive: 0x3a2400 });
    this.coinMats = [edge, face, face];
    for (let i = 0; i < 9; i++) this.coins.push(this.makeCoin(false));

    // Board with number tokens
    if (this.opts.board) {
      const top = new THREE.MeshStandardMaterial({ map: tableTopTexture(512), roughness: 0.55 });
      const side = new THREE.MeshStandardMaterial({ color: 0x5a3216, roughness: 0.7 });
      const slab = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 2.75, 0.3, 64), [side, top, side]);
      this.board.add(slab);
      const geo = new THREE.CylinderGeometry(0.34, 0.36, 0.14, 32);
      for (let i = 0; i < 10; i++) {
        const tex = tokenTexture(i + 1, i === 5 ? "selected" : "free");
        tex.center.set(0.5, 0.5);
        tex.rotation = Math.PI / 2;
        const tok = new THREE.Mesh(geo, [new THREE.MeshStandardMaterial({ color: i === 5 ? 0x0e9f6e : 0x8a5529 }), new THREE.MeshStandardMaterial({ map: tex, emissive: i === 5 ? 0x0e9f6e : 0, emissiveIntensity: 0.4 }), side]);
        const a = (i / 10) * Math.PI * 2;
        tok.position.set(Math.sin(a) * 1.9, 0.2 + (i === 5 ? 0.12 : 0), -Math.cos(a) * 1.9);
        this.board.add(tok);
      }
      this.board.position.set(0, -4.6, -2.5);
      this.board.rotation.x = 0.75;
      this.scene.add(this.board);
    }

    // Sparks pool and fireflies
    const N = 200;
    const pos = new Float32Array(N * 3).fill(-99);
    const sgeo = new THREE.BufferGeometry();
    sgeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const sp = new THREE.Points(sgeo, new THREE.PointsMaterial({ size: 0.25, map: this.glowTex, color: 0xffd36b, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    sp.frustumCulled = false;
    this.scene.add(sp);
    this.sparks = { points: sp, pos, vel: new Float32Array(N * 3), life: new Float32Array(N), next: 0 };
    const F = 60;
    const fpos = new Float32Array(F * 3);
    const fcol = new Float32Array(F * 3);
    const base = new Float32Array(F * 4);
    const cols = [new THREE.Color(0x2ed38f), new THREE.Color(0xf6c744), new THREE.Color(0xffb27a), new THREE.Color(0x8fb4ff)];
    for (let i = 0; i < F; i++) {
      base.set([(Math.random() - 0.5) * 12, (Math.random() - 0.5) * 14, -4 + Math.random() * 5, Math.random() * 10], i * 4);
      const c = cols[i % cols.length];
      fcol.set([c.r * 0.8, c.g * 0.8, c.b * 0.8], i * 3);
    }
    const fgeo = new THREE.BufferGeometry();
    fgeo.setAttribute("position", new THREE.BufferAttribute(fpos, 3));
    fgeo.setAttribute("color", new THREE.BufferAttribute(fcol, 3));
    const fp = new THREE.Points(fgeo, new THREE.PointsMaterial({ size: 0.14, map: this.glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    fp.frustumCulled = false;
    this.scene.add(fp);
    this.fireflies = { points: fp, base };

    this.bind();
    this.resize();
    this.loop();
  }

  private makeCoin(burst: boolean): Coin {
    const mesh = new THREE.Mesh(this.coinGeo, this.coinMats);
    if (burst) {
      mesh.position.set(0, 0.5, 1);
    } else {
      mesh.position.set((Math.random() - 0.5) * 7, (Math.random() - 0.5) * 12, -3 + Math.random() * 3);
    }
    mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    const s = burst ? 0.8 + Math.random() * 0.5 : 0.6 + Math.random() * 0.6;
    mesh.scale.set(s, s, s);
    this.scene.add(mesh);
    const a = Math.random() * Math.PI * 2;
    const v = burst ? new THREE.Vector3(Math.cos(a) * (3 + Math.random() * 4), 4 + Math.random() * 5, Math.random() * 2) : new THREE.Vector3(0, -0.25 - Math.random() * 0.3, 0);
    return { mesh, vel: v, spin: new THREE.Vector3(Math.random() * 3, Math.random() * 3, Math.random()), burst };
  }

  celebrate() {
    sfx("coins");
    for (let i = 0; i < 18; i++) this.coins.push(this.makeCoin(true));
    this.spark(new THREE.Vector3(0, 0.5, 1), 60);
  }

  private spark(at: THREE.Vector3, count: number) {
    const s = this.sparks;
    for (let i = 0; i < count; i++) {
      const j = s.next;
      s.next = (s.next + 1) % s.life.length;
      s.pos.set([at.x, at.y, at.z], j * 3);
      const a = Math.random() * Math.PI * 2;
      const e = (Math.random() - 0.3) * Math.PI;
      const sp = 2 + Math.random() * 4;
      s.vel.set([Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp + 2, Math.sin(a) * Math.cos(e) * sp], j * 3);
      s.life[j] = 0.6 + Math.random() * 0.6;
    }
  }

  private bind() {
    const onMove = (e: PointerEvent) => {
      this.pointer.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
      if (e.pointerType !== "touch") this.parallax.copy(this.pointer);
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("button, a, input, label, select, textarea, [role=dialog]")) return;
      const r = this.canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.raycaster.setFromCamera(ndc, this.camera);
      const hits = this.raycaster.intersectObjects(this.hands.map((h) => h.sprite), false);
      if (hits.length) {
        const h = this.hands[hits[0].object.userData.index as number];
        h.spin = 1;
        sfx("select", h.fingers * 2);
        this.spark(h.sprite.position.clone(), 24);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerdown", onDown);
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(this.container);
    const onVis = () => (this.visible = document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVis);
    this.cleanup.push(() => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      document.removeEventListener("visibilitychange", onVis);
      ro.disconnect();
    });
  }

  private resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep ~7.5 world units of width visible on narrow phones
    const vf = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const hf = Math.atan(Math.tan(vf) * this.camera.aspect);
    this.camera.position.z = Math.max(10, 3.9 / Math.tan(hf));
    this.camera.updateProjectionMatrix();
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (!this.visible || standsStill()) return;
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = this.clock.elapsedTime;
    const still = this.opts.reduced;

    this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, this.parallax.x * 0.8, 0.05);
    this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, this.parallax.y * 0.5, 0.05);
    this.camera.lookAt(0, 0, 0);

    for (const h of this.hands) {
      const bob = still ? 0 : Math.sin(t * 1.1 + h.phase) * 0.25;
      h.sprite.position.set(h.base.x + (still ? 0 : Math.sin(t * 0.3 + h.phase) * 0.2), h.base.y + bob, h.base.z);
      h.glow.position.copy(h.sprite.position).z -= 0.05;
      const m = h.sprite.material as THREE.SpriteMaterial;
      h.spin = Math.max(0, h.spin - dt * 1.2);
      m.rotation = (still ? 0 : Math.sin(t * 0.6 + h.phase) * 0.18) + h.spin * h.spin * Math.PI * 4;
      const pop = 1 + h.spin * 0.25;
      h.sprite.scale.set(h.scale * pop, h.scale * pop, 1);
      (h.glow.material as THREE.SpriteMaterial).opacity = 0.3 + Math.sin(t * 2 + h.phase) * 0.08 + h.spin * 0.5;
    }

    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i];
      if (!still || c.burst) {
        c.mesh.rotation.x += c.spin.x * dt;
        c.mesh.rotation.y += c.spin.y * dt * 2;
        if (c.burst) c.vel.y -= 9 * dt;
        c.mesh.position.addScaledVector(c.vel, dt);
      }
      if (c.mesh.position.y < -8) {
        if (c.burst) {
          this.scene.remove(c.mesh);
          this.coins.splice(i, 1);
        } else {
          c.mesh.position.set((Math.random() - 0.5) * 7, 7.5, -3 + Math.random() * 3);
        }
      }
    }

    if (this.opts.board && !still) this.board.rotation.y += dt * 0.12;

    const s = this.sparks;
    let alive = false;
    for (let i = 0; i < s.life.length; i++) {
      if (s.life[i] <= 0) continue;
      alive = true;
      s.life[i] -= dt;
      s.vel[i * 3 + 1] -= 6 * dt;
      s.pos[i * 3] += s.vel[i * 3] * dt;
      s.pos[i * 3 + 1] += s.vel[i * 3 + 1] * dt;
      s.pos[i * 3 + 2] += s.vel[i * 3 + 2] * dt;
      if (s.life[i] <= 0) s.pos[i * 3 + 1] = -99;
    }
    if (alive) s.points.geometry.attributes.position.needsUpdate = true;

    const f = this.fireflies;
    const pos = f.points.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const ph = f.base[i * 4 + 3];
      pos.setXYZ(i, f.base[i * 4] + Math.sin(t * 0.3 + ph) * 0.8, f.base[i * 4 + 1] + Math.sin(t * 0.5 + ph * 2) * 0.6, f.base[i * 4 + 2]);
    }
    pos.needsUpdate = true;

    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.cleanup.forEach((f) => f());
    this.renderer.dispose();
  }
}

export interface LobbySceneProps {
  reducedMotion?: boolean;
  board?: boolean;
  hands?: number;
  celebrateKey?: number | null;
  className?: string;
}

export default function LobbyScene({ reducedMotion = false, board = true, hands = 6, celebrateKey = null, className = "" }: LobbySceneProps) {
  const container = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const world = useRef<LobbyWorld | null>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!container.current || !canvas.current || !canUseWebGL()) return;
    let w: LobbyWorld;
    try {
      w = new LobbyWorld(container.current, canvas.current, { reduced: reducedMotion, board, handCount: hands });
    } catch {
      return;
    }
    world.current = w;
    w.init().then(() => setShown(true), () => undefined);
    return () => {
      world.current = null;
      w.dispose();
    };
  }, [reducedMotion, board, hands]);

  useEffect(() => {
    if (celebrateKey) world.current?.celebrate();
  }, [celebrateKey]);

  return (
    <div ref={container} className={`pointer-events-none ${className}`} aria-hidden>
      {/* Fades in once the first frame is ready (it now loads after the page is idle, so it shouldn't pop in). */}
      <canvas ref={canvas} className={`h-full w-full transition-opacity duration-500 ease-out ${shown ? "opacity-100" : "opacity-0"}`} />
    </div>
  );
}
