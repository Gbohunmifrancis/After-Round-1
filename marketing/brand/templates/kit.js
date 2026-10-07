// After Round 1 brand kit: runs in every template before it is captured.
//  - ?cta=soon | now picks the call to action: elements with data-cta="soon" / data-cta="now" show only in their variant.
//  - .h3d display type gets its metallic face (a copy of the text in ::after, via data-text).
//  - <i data-icon="gift"></i> becomes the app's own icon (frontend/src/components/Icon.tsx paths).
//  - [data-qr] gets the QR code for https://afterround1.tech (tools/qr.py → .build/qr.svg).
//  - [data-fit="600"] shrinks its font until it is at most that many px wide.
//  - Then it waits for fonts and images and lists any text that leaves the canvas or its safe zone (window.__issues).
const ICONS = {
  gift: '<path d="M3 9h18v4H3zM4.5 13h15v8h-15zM11 9v12h2V9zM12 9C10 4 6 4.5 6.5 7S12 9 12 9zm0 0c2-5 6-4.5 5.5-2S12 9 12 9z"/>',
  users: '<circle cx="9" cy="8.5" r="3.6"/><circle cx="17" cy="9.5" r="2.8"/><path d="M2 20a7 6 0 0 1 14 0zM15.5 20a5 4.6 0 0 1 7-4.2V20z"/>',
  user: '<circle cx="12" cy="8" r="4.2"/><path d="M3.5 21a8.5 7 0 0 1 17 0z"/>',
  trophy: '<path d="M7 3h10v3h3v2a5 5 0 0 1-4.6 5 5 5 0 0 1-2.4 2.6V18h3v3H8v-3h3v-2.4A5 5 0 0 1 8.6 13 5 5 0 0 1 4 8V6h3zm0 5V8H6a3 3 0 0 0 1 2.2zm10 0v2.2A3 3 0 0 0 18 8z"/>',
  bolt: '<path d="M13 2 4 14h6l-1 8 9-12h-6z"/>',
  sparkle: '<path d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2z"/>',
  shield: '<path d="M12 2 20 5v6c0 5-3.4 9.3-8 11-4.6-1.7-8-6-8-11V5zm-1.2 13.2 5.6-5.6-1.6-1.6-4 4-1.8-1.8-1.6 1.6z"/>',
  check: '<path d="M4 12.5 9.5 18 20 6" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>',
  robot: '<rect x="4" y="7" width="16" height="12" rx="4"/><path d="M12 3v4" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="3" r="1.6"/><circle cx="9" cy="13" r="1.8" fill="#0a0e22"/><circle cx="15" cy="13" r="1.8" fill="#0a0e22"/><path d="M2 12v3M22 12v3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  clock: '<circle cx="12" cy="13" r="8.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M12 8.5V13l3 2M9.5 2h5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.4-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/>',
  target: '<circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" stroke-width="2.4"/><circle cx="12" cy="12" r="5.5" fill="none" stroke="currentColor" stroke-width="2.4"/><circle cx="12" cy="12" r="1.8"/>',
  home: '<path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  lock: '<path d="M6 10V8a6 6 0 0 1 12 0v2h1v11H5V10zm2.5 0h7V8a3.5 3.5 0 0 0-7 0z"/>',
};

const params = new URLSearchParams(location.search);
const cta = params.get("cta") ?? "soon";
document.documentElement.dataset.cta = cta;
const style = document.createElement("style");
style.textContent = `html[data-cta="soon"] [data-cta="now"], html[data-cta="now"] [data-cta="soon"] { display: none !important; }`;
document.head.appendChild(style);
for (const [k, v] of params) if (k.startsWith("v-")) document.documentElement.dataset[k.slice(2)] = v;

function icons() {
  for (const el of document.querySelectorAll("i[data-icon]")) {
    const svg = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${ICONS[el.dataset.icon] ?? ""}</svg>`;
    el.outerHTML = svg;
  }
}

async function qr() {
  const slots = document.querySelectorAll("[data-qr]");
  if (!slots.length) return;
  const svg = await (await fetch("/.build/qr.svg")).text();
  for (const s of slots) s.insertAdjacentHTML("afterbegin", svg);
}

// Vector copy of the CSS rays for PDF output (print media): 24 wedges filled with a radial fade, no masks. Chromium
// rasterises the CSS version (a masked conic gradient) at low resolution in PDFs, with seams across whatever overlaps it.
function rays() {
  const wedges = [];
  for (let i = 0; i < 24; i++) {
    const a0 = (i * 15 - 90) * Math.PI / 180, a1 = (i * 15 + 7 - 90) * Math.PI / 180;
    wedges.push(`M50 50 L${(50 + 60 * Math.cos(a0)).toFixed(3)} ${(50 + 60 * Math.sin(a0)).toFixed(3)} L${(50 + 60 * Math.cos(a1)).toFixed(3)} ${(50 + 60 * Math.sin(a1)).toFixed(3)}Z`);
  }
  document.querySelectorAll(".rays").forEach((el, n) => {
    el.insertAdjacentHTML("beforeend", `<svg class="rays-vec" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs>
      <radialGradient id="rf${n}" cx="50" cy="50" r="50" gradientUnits="userSpaceOnUse">
        <stop offset="0.15" stop-color="#ffd66e" stop-opacity="0.13"/><stop offset="0.68" stop-color="#ffd66e" stop-opacity="0"/></radialGradient></defs>
      <path fill="url(#rf${n})" d="${wedges.join("")}"/></svg>`);
  });
}

// Vector kente for PDF output (the CSS repeating gradient comes out soft-edged in Chromium's PDFs).
function kente() {
  const C = [["#0e9f6e", 0, 1.8], ["#f6c744", 1.8, 2.6], ["#f05d4e", 2.6, 3.4], ["#11162e", 3.4, 4], ["#f6c744", 4, 4.8]];
  for (const el of document.querySelectorAll(".kente")) {
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;visibility:hidden;width:var(--k);height:0";
    el.appendChild(probe);
    const k = probe.getBoundingClientRect().width;
    probe.remove();
    const { width: w, height: h } = el.getBoundingClientRect();
    if (!k || !w) continue;
    const rects = [];
    for (let x0 = 0; x0 < w; x0 += 4.8 * k) for (const [c, a, b] of C) rects.push(`<rect x="${(x0 + a * k).toFixed(2)}" y="0" width="${((b - a) * k).toFixed(2)}" height="${h.toFixed(2)}" fill="${c}"/>`);
    el.insertAdjacentHTML("beforeend", `<svg class="kente-vec" viewBox="0 0 ${w.toFixed(2)} ${h.toFixed(2)}" preserveAspectRatio="none" aria-hidden="true">${rects.join("")}</svg>`);
  }
}

function faces() {
  for (const el of document.querySelectorAll(".h3d")) el.dataset.text = el.textContent;
}

function fit() {
  for (const el of document.querySelectorAll("[data-fit]")) {
    const max = Number(el.dataset.fit);
    let fs = parseFloat(getComputedStyle(el).fontSize);
    for (let i = 0; i < 60 && el.getBoundingClientRect().width > max; i++) {
      fs *= 0.97;
      el.style.fontSize = fs + "px";
    }
  }
}

function check() {
  const issues = [];
  const stage = document.querySelector(".stage");
  if (!stage) return issues;
  const S = stage.getBoundingClientRect();
  const top = Number(stage.dataset.safeTop ?? 0) * S.height, bottom = S.height - Number(stage.dataset.safeBottom ?? 0) * S.height;
  const side = Number(stage.dataset.safeSide ?? 0) * S.width;
  const sel = ".h3d, .body, .url, .chip-soon, .chip-now, .perk, .eyebrow, .tagline, .txt, .needle";
  for (const el of stage.querySelectorAll(sel)) {
    if (el.closest("[data-nocheck]") || !el.getClientRects().length) continue;
    // measure the ink (the text's own extent), not a full-width block box
    const range = document.createRange();
    range.selectNodeContents(el);
    const rr = range.getBoundingClientRect(), br = el.getBoundingClientRect();
    const block = getComputedStyle(el).display === "block";
    const r = block && rr.width ? rr : br;
    const x0 = r.left - S.left, x1 = r.right - S.left, y0 = r.top - S.top, y1 = r.bottom - S.top;
    const name = `${el.className.split(" ")[0]} "${el.textContent.trim().slice(0, 40)}"`;
    if (x0 < side - 0.5 || x1 > S.width - side + 0.5 || y0 < -0.5 || y1 > S.height + 0.5) issues.push(`outside canvas/side safe zone: ${name} [${x0.toFixed(0)},${y0.toFixed(0)} → ${x1.toFixed(0)},${y1.toFixed(0)}]`);
    else if (!el.closest("[data-safe-exempt]") && (y0 < top - 0.5 || y1 > bottom + 0.5)) issues.push(`outside safe zone: ${name} [y ${y0.toFixed(0)} → ${y1.toFixed(0)}, safe ${top.toFixed(0)} → ${bottom.toFixed(0)}]`);
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== "visible") issues.push(`clipped text: ${name}`);
  }
  // A template can add its own checks (the Play Store panorama keeps each caption and screen inside its own panel).
  if (window.extraChecks) issues.push(...window.extraChecks());
  return issues;
}

async function main() {
  icons();
  rays();
  faces();
  await qr();
  await document.fonts.ready;
  await Promise.all([...document.images].map((im) => (im.complete ? im.decode().catch(() => {}) : new Promise((r) => { im.onload = im.onerror = r; }))));
  fit();
  faces();
  kente();
  window.__issues = check();
  window.__ready = true;
}
main();
