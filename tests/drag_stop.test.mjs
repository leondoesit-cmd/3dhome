import test from "node:test";
import assert from "node:assert/strict";
import { dragStopOf, noteDragStop } from "../js/drag_stop.js";
import { fitLines, fitReason, stopLine } from "../js/studio_shell/fit_card_text.js";

const cm = v => Math.round(v * 10) / 10 + " cm";
const plain = s => s.replace(/[\u2066-\u2069]/g, "");
const piece = () => ({ id: 7, x: 100, z: 50, rot: 0, w: 85, d: 45 });
const gap = { blocked: true, reason: "gap", wallIds: [635, 684], gap: 78, need: 85 };

test("a stop is remembered until the piece moves, turns or changes size", () => {
  const it = piece();
  noteDragStop(it, gap, { x: 100, z: 60 });
  assert.equal(dragStopOf(it).need, 85);
  for (const [key, v] of [["x", 101], ["rot", 90], ["w", 78]]) assert.equal(dragStopOf({ ...it, [key]: v }), null);
  noteDragStop(it, { blocked: false }, { x: 100, z: 60 });
  assert.equal(dragStopOf(it), null);
});

test("sliding along a wall is not a stop; being held far from the pointer is", () => {
  const it = piece(), wall = { blocked: true, reason: "wall", wallIds: [3], gap: null, need: null };
  noteDragStop(it, wall, { x: 108, z: 50 });
  assert.equal(dragStopOf(it), null);
  noteDragStop(it, wall, { x: 160, z: 50 });
  assert.equal(plain(stopLine(dragStopOf(it), cm)), "Stopped by W3");
});

test("the card gives the measured gap, and says so when walls are not parallel", () => {
  assert.equal(plain(stopLine(gap, cm)), "Stopped: it needs 85 cm, and there is 78 cm between W635 and W684");
  const plan = { ok: true, w: 87.4, wallIds: [635, 684], gap: { narrow: 87.4, wide: 87.6 } };
  assert.equal(fitLines(plan, cm).length, 1);
  assert.match(plain(fitLines({ ...plan, gap: { narrow: 87.4, wide: 91 } }, cm)[1]), /87.4 cm to 91 cm/);
  assert.equal(fitReason({ reason: "conflict", conflicts: [{ kind: "door", id: 1 }] }), "A door would hit it");
});
