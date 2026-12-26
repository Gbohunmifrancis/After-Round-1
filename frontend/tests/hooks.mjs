// Lets the tests load the app's own TypeScript modules as they are: Node strips the types; this resolves the "@/…" alias and imports
// without a file ending the way the bundler does. Used by `npm test`.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = new URL("../src/", import.meta.url);
const CONFIG = new URL("../next.config.ts", import.meta.url).href;

registerHooks({
  resolve(specifier, context, next) {
    const from = context.parentURL?.startsWith(SRC.href) || context.parentURL === CONFIG ? context.parentURL : null;
    const base = specifier.startsWith("@/") ? new URL(specifier.slice(2), SRC) : from && /^\.\.?\//.test(specifier) ? new URL(specifier, from) : null;
    if (base) {
      // One page's modules stay together (tests/browser.mjs, fresh): what they import belongs to the same page.
      const page = from ? new URL(from).search : "";
      for (const end of ["", ".ts", ".tsx", "/index.ts"]) {
        const file = fileURLToPath(base) + end;
        if (/\.[a-z]+$/.test(file) && existsSync(file)) return next(pathToFileURL(file).href + page, context);
      }
    }
    return next(specifier, context);
  },
});
