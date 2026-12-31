import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sourceFunctionText } from "./helpers/source_function.mjs";
const source = await readFile(new URL("../js/ui/wall_break_dialog.js", import.meta.url), "utf8");
const readingEnds = new Function(sourceFunctionText(source, "readingEnds").replace(/^export /, "") + ";return readingEnds;")();
test("the pieces are named by where they are on screen, whichever way the wall was drawn", () => {
  const l = { x: 0, y: 5 }, r = { x: 90, y: 0 }, top = { x: 3, y: 0 }, bottom = { x: 0, y: 90 };
  assert.deepEqual(readingEnds(l, r), { ends: ["a", "b"], names: ["wb_left", "wb_right"] });
  assert.deepEqual(readingEnds(r, l), { ends: ["b", "a"], names: ["wb_left", "wb_right"] });
  assert.deepEqual(readingEnds(top, bottom), { ends: ["a", "b"], names: ["wb_top", "wb_bottom"] });
  assert.deepEqual(readingEnds(bottom, top), { ends: ["b", "a"], names: ["wb_top", "wb_bottom"] });
});
