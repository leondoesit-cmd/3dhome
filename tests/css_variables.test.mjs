/* A misspelt var(--name) fails without a word: the border or colour is just
   not there, or its fallback is the wrong one for the theme. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
const files = (dir, ext) => readdirSync(join(root, dir), { recursive: true })
  .filter(name => String(name).endsWith(ext)).map(name => join(dir, String(name)));

test("every style variable a stylesheet reads is set somewhere", () => {
  const css = files("css", ".css").map(name => [name, readFileSync(join(root, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")]);
  const known = new Set();
  for (const [, text] of css) for (const m of text.matchAll(/[;{\s](--[\w-]+)\s*:/g)) known.add(m[1]);
  // set from code: style.setProperty("--x", …), "--x:…" in markup, ["--x"]: …
  for (const name of [...files("js", ".js"), "index.html"])
    for (const m of readFileSync(join(root, name), "utf8").matchAll(/["'`;\s](--[a-z][\w-]*)["'`]?\s*[:,\]]/g)) known.add(m[1]);
  const missing = [];
  for (const [name, text] of css) for (const m of text.matchAll(/var\(\s*(--[\w-]+)/g))
    if (!known.has(m[1])) missing.push(`${name}: ${m[1]}`);
  assert.deepEqual([...new Set(missing)], []);
});
