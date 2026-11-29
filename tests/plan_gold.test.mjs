import test from "node:test";
import assert from "node:assert/strict";
import { pickGold, goldId, shuffled } from "../tools/plan_gold.mjs";

const row = (i, extra) => ({ sha: "s" + String(i).padStart(8, "0"), page: 1, walls: 20, crop: [0, 0, 100, 100], status: "train", method: "graph", site: "a.co.il", ...extra });

test("gold pick: one page per PDF, a cap per site, verdicts and styles mixed, raster and empty pages left out", () => {
  const rows = [
    ...Array.from({ length: 30 }, (_, i) => row(i, { site: "big.co.il" })),
    ...Array.from({ length: 6 }, (_, i) => row(100 + i, { site: "s" + i + ".co.il", status: "review", method: i % 2 ? "fill" : "graph" })),
    row(200, { status: "raster", site: "r.co.il" }),
    row(201, { walls: 3, site: "e.co.il" }),
    row(0, { page: 2, site: "big.co.il" }), // a second page of a PDF already in the pool
  ];
  const picked = pickGold(rows, { n: 10, seed: 3, perSite: 2 });
  assert.equal(picked.length, 8, "2 from the big site + 6 single-site pages");
  assert.equal(new Set(picked.map((r) => r.sha)).size, picked.length);
  assert.ok(picked.filter((r) => r.site === "big.co.il").length <= 2);
  assert.ok(!picked.some((r) => r.status === "raster" || r.walls < 8));
  assert.ok(picked.some((r) => r.method === "fill") && picked.some((r) => r.status === "train"));
  assert.deepEqual(pickGold(rows, { n: 10, seed: 3, perSite: 2 }).map((r) => r.sha), picked.map((r) => r.sha), "deterministic");
});

test("gold ids and shuffle", () => {
  assert.equal(goldId({ site: "www.carasso-nadlan.co.il", sha: "17fc00df99", page: 2 }), "carassonadla-17fc00df-p2");
  assert.deepEqual(shuffled([1, 2, 3, 4, 5], 7).sort(), [1, 2, 3, 4, 5]);
});
