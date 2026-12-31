import { executeCommand } from "../js/commands/executor.js";
import { openingSlideCommand } from "../js/commands/opening_slide.js";
import test from "node:test";
import assert from "node:assert/strict";
import { openingGaps, stationForGap } from "../js/opening_gaps.js";

const wall = { ax: 0, az: 300, bx: 392, bz: 300, cutA: 10, clear: 372 };
const door = { s: 122, width: 90 };

test("the gaps run from the clear corner to the frame and fill the wall with it", () => {
  assert.deepEqual(openingGaps(wall, door), [{ end: "a", gap: 67, side: "left" }, { end: "b", gap: 215, side: "right" }]);
});

test("the left corner on screen comes first, however the wall was drawn or the plan is turned", () => {
  const back = { ...wall, ax: 392, bx: 0 };
  assert.deepEqual(openingGaps(back, door).map(g => g.end + g.side), ["bleft", "aright"]);
  assert.deepEqual(openingGaps(wall, door, Math.PI / 2).map(g => g.end + g.side), ["atop", "bbottom"]);
});

test("a typed gap places the frame, stays on the wall and off its neighbour", () => {
  assert.equal(stationForGap(wall, door, "a", 23), 78);
  assert.equal(stationForGap(wall, door, "b", 23), 314);
  assert.equal(stationForGap(wall, door, "a", 900), 337);
  assert.equal(stationForGap(wall, door, "a", 900, [{ s: 300, width: 100 }]), 205);
});

test("sliding an opening moves the distances kept for it, or nothing at all", () => {
  const state = { openings: [{ id: 7, wall: 1, s: 100 }], wallCons: [{ id: 9, type: "openDist", opening: 7, value: 100 }] };
  const history = { current: () => 1, begin: () => 0, commit: () => 1, abort() {} };
  const settled = [], run = (params, services = {}) => executeCommand(openingSlideCommand, params,
    { state, version: history, history, services: { settleOpening: o => settled.push(o.s), ...services } });
  assert.equal(run({ openingId: 7, s: 68, holds: [{ id: 9, value: 68 }] }).ok, true);
  assert.deepEqual([state.openings[0].s, state.wallCons[0].value, settled], [68, 68, [68]]);
  assert.equal(run({ openingId: 7, s: NaN }).ok, false);
  assert.equal(run({ openingId: 7, s: 10 }, { canEditOpening: () => false }).reason, "PERMISSION_DENIED");
  assert.equal(state.openings[0].s, 68);
});
