// The Evaluate and mesh tools in the command search (js/pro_catalog.js aliases).
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { matchTools, proLabel } from "../js/pro_catalog.js";

test("Evaluate and mesh tools are found by the file types and words a user types", () => {
  const first = (q) => matchTools(q, ["model"])[0]?.label;
  for (const [query, label] of [["obj", "Import mesh"], ["3mf", "Import mesh"], ["orientation", "Print overhang"], ["כיוון", "Print overhang"], ["moment of inertia", "Section properties"], ["clearance", "Minimum distance"], ["undercut", "Draft analysis"]]) {
    assert.equal(first(query), label, query);
  }
});

test("a Hebrew label with a digit-led Latin word keeps it in one piece and is still found as typed", () => {
  const hit = matchTools("ייצוא 3mf", ["model"])[0];
  assert.equal(hit?.label, "Export 3MF");
  assert.equal(proLabel(hit.label, "he"), "ייצוא \u200E3MF");
});

test("no tool is listed twice among the extra search words, where the second entry would erase the first", () => {
  const source = readFileSync(new URL("../js/studio_shell/find_words.js", import.meta.url), "utf8");
  for (const [, editor, body] of source.matchAll(/\n  (\w+): \{([\s\S]*?)\n  \}/g)) {
    const names = [...body.matchAll(/\n    "([^"]+)":/g)].map(m => m[1]);
    assert.deepEqual(names.filter((name, i) => names.indexOf(name) !== i), [], editor);
  }
});
