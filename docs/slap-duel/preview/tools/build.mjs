// Bundles the preview into ONE self-contained HTML fragment for publishing as an Artifact
// (dist/after-round-1-slap-duel.html) plus a standalone copy with a doctype (dist/standalone.html).
// - JS: esbuild bundles src/main.js (three.js stays external, loaded from jsdelivr via the import map).
// - CSS: src/styles.css inlined; fonts inlined as data URIs.
// - Images: src/assets.js is replaced by a module whose URLs are data URIs.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { wrapFragment } from "./serve.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "src");
const mime = { ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2" };
const dataUri = (rel) => {
  const f = path.join(ROOT, rel);
  return `data:${mime[path.extname(f)]};base64,${fs.readFileSync(f).toString("base64")}`;
};

const inlineAssets = {
  name: "inline-assets",
  setup(build) {
    build.onLoad({ filter: /src[\\/]assets\.js$/ }, async (a) => {
      let code = fs.readFileSync(a.path, "utf8");
      code = code.replace(/(["'])(assets\/[^"']+\.(?:webp|png|jpg|woff2))\1/g, (_, q, rel) => JSON.stringify(dataUri(rel)));
      return { contents: code, loader: "js" };
    });
  },
};

const result = await esbuild.build({
  entryPoints: [path.join(SRC, "main.js")],
  bundle: true,
  format: "esm",
  write: false,
  external: ["three", "three/addons/*"],
  plugins: [inlineAssets],
  target: "es2020",
  minify: true,
  legalComments: "none",
});
let js = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");

let css = fs.readFileSync(path.join(SRC, "styles.css"), "utf8");
css = css.replace(/url\((["']?)(\.\.\/)?(assets\/[^"')]+)\1\)/g, (_, q, up, rel) => `url(${dataUri(rel)})`);

let html = fs.readFileSync(path.join(SRC, "index.html"), "utf8");
html = html.replace(/<link[^>]+href="\.\/styles\.css"[^>]*>/, () => `<style>\n${css}\n</style>`);
html = html.replace(/<script type="module" src="\.\/main\.js"><\/script>/, () => `<script type="module">\n${js}\n</script>`);
if (html.includes('src="./main.js"') || html.includes('href="./styles.css"')) throw new Error("index.html must reference ./styles.css and ./main.js exactly");

fs.mkdirSync(path.join(ROOT, "dist"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "dist/after-round-1-slap-duel.html"), html);
fs.writeFileSync(path.join(ROOT, "dist/standalone.html"), wrapFragment(html));
const kb = (s) => (Buffer.byteLength(s) / 1024).toFixed(0) + " KB";
console.log(`built dist/after-round-1-slap-duel.html (${kb(html)}), js ${kb(js)}, css ${kb(css)}`);
