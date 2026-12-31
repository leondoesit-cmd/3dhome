import test from "node:test";
import assert from "node:assert/strict";
import { beginPress, stillPressing } from "../js/interaction/press_slack.js";

const at = (x, y, more) => ({ clientX: x, clientY: y, ...more });
test("a shaky click moves nothing, a drag follows from there on", () => {
  beginPress(at(100, 100));
  for (const [x, y] of [[101, 101], [98, 100], [102, 103]]) assert.equal(stillPressing("opening", at(x, y)), true);
  assert.equal(stillPressing("opening", at(105, 100)), false);
  assert.equal(stillPressing("opening", at(100, 100)), false, "dragging back to the start still follows");
});
test("a finger gets more slack; drawing, panning and erasing wait for nothing", () => {
  beginPress(at(0, 0, { pointerType: "touch" }));
  assert.equal(stillPressing("item", at(6, 0)), true);
  assert.equal(stillPressing("erase", at(1, 0)), false);
  assert.equal(stillPressing(null, at(1, 0)), false);
  assert.equal(stillPressing("item", at(9, 0)), false);
});
test("a press from the 3D view is measured on the screen, not in plan units", () => {
  beginPress(at(5000, 5000, { perspectiveAnchor: { clientX: 10, clientY: 10 } }));
  assert.equal(stillPressing("node", at(5040, 5000, { perspectiveAnchor: { clientX: 11, clientY: 10 } })), true);
  assert.equal(stillPressing("node", at(5040, 5000, { perspectiveAnchor: { clientX: 20, clientY: 10 } })), false);
});
test("Shift during a press repeats the position on the plan and moves nothing", () => {
  beginPress(at(250, 120, { offsetX: 50, offsetY: 50 }));
  assert.equal(stillPressing("node", { offsetX: 52, offsetY: 51 }), true);
  assert.equal(stillPressing("node", { offsetX: 60, offsetY: 50 }), false);
});
