// Vatar's Developer Agreement, section 11: "Available in Lagos Life" is the one way we may use the names of its worlds. So no text a
// player can see carries them otherwise. (Comments, code names and our own admin pages may.)
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const ROOT = new URL("../src/", import.meta.url).pathname;

/** Every piece of text in a file: strings, templates and what stands between tags. */
function texts(file) {
  const source = ts.createSourceFile(file, readFileSync(ROOT + file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  const visit = (node) => {
    // Names of modules (`import … from "@/lib/vatar"`) are code, not text.
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      found.push({ line: line + 1, text: node.text.replace(/\s+/g, " ").trim() });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test("no text for players uses the name of a Vatar world, except “available in Lagos Life”", () => {
  const files = globSync("**/*.{ts,tsx}", { cwd: ROOT }).filter((f) => !/^app\/(admin|dev)\//.test(f));
  assert.ok(files.length > 100);
  const wrong = files.flatMap((f) =>
    texts(f)
      .filter((t) => /Lagos Life|Naija Life|\bVatar\b/.test(t.text.replace(/available in Lagos Life/gi, "")))
      .map((t) => `${f}:${t.line} ${t.text}`),
  );
  assert.deepEqual(wrong, []);
});
