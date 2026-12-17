import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { compareInventories, inventoryPanelWrites, scanPanelWrites } from "../tools/panel_direct_writes.mjs";

const file = new URL("./data/panel_direct_writes.json", import.meta.url);
const baseline = JSON.parse(readFileSync(file, "utf8"));

function checkInventory(ratchet = false) {
  const current = inventoryPanelWrites(baseline.exclusions);
  const { growth, shrink } = compareInventories(baseline.files, current);
  assert.deepEqual(growth, [], "Route new panel writes through commands.");
  if (ratchet) {
    if (shrink.length) writeFileSync(file, JSON.stringify({ ...baseline, files: current }, null, 2) + "\n");
    return;
  }
  assert.deepEqual(shrink, [], baseline.about.ratchet);
}

if (process.argv.includes("--ratchet")) {
  checkInventory(true);
} else {
  test("planner panel writes stay at the shrink-only baseline", () => checkInventory());
}

test("the scanner follows collection and selection aliases without counting reads, copies, or shadowed bindings", () => {
  const writes = scanPanelWrites(`
    import { S } from "./state.js";
    import { turnItem as rotate } from "./ui.js";
    S["walls"] = [];
    S.annotations?.push({});
    function edit() {
      const walls = S.walls;
      walls.splice(0, 1);
      const wall = walls.find(w => w.id === 2);
      wall.profile.height += 5;
      const visible = walls.filter(w => !w.hidden);
      visible.pop();
      visible[0] = {};
      visible[0].height++;
      for (const node of S.nodes) delete node.color;
      S.slabOpenings.forEach(o => { o.s++; });
      const ref = S.sel?.ref;
      rotate(ref, 90);
      const copy = { ...wall };
      copy.height = 10;
      S.sel.ref = copy;
      S.markers.map(m => m.note);
      function local(S, rotate) {
        S.items.pop();
        rotate(ref, 90);
      }
    }
  `);
  assert.deepEqual(writes.map(({ owner, line }) => [owner, line]), [
    ["<module>", 4], ["<module>", 5], ["edit", 8], ["edit", 10],
    ["edit", 14], ["edit", 15], ["edit > S.slabOpenings.forEach()[0]", 16], ["edit", 18],
  ]);
});

test("document boundary exclusions leave incremental edits in the same function in scope", () => {
  const writes = scanPanelWrites(`
    function load(replace) {
      if (replace) {
        S.walls = [];
        incoming.forEach(w => S.walls.push(w));
      } else {
        S.walls = S.walls.concat(incoming);
      }
      S.items.push(item);
    }
  `, [{ scope: "load", branch: { test: "replace", arm: "consequent" } }]);
  assert.deepEqual(writes.map(write => write.line), [7, 9]);
});

test("comparison rejects moved writes and new files and requires reductions to be recorded", () => {
  const old = { "ui.js": { total: 3, functions: { edit: 2, remove: 1 } } };
  const current = {
    "ui.js": { total: 2, functions: { edit: 1, newEdit: 1 } },
    "ui_new.js": { total: 1, functions: { append: 1 } },
  };
  assert.deepEqual(compareInventories(old, current), {
    growth: ["ui.js / newEdit (0 → 1)", "ui_new.js (0 → 1)", "ui_new.js / append (0 → 1)"],
    shrink: ["ui.js (3 → 2)", "ui.js / edit (2 → 1)", "ui.js / remove (1 → 0)"],
  });
});
