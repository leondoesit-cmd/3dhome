// The mirror/rotate command: what it refuses, and what it leaves for undo.
import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { executeCommand } from "../js/commands/executor.js";
import { planTransformCommand } from "../js/commands/plan_transform.js";
import { installSpatialProject } from "../js/core/spatial_project.js";

const run = (params) => executeCommand(planTransformCommand, { allStoreys: false, ...params }, { state: S }, { history: false });
function plan() {
  installSpatialProject(S);
  S.lockStruct = false; S.workspace.role = "owner";
  S.nodes = [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 300 }, { x: 0, z: 300 }];
  S.walls = [[0, 1], [1, 2], [2, 3], [3, 0]].map(([a, b], i) => ({ id: i + 1, a, b, thickness: 10, height: 270, kind: "normal" }));
  S.openings = []; S.items = []; S.markers = []; S.slabOpenings = []; S.annotations = []; S.wallCons = []; S.roomMeta = {};
  S.mep = { nodes: [], runs: [] }; S.roof = null; S.northAngle = 20; S.site = { offX: 0, offZ: 0, groundRot: 0 };
}
const size = () => ["x", "z"].map((k) => Math.max(...S.nodes.map((n) => n[k])) - Math.min(...S.nodes.map((n) => n[k])));

test("a quarter turn swaps the plan's sides and notes the turned compass", () => {
  plan();
  assert.equal(run({ op: "cw" }).ok, true);
  assert.deepEqual(size().map(Math.round), [300, 400]);
  assert.equal(S.workspace.compass.north, S.northAngle);
  assert.notEqual(S.northAngle, 20);
});

test("it refuses an unknown turn, a locked structure, a viewer and an empty plan", () => {
  plan(); assert.equal(run({ op: "upside-down" }).reason, "INVALID_TRANSFORM");
  plan(); S.lockStruct = true; assert.equal(run({ op: "cw" }).reason, "PROTECTED_STRUCTURE");
  plan(); S.workspace.role = "viewer"; assert.equal(run({ op: "cw" }).reason, "VIEW_ONLY");
  plan(); S.nodes = []; S.walls = []; assert.equal(run({ op: "cw" }).reason, "EMPTY_PLAN");
});

test("a mirror turns the saved views with the plan, so they still look at the same corner", () => {
  plan();
  const view = { id: "view-1", name: "Door", floor: null, hour: 12, lens: null,
    nav: { walk: true, position: { x: 100, y: 0, z: 50 }, yaw: Math.PI / 2, pitch: 0, orbit: { theta: 0, phi: 1, radius: 500, target: { x: 300, y: 70, z: 100 } } } };
  S.workspace.cameraViews = [view];
  assert.equal(run({ op: "flipH" }).ok, true);
  const [turned] = S.workspace.cameraViews;
  assert.deepEqual([turned.nav.position.x, turned.nav.position.z], [300, 50]);
  // it looked towards +x, now towards -x
  assert.equal(Math.round(Math.sin(turned.nav.yaw)), -1);
  assert.deepEqual([turned.nav.orbit.target.x, turned.nav.orbit.target.y], [100, 70]);
  assert.equal(Math.round(Math.cos(turned.nav.orbit.theta)), -1);
  assert.equal(view.nav.position.x, 100, "the record an undo snapshot holds is not edited");
});
