// The 3D duel stage (docs/slap-duel/preview SPEC.md §4.1): the approved preview's port of the app's match table
// (src/three/TableWorld.ts) with the app's own clay hands as sprites, posed for the Slap Duel. Driven by `clock`.
// Hand art comes in through config.hands = { slapper, defender }, each { guardOne, guardTwo, slapSide, anchors, tier }.
import * as THREE from "three";
import { CLASSIC_HAND, TIER_COLORS } from "./assets.js";
import { TIMING, mulberry32 } from "./rules.js";
import * as C from "./stage-choreo.js";
import { glowTexture, haloTexture, loadTexture, peekTexture, shadowTexture, tableTopTexture, woodSideTexture } from "./stage-textures.js";

const TABLE_R = 4.2;
const FOV = 36;
// "table" is the app's match camera lowered from 54° to 38° for the duel: the hands are held UP in the air
// (not lying on the table as in the match). Seen from higher up, the far rim ran behind the wrists and the
// hands read as lying flat on the wood.
const ELEV = { table: 38, close: 26 };
// Centre of the duel plane: hands held out over the table centre, high enough that the far rim passes
// below the guard on screen, so the hands read against the navy (held up in the air, not lying at the rim).
// The low "close" camera sees the far rim lower, so it needs less height.
const ORIGIN = new THREE.Vector3(0, 4.0, -0.4);
const ORIGIN_Y = { table: 4.0, close: 2.75 };
// The duel hands are about twice the app's seat hands relative to the table, so particles scale with them.
const FX = 1.6;
const GHOSTS = [
  { lag: 26, opacity: 0.42 },
  { lag: 52, opacity: 0.26 },
  { lag: 78, opacity: 0.14 },
];
const GREEN = new THREE.Color("#2ed38f");
const WHITE = new THREE.Color("#ffffff");
const B = TIMING.beats;

const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;

export const DEFAULT_CONFIG = Object.freeze({
  guard: "two", // "two" = both hands pressed palm to palm, "one" = a single blade hand
  slapFrom: "side", // "side" | "above"
  camera: "table", // "table" | "close"
  reducedMotion: false,
  hands: { slapper: CLASSIC_HAND, defender: CLASSIC_HAND },
});

export class Stage {
  constructor(canvas, { bus, clock }) {
    this.canvas = canvas;
    this.bus = bus;
    this.clock = clock;
    this.config = { ...DEFAULT_CONFIG, reducedMotion: !!clock.reducedMotion };
    this.safe = { top: 0.22, bottom: 0.32 };
    this.phase = { phase: "setup", at: clock.now(), spec: null, result: null };
    this.press = { slapper: null, defender: null };
    this.liveAt = null;
    this.liveEl = 0;
    this.shake = 0;
    this.pulse = { at: -1e9, peak: 0, pos: new THREE.Vector3() };
    this.parallax = new THREE.Vector2();
    this.parallaxTarget = new THREE.Vector2();
    this.rng = mulberry32(20261004);
    this.cssW = 0;
    this.cssH = 0;
    this.dpr = 0;
    this.isReady = false;
    this.frame = null; // smoothed framing {elev, oy, x0, x1, y0, y1, top, bottom}
    this.elev = { ...ELEV }; // camera elevations (degrees), per instance so a lab can tune them
    this.originY = { ...ORIGIN_Y };
    this.origin = ORIGIN.clone();
    this.safeManual = false; // true once setSafeArea() is called; until then the stage measures the HUD itself
    this.R = new THREE.Vector3(1, 0, 0);
    this.U = new THREE.Vector3(0, 1, 0);
    this.tmp = new THREE.Vector3();
    this.tmp2 = new THREE.Vector3();
    this.tmp3 = new THREE.Vector3();
    this.tmp4 = new THREE.Vector3();
    this.outline = { guard: null, slap: null }; // opaque-edge points (uv) of each sprite, for bounds()

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap is removed in r186; radius keeps it soft
    this.renderer.setClearColor(0x000000, 0);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 200);

    this.glowTex = glowTexture();
    this.shadowTex = shadowTexture();
    this.buildLights();
    this.buildTable();
    this.buildFx();
    this.buildActors();
    this.A = { guard: CLASSIC_HAND.anchors.guardTwo, slap: CLASSIC_HAND.anchors.slapSide };
    this.shown = { guard: null, slap: null };
    this.ctx = this.makeCtx();
    this.blend = null;

    this.listen();
    this.ready = this.preload().then(() => {
      this.applySkins();
      this.ctx = this.makeCtx();
      this.isReady = true;
      this.syncSize();
      this.draw(this.clock.now());
    });
  }

  // ---------------------------------------------------------------- build (port of TableWorld)

  buildLights() {
    this.scene.add(new THREE.HemisphereLight(0xa8b8ff, 0x3b2410, 0.75));
    const key = new THREE.DirectionalLight(0xffe2b0, 2.1);
    key.position.set(3.5, 10, 5.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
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

  buildTable() {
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
    rim.castShadow = true;
    this.scene.add(rim);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(9, 48), new THREE.ShadowMaterial({ opacity: 0.45 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.46;
    ground.receiveShadow = true;
    this.scene.add(ground);
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.glowTex, color: 0x2a5cff, transparent: true, opacity: 0.18, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    halo.scale.set(13, 13, 1);
    halo.position.set(0, -1.2, -1);
    // Drawn first and never depth-tested, so the table always covers it. (As a depth-tested billboard it
    // cuts through the table top and leaves a hard seam on the low "close" camera.)
    halo.material.transparent = false;
    halo.material.depthTest = false;
    halo.renderOrder = -10;
    this.scene.add(halo);
  }

  buildFx() {
    const rnd = mulberry32(46);
    // dust / spark burst pool
    const N = 260;
    const pos = new Float32Array(N * 3).fill(-99);
    const col = new Float32Array(N * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ size: 0.22 * FX, map: this.glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    points.frustumCulled = false;
    points.renderOrder = 9;
    this.scene.add(points);
    this.dust = { points, pos, vel: new Float32Array(N * 3), col, life: new Float32Array(N), next: 0 };

    // confetti (you dodged / landed a Perfect)
    const CN = 160;
    const mesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.16 * FX, 0.09 * FX),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false }),
      CN,
    );
    const palette = [0x2ed38f, 0xf6c744, 0xf05d4e, 0xfff9ee, 0x38bdf8, 0xd9a441].map((c) => new THREE.Color(c));
    for (let i = 0; i < CN; i++) mesh.setColorAt(i, palette[i % palette.length]);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 3; // behind the glows (4) and the hand sprites (5..7): it never buries the hands
    this.scene.add(mesh);
    this.confetti = {
      mesh,
      pos: Array.from({ length: CN }, () => new THREE.Vector3()),
      vel: Array.from({ length: CN }, () => new THREE.Vector3()),
      rot: Array.from({ length: CN }, () => new THREE.Euler()),
      spin: Array.from({ length: CN }, () => new THREE.Vector3()),
      until: 0,
    };

    // fireflies (seeded, so every capture is identical)
    const F = 46;
    const fpos = new Float32Array(F * 3);
    const fcol = new Float32Array(F * 3);
    const base = new Float32Array(F * 4);
    const cols = [new THREE.Color(0x2ed38f), new THREE.Color(0xf6c744), new THREE.Color(0xffb27a)];
    for (let i = 0; i < F; i++) {
      const a = rnd() * Math.PI * 2;
      const r = 3 + rnd() * 4;
      base.set([Math.cos(a) * r, 0.6 + rnd() * 3.2, Math.sin(a) * r - 1, rnd() * 10], i * 4);
      const c = cols[i % cols.length];
      fcol.set([c.r * 0.7, c.g * 0.7, c.b * 0.7], i * 3);
    }
    const fgeo = new THREE.BufferGeometry();
    fgeo.setAttribute("position", new THREE.BufferAttribute(fpos, 3));
    fgeo.setAttribute("color", new THREE.BufferAttribute(fcol, 3));
    const fpoints = new THREE.Points(
      fgeo,
      new THREE.PointsMaterial({ size: 0.16 * FX, map: this.glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    fpoints.frustumCulled = false;
    this.scene.add(fpoints);
    this.fireflies = { points: fpoints, base };
  }

  /** Sprite hands (like TableWorld.makeSeat): glow behind, sprite, blob shadow on the table, plus swing ghosts. */
  buildActors() {
    const actor = (order) => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false }));
      sprite.renderOrder = order;
      sprite.visible = false;
      // The glow is a halo of the hand's own silhouette (set with the skin). Not tone mapped: through ACES
      // the additive green washed out to a pale haze.
      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: this.glowTex, transparent: true, opacity: 0, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false }),
      );
      glow.renderOrder = 4;
      const shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false }),
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.renderOrder = 1;
      this.scene.add(glow, sprite, shadow);
      return { sprite, glow, shadow, glowColor: new THREE.Color(), glowOpacity: 0, halo: null };
    };
    this.guard = actor(5);
    this.slap = actor(7);
    this.ghosts = GHOSTS.map(() => {
      // a touch brighter and warmer than the hand, so the trail reads as motion smear over the navy
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false, opacity: 0, color: new THREE.Color(1.3, 1.18, 1.05) }));
      s.renderOrder = 6;
      s.visible = false;
      this.scene.add(s);
      return s;
    });
  }

  // ---------------------------------------------------------------- skins

  handsCfg() {
    const h = this.config.hands || {};
    return { slapper: h.slapper || CLASSIC_HAND, defender: h.defender || CLASSIC_HAND };
  }

  urls() {
    const k = this.handsCfg();
    const gk = this.config.guard === "one" ? "guardOne" : "guardTwo";
    return { guard: k.defender[gk], slap: k.slapper.slapSide, guardA: k.defender.anchors[gk], slapA: k.slapper.anchors.slapSide, tiers: { slapper: k.slapper.tier, defender: k.defender.tier } };
  }

  async preload() {
    const k = this.handsCfg();
    const urls = new Set([k.slapper.slapSide, k.defender.guardTwo, k.defender.guardOne]);
    await Promise.all([...urls].map((u) => loadTexture(u)));
  }

  /** Point the sprites at the current skins (swap live). Anchors switch together with their texture. */
  applySkins() {
    const u = this.urls();
    const set = (role, actor, url, A) => {
      const t = peekTexture(url);
      if (!t) {
        loadTexture(url).then(
          () => {
            this.applySkins();
            this.ctx = this.makeCtx();
            this.requestRender();
          },
          (e) => console.warn("[duel] sprite failed to load", url, e),
        );
        return;
      }
      if (this.shown[role] === url) return;
      this.shown[role] = url;
      const m = actor.sprite.material;
      const first = !m.map;
      m.map = t;
      if (first) m.needsUpdate = true;
      actor.sprite.visible = true;
      actor.halo = haloTexture(t.image);
      actor.glow.material.map = actor.halo.tex;
      this.outline[role] = outlineOf(t.image);
      this.A = { ...this.A, [role]: A };
      if (role === "slap") for (const g of this.ghosts) {
        const first2 = !g.material.map;
        g.material.map = t;
        if (first2) g.material.needsUpdate = true;
      }
    };
    set("guard", this.guard, u.guard, u.guardA);
    set("slap", this.slap, u.slap, u.slapA);
    this.tier = {
      slapper: new THREE.Color(TIER_COLORS[u.tiers.slapper] || "#9aa3c7"),
      defender: new THREE.Color(TIER_COLORS[u.tiers.defender] || "#9aa3c7"),
    };
  }

  /** Resolves once every sprite for the configured hands is loaded (both roles, both guards). */
  loaded() {
    return this.preload().then(() => this.applySkins());
  }

  // ---------------------------------------------------------------- state from the bus

  rm() {
    return !!(this.config.reducedMotion || this.clock.reducedMotion);
  }

  makeCtx() {
    const p = this.phase;
    const outcome = p.result?.outcome ?? null;
    return {
      phase: p.phase,
      at: p.at,
      slapFrom: this.config.slapFrom === "above" ? "above" : "side",
      outcome,
      intensity: p.result?.intensity ?? 0,
      winner: C.winnerOf(outcome),
      liveAt: this.liveAt ?? p.at,
      liveEl: this.liveEl,
      press: { ...this.press },
      A: { guard: this.A.guard, slap: this.A.slap },
      close: this.config.camera === "close",
      rm: this.rm(),
      tableY: this.tableY(),
    };
  }

  /**
   * Highest plane y (at the above whiff's x) whose screen point is on the wood, just inside the far rim, in
   * the framing used for the resolve. The above whiff smacks down there, so it lands on the table on screen.
   */
  tableY(x = -1.2, inset = 0.6) {
    if (!this.isReady || !this.cssW) return null;
    const now = this.clock.now();
    this.updateCamera(now, this.frameTarget(now, true));
    const cam = this.camera.position;
    const w = new THREE.Vector3();
    let out = null;
    for (let y = 2; y > -4; y -= 0.02) {
      this.planeToWorld({ x, y }, w);
      if (w.y >= cam.y - 1e-3) continue;
      const k = (cam.y - 0.02) / (cam.y - w.y);
      const hx = cam.x + (w.x - cam.x) * k;
      const hz = cam.z + (w.z - cam.z) * k;
      if (hz < 0 && Math.hypot(hx, hz) <= TABLE_R - inset) {
        out = y;
        break;
      }
    }
    this.updateCamera(now);
    return out;
  }

  startBlend(from, ms) {
    this.blend = ms > 0 && from ? { from, at: this.clock.now(), ms } : null;
  }

  listen() {
    const bus = this.bus;
    this.off = [
      bus.on("duel:config", (cfg) => {
        const old = this.ctx;
        const prev = this.config;
        this.config = { ...this.config, ...cfg };
        // warm every sprite of both hands so a role or guard swap never shows a stale skin
        this.preload().catch((e) => console.warn("[duel] sprite preload failed", e));
        this.applySkins();
        this.ctx = this.makeCtx();
        if (prev.slapFrom !== this.config.slapFrom || prev.guard !== this.config.guard || prev.camera !== this.config.camera) this.startBlend(old, 260);
        this.requestRender();
      }),
      bus.on("duel:phase", (e) => {
        const old = this.ctx;
        if (e.config) this.config = { ...this.config, ...e.config };
        if (e.phase === "intro" || e.phase === "setup") {
          this.press = { slapper: null, defender: null };
          this.liveAt = null;
          this.liveEl = 0;
          this.clearConfetti(); // never carry the last duel's party into the next one
        }
        if (e.phase === "live") this.liveAt = e.at;
        if (e.phase === "resolve") this.liveEl = this.liveAt != null ? e.at - this.liveAt : TIMING.windowMs;
        this.phase = { phase: e.phase, at: e.at, spec: e.spec || null, result: e.result || null };
        this.applySkins();
        this.ctx = this.makeCtx();
        const ms = { setup: 320, intro: 260, result: 320 }[e.phase] || 0;
        this.startBlend(old, ms);
        if (e.phase === "intro" || e.phase === "live") queueMicrotask(() => this.measureSafe());
      }),
      bus.on("duel:press", (e) => {
        if (!e || !(e.role in this.press)) return;
        this.press[e.role] = e.at;
        this.ctx = this.makeCtx();
      }),
      bus.on("duel:beat", (e) => this.onBeat(e)),
    ];
    this.ro = new ResizeObserver(() => {
      if (this.syncSize()) {
        this.measureSafe();
        this.requestRender();
      }
    });
    this.ro.observe(this.canvas);
    this.onPointer = (e) => {
      const r = this.canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      this.parallaxTarget.set(clamp(((e.clientX - r.left) / r.width) * 2 - 1, -1, 1), clamp(-((e.clientY - r.top) / r.height) * 2 + 1, -1, 1));
    };
    window.addEventListener("pointermove", this.onPointer, { passive: true });
    this.offTick = this.clock.onTick((now, dt) => this.tick(now, dt));
    this.offRender = this.clock.onRender((now) => this.renderFrame(now));
  }

  /** In capture mode nothing renders between __advance calls; re-render on visual changes so a shot is current. */
  requestRender() {
    if (this.isReady && this.clock.capture) this.renderFrame(this.clock.now());
  }

  onBeat(e) {
    if (!this.isReady || !this.cssW) return;
    const now = this.clock.now();
    this.updateCamera(now);
    const rm = this.rm();
    const I = e.intensity || 0;
    const slapCol = "#" + this.tier.slapper.getHexString();
    if (e.name === "impact") {
      if (e.kind === "hit" || e.kind === "glance") {
        const hit = e.kind === "hit";
        const p = this.planeToWorld(this.contactPlane(now), new THREE.Vector3());
        if (!rm) {
          this.shake = Math.max(this.shake, hit ? 0.5 + I : 0.35);
          this.burst(p, slapCol, hit ? Math.round(16 + 14 * I) : 8);
        }
        this.pulse = { at: now, peak: hit ? 9 + 4 * I : 4, pos: p };
      }
    } else if (e.name === "tableHit") {
      const p = this.onTable(this.slapPalmPlane(now), 0.2);
      if (!rm) {
        this.shake = Math.max(this.shake, 0.6);
        this.burst(p, slapCol, 18, true);
      }
      this.pulse = { at: now, peak: 6, pos: p };
    } else if (e.name === "stamp") {
      const ctx = this.ctx;
      if (!rm && ctx.winner && ctx.outcome !== "NoSlap") {
        const w = ctx.winner === "slapper" ? this.slapCentre(now) : this.guardCentre(now);
        this.burst(this.planeToWorld(w, new THREE.Vector3()), "#2ed38f", 14);
      }
    } else if (e.name === "settle") {
      // Like TableWorld's "done" beat: confetti only once the action is over, and only when YOU dodged or
      // landed a Perfect. It erupts from the table centre, behind the hands.
      const ctx = this.ctx;
      const spec = this.phase.spec;
      const res = this.phase.result;
      if (!rm && spec && res) {
        const youDodged = ctx.outcome === "Dodged" && spec.you === "defender";
        const youPerfect = ctx.outcome === "Hit" && spec.you === "slapper" && res.slapper?.rating === "Perfect";
        if (youDodged || youPerfect) this.launchConfetti();
      }
    }
  }

  // ---------------------------------------------------------------- framing

  setSafeArea({ top, bottom } = {}) {
    this.safeManual = true;
    if (typeof top === "number") this.safe.top = clamp(top, 0, 0.6);
    if (typeof bottom === "number") this.safe.bottom = clamp(bottom, 0, 0.6);
    this.requestRender();
  }

  /**
   * Nobody calls setSafeArea() yet (SPEC: optional), so the stage measures the duel HUD itself while it is
   * showing (intro/live): the band runs from under the plank + instruction line to the top of the gauge.
   * The values are kept for the other phases, so the camera never re-frames when the setup card or the
   * result panel opens. Without that HUD (lab pages) it keeps the SPEC defaults.
   */
  measureSafe() {
    if (this.safeManual) return;
    const frame = this.canvas.parentElement;
    const H = this.canvas.offsetHeight;
    if (!frame || !H) return;
    const visible = (el) => el && !el.hidden && el.offsetParent && el.offsetHeight > 0;
    const yIn = (el) => {
      let y = 0;
      for (let e = el; e && e !== frame; e = e.offsetParent) y += e.offsetTop;
      return y - this.canvas.offsetTop;
    };
    const tops = [...frame.querySelectorAll(".ui-hud .ui-score, .ui-hud .ui-plank, .ui-hud .ui-instr")].filter(visible);
    const bottom = frame.querySelector(".ui-bottom");
    if (!tops.length || !visible(bottom)) return;
    const top = Math.max(...tops.map((el) => yIn(el) + el.offsetHeight)) / H;
    const bot = 1 - (yIn(bottom) + 16) / H; // the gauge's fade-in padding is free space
    if (!(top > 0.05 && top < 0.5 && bot > 0.1 && bot < 0.6)) return;
    this.safe.top = top;
    this.safe.bottom = bot;
  }

  /** The hands are in action (Ready through the settle): the "close" camera pushes in on them. */
  inAction(now) {
    const p = this.phase;
    if (p.phase === "intro" || p.phase === "live") return true;
    return p.phase === "resolve" && now - p.at < B.settle;
  }

  /** Where the camera is heading. `act` forces the in-action framing (for the live bounds and the resolve). */
  frameTarget(now = this.clock.now(), act = null) {
    const close = this.config.camera === "close";
    const inAct = act ?? this.inAction(now);
    const b = close ? (inAct ? C.L.boxes.closeAct : C.L.boxes.closeIdle) : C.L.boxes.table;
    return {
      elev: close ? this.elev.close : this.elev.table,
      oy: close ? this.originY.close : this.originY.table,
      x0: b.x0,
      x1: b.x1,
      y0: b.y0,
      y1: b.y1,
      top: this.safe.top,
      bottom: this.safe.bottom,
      pinK: close ? 1 : 0,
    };
  }

  /** Plane y of the guard's top edge in its held pose (the pivot of the close push-in). */
  guardTopY() {
    return C.anchorAt(C.L.set, this.A.guard, this.sizes().guard, this.A.guard.top).y;
  }

  syncSize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    if (!w || !h) return false;
    if (w === this.cssW && h === this.cssH && dpr === this.dpr) return false;
    this.cssW = w;
    this.cssH = h;
    this.dpr = dpr;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    return true;
  }

  /** Camera = TableWorld's (elevation, sway, parallax, decaying shake), distance fitted so the duel sits in the free band. */
  updateCamera(now, f = null) {
    if (!this.frame) this.frame = this.frameTarget(now);
    f = f || this.frame;
    this.origin.y = f.oy;
    const w = this.cssW || 390;
    const h = this.cssH || 844;
    const aspect = w / h;
    const cam = this.camera;
    cam.aspect = aspect;
    const e = THREE.MathUtils.degToRad(f.elev);
    const box = f;
    const tv = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const band = Math.max(0.2, 1 - f.top - f.bottom);
    // Distance that fits a box in the free band, and where plane y = 0 then sits on screen (the band
    // centre, nudged so the whole box stays in the band).
    const fit = (b) => {
      const Dw = (b.x1 - b.x0) / (2 * tv * aspect * 0.98);
      const Dh = (b.y1 - b.y0) / (2 * tv * band * 0.94);
      const D = Math.max(Dw, Dh, 6);
      const pxu = h / 2 / (D * tv);
      const m = 0.015 * h;
      const yMin = f.top * h + m + b.y1 * pxu;
      const yMax = (1 - f.bottom) * h - m + b.y0 * pxu;
      const y0 = (f.top + band * 0.5) * h;
      return { D, pxu, yRest: yMin <= yMax ? clamp(y0, yMin, yMax) : (yMin + yMax) / 2 };
    };
    const { D, pxu, yRest: y0 } = fit(box);
    let yRest = y0;
    if (f.pinK > 0) {
      // "close" pushes in (and pulls back) about the guard's top edge: it stays at the same height on screen,
      // so the defender's name tag above it is right all the way through the camera move.
      const act = fit(C.L.boxes.closeAct);
      const Y = this.guardTopY();
      yRest = lerp(yRest, act.yRest - Y * act.pxu + Y * pxu, f.pinK);
    }

    const O = this.origin;
    const target = this.tmp.set(O.x + (box.x0 + box.x1) / 2, O.y, O.z);
    const rm = this.rm();
    const t = now / 1000;
    const sc = D / 12; // TableWorld's sway/shake numbers were tuned for a ~12 unit camera distance
    const sway = rm ? 0 : Math.sin(t * 0.35) * 0.18 * sc;
    const px = rm ? 0 : this.parallax.x * 0.35 * sc;
    const py = rm ? 0 : this.parallax.y * 0.2 * sc;
    cam.position.set(target.x + sway + px, target.y + D * Math.sin(e) + py, target.z + D * Math.cos(e));
    cam.up.set(0, 1, 0);
    cam.lookAt(target);
    cam.updateMatrixWorld();
    this.R.setFromMatrixColumn(cam.matrixWorld, 0);
    this.U.setFromMatrixColumn(cam.matrixWorld, 1);
    if (this.shake > 0 && !rm) {
      // decaying random shake, seeded by the frame time so captures repeat exactly
      const r = mulberry32(Math.floor(now / (1000 / 60)) * 2654435761);
      const a = this.shake * 0.18 * sc * 0.5; // about ±7 px at a full-power slap, gone in ~0.4 s
      cam.position.addScaledVector(this.R, (r() - 0.5) * a).addScaledVector(this.U, (r() - 0.5) * a);
      cam.updateMatrixWorld();
    }
    cam.setViewOffset(w, h, 0, h / 2 - yRest, w, h);
    cam.updateProjectionMatrix();
    this.D = D;
    this.pxu = pxu;
  }

  planeToWorld(p, out) {
    return out.copy(this.origin).addScaledVector(this.R, p.x).addScaledVector(this.U, p.y);
  }

  /** The point on the table top (world y = h) that sits exactly behind plane point `p` on screen. */
  onTable(p, h = 0.02, out = new THREE.Vector3()) {
    const w = this.planeToWorld(p, out);
    const cam = this.camera.position;
    const k = (cam.y - h) / Math.max(1e-3, cam.y - w.y);
    return out.set(cam.x + (w.x - cam.x) * k, h, cam.z + (w.z - cam.z) * k);
  }

  toCss(world) {
    const v = this.tmp.copy(world).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * this.cssW, y: (-v.y * 0.5 + 0.5) * this.cssH };
  }

  // ---------------------------------------------------------------- poses

  pose(role, now) {
    const ctx = this.ctx;
    ctx.rm = this.rm();
    let p = C.poseFor(role, ctx, now);
    const b = this.blend;
    if (b) {
      const k = (now - b.at) / b.ms;
      if (k >= 1) {
        if (now === this.clock.now()) this.blend = null;
      } else {
        const from = C.poseFor(role, b.from, b.at);
        p = C.mix(from, p, C.easeOut(C.clamp01(k)));
      }
    }
    return p;
  }

  sizes() {
    return { guard: C.sizeOf(this.A.guard, C.L.guardLen), slap: C.sizeOf(this.A.slap, C.L.slapLen) };
  }

  guardCentre(now) {
    return C.anchorAt(this.pose("guard", now), this.A.guard, this.sizes().guard, C.guardUV(this.A.guard, "center"));
  }

  slapCentre(now) {
    return C.anchorAt(this.pose("slapper", now), this.A.slap, this.sizes().slap, C.slapUV(this.A.slap, "center"));
  }

  slapPalmPlane(now) {
    return C.anchorAt(this.pose("slapper", now), this.A.slap, this.sizes().slap, this.A.slap.palm);
  }

  /** The contact point in plane units: strike/top on the guard; for a glance or whiff, where the palm meets/passes. */
  contactPlane(now) {
    const ctx = this.ctx;
    const above = ctx.slapFrom === "above";
    if (ctx.phase === "resolve" && (ctx.outcome === "Dodged" || ctx.outcome === "Glancing")) return C.swingTarget(ctx).point;
    // a hit lands where the swing aims (side: a touch toward the knuckles from `strike`; above: `top`)
    const uv = ctx.outcome === "Hit" && ctx.phase === "resolve" ? C.hitUV(ctx) : C.guardUV(this.A.guard, above ? "top" : "strike");
    return C.anchorAt(this.pose("guard", now), this.A.guard, this.sizes().guard, uv);
  }

  // ---------------------------------------------------------------- per tick (fixed 60 Hz in capture)

  tick(now, dtMs) {
    if (!this.isReady) return;
    const dt = Math.min(0.05, dtMs / 1000);
    const rm = this.rm();
    // framing eases between cameras and safe areas
    const tgt = this.frameTarget(now);
    if (!this.frame) this.frame = { ...tgt };
    const kf = rm ? 1 : 1 - Math.exp(-dtMs / 140);
    const kz = rm ? 1 : 1 - Math.exp(-dtMs / 150); // the close push-in at Ready / pull-back at the settle
    for (const key of ["elev", "oy", "top", "bottom", "pinK"]) this.frame[key] = lerp(this.frame[key], tgt[key], kf);
    for (const key of ["x0", "x1", "y0", "y1"]) this.frame[key] = lerp(this.frame[key], tgt[key], kz);
    // pointer parallax (TableWorld sets it directly; eased here so it never pops)
    this.parallax.lerp(this.parallaxTarget, 1 - Math.exp(-dtMs / 160));
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 3.2);
    this.updateGlows(now);
    this.updateFx(now, dt);
  }

  glowTarget(role, now) {
    const ctx = this.ctx;
    const el = now - ctx.at;
    const tier = role === "slapper" ? this.tier.slapper : this.tier.defender;
    let op = ctx.phase === "intro" || ctx.phase === "live" ? 0.38 : 0.3;
    const col = tier.clone();
    const pressAt = this.press[role];
    if (pressAt != null && (ctx.phase === "live" || ctx.phase === "resolve") && now - pressAt < 320 && now >= pressAt) {
      const pulse = Math.sin(((now - pressAt) / 320) * Math.PI);
      op = Math.max(op, pulse * 0.95);
      col.lerp(WHITE, pulse * 0.8);
    }
    if ((ctx.phase === "resolve" && el >= B.impact) || ctx.phase === "result") {
      if (ctx.winner === role) {
        // TableWorld's "done" cue (0.75 ± 0.2), a touch stronger: the duel's navy is lighter than the match's
        op = 0.85 + Math.sin((now / 1000) * 6) * 0.15;
        col.copy(GREEN);
      } else if (ctx.winner) op = 0.12;
    }
    return { op, col };
  }

  updateGlows(now) {
    for (const [role, actor] of [["slapper", this.slap], ["defender", this.guard]]) {
      const g = this.glowTarget(role, now);
      actor.glowOpacity = lerp(actor.glowOpacity, g.op, 0.25);
      actor.glowColor.lerp(g.col, 0.25);
    }
  }

  burst(at, color, count, fromTable = false) {
    const d = this.dust;
    const c = new THREE.Color(color);
    const rnd = this.rng;
    for (let i = 0; i < count; i++) {
      const j = d.next;
      d.next = (d.next + 1) % d.life.length;
      d.pos.set(
        [at.x + (rnd() - 0.5) * 0.6 * FX, fromTable ? 0.15 + rnd() * 0.2 : at.y + (rnd() - 0.5) * 0.4, at.z + (rnd() - 0.5) * 0.6 * FX],
        j * 3,
      );
      const a = rnd() * Math.PI * 2;
      const sp = (1.5 + rnd() * 2.5) * FX;
      d.vel.set([Math.cos(a) * sp, (1.5 + rnd() * 2.8) * FX, Math.sin(a) * sp], j * 3);
      d.col.set([c.r, c.g, c.b], j * 3);
      d.life[j] = 0.7 + rnd() * 0.5;
    }
  }

  /** TableWorld.launchConfetti: from the table centre, low (under the hands), so it rises behind them. */
  launchConfetti() {
    const cf = this.confetti;
    const rnd = this.rng;
    cf.mesh.visible = true;
    cf.until = this.clock.now() + 3600;
    for (let i = 0; i < cf.pos.length; i++) {
      cf.pos[i].set((rnd() - 0.5) * 2, 0.3 + rnd() * 0.5, -0.6 + (rnd() - 0.5) * 2);
      const a = rnd() * Math.PI * 2;
      const sp = (2 + rnd() * 4) * FX * 0.8;
      cf.vel[i].set(Math.cos(a) * sp, (5 + rnd() * 4) * FX * 0.8, Math.sin(a) * sp);
      cf.rot[i].set(rnd() * 6, rnd() * 6, rnd() * 6);
      cf.spin[i].set((rnd() - 0.5) * 12, (rnd() - 0.5) * 12, (rnd() - 0.5) * 12);
    }
  }

  clearConfetti() {
    this.confetti.mesh.visible = false;
    this.confetti.until = 0;
  }

  updateFx(now, dt) {
    const d = this.dust;
    let alive = false;
    const g = 9 * FX;
    for (let i = 0; i < d.life.length; i++) {
      if (d.life[i] <= 0) continue;
      alive = true;
      d.life[i] -= dt;
      d.vel[i * 3 + 1] -= g * dt;
      d.pos[i * 3] += d.vel[i * 3] * dt;
      d.pos[i * 3 + 1] = Math.max(0.05, d.pos[i * 3 + 1] + d.vel[i * 3 + 1] * dt);
      d.pos[i * 3 + 2] += d.vel[i * 3 + 2] * dt;
      const f = Math.max(0, d.life[i]) / 1.2;
      d.col[i * 3] *= 0.97 + f * 0.03;
      d.col[i * 3 + 1] *= 0.97 + f * 0.03;
      d.col[i * 3 + 2] *= 0.97 + f * 0.03;
      if (d.life[i] <= 0) d.pos[i * 3 + 1] = -99;
    }
    if (alive || this.dustWasAlive) {
      d.points.geometry.attributes.position.needsUpdate = true;
      d.points.geometry.attributes.color.needsUpdate = true;
    }
    this.dustWasAlive = alive;
    const cf = this.confetti;
    if (cf.mesh.visible) {
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const one = new THREE.Vector3(1, 1, 1);
      for (let i = 0; i < cf.pos.length; i++) {
        cf.vel[i].y -= 6 * FX * 0.8 * dt;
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
      if (now > cf.until || this.rm()) cf.mesh.visible = false;
    }
  }

  // ---------------------------------------------------------------- per frame

  placeActor(actor, pose, A, H, glowOpacity, contact = 0) {
    const size = C.sizeOf(A, H);
    const s = actor.sprite;
    s.center.set(A.wrist[0], 1 - A.wrist[1]);
    s.scale.set(size.w * pose.sx, size.h * pose.sy, 1);
    s.material.rotation = pose.rot;
    this.planeToWorld(pose, s.position);
    const red = clamp(pose.red || 0, 0, 1);
    const dim = pose.dim ?? 1;
    s.material.color.setRGB(dim, dim * (1 - 0.55 * red), dim * (1 - 0.6 * red));
    // glow: the hand's own silhouette halo, pivoting with the hand (like TableWorld's glow behind a seat)
    const gw = actor.glow;
    const pad = actor.halo?.pad || [0.2, 0.35];
    gw.center.set((pad[0] + A.wrist[0]) / (1 + 2 * pad[0]), 1 - (pad[1] + A.wrist[1]) / (1 + 2 * pad[1]));
    gw.scale.set(size.w * (1 + 2 * pad[0]) * pose.sx, size.h * (1 + 2 * pad[1]) * pose.sy, 1);
    gw.position.copy(s.position);
    gw.material.rotation = pose.rot;
    gw.material.opacity = glowOpacity;
    gw.material.color.copy(actor.glowColor);
    gw.visible = glowOpacity > 0.005 && s.visible;
    // blob shadow shrinks as the hand lifts (TableWorld numbers). When the hand is ON the wood (an above
    // whiff smacking the table), the shadow slides under it on screen, full size, so the two meet.
    const c = C.anchorAt(pose, A, size, [(A.tips[0] + A.wrist[0]) / 2, A.wrist[1]]);
    const wc = this.planeToWorld(c, this.tmp4);
    let sxz = this.tmp2.set(wc.x * 0.98, 0.02, wc.z * 0.98);
    let hy = wc.y;
    if (contact > 0) {
      const t = this.onTable(c, 0.02, this.tmp3);
      sxz.lerp(t, contact);
      hy = lerp(wc.y, 0.8, contact);
    }
    const sh = clamp(1.3 - (hy - 0.8) * 0.35, 0.5, 1.3);
    const len = Math.max(0.45, Math.abs(Math.cos(pose.rot)));
    actor.shadow.position.copy(sxz);
    actor.shadow.scale.set(size.w * 0.62 * len * sh, 1.25 * sh, 1);
    actor.shadow.material.opacity = clamp(1 - (hy - 0.8) * 0.4, 0.25, 1) * 0.85;
    actor.shadow.visible = s.visible;
  }

  renderFrame(now) {
    if (!this.isReady) return;
    if (this.clock.capture) {
      // Capture steps many ticks per script call (e.g. {until} loops); draw once, with the latest time.
      if (!this.drawQueued) {
        this.drawQueued = true;
        queueMicrotask(() => {
          this.drawQueued = false;
          this.draw(this.clock.now());
        });
      }
      return;
    }
    this.draw(now);
  }

  draw(now) {
    this.syncSize();
    if (!this.cssW || !this.cssH) return;
    this.updateCamera(now);
    const gp = this.pose("guard", now);
    const sp = this.pose("slapper", now);
    this.placeActor(this.guard, gp, this.A.guard, C.L.guardLen, this.guard.glowOpacity);
    this.placeActor(this.slap, sp, this.A.slap, C.L.slapLen, this.slap.glowOpacity, this.tableContact(now));
    // swing ghost trail: fading copies of the slapper a few ms behind (like the app's slap art)
    const env = C.ghostEnvelope(this.ctx, now - this.ctx.at);
    const sSize = C.sizeOf(this.A.slap, C.L.slapLen);
    GHOSTS.forEach((g, i) => {
      const s = this.ghosts[i];
      s.visible = env > 0.001 && this.slap.sprite.visible;
      if (!s.visible) return;
      const p = this.pose("slapper", now - g.lag);
      s.center.set(this.A.slap.wrist[0], 1 - this.A.slap.wrist[1]);
      s.scale.set(sSize.w * p.sx, sSize.h * p.sy, 1);
      s.material.rotation = p.rot;
      s.material.opacity = env * g.opacity;
      this.planeToWorld(p, s.position);
    });
    // centre light: pulses on impact, glows while the outcome plays (TableWorld: 6 ± 1.5)
    const ctx = this.ctx;
    const el = now - ctx.at;
    const pl = this.pulse;
    const since = now - pl.at;
    let li = since >= 0 ? pl.peak * Math.exp(-since / 420) : 0;
    if (ctx.phase === "resolve" && el > B.impact && el < B.settle + 400 && (ctx.outcome === "Hit" || ctx.outcome === "Glancing"))
      li += (ctx.outcome === "Hit" ? 4 : 2) * (1 - C.clamp01((el - B.settle) / 400)) + Math.sin((now / 1000) * 8) * 1.2;
    this.centerLight.intensity = Math.max(0, li);
    if (since >= 0 && since < 2500) this.centerLight.position.set(pl.pos.x, pl.pos.y + 0.6, pl.pos.z + 0.4);
    // fireflies
    const t = now / 1000;
    const f = this.fireflies;
    const pos = f.points.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const ph = f.base[i * 4 + 3];
      pos.setXYZ(i, f.base[i * 4] + Math.sin(t * 0.4 + ph) * 0.6, f.base[i * 4 + 1] + Math.sin(t * 0.7 + ph * 2) * 0.35, f.base[i * 4 + 2] + Math.cos(t * 0.3 + ph) * 0.6);
    }
    pos.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
  }

  /** 0..1: how much the slapper is ON the table (an above whiff, from the smack until it pulls away). */
  tableContact(now) {
    const ctx = this.ctx;
    if (ctx.phase !== "resolve" || ctx.outcome !== "Dodged" || ctx.slapFrom !== "above") return 0;
    const el = now - ctx.at;
    return C.clamp01((el - (B.tableHit - 50)) / 50) * (1 - C.clamp01((el - 640) / 180));
  }

  // ---------------------------------------------------------------- public helpers for the UI

  /**
   * Canvas CSS px for "contact" | "slapper" | "defender" | "coinsFrom".
   * "slapper"/"defender" are the hands' resting centres (stable anchors for name tags), in the framing the
   * camera is heading to (the "close" camera pushes in at Ready, so the tags land where the hands will be);
   * "coinsFrom" follows the defender's hand; "contact" is where the palm lands (or where the swing passes).
   */
  project(what) {
    if (!this.isReady || !this.cssW) return null;
    const now = this.clock.now();
    const sz = this.sizes();
    let p;
    if (what === "slapper" || what === "defender") {
      p = what === "slapper"
        ? C.anchorAt(C.L.home.slapper, this.A.slap, sz.slap, C.slapUV(this.A.slap, "center"))
        : C.anchorAt(C.L.home.guard, this.A.guard, sz.guard, C.guardUV(this.A.guard, "center"));
      this.updateCamera(now, this.frameTarget(now));
      const out = this.toCss(this.planeToWorld(p, new THREE.Vector3()));
      this.updateCamera(now);
      return out;
    }
    this.updateCamera(now);
    if (what === "contact") p = this.contactPlane(now);
    else if (what === "coinsFrom") p = this.guardCentre(now);
    else return null;
    return this.toCss(this.planeToWorld(p, new THREE.Vector3()));
  }

  /**
   * Bounding box of a hand's opaque pixels ("slapper" | "defender") in canvas CSS px, for placing name tags.
   * - mode "rest" (default): the resting pose, in the framing the camera is heading to.
   * - mode "live": every pose the hand holds from Ready through the live window (the Set, the wind-up and
   *   its creep, the shiver and the press pops), in the in-action framing. Tags shown during the duel should
   *   clear this box.
   */
  bounds(role, mode = "rest") {
    if (!this.isReady || !this.cssW) return null;
    const now = this.clock.now();
    const isG = role === "defender";
    const A = isG ? this.A.guard : this.A.slap;
    const size = isG ? this.sizes().guard : this.sizes().slap;
    const pts = this.outline[isG ? "guard" : "slap"] || [[0, 0.12], [1, 0.12], [0, 0.88], [1, 0.88]];
    const live = mode === "live";
    const poses = live ? C.heldPoses(isG ? "guard" : "slapper", { ...this.makeCtxLite(), close: this.config.camera === "close" }) : [isG ? C.L.home.guard : C.L.home.slapper];
    this.updateCamera(now, this.frameTarget(now, live ? true : null));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const w = new THREE.Vector3();
    for (const pose of poses)
      for (const uv of pts) {
        const c = this.toCss(this.planeToWorld(C.anchorAt(pose, A, size, uv), w));
        x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x); y0 = Math.min(y0, c.y); y1 = Math.max(y1, c.y);
      }
    this.updateCamera(now);
    return { left: x0, top: y0, right: x1, bottom: y1 };
  }

  makeCtxLite() {
    return { slapFrom: this.config.slapFrom === "above" ? "above" : "side", rm: this.rm() };
  }

  dispose() {
    this.isReady = false;
    this.off?.forEach((f) => f());
    this.offTick?.();
    this.offRender?.();
    this.ro?.disconnect();
    window.removeEventListener("pointermove", this.onPointer);
    this.scene.traverse((o) => o.geometry?.dispose?.());
    this.renderer.dispose();
  }
}

/** Points on the opaque edge of a sprite image (uv, v from the top): each row's and column's first and last opaque pixel. */
function outlineOf(img) {
  const w = 96;
  const h = Math.max(4, Math.round((w * img.height) / img.width));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const on = (x, y) => d[(y * w + x) * 4 + 3] > 128;
  const pts = [];
  for (let y = 0; y < h; y++) {
    let a = -1, b = -1;
    for (let x = 0; x < w; x++) if (on(x, y)) { if (a < 0) a = x; b = x; }
    if (a >= 0) pts.push([a / w, (y + 0.5) / h], [(b + 1) / w, (y + 0.5) / h]);
  }
  for (let x = 0; x < w; x++) {
    let a = -1, b = -1;
    for (let y = 0; y < h; y++) if (on(x, y)) { if (a < 0) a = y; b = y; }
    if (a >= 0) pts.push([(x + 0.5) / w, a / h], [(x + 0.5) / w, (b + 1) / h]);
  }
  return pts;
}
