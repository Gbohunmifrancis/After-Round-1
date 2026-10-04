// Stage probe for screenshot plans (lab only, never shipped): measures the two hands from their sprites'
// alpha, so overlap, crops, rim clearance and tag collisions are numbers instead of guesses.
//   lab:  window.__probe = makeProbe({ stage, director, clock })
//   app:  {"eval": "import('/lab/stage-probe.js').then(m => window.__probe = m.makeProbe({stage: __stage, director: __director, clock: __clock}))"}
//   __probe.at(tag)                 log one measurement now
//   __probe.track(tag, ms, opt)     step tick by tick for ms; log a per-phase summary (+ rows if opt.series)
import * as C from "../src/stage-choreo.js";

const r1 = (v) => Math.round(v * 10) / 10, r2 = (v) => Math.round(v * 100) / 100;

export function makeProbe({ stage, director, clock }) {
  const masks = new Map();
  const MW = 180;
  const maskOf = (img) => {
    let m = masks.get(img);
    if (m) return m;
    const w = MW, h = Math.round((MW * img.height) / img.width);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    const a = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) a[i] = d[i * 4 + 3] > 128 ? 1 : 0;
    m = { w, h, a };
    masks.set(img, m);
    return m;
  };
  const toUV = (p, pose, A, size) => {
    const dx = p.x - pose.x, dy = p.y - pose.y;
    const c = Math.cos(-pose.rot), s = Math.sin(-pose.rot);
    const lx = c * dx - s * dy, ly = s * dx + c * dy;
    return [A.wrist[0] + lx / (size.w * (pose.sx ?? 1)), A.wrist[1] - ly / (size.h * (pose.sy ?? 1))];
  };
  const W3 = stage.tmp.clone();
  const css = (p) => {
    stage.planeToWorld(p, W3);
    return stage.toCss(W3);
  };
  // far rim: screen-top silhouette of the torus, y(x) per css px column
  const rimTop = () => {
    const R = 4.2, r = 0.14, out = new Map();
    for (let i = 0; i <= 720; i++) {
      const th = Math.PI + (i / 720) * Math.PI;
      for (let j = 0; j <= 8; j++) {
        const ph = (j / 8) * Math.PI;
        const rr = R + r * Math.cos(ph);
        W3.set(Math.cos(th) * rr, r * Math.sin(ph), Math.sin(th) * rr);
        const q = stage.toCss(W3);
        const k = Math.round(q.x);
        if (!out.has(k) || q.y < out.get(k)) out.set(k, q.y);
      }
    }
    return out;
  };
  const tagRects = () => {
    const cr = stage.canvas.getBoundingClientRect();
    return [...document.querySelectorAll(".ui-tag")]
      .filter((e) => !e.classList.contains("off") && e.offsetParent && getComputedStyle(e).opacity !== "0")
      .map((e) => {
        const r = e.getBoundingClientRect();
        return { role: e.classList.contains("defender") ? "defender" : "slapper", x0: r.left - cr.left, y0: r.top - cr.top, x1: r.right - cr.left, y1: r.bottom - cr.top };
      });
  };
  function measure(now = clock.now()) {
    stage.updateCamera(now);
    const sz = stage.sizes();
    const gp = stage.pose("guard", now), sp = stage.pose("slapper", now);
    const gm = maskOf(stage.guard.sprite.material.map.image), sm = maskOf(stage.slap.sprite.material.map.image);
    const AG = stage.A.guard, AS = stage.A.slap;
    const box = () => ({ x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9 });
    const gb = box(), sb = box();
    const grow = (b, q) => {
      if (q.x < b.x0) b.x0 = q.x;
      if (q.x > b.x1) b.x1 = q.x;
      if (q.y < b.y0) b.y0 = q.y;
      if (q.y > b.y1) b.y1 = q.y;
    };
    const rim = rimTop();
    const tags = tagRects();
    const tagHit = tags.map(() => ({ n: 0, gap: 1e9 }));
    const tagTest = (q) => {
      tags.forEach((t, i) => {
        if (q.x >= t.x0 && q.x <= t.x1 && q.y >= t.y0 && q.y <= t.y1) tagHit[i].n++;
        // vertical gap when horizontally inside the tag: tag above the hand (>0) or below it
        if (q.x >= t.x0 && q.x <= t.x1) tagHit[i].gap = Math.min(tagHit[i].gap, q.y >= t.y1 ? q.y - t.y1 : q.y <= t.y0 ? t.y0 - q.y : -1);
      });
    };
    let rimClear = 1e9;
    for (let y = 0; y < gm.h; y++)
      for (let x = 0; x < gm.w; x++) {
        if (!gm.a[y * gm.w + x]) continue;
        const q = css(C.anchorAt(gp, AG, sz.guard, [(x + 0.5) / gm.w, (y + 0.5) / gm.h]));
        grow(gb, q);
        tagTest(q);
        const ry = rim.get(Math.round(q.x));
        if (ry != null && ry - q.y < rimClear) rimClear = ry - q.y;
      }
    let n = 0, over = 0;
    for (let y = 0; y < sm.h; y++)
      for (let x = 0; x < sm.w; x++) {
        if (!sm.a[y * sm.w + x]) continue;
        const p = C.anchorAt(sp, AS, sz.slap, [(x + 0.5) / sm.w, (y + 0.5) / sm.h]);
        const q = css(p);
        grow(sb, q);
        tagTest(q);
        n++;
        const uv = toUV(p, gp, AG, sz.guard);
        const gx = Math.floor(uv[0] * gm.w), gy = Math.floor(uv[1] * gm.h);
        if (gx >= 0 && gy >= 0 && gx < gm.w && gy < gm.h && gm.a[gy * gm.w + gx]) over++;
      }
    const st = C.anchorAt(sp, AS, sz.slap, AS.tips);
    const gt = C.anchorAt(gp, AG, sz.guard, AG.top);
    const out = {
      t: Math.round(now), ph: director.phase,
      ov: r2(n ? over / n : 0),
      g: [r1(gb.x0), r1(gb.y0), r1(gb.x1), r1(gb.y1)], s: [r1(sb.x0), r1(sb.y0), r1(sb.x1), r1(sb.y1)],
      gw: r1(gb.x1 - gb.x0), rim: r1(rimClear), W: stage.cssW, H: stage.cssH,
      tipTop: [r2(gt.x - st.x), r2(st.y - gt.y)],
      gp: { x: r2(gp.x), y: r2(gp.y), r: r2(gp.rot) }, sp: { x: r2(sp.x), y: r2(sp.y), r: r2(sp.rot), sx: r2(sp.sx ?? 1) },
    };
    if (tags.length) out.tags = tags.map((t, i) => ({ role: t.role, r: [r1(t.x0), r1(t.y0), r1(t.x1), r1(t.y1)], hit: tagHit[i].n, gap: r1(tagHit[i].gap) }));
    const c = stage.project("contact");
    if (c) out.contact = [r1(c.x), r1(c.y)];
    const palm = css(C.anchorAt(sp, AS, sz.slap, AS.palm));
    out.palm = [r1(palm.x), r1(palm.y)];
    return out;
  }
  return {
    measure,
    at(tag) {
      console.warn("[probe]", tag, JSON.stringify(measure()));
    },
    track(tag, ms, opt = {}) {
      const rows = [];
      const t0 = clock.now();
      let phase0 = null, phaseAt = t0;
      let prev = null;
      while (clock.now() - t0 < ms) {
        window.__advance(1000 / 60);
        if (director.phase !== phase0) {
          phase0 = director.phase;
          phaseAt = director.lastAt ?? clock.now();
        }
        const m = measure();
        m.el = Math.round(clock.now() - phaseAt);
        // per-tick motion of the slapper's fingertip box centre (px) and rotation (rad)
        if (prev) m.v = [r1(Math.hypot((m.s[0] + m.s[2] - prev.s[0] - prev.s[2]) / 2, (m.s[1] + m.s[3] - prev.s[1] - prev.s[3]) / 2)), r2(m.sp.r - prev.sp.r)];
        prev = m;
        rows.push(m);
      }
      const by = {};
      for (const m of rows) {
        const s = (by[m.ph] ||= { n: 0, ovMax: 0, ovAt: 0, gx0: 1e9, gx1: -1e9, sx0: 1e9, sx1: -1e9, gy0: 1e9, sy0: 1e9, rimMin: 1e9, gwMax: 0, tagHit: 0, tagGap: 1e9 });
        s.n++;
        if (m.ov > s.ovMax) {
          s.ovMax = m.ov;
          s.ovAt = m.el;
        }
        s.gx0 = Math.min(s.gx0, m.g[0]);
        s.gx1 = Math.max(s.gx1, m.g[2]);
        s.sx0 = Math.min(s.sx0, m.s[0]);
        s.sx1 = Math.max(s.sx1, m.s[2]);
        s.gy0 = Math.min(s.gy0, m.g[1]);
        s.sy0 = Math.min(s.sy0, m.s[1]);
        s.rimMin = Math.min(s.rimMin, m.rim);
        s.gwMax = Math.max(s.gwMax, m.gw);
        for (const t of m.tags || []) {
          s.tagHit = Math.max(s.tagHit, t.hit);
          s.tagGap = Math.min(s.tagGap, t.gap);
        }
      }
      console.warn("[probe]", tag, "summary", JSON.stringify(by));
      if (opt.series) {
        const f = opt.series === true ? () => true : new Function("m", "return " + opt.series);
        for (const m of rows.filter(f)) {
          const { ov, g, s, sp, gp, rim, v, tags, tipTop } = m;
          console.warn("[probe]", tag, m.ph, m.el, JSON.stringify({ ov, v, s, g, sp, gp, rim, tipTop, tags: tags?.map((t) => [t.role[0], t.hit, t.gap]) }));
        }
      }
      return rows.length;
    },
  };
}
