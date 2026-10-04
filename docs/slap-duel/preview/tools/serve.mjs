// Dev server for the Slap Duel preview.
// - Serves the preview folder.
// - Wraps HTML *fragments* (no <!doctype>) in the same skeleton the Artifact host adds at publish time.
// - Rewrites the jsdelivr three.js URLs in HTML to the local copy in node_modules (works offline, deterministic).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.PORT || 4321);
export const CDN = "https://cdn.jsdelivr.net/npm/three@0.186.1/";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".wav": "audio/wav", ".mp4": "video/mp4" };

export const SKELETON_HEAD = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>:root{color-scheme:light;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui,sans-serif;background:#faf9f7}img{max-width:100%}[hidden]{display:none!important}</style></head><body>`;
export const SKELETON_TAIL = `</body></html>`;

export function wrapFragment(html) {
  if (/^\s*<!doctype/i.test(html)) return html;
  return SKELETON_HEAD + html + SKELETON_TAIL;
}

function handler(req, res) {
  let url = decodeURIComponent(req.url.split("?")[0].split("#")[0]);
  if (url === "/") url = "/src/index.html";
  if (url === "/favicon.ico") { res.writeHead(204); return res.end(); }
  let file;
  if (url.startsWith("/vendor/three/")) file = path.join(ROOT, "node_modules/three", url.slice("/vendor/three/".length));
  else file = path.join(ROOT, url);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { "content-type": "text/plain" });
    return res.end("not found: " + url);
  }
  const ext = path.extname(file);
  let body = fs.readFileSync(file);
  if (ext === ".html") body = Buffer.from(wrapFragment(body.toString("utf8")).split(CDN).join("/vendor/three/"));
  res.writeHead(200, { "content-type": TYPES[ext] || "application/octet-stream", "cache-control": "no-store" });
  res.end(body);
}

export function startServer(port = PORT) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(handler);
    srv.once("error", reject);
    srv.listen(port, "127.0.0.1", () => resolve(srv));
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  startServer().then(() => console.log(`Slap Duel preview dev server: http://127.0.0.1:${PORT}/`));
}
