import type { ExpoWebGLRenderingContext } from "expo-gl";
import { AppState, PixelRatio } from "react-native";
import * as THREE from "three";
import { sfx } from "@/lib/sound";
import { FlatHand, HAND_LENGTH } from "./flatHand";
import { fontsReady, glowTexture, loadFlatPoses, loadFlatShadows, tableTopTexture, tokenTexture, woodSideTexture, type TokenState } from "./textures";

export type TablePhase = "lobby" | "targets" | "fingers" | "reveal" | "done";
export type RevealStage = "ready" | "set" | "drop" | "count" | "done";

export interface SeatSpec {
  playerId: string;
  skinTint: [number, number, number];
  /** The hand skin's armory folder: its own renders (cuff, bracelets) are used once loaded. */
  armory?: string;
  isMe: boolean;
  locked: boolean;
  color: string;
}

export interface RevealSpec {
  key: string;
  fingers: Record<string, number>;
  winners: string[];
  rawTotal: number;
}

export interface WorldState {
  /** One beat of the table's chant in ms (the drop lands on the "gbe" of "gbede ooh"). */
  beatMs?: number;
  phase: TablePhase;
  tokens: { target: number; state: TokenState }[];
  selected: number | null;
  interactive: boolean;
  seats: SeatSpec[];
  reveal: RevealSpec | null;
  reducedMotion: boolean;
}

export interface TableLabels {
  center: { x: number; y: number };
  /** The board's near edge, which no seat uses (the reveal's total goes there, clear of the hands). */
  near: { x: number; y: number };
  seats: Record<string, { x: number; y: number }>;
  tokens: Record<number, { x: number; y: number }>;
}

export interface WorldCallbacks {
  onPick: (target: number) => void;
  onStage: (stage: RevealStage, info: { running: number; index: number; playerId?: string }) => void;
}

const TABLE_R = 4.2;
const TOKEN_R = 2.95;
/** Token radius at scale 1 (the cylinder's bottom radius). */
const TOKEN_SIZE = 0.56;

/**
 * Where each target token sits on the table for a board of `n` numbers (0..5×players, so up to 41): one ring like
 * the classic 1–10 board while the tokens stay big, otherwise concentric rings of smaller tokens. The centre stays
 * clear for the pick / total label. Numbers run clockwise from the top, outer ring first.
 */
export function boardLayout(n: number): { x: number; z: number; s: number }[] {
  const out: { x: number; z: number; s: number }[] = [];
  const ring = (count: number, r: number, s: number, offset: number) => {
    for (let i = 0; i < count; i++) {
      const theta = ((i + offset) / count) * Math.PI * 2;
      out.push({ x: r * Math.sin(theta), z: -r * Math.cos(theta), s });
    }
  };
  if (n <= 0) return out;
  const single = Math.min(1, (2 * Math.PI * TOKEN_R) / n / (2 * TOKEN_SIZE * 1.12));
  if (single >= 0.78) {
    ring(n, TOKEN_R, single, 0);
    return out;
  }
  for (let s = 0.85; s >= 0.36; s -= 0.025) {
    const pitch = 2 * TOKEN_SIZE * s * 1.12;
    const rings: { r: number; cap: number }[] = [];
    for (let r = 3.5 - TOKEN_SIZE * s; r >= 1.3 + TOKEN_SIZE * s; r -= pitch * 0.98) rings.push({ r, cap: Math.floor((2 * Math.PI * r) / pitch) });
    const total = rings.reduce((a, x) => a + x.cap, 0);
    if (total < n) continue;
    // Share the numbers by circumference, never over a ring's capacity.
    let left = n;
    const counts = rings.map((x, i) => {
      const want = i === rings.length - 1 ? left : Math.min(x.cap, Math.round((n * x.cap) / total));
      left -= want;
      return want;
    });
    for (let i = counts.length - 1; i > 0; i--) {
      if (counts[i] > rings[i].cap) {
        counts[i - 1] += counts[i] - rings[i].cap;
        counts[i] = rings[i].cap;
      }
    }
    rings.forEach((x, i) => counts[i] > 0 && ring(counts[i], x.r, s, i % 2 ? 0.5 : 0));
    return out;
  }
  ring(n, TOKEN_R, 0.36, 0);
  return out;
}
// Nearly top-down (as on the web): the board fills the view and every hand lies flat on it, cuff on the rim.
const ELEV = THREE.MathUtils.degToRad(64);
const LOOK = new THREE.Vector3(0, 0, 0.1);
// Wrist distance from the middle: fists hover over the table's edge, wind up, and slam palm-down onto the board.
const R_IDLE = TABLE_R + 0.9;
const R_LIFT = TABLE_R + 1.1;
/** Group tables (3+ players, the whole table in view): the fists wait on the rim and wind up just past it. */
const R_IDLE_NEAR = TABLE_R + 0.3;
const R_LIFT_NEAR = TABLE_R + 0.55;
/** On the board: the cuff on the rim, the hand flat on the wood. */
const R_IMPACT = TABLE_R;
const Y_IDLE = 1.2;
const Y_LIFT = 2.4;
/** Just clear of the tokens (sunk into the board at the reveal), so no token pokes through a hand. */
const Y_IMPACT = 0.28;
/** Where the first seat (you) sits: left of the camera, a little towards it; the others go round the far side to the right. */
const SEAT_EDGE = 1.25;
/** Group tables close the gap in front of the camera as players join, so every hand gets its own stretch of the rim. */
const seatEdge = (n: number) => (n >= 7 ? 0.6 : n >= 5 ? 0.8 : n >= 4 ? 1.0 : SEAT_EDGE);
/** And each hand gets a little smaller, so eight hands slammed at once still lie side by side instead of on top of each other. */
const handScale = (n: number) => (n >= 7 ? 0.72 : n >= 5 ? 0.8 : n >= 4 ? 0.9 : 1);
/** Seat k of n: you first (bottom left), the others round the far side to the right. */
const seatAngle = (k: number, n: number) => {
  const edge = seatEdge(n);
  return Math.PI + edge + (n <= 1 ? 0 : (k / (n - 1)) * (Math.PI * 2 - 2 * edge));
};
/** Cuff to the near edge of the pose canvas, as a share of the hand's length (the cuff's middle is at 0.9 of the canvas). */
const CUFF_OUT = 0.1;
// The reveal is timed in beats of the chant: hands lift on the pickup and slam on the beat ("GBE-de ooh").
const BEAT_MS = 625;

interface TokenObj {
  target: number;
  /** Token scale on this board (1 = the classic 1–10 size). */
  s: number;
  group: THREE.Group;
  mesh: THREE.Mesh;
  top: THREE.MeshStandardMaterial;
  side: THREE.MeshStandardMaterial;
  state: TokenState;
  y: number;
  /** Where the token settles, without the selected bob: the labels follow this so they don't move every frame. */
  restY: number;
  hover: boolean;
}

interface SeatObj {
  spec: SeatSpec;
  angle: number;
  hand: FlatHand;
  glow: THREE.Sprite;
  shownFingers: number;
  /** The skin whose cuff and colour the hand is wearing. */
  skinKey: string | null;
  r: number;
  y: number;
  pitch: number;
}

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const easeIn = (t: number) => t * t * t;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const lerp = THREE.MathUtils.lerp;

/**
 * three's WebGLRenderer refuses a context that is `instanceof WebGLRenderingContext` ("WebGL 1 is not supported since r163"). expo-gl 57
 * makes its WebGL2 context extend WebGLRenderingContext (as the spec's IDL does), so a real WebGL2 context fails that check and the table
 * never started. On a genuine WebGL2 context the WebGL1 global is hidden just while three builds its renderer; a phone without WebGL2
 * still throws, and the table falls back to the flat board.
 */
function createRenderer(gl: ExpoWebGLRenderingContext, canvas: HTMLCanvasElement, lite: boolean): THREE.WebGLRenderer {
  const g = globalThis as { WebGLRenderingContext?: unknown; WebGL2RenderingContext?: new () => unknown };
  const webgl2 = (gl as unknown as { supportsWebGL2?: boolean }).supportsWebGL2 === true || (!!g.WebGL2RenderingContext && gl instanceof g.WebGL2RenderingContext);
  if (!webgl2) throw new Error("This phone's GPU has no WebGL2 (OpenGL ES 3.0), which the 3D table needs.");
  const webgl1 = g.WebGLRenderingContext;
  g.WebGLRenderingContext = undefined;
  try {
    return new THREE.WebGLRenderer({ canvas, context: gl as unknown as WebGL2RenderingContext, antialias: !lite, alpha: true, powerPreference: "high-performance" });
  } finally {
    g.WebGLRenderingContext = webgl1;
  }
}

export class TableWorld {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
  /** The camera without sway and shake: name tags are placed with it, so they only move when something real moves. */
  private labelCamera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
  private lastFrame = 0;
  private fxAlive = false;
  private clock = new THREE.Clock();
  private raf = 0;
  private visible = true;
  private disposed = false;
  private ready = false;
  private state: WorldState | null = null;
  private tokens = new Map<number, TokenObj>();
  private tokenKey = "";
  private tokenGeo = new THREE.CylinderGeometry(0.52, TOKEN_SIZE, 0.2, 48);
  private tokenBottom = new THREE.MeshStandardMaterial({ color: 0x2a160a });
  private seats = new Map<string, SeatObj>();
  private poseTex = new Map<string, Promise<(THREE.Texture | null)[]>>();
  private handShadows = loadFlatShadows();
  private palm = new THREE.Vector3();
  private glowTex = glowTexture();
  private selRing!: THREE.Mesh;
  private centerLight!: THREE.PointLight;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2(-9, -9);
  private parallax = new THREE.Vector2();
  private down: { x: number; y: number; t: number } | null = null;
  private shake = 0;
  private revealKey: string | null = null;
  private revealStart = 0;
  private fired = new Set<string>();
  private dust!: { points: THREE.Points; pos: Float32Array; vel: Float32Array; col: Float32Array; life: Float32Array; next: number };
  private confetti!: { mesh: THREE.InstancedMesh; pos: THREE.Vector3[]; vel: THREE.Vector3[]; rot: THREE.Euler[]; spin: THREE.Vector3[]; until: number };
  private fireflies!: { points: THREE.Points; base: Float32Array };
  private observers: { disconnect(): void }[] = [];
  private tmp = new THREE.Vector3();
  private tmpCentre = new THREE.Vector3();

  private size = { w: 1, h: 1 };
  private labelSink: ((labels: TableLabels) => void) | null = null;
  private lastLabels = "";

  /**
   * Phone version (the web's TableWorld.ts with the DOM swapped out): draws into an expo-gl context, takes taps from React Native
   * (tap()), reports where the seat and token labels go (onLabels) instead of moving DOM nodes, and pauses in the background.
   */
  constructor(private gl: ExpoWebGLRenderingContext, private cb: WorldCallbacks, private lite = false) {
    const canvas = {
      width: gl.drawingBufferWidth,
      height: gl.drawingBufferHeight,
      style: {},
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      clientHeight: gl.drawingBufferHeight,
      getContext: () => gl,
    } as unknown as HTMLCanvasElement;
    this.renderer = createRenderer(gl, canvas, lite);
    this.renderer.setPixelRatio(PixelRatio.get());
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = !lite;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap was removed in three r186
    this.renderer.setClearColor(0x000000, 0);
  }

  async init() {
    await fontsReady();
    if (this.disposed) return;
    this.buildLights();
    this.buildTable();
    this.buildTokens();
    this.buildFx();
    this.bindEvents();
    this.resize();
    this.ready = true;
    if (this.state) this.apply(this.state);
    this.loop();
  }

  // ---------------------------------------------------------------- build

  private buildLights() {
    this.scene.add(new THREE.HemisphereLight(0xa8b8ff, 0x3b2410, 0.75));
    const key = new THREE.DirectionalLight(0xffe2b0, 2.1);
    key.position.set(3.5, 10, 5.5);
    key.castShadow = true;
    key.shadow.mapSize.set(this.lite ? 512 : 1024, this.lite ? 512 : 1024);
    const sc = key.shadow.camera;
    sc.left = sc.bottom = -6;
    sc.right = sc.top = 6;
    sc.near = 1;
    sc.far = 25;
    key.shadow.bias = -0.0008;
    key.shadow.radius = 4;
    this.scene.add(key);
    const green = new THREE.PointLight(0x2ed38f, 18, 14, 1.6);
    green.position.set(-5.5, 3, -2.5);
    this.scene.add(green);
    const coral = new THREE.PointLight(0xf05d4e, 14, 14, 1.6);
    coral.position.set(5.5, 3, -1.5);
    this.scene.add(coral);
    this.centerLight = new THREE.PointLight(0xffd36b, 0, 6, 1.4);
    this.centerLight.position.set(0, 1.6, 0);
    this.scene.add(this.centerLight);
  }

  private buildTable() {
    const top = new THREE.MeshStandardMaterial({ map: tableTopTexture(), roughness: 0.55, metalness: 0.05 });
    const side = new THREE.MeshStandardMaterial({ map: woodSideTexture(), roughness: 0.7, color: 0xb98a5a });
    const bottom = new THREE.MeshStandardMaterial({ color: 0x2a160a });
    const slab = new THREE.Mesh(new THREE.CylinderGeometry(TABLE_R, TABLE_R + 0.08, 0.45, 96), [side, top, bottom]);
    slab.position.y = -0.225;
    slab.receiveShadow = true;
    slab.castShadow = true;
    this.scene.add(slab);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(TABLE_R, 0.14, 16, 128), new THREE.MeshStandardMaterial({ color: 0x5a3416, roughness: 0.45 }));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.0;
    rim.castShadow = true;
    this.scene.add(rim);
    const groundMat = new THREE.ShadowMaterial({ opacity: 0.45 });
    const ground = new THREE.Mesh(new THREE.CircleGeometry(9, 48), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.46;
    ground.receiveShadow = true;
    this.scene.add(ground);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: 0x2a5cff, transparent: true, opacity: 0.18, depthWrite: false, blending: THREE.AdditiveBlending }));
    halo.scale.set(13, 13, 1);
    halo.position.set(0, -1.2, -1);
    this.scene.add(halo);
  }

  /** (Re)builds the number tokens when the board's range changes (it shrinks as players escape). */
  private layoutTokens(targets: number[]) {
    const key = targets.join(",");
    if (key === this.tokenKey) return;
    this.tokenKey = key;
    for (const tok of this.tokens.values()) {
      this.scene.remove(tok.group);
      tok.top.dispose();
      tok.side.dispose();
    }
    this.tokens.clear();
    const spots = boardLayout(targets.length);
    targets.forEach((target, i) => {
      const spot = spots[i];
      const group = new THREE.Group();
      group.position.set(spot.x, 0, spot.z);
      group.scale.setScalar(spot.s);
      const topTex = tokenTexture(target, "free");
      topTex.center.set(0.5, 0.5);
      topTex.rotation = Math.PI / 2;
      const topMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.5, emissive: 0x000000 });
      const sideMat = new THREE.MeshStandardMaterial({ color: 0x8a5529, roughness: 0.6 });
      const mesh = new THREE.Mesh(this.tokenGeo, [sideMat, topMat, this.tokenBottom]);
      mesh.position.y = 0.1;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.target = target;
      group.add(mesh);
      this.scene.add(group);
      this.tokens.set(target, { target, s: spot.s, group, mesh, top: topMat, side: sideMat, state: "free", y: 0, restY: 0, hover: false });
    });
  }

  private buildTokens() {
    this.selRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.66, 0.06, 12, 64),
      new THREE.MeshStandardMaterial({ color: 0xf6c744, emissive: 0xf6c744, emissiveIntensity: 1.2, roughness: 0.3, metalness: 0.4 }),
    );
    this.selRing.rotation.x = Math.PI / 2;
    this.selRing.visible = false;
    this.scene.add(this.selRing);
  }

  private buildFx() {
    // Dust / spark burst pool
    const N = 260;
    const pos = new Float32Array(N * 3).fill(-99);
    const col = new Float32Array(N * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const points = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.22, map: this.glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    points.frustumCulled = false;
    this.scene.add(points);
    this.dust = { points, pos, vel: new Float32Array(N * 3), col, life: new Float32Array(N), next: 0 };

    // Confetti (win)
    const C = 160;
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.16, 0.09), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), C);
    const palette = [0x2ed38f, 0xf6c744, 0xf05d4e, 0xfff9ee, 0x38bdf8, 0xd9a441].map((c) => new THREE.Color(c));
    for (let i = 0; i < C; i++) mesh.setColorAt(i, palette[i % palette.length]);
    mesh.visible = false;
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.confetti = {
      mesh,
      pos: Array.from({ length: C }, () => new THREE.Vector3()),
      vel: Array.from({ length: C }, () => new THREE.Vector3()),
      rot: Array.from({ length: C }, () => new THREE.Euler()),
      spin: Array.from({ length: C }, () => new THREE.Vector3()),
      until: 0,
    };

    // Fireflies
    const F = 46;
    const fpos = new Float32Array(F * 3);
    const fcol = new Float32Array(F * 3);
    const base = new Float32Array(F * 4);
    const cols = [new THREE.Color(0x2ed38f), new THREE.Color(0xf6c744), new THREE.Color(0xffb27a)];
    for (let i = 0; i < F; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 3 + Math.random() * 4;
      base.set([Math.cos(a) * r, 0.6 + Math.random() * 3.2, Math.sin(a) * r - 1, Math.random() * 10], i * 4);
      const c = cols[i % cols.length];
      fcol.set([c.r * 0.7, c.g * 0.7, c.b * 0.7], i * 3);
    }
    const fgeo = new THREE.BufferGeometry();
    fgeo.setAttribute("position", new THREE.BufferAttribute(fpos, 3));
    fgeo.setAttribute("color", new THREE.BufferAttribute(fcol, 3));
    const fpoints = new THREE.Points(fgeo, new THREE.PointsMaterial({ size: 0.16, map: this.glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    fpoints.frustumCulled = false;
    this.scene.add(fpoints);
    this.fireflies = { points: fpoints, base };
  }

  private makeSeat(spec: SeatSpec): SeatObj {
    const hand = new FlatHand();
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: new THREE.Color(spec.color), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.scale.set(3.6, 3.6, 1);
    glow.renderOrder = 4;
    this.scene.add(hand.shadow, hand.root, glow);
    void this.handShadows.then((list) => !this.disposed && hand.setShadows(list));
    return { spec, angle: 0, hand, glow, shownFingers: -1, skinKey: null, r: this.framesWhole() ? R_IDLE_NEAR : R_IDLE, y: Y_IDLE, pitch: 0.12 };
  }

  /** A skin's six palm-down poses (bundled with the app); a skin the app has no photos for plays with the classic hand. */
  private poses(key: string): Promise<(THREE.Texture | null)[]> {
    let p = this.poseTex.get(key);
    if (!p) {
      p = loadFlatPoses(key);
      this.poseTex.set(key, p);
    }
    return p;
  }

  /** The hand wears its skin: the poses with that skin's cuff fabric. */
  private dressHand(seat: SeatObj) {
    const key = seat.spec.armory ?? "classic";
    if (seat.skinKey === key) return;
    seat.skinKey = key;
    void this.poses(key).then((list) => {
      if (!this.disposed && seat.skinKey === key) seat.hand.setPoses(list);
    });
  }

  // ---------------------------------------------------------------- state

  setState(s: WorldState) {
    const reframe = this.framesWhole(s) !== this.framesWhole();
    this.state = s;
    if (reframe && this.ready) this.resize();
    if (this.ready) this.apply(s);
  }

  private apply(s: WorldState) {
    // tokens
    this.layoutTokens(s.tokens.map((t) => t.target));
    for (const t of s.tokens) {
      const tok = this.tokens.get(t.target);
      if (!tok) continue;
      if (tok.state !== t.state) {
        tok.state = t.state;
        tok.top.map = tokenTexture(t.target, t.state);
        tok.top.map.center.set(0.5, 0.5);
        tok.top.map.rotation = Math.PI / 2;
        tok.top.needsUpdate = true;
        const sideCol = t.state === "selected" ? 0x0e9f6e : t.state === "taken" || t.state === "disabled" ? 0x24242e : t.state === "auction" ? 0xb07f12 : 0x8a5529;
        tok.side.color.setHex(sideCol);
        tok.top.emissive.setHex(t.state === "selected" ? 0x0e9f6e : 0x000000);
        tok.top.emissiveIntensity = t.state === "selected" ? 0.35 : 0;
      }
    }
    // seats: add/remove/update
    const wanted = new Set(s.seats.map((x) => x.playerId));
    for (const [id, seat] of this.seats) {
      if (!wanted.has(id)) {
        this.scene.remove(seat.hand.root, seat.hand.shadow, seat.glow);
        seat.hand.dispose();
        this.seats.delete(id);
      }
    }
    const n = s.seats.length;
    s.seats.forEach((spec, k) => {
      let seat = this.seats.get(spec.playerId);
      if (!seat) {
        seat = this.makeSeat(spec);
        this.seats.set(spec.playerId, seat);
      }
      seat.spec = spec;
      this.dressHand(seat);
      (seat.glow.material as THREE.SpriteMaterial).color.set(spec.color);
      // You on the left, the others from the far side round to the right (1v1: face to face across the board, like the photo).
      seat.angle = seatAngle(k, n);
    });
    // The whole table is framed again when players join or leave (the camera glides to it).
    if (n !== this.framedSeats) {
      this.framedSeats = n;
      this.resize();
    }
    // reveal
    if (s.reveal && s.reveal.key !== this.revealKey) {
      this.revealKey = s.reveal.key;
      this.revealStart = performance.now();
      this.fired.clear();
      if (s.reducedMotion) this.revealStart -= 60_000;
    }
    if (!s.reveal && s.phase !== "reveal" && s.phase !== "done") {
      this.revealKey = null;
    }
  }

  // ---------------------------------------------------------------- events

  private bindEvents() {
    const sub = AppState.addEventListener("change", (st) => {
      this.visible = st === "active";
    });
    this.observers.push({ disconnect: () => sub.remove() });
  }

  /** A tap at (x, y) in view pixels: picks a number token when picking is open. */
  tap(x: number, y: number) {
    if (!this.state?.interactive) return;
    this.pointer.set((x / this.size.w) * 2 - 1, -(y / this.size.h) * 2 + 1);
    const hit = this.pick();
    this.pointer.set(-9, -9);
    if (hit !== null) this.cb.onPick(hit);
  }

  /** Gentle camera parallax from a finger drag (x, y in -1..1). */
  lean(x: number, y: number) {
    this.parallax.set(x, y);
    this.leanUntil = performance.now() + 250;
  }
  private leanUntil = 0;

  onLabels(fn: ((labels: TableLabels) => void) | null) {
    this.labelSink = fn;
    this.lastLabels = "";
  }

  private pick(): number | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const meshes = [...this.tokens.values()].map((t) => t.mesh);
    const hits = this.raycaster.intersectObjects(meshes, false);
    for (const h of hits) {
      const target = h.object.userData.target as number;
      const tok = this.tokens.get(target);
      if (tok && (tok.state === "free" || tok.state === "auction" || tok.state === "selected")) return target;
    }
    // generous touch target: nearest token to the ray on the table plane
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.15);
    const p = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(plane, p)) {
      let best: TokenObj | null = null;
      let bestD = 0.85;
      for (const t of this.tokens.values()) {
        const d = Math.hypot(t.group.position.x - p.x, t.group.position.z - p.z) / Math.max(0.5, t.s);
        if (d < bestD && (t.state === "free" || t.state === "auction")) {
          best = t;
          bestD = d;
        }
      }
      if (best) return best.target;
    }
    return null;
  }

  setSize(w: number, h: number) {
    this.size = { w, h };
    if (this.ready) this.resize();
  }

  private resize() {
    const { w, h } = this.size;
    if (!w || !h) return;
    // The GL surface is the view at the screen's full density (2.6–3.5x on a Galaxy S23 Ultra), and three.js has to draw into all of
    // it: a capped ratio (it used to be at most 2x) draws the table into the surface's lower-left corner only, which showed as a board
    // pushed off to the left on dense screens.
    const ratio = this.gl.drawingBufferWidth / w;
    if (Number.isFinite(ratio) && ratio > 0) this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.labelCamera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.labelCamera.updateProjectionMatrix();
    if (this.framesWhole()) {
      const { dist, lookZ } = this.fitWhole();
      this.targetDist = dist;
      this.targetLookZ = lookZ;
    } else {
      // 1v1 close-up: the board nearly fills the width; the hands reach in from beyond the frame (the reference shot), the board's rim
      // and the cuffs on it running to the frame's edge.
      const vf = THREE.MathUtils.degToRad(this.camera.fov / 2);
      const hf = Math.atan(Math.tan(vf) * this.camera.aspect);
      const dW = 3.8 / Math.tan(hf);
      const dH = (3.9 * Math.sin(ELEV) + 0.2) / Math.tan(vf);
      this.targetDist = Math.max(dW, dH, 9);
      this.targetLookZ = LOOK.z;
    }
    // The first framing is immediate; later ones (a player joins, the view changes size) glide there in the loop.
    if (!this.framed) {
      this.framed = true;
      this.dist = this.targetDist;
      this.lookZ = this.targetLookZ;
    }
  }

  /** Whole-table framing for group tables (3+ players), so no hand or rim is ever cut off. */
  private framesWhole(s: WorldState | null = this.state) {
    return (s?.seats.length ?? 0) >= 3;
  }

  /**
   * The closest camera that keeps all of the board's rim and every fist in the picture: the waiting fists inside the frame's edge, the
   * hands at the top of their wind-up inside the frame. The look point slides along the table too, so the empty side in front of you
   * isn't wasted. A small search, run only when the view or the number of players changes.
   */
  private fitWhole(): { dist: number; lookZ: number } {
    const n = this.state?.seats.length ?? 0;
    const k = handScale(n);
    const pts: { p: THREE.Vector3; lx: number; ly: number }[] = [];
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      pts.push({ p: new THREE.Vector3(Math.sin(a) * (TABLE_R + 0.25), 0, -Math.cos(a) * (TABLE_R + 0.25)), lx: 0.985, ly: 0.95 });
    }
    for (let j = 0; j < n; j++) {
      const a = seatAngle(j, n);
      const out = new THREE.Vector3(Math.sin(a), 0, -Math.cos(a));
      const side = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const poses: [number, number, number, number][] = [
        // The board comes first: the waiting fists may touch the frame's edge and a wind-up may reach a little past it (the hands
        // come in from beyond the frame, like the 1v1 close-up), so a full table is still big enough to read on a phone.
        [R_IDLE_NEAR, Y_IDLE + 0.15, 1.02, 0.97],
        [R_LIFT_NEAR, Y_LIFT + 0.4, 1.1, 1.06],
      ];
      for (const [r, y, lx, ly] of poses) {
        for (const t of [-1, 0, 1]) {
          const p = out.clone().multiplyScalar(r + HAND_LENGTH * CUFF_OUT * k).addScaledVector(side, t * 0.95 * k);
          p.y = y;
          pts.push({ p, lx, ly });
        }
      }
    }
    const cam = this.labelCamera;
    const look = new THREE.Vector3();
    const q = new THREE.Vector3();
    const fits = (d: number, lz: number) => {
      look.set(LOOK.x, LOOK.y, lz);
      cam.position.set(look.x, look.y + d * Math.sin(ELEV), look.z + d * Math.cos(ELEV));
      cam.lookAt(look);
      cam.updateMatrixWorld();
      return pts.every(({ p, lx, ly }) => {
        q.copy(p).project(cam);
        return q.z < 1 && Math.abs(q.x) <= lx && Math.abs(q.y) <= ly;
      });
    };
    let best = { dist: 40, lookZ: LOOK.z };
    for (let lz = -1.2; lz <= 1.21; lz += 0.15) {
      let lo = 5;
      let hi = best.dist;
      if (!fits(hi, lz)) continue;
      for (let i = 0; i < 20; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid, lz)) hi = mid;
        else lo = mid;
      }
      if (hi < best.dist - 1e-3) best = { dist: hi, lookZ: lz };
    }
    // Room for the camera's gentle sway and the tilt parallax.
    return { dist: best.dist + 0.35, lookZ: best.lookZ };
  }

  private dist = 12;
  private lookZ = LOOK.z;
  private targetDist = 12;
  private targetLookZ = LOOK.z;
  private framed = false;
  private framedSeats = -1;
  private look = new THREE.Vector3();

  // ---------------------------------------------------------------- loop

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (!this.visible) return;
    const now = performance.now();
    const s = this.state;
    // three.js runs on the JS thread here, next to taps, timers and the live connection: full frame rate only while something
    // fast is on screen (the reveal, shake, dust, confetti, a drag); the ambient motion between reads fine at 30 fps.
    if (!this.busy(now) && now - this.lastFrame < 32) return;
    this.lastFrame = now;
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = now / 1000;
    const reduced = !!s?.reducedMotion;
    // Reframing glides instead of jumping (a player joining a group table, the view resizing).
    const glide = 1 - Math.exp(-dt * 3.5);
    this.dist = lerp(this.dist, this.targetDist, glide);
    this.lookZ = lerp(this.lookZ, this.targetLookZ, glide);
    const look = this.look.set(LOOK.x, LOOK.y, this.lookZ);

    // camera: gentle sway + parallax + shake
    const sway = reduced ? 0 : Math.sin(t * 0.35) * 0.18;
    const px = reduced ? 0 : this.parallax.x * 0.35;
    const py = reduced ? 0 : this.parallax.y * 0.2;
    this.camera.position.set(look.x + sway + px, look.y + this.dist * Math.sin(ELEV) + py, look.z + this.dist * Math.cos(ELEV));
    this.labelCamera.position.set(look.x + px, look.y + this.dist * Math.sin(ELEV) + py, look.z + this.dist * Math.cos(ELEV));
    this.labelCamera.lookAt(look);
    this.labelCamera.updateMatrixWorld();
    if (this.shake > 0 && !reduced) {
      const a = this.shake * 0.18;
      this.camera.position.x += (Math.random() - 0.5) * a;
      this.camera.position.y += (Math.random() - 0.5) * a;
      this.shake = Math.max(0, this.shake - dt * 3.2);
    }
    this.camera.lookAt(look);

    if (s) {
      this.updateTokens(s, t, dt);
      this.updateSeats(s, now, t, dt);
    }
    this.updateFx(dt, t);
    this.renderer.render(this.scene, this.camera);
    this.gl.endFrameEXP();
    this.updateLabels();
  };

  /** Something on the table is moving fast enough to need every frame. */
  private busy(now: number): boolean {
    if (this.shake > 0 || this.fxAlive || now < this.leanUntil) return true;
    // A reframe gliding in, or hands settling back after a reveal.
    if (Math.abs(this.dist - this.targetDist) > 0.02 || Math.abs(this.lookZ - this.targetLookZ) > 0.01) return true;
    if (this.revealKey !== null && now - this.revealStart < this.timeline().T_DONE + 1200) return true;
    return false;
  }

  private updateTokens(s: WorldState, t: number, dt: number) {
    let hoverTarget: number | null = null;
    if (s.interactive && this.pointer.x > -2) {
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hit = this.raycaster.intersectObjects([...this.tokens.values()].map((x) => x.mesh), false)[0];
      if (hit) hoverTarget = hit.object.userData.target as number;
    }
    const sunk = s.phase === "reveal" || s.phase === "done";
    for (const tok of this.tokens.values()) {
      const selected = s.selected === tok.target;
      let ty = 0;
      if (sunk) ty = -0.16;
      else if (selected) ty = 0.26 + Math.sin(t * 4) * 0.05;
      else if (tok.target === hoverTarget && (tok.state === "free" || tok.state === "auction")) ty = 0.12;
      else if (tok.state === "taken" || tok.state === "disabled") ty = -0.08;
      tok.restY = selected && !sunk ? 0.26 : ty;
      tok.y = lerp(tok.y, ty, 1 - Math.exp(-dt * 12));
      tok.group.position.y = tok.y;
      if (selected && !sunk) tok.group.rotation.y = Math.sin(t * 2) * 0.12;
      else tok.group.rotation.y = lerp(tok.group.rotation.y, 0, 0.1);
    }
    const sel = s.selected !== null ? this.tokens.get(s.selected) : undefined;
    this.selRing.visible = !!sel && !sunk;
    if (sel) {
      this.selRing.position.set(sel.group.position.x, sel.y + 0.12, sel.group.position.z);
      const k = (1 + Math.sin(t * 5) * 0.06) * sel.s;
      this.selRing.scale.set(k, k, k);
    }
  }

  private seatPose(seat: SeatObj, now: number, t: number) {
    const s = this.state!;
    const { T_SET, T_DROP, T_IMPACT, T_DONE } = this.timeline();
    const beat = Math.sin(t * Math.PI * 2 * (1000 / (s.beatMs ?? BEAT_MS)) / 2);
    // Group tables: the fists wait on the rim, in the picture; otherwise they hover just beyond the edge.
    const near = this.framesWhole(s);
    const rIdle = near ? R_IDLE_NEAR : R_IDLE;
    const rLift = near ? R_LIFT_NEAR : R_LIFT;
    // waiting: a fist hovering over the edge, bouncing lightly to the beat
    const idle = { r: rIdle, y: Y_IDLE + (s.reducedMotion ? 0 : beat * 0.12), pitch: 0.12, sx: 1, sy: 1, sz: 1, fingers: 0, dim: 0, glow: seat.spec.locked ? 0.55 : 0, glowColor: seat.spec.color, inner: 0 };
    const rv = s.reveal;
    if (!rv || this.revealKey !== rv.key) return idle;
    const el = now - this.revealStart;
    const fingers = rv.fingers[seat.spec.playerId] ?? 0;
    const pose = { ...idle, glow: 0 };
    if (el < T_SET) {
      // anticipation: lift and cock the wrist
      const k = easeOut(clamp01(el / T_SET));
      pose.r = lerp(rIdle, rLift, k);
      pose.y = lerp(Y_IDLE, Y_LIFT, k);
      pose.pitch = lerp(0.12, 0.35, k);
    } else if (el < T_DROP) {
      const k = easeOut(clamp01((el - T_SET) / (T_DROP - T_SET)));
      pose.r = rLift;
      pose.y = lerp(Y_LIFT, Y_LIFT + 0.4, k);
      pose.pitch = 0.35 + Math.sin(el / 30) * 0.03;
    } else if (el < T_IMPACT) {
      // the drop: fast, stretched
      const k = easeIn(clamp01((el - T_DROP) / (T_IMPACT - T_DROP)));
      pose.r = lerp(rLift, R_IMPACT, k);
      pose.y = lerp(Y_LIFT + 0.4, Y_IMPACT, k);
      pose.pitch = lerp(0.35, 0, k);
      pose.sz = lerp(1, 1.06, k);
    } else {
      // landed palm-down: squash, then the fingers unfold to show the count
      pose.r = R_IMPACT;
      pose.y = Y_IMPACT;
      pose.pitch = 0;
      pose.fingers = el - T_IMPACT > 60 ? fingers : 0;
      const sq = clamp01((el - T_IMPACT) / 260);
      const spring = Math.exp(-sq * 5) * Math.cos(sq * 14);
      pose.sx = 1 + spring * 0.07;
      pose.sz = 1 - spring * 0.05;
      if (el >= T_DONE) {
        const won = rv.winners.includes(seat.spec.playerId);
        const k = easeOut(clamp01((el - T_DONE) / 300));
        if (won) {
          // the winner pulses green-gold and bounces
          pose.inner = 0.6 + Math.sin(t * 6) * 0.3;
          pose.glow = 0.75 + Math.sin(t * 6) * 0.2;
          pose.glowColor = "#2ed38f";
          pose.y = Y_IMPACT + (s.reducedMotion ? 0 : Math.abs(Math.sin(t * 5)) * 0.25);
        } else if (rv.winners.length > 0) {
          // everyone else fades and slides gently back
          pose.dim = k;
          pose.r = lerp(R_IMPACT, R_IMPACT + (near ? 0.35 : 0.8), k);
        }
      }
    }
    return pose;
  }

  /** The reveal timeline in ms: hands lift over half a beat, hang, and slam exactly one beat in (on the sung "GBE"). */
  private timeline() {
    const beat = this.state?.beatMs ?? BEAT_MS;
    const T_SET = beat * 0.45;
    const T_DROP = beat * 0.78;
    const T_IMPACT = beat;
    return { T_SET, T_DROP, T_IMPACT, T_DONE: T_IMPACT + Math.min(320, beat * 0.5) };
  }

  private updateSeats(s: WorldState, now: number, t: number, dt: number) {
    const { T_SET, T_IMPACT, T_DONE } = this.timeline();
    const rv = s.reveal && this.revealKey === s.reveal.key ? s.reveal : null;
    const el = rv ? now - this.revealStart : -1;
    const n = s.seats.length;
    // timeline cues (fire once)
    if (rv) {
      const fire = (k: string, at: number, fn: () => void) => {
        if (el >= at && !this.fired.has(k)) {
          this.fired.add(k);
          if (!s.reducedMotion || k === "done") fn();
        }
      };
      fire("ready", 0, () => this.cb.onStage("ready", { running: 0, index: -1 }));
      fire("set", T_SET, () => this.cb.onStage("set", { running: 0, index: -1 }));
      fire("drop", T_IMPACT, () => {
        sfx("slam");
        this.shake = 1;
        for (const seat of this.seats.values()) this.burst(this.palmOf(seat), seat.spec.color, 16);
        this.cb.onStage("drop", { running: 0, index: -1 });
      });
      fire("done", T_DONE, () => {
        const me = s.seats.find((x) => x.isMe);
        if (!s.reducedMotion) {
          if (me && rv.winners.includes(me.playerId)) {
            sfx("win");
            this.launchConfetti();
          } else if (rv.winners.length > 0) sfx("lose");
          else sfx("spotlight");
          for (const id of rv.winners) {
            const seat = this.seats.get(id);
            if (seat) this.burst(this.palmOf(seat), "#2ed38f", 30);
          }
        }
        this.cb.onStage("done", { running: rv.rawTotal, index: n });
      });
    }
    this.centerLight.intensity = rv && el > T_IMPACT ? 6 + Math.sin(t * 8) * 1.5 : lerp(this.centerLight.intensity, 0, 0.1);

    const scale = handScale(s.seats.length);
    // Between reveals the hands settle back to their waiting fists smoothly instead of jumping there when the next round starts.
    const settle = rv ? 1 : 1 - Math.exp(-dt * 7);
    for (const spec of s.seats) {
      const seat = this.seats.get(spec.playerId);
      if (!seat) continue;
      const pose = this.seatPose(seat, now, t);
      seat.r = lerp(seat.r, pose.r, settle);
      seat.y = lerp(seat.y, pose.y, settle);
      seat.pitch = lerp(seat.pitch, pose.pitch, settle);
      // flat on the board, fingers to the middle, cuff on the rim
      if (pose.fingers !== seat.shownFingers) {
        seat.shownFingers = pose.fingers;
        seat.hand.show(pose.fingers);
      }
      seat.hand.place(Math.sin(seat.angle) * seat.r, seat.y, -Math.cos(seat.angle) * seat.r, Math.PI - seat.angle, seat.pitch, { x: pose.sx * scale, z: (pose.sz ?? 1) * scale }, pose.dim, pose.inner);
      const palm = this.palmOf(seat);
      seat.glow.position.copy(palm).setY(palm.y + 0.2);
      const gm = seat.glow.material as THREE.SpriteMaterial;
      gm.opacity = lerp(gm.opacity, pose.glow, 0.25);
      gm.color.set(pose.glowColor);
    }
  }

  /** The middle of a hand's palm in world space (bursts, glow and contact shadow go there). */
  private palmOf(seat: SeatObj) {
    return seat.hand.root.localToWorld(this.palm.set(0, 0, -HAND_LENGTH * 0.45));
  }

  private burst(at: THREE.Vector3, color: string, count: number) {
    const d = this.dust;
    const c = new THREE.Color(color);
    for (let i = 0; i < count; i++) {
      const j = d.next;
      d.next = (d.next + 1) % d.life.length;
      d.pos.set([at.x + (Math.random() - 0.5) * 0.6, 0.15 + Math.random() * 0.2, at.z + (Math.random() - 0.5) * 0.6], j * 3);
      const a = Math.random() * Math.PI * 2;
      const sp = 1.5 + Math.random() * 2.5;
      d.vel.set([Math.cos(a) * sp, 1.5 + Math.random() * 2.8, Math.sin(a) * sp], j * 3);
      d.col.set([c.r, c.g, c.b], j * 3);
      d.life[j] = 0.7 + Math.random() * 0.5;
    }
  }

  private launchConfetti() {
    const cf = this.confetti;
    cf.mesh.visible = true;
    cf.until = performance.now() + 3600;
    for (let i = 0; i < cf.pos.length; i++) {
      cf.pos[i].set((Math.random() - 0.5) * 2, 1 + Math.random(), (Math.random() - 0.5) * 2);
      const a = Math.random() * Math.PI * 2;
      const sp = 2 + Math.random() * 4;
      cf.vel[i].set(Math.cos(a) * sp, 5 + Math.random() * 4, Math.sin(a) * sp);
      cf.rot[i].set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      cf.spin[i].set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12);
    }
  }

  private updateFx(dt: number, t: number) {
    // dust
    const d = this.dust;
    let alive = false;
    for (let i = 0; i < d.life.length; i++) {
      if (d.life[i] <= 0) continue;
      alive = true;
      d.life[i] -= dt;
      d.vel[i * 3 + 1] -= 9 * dt;
      d.pos[i * 3] += d.vel[i * 3] * dt;
      d.pos[i * 3 + 1] = Math.max(0.05, d.pos[i * 3 + 1] + d.vel[i * 3 + 1] * dt);
      d.pos[i * 3 + 2] += d.vel[i * 3 + 2] * dt;
      const f = Math.max(0, d.life[i]) / 1.2;
      d.col[i * 3] *= 0.97 + f * 0.03;
      d.col[i * 3 + 1] *= 0.97 + f * 0.03;
      d.col[i * 3 + 2] *= 0.97 + f * 0.03;
      if (d.life[i] <= 0) d.pos[i * 3 + 1] = -99;
    }
    this.fxAlive = alive || this.confetti.mesh.visible;
    if (alive) {
      d.points.geometry.attributes.position.needsUpdate = true;
      d.points.geometry.attributes.color.needsUpdate = true;
    }
    // confetti
    const cf = this.confetti;
    if (cf.mesh.visible) {
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const one = new THREE.Vector3(1, 1, 1);
      for (let i = 0; i < cf.pos.length; i++) {
        cf.vel[i].y -= 6 * dt;
        cf.vel[i].multiplyScalar(0.985);
        cf.pos[i].addScaledVector(cf.vel[i], dt);
        if (cf.pos[i].y < 0.05) {
          cf.pos[i].y = 0.05;
          cf.vel[i].set(0, 0, 0);
        }
        cf.rot[i].x += cf.spin[i].x * dt;
        cf.rot[i].y += cf.spin[i].y * dt;
        q.setFromEuler(cf.rot[i]);
        m.compose(cf.pos[i], q, one);
        cf.mesh.setMatrixAt(i, m);
      }
      cf.mesh.instanceMatrix.needsUpdate = true;
      if (performance.now() > cf.until) cf.mesh.visible = false;
    }
    // fireflies
    const f = this.fireflies;
    const pos = f.points.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const bx = f.base[i * 4];
      const by = f.base[i * 4 + 1];
      const bz = f.base[i * 4 + 2];
      const ph = f.base[i * 4 + 3];
      pos.setXYZ(i, bx + Math.sin(t * 0.4 + ph) * 0.6, by + Math.sin(t * 0.7 + ph * 2) * 0.35, bz + Math.cos(t * 0.3 + ph) * 0.6);
    }
    pos.needsUpdate = true;
  }

  private project(v: THREE.Vector3, camera: THREE.Camera = this.camera) {
    const p = this.tmp.copy(v).project(camera);
    return { x: Math.round((p.x * 0.5 + 0.5) * this.size.w), y: Math.round((-p.y * 0.5 + 0.5) * this.size.h) };
  }

  /** Where the centre label, each seat's name tag and each taken token's avatar go (sent only when something moved). */
  private updateLabels() {
    if (!this.labelSink) return;
    const cam = this.labelCamera;
    const nearRim = this.project(new THREE.Vector3(0, 0.3, TABLE_R - 0.35), cam);
    const out: TableLabels = { center: this.project(new THREE.Vector3(0, 0.25, 0), cam), near: { x: nearRim.x, y: Math.min(nearRim.y, this.size.h - 30) }, seats: {}, tokens: {} };
    const whole = this.framesWhole();
    for (const [id, seat] of this.seats) {
      const far = Math.cos(seat.angle);
      // Group tables: the tag rides on the player's cuff at the rim (rounded, so it only moves when the hand really moves).
      const r = whole ? Math.round((seat.r + HAND_LENGTH * CUFF_OUT * handScale(this.seats.size) * 0.5) * 10) / 10 : 4.75 + Math.max(0, far) * 1.6;
      const y = whole ? Math.round((seat.y + 0.45) * 10) / 10 : far > 0.3 ? 1.6 : -0.2;
      const p = this.project(new THREE.Vector3(Math.sin(seat.angle) * r, y, -Math.cos(seat.angle) * r), cam);
      // Zoomed in, a seat's tag would fall off the frame: keep every tag inside it.
      out.seats[id] = { x: Math.min(Math.max(p.x, 56), this.size.w - 56), y: Math.min(Math.max(p.y, 22), this.size.h - 22) };
    }
    for (const tok of this.tokens.values()) {
      out.tokens[tok.target] = this.project(new THREE.Vector3(tok.group.position.x + 0.42 * tok.s, tok.restY + 0.35 * tok.s, tok.group.position.z - 0.3 * tok.s), cam);
    }
    const key = JSON.stringify(out);
    if (key === this.lastLabels) return;
    this.lastLabels = key;
    this.labelSink(out);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.observers.forEach((o) => o.disconnect());
    for (const seat of this.seats.values()) seat.hand.dispose();
    // Everything the scene still holds goes back to the GPU: geometry, materials and every texture on them (the canvas-drawn
    // tokens and labels included), so rematch after rematch doesn't pile up GPU memory.
    disposeScene(this.scene);
    this.renderer.dispose();
  }
}

function disposeScene(scene: THREE.Object3D) {
  const textures = new Set<THREE.Texture>();
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose?.();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) textures.add(v);
      mat.dispose();
    }
  });
  textures.forEach((t) => t.dispose());
}
