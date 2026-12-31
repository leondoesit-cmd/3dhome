import test from "node:test";
import assert from "node:assert/strict";
import { batchSummary, minimumText, sharedMinimum, thicknessParts } from "../js/wall_batch_text.js";

const row = (id, from, to, more = {}) => ({ id, from: { typeId: "a", thickness: from }, to: { typeId: "a", thickness: to }, blocked: false, reason: null, ...more });

test("the summary counts real changes only, and names every reason once", () => {
  const s = batchSummary([row(1, 20, 7), row(2, 7, 7), row(3, 20, 7, { blocked: true, reason: "thickness" }), row(4, 20, 7, { blocked: true, reason: "thickness" })]);
  assert.deepEqual([s.changes, s.blocked, s.reasons, s.thickness], [1, [3, 4], ["thickness"], true]);
});

test("the minimum shown is the tightest of the chosen walls, with the layers behind it", () => {
  const thin = { min: 3.1, fixed: [{ material: "plaster", thickness: 3 }] };
  const thick = { min: 9.1, fixed: [{ material: "render", thickness: 2 }, { material: "rigid-insulation", thickness: 5 }, { material: "plaster", thickness: 2 }] };
  const limit = sharedMinimum([{ limits: thin }, { limits: thick }, { limits: null }]);
  assert.equal(limit.min, 9.1);
  assert.match(minimumText(limit), /9\.1.*9/);
  assert.equal(sharedMinimum([]), null);
});

test("thicknesses are listed once each, thickest first", () => {
  const parts = thicknessParts([{ thickness: 7, count: 2 }, { thickness: 20, count: 3 }, { thickness: 7, count: 4 }]);
  assert.equal(parts.length, 2);
  assert.match(parts[0], /3 .*20/);
  assert.match(parts[1], /6 .*7/);
});
