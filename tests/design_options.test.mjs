// Design options: alternatives of the plan stored beside the live one.
import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { configureFloorIO, ensureFloors, addFloor } from "../js/floors.js";
import { exportSpatialProject, importSpatialProject, installSpatialProject } from "../js/core/spatial_project.js";
import { mkItem } from "../js/furniture_api.js";
import { createOption, deleteOption, designOptions, MAX_OPTIONS, optionStats, renameOption, setMainOption, switchOption } from "../js/design_options.js";

installSpatialProject(S);
let refuse = false;
configureFloorIO({
  sceneObject: () => ({ spatial: exportSpatialProject(S), mep: null }),
  applyData: async (d, { floorSwitch }) => {
    await null;
    if (refuse || !floorSwitch.current()) return false;
    floorSwitch.activate();
    importSpatialProject(S, d.spatial || {});
    return true;
  },
});
function room(w, d) {
  S.nodes = [{ x: 0, z: 0 }, { x: w, z: 0 }, { x: w, z: d }, { x: 0, z: d }];
  S.walls = [[0, 1], [1, 2], [2, 3], [3, 0]].map(([a, b], i) => ({ id: i + 1, a, b, thickness: 10, height: 270, kind: "normal" }));
}
function start() {
  Object.assign(S.workspace, { documentKey: crypto.randomUUID(), floors: [], activeFloor: "floor-1" });
  delete S.workspace.designOption; delete S.workspace.designOptions;
  S.openings = []; S.roomMeta = {}; S.wallCons = [];
  room(410, 310);
  S.items = [mkItem("sofa", 200, 150, 0)];
  ensureFloors();
}

test("a copy is edited without touching the original, and each comes back as it was left", async () => {
  start();
  const b = createOption("Bigger");
  assert.deepEqual(designOptions().map((o) => [o.name, o.active, o.main]), [["Option A", false, true], ["Bigger", true, false]]);
  room(610, 310);
  S.items.push(mkItem("bed", 450, 150, 0));
  const [sa, sb] = [optionStats("option-1"), optionStats(b)];
  assert.equal(Math.round(sa.area * 100) / 100, 12);
  assert.equal(Math.round(sb.area * 100) / 100, 18);
  assert.deepEqual([sa.rooms, sa.items, sb.rooms, sb.items], [1, 1, 1, 2]);
  assert.ok(sb.cost > sa.cost);
  assert.equal(S.items.length, 2, "measuring the other option leaves the live plan alone");
  assert.equal(await switchOption("option-1"), true);
  assert.equal(S.nodes[1].x, 410); assert.equal(S.items.length, 1);
  assert.equal(Math.round(optionStats(b).area), 18);
  assert.equal(await switchOption(b), true);
  assert.equal(S.nodes[1].x, 610); assert.equal(S.items.length, 2);
});

test("an option holds all its storeys", async () => {
  start();
  createOption("Two storeys");
  addFloor("First", 300, true);
  await new Promise((r) => setTimeout(r));
  assert.equal(optionStats("option-2").floors, 2);
  await switchOption("option-1");
  assert.equal(S.workspace.floors.length, 1);
  assert.equal(S.workspace.activeFloor, "floor-1");
  await switchOption("option-2");
  assert.deepEqual(S.workspace.floors.map((f) => f.name).slice(1), ["First"]);
});

test("a switch that cannot be applied leaves the project as it was", async () => {
  start();
  createOption();
  const before = JSON.stringify([S.workspace.designOption, S.workspace.designOptions, S.workspace.floors.length, S.workspace.activeFloor]);
  refuse = true;
  try { assert.equal(await switchOption("option-1"), false); } finally { refuse = false; }
  assert.equal(JSON.stringify([S.workspace.designOption, S.workspace.designOptions, S.workspace.floors.length, S.workspace.activeFloor]), before);
});

test("rename, main and delete", () => {
  start();
  const b = createOption(), c = createOption();
  assert.equal(renameOption(b, "  Loft "), true);
  assert.equal(renameOption(b, " "), false);
  assert.equal(setMainOption(b), true);
  assert.equal(deleteOption(c), false, "the option being worked on is not deletable");
  assert.equal(deleteOption(b), true);
  assert.deepEqual(designOptions().map((o) => [o.id, o.main]), [["option-1", false], [c, true]]);
  assert.equal(deleteOption("option-1"), true);
  assert.deepEqual(designOptions(), []);
  start();
  for (let i = 1; i < MAX_OPTIONS; i++) assert.ok(createOption());
  assert.equal(createOption(), null);
});

test("a deleted option's id stays reserved for the session",async()=>{
  start();
  const b = createOption("B");
  const c = createOption("C");
  assert.ok(await switchOption(b));
  assert.ok(deleteOption(c));
  assert.notEqual(createOption("C"),c);
});
