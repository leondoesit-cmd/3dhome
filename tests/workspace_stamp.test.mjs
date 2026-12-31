import test from "node:test";
import assert from "node:assert/strict";
import { workspaceStamp } from "../js/workspace_stamp.js";

const stamp = w => JSON.stringify(workspaceStamp(w));
const home = () => ({ activeFloor: "a", guidance: { rooms: [] }, floors: [{ id: "a", name: "Ground", scene: { walls: [] } }, { id: "b", name: "Upper", scene: { walls: [] } }] });

test("an automatic save of the open floor is no change; anything else is", () => {
  const before = stamp(home());
  const saved = home(); saved.floors[0].scene = { walls: [], idc: 9, layers: {} };
  assert.equal(stamp(saved), before);
  assert.ok(saved.floors[0].scene, "the home itself is not touched");
  for (const change of [h => { h.floors[1].scene.walls.push(1); }, h => { h.floors[0].name = "Street"; }, h => { h.activeFloor = "b"; }, h => { h.guidance.rooms.push(1); }]) {
    const next = home(); change(next);
    assert.notEqual(stamp(next), before);
  }
  assert.equal(workspaceStamp(null), null);
});
