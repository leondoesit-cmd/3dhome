import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { wallBuildKey } from "../js/core/wall_build_key.js";
import { detectRooms, hiddenSets, roomFloor, roomHidden, roomsTopologyKey } from "../js/geometry.js";
import { initLayers, resetLayers, saveLayers } from "../js/layers.js";
import { effectivePhaseView, isRenovation, PHASE_VIEWS, phaseHiddenWalls, phaseWallDemolish, phaseWallShown } from "../js/phase_view.js";
import { S } from "../js/state.js";
import { addUserLayer, assignUserLayer } from "../js/user_layers.js";
import { setWallPhase } from "../js/wall_types.js";
import { moduleFunctionTexts } from "./helpers/module_function_lookup.mjs";

const [drawCachedRoomsSource] = moduleFunctionTexts("js/plan2d.js", ["drawCachedRooms"]);

const phases = ["existing", "demolition", "new"];

beforeEach(() => {
  resetLayers();
  S.nodes = [{ x: 0, z: 0 }, { x: 300, z: 0 }, { x: 150, z: 250 }];
  S.walls = phases.map((phase, i) => ({ id: i + 1, a: i, b: (i + 1) % 3, phase, thickness: 12, height: 250 }));
  S.openings = [];
  S.roomMeta = {};
  S.items = [];
  S.workspace = { ...S.workspace, userLayers: [] };
});

test("each renovation view defines wall visibility and demolition style independently", () => {
  assert.deepEqual(PHASE_VIEWS, ["all", "existing", "demolition", "new"]);
  const expected = {
    all: [[true, true, true], [false, true, false]],
    existing: [[true, true, false], [false, false, false]],
    demolition: [[true, true, false], [false, true, false]],
    new: [[true, false, true], [false, false, false]],
  };
  for (const view of PHASE_VIEWS) {
    assert.deepEqual(phases.map(phase => phaseWallShown(phase, view)), expected[view][0], view);
    assert.deepEqual(phases.map(phase => phaseWallDemolish(phase, view)), expected[view][1], view);
  }
});

test("new-build floors and unknown phase views fall back to All", () => {
  const newBuild = [{}, { phase: "new" }];
  const legacyRenovation = [{ renovationPhase: "demolish" }];
  assert.equal(isRenovation(newBuild), false);
  assert.equal(isRenovation(legacyRenovation), true);
  assert.equal(effectivePhaseView("existing", newBuild), "all");
  assert.equal(effectivePhaseView("existing", []), "all");
  assert.equal(effectivePhaseView("existing", legacyRenovation), "existing");
  for (const unknown of [undefined, null, "", "constructor", 1]) {
    assert.equal(effectivePhaseView(unknown, S.walls), "all");
  }
  S.walls = newBuild;
  S.phaseView = "existing";
  assert.deepEqual(hiddenSets().walls, {});
});

test("the shared hidden sets follow the phase view without any hidden rooms", () => {
  for (const [view, walls] of Object.entries({ all: {}, existing: { 3: 1 }, demolition: { 3: 1 }, new: { 2: 1 } })) {
    S.phaseView = view;
    assert.deepEqual(hiddenSets(), { items: {}, walls }, view);
  }

  S.phaseView = "existing";
  const into = { other: 1 };
  phaseHiddenWalls(S.walls, S.phaseView, into);
  assert.deepEqual(into, { other: 1, 3: 1 });

  S.phaseView = "new";
  setWallPhase(S.walls[0], "demolition");
  setWallPhase(S.walls[1], "existing");
  assert.deepEqual(hiddenSets().walls, { 1: 1 });
});

test("layer preferences round-trip on a new-build floor and validate stored phase views", t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) },
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else delete globalThis.localStorage;
  });
  S.walls = [];
  S.phaseView = "existing";
  saveLayers();
  resetLayers();
  assert.equal(S.phaseView, "all");
  initLayers();
  assert.equal(S.phaseView, "existing");

  values.set("home3d_layers", JSON.stringify({ phaseView: "unknown" }));
  initLayers();
  assert.equal(S.phaseView, "all");

  S.phaseView = "unknown";
  saveLayers();
  assert.equal(JSON.parse(values.get("home3d_layers")).phaseView, "all");
});

test("room bitmap cache hits refresh wall and item visibility without repainting the bitmap", () => {
  const item = { id: "chair", x: 100, z: 100 };
  S.items = [item];
  const layer = addUserLayer("Hidden furniture");
  layer.vis = "hide";
  let paints = 0;
  const canvas = { width: 400, height: 400, getContext: () => ({ setTransform() {}, clearRect() {} }) };
  const env = {
    tracingPicture: () => false, S: { ...S, CW: 400, CH: 400, SC: 1 }, plan: canvas, pc: { save() {}, restore() {}, drawImage() {} },
    detectRooms, hiddenSets, roomFloor, roomHidden, roomsTopologyKey, planStyle: () => "technical",
    roomLayer: {}, set_roomLayer(value) { env.roomLayer = value; },
    document: { createElement: () => canvas }, paintRooms() { paints++; },
  };
  const draw = runInNewContext("(" + drawCachedRoomsSource + ")", env);
  assert.equal(draw().rooms.length, 1);
  S.phaseView = "existing";
  assignUserLayer([item], layer.id);
  assert.deepEqual(draw().hid, { items: { chair: 1 }, walls: { 3: 1 } });
  setWallPhase(S.walls[2], "existing");
  assert.deepEqual(draw().hid, { items: { chair: 1 }, walls: {} });
  assert.equal(paints, 1);
});

test("the 3D wall reuse key changes when the same wall needs a different demolition style", () => {
  const key = index => wallBuildKey(S, S.walls[index], { color: 123 });
  const all = S.walls.map((_, index) => key(index));
  S.phaseView = "existing";
  const existing = S.walls.map((_, index) => key(index));
  // the view leaves out the new neighbour, so the walls beside it join anew
  assert.notEqual(existing[1], all[1]);
  S.phaseView = "demolition";
  assert.equal(key(0), existing[0]); // the same walls stand, and wall 0 looks the same
  assert.notEqual(key(1), existing[1]); // the one to demolish does not
});

async function loadPlanner(t) {
  const globals = {
    window: { addEventListener() {}, location: { search: "" } },
    document: {
      getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
      addEventListener() {}, body: { classList: { add() {}, remove() {} } },
      createElement: () => ({ getContext: () => null, style: {}, addEventListener() {}, classList: { add() {}, remove() {} } }),
    },
  };
  globals.location = globals.window.location;
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  return import("../js/view3d.js");
}

test("an opening on a hidden wall offers neither a hit, a jamb, nor a blocked landing", async t => {
  await loadPlanner(t);
  const { hitOpening } = await import("../js/interaction/hit_test.js");
  const { snapPoint } = await import("../js/interaction/wall_snap.js");
  const { planIndex } = await import("../js/spatial_index.js");
  const wall = S.walls[1];
  S.walls = [wall];
  S.nodes[wall.a] = { x: 0, z: 0 };
  S.nodes[wall.b] = { x: 300, z: 0 };
  const opening = { id: 4, wall: wall.id, s: 125, type: "passage", width: 50, height: 200 };
  S.openings = [opening];
  S.SC = 1;
  planIndex.invalidate();
  for (const [view, shown] of [["all", true], ["new", false], ["existing", true]]) {
    S.phaseView = view;
    assert.equal(hitOpening(125, 0), shown ? opening : null, view);
    S.snapOnly = "jamb";
    assert.equal(snapPoint(100, 0).wall, shown ? wall : null, view);
    S.snapOnly = "openingBlocked";
    assert.equal(snapPoint(125, 0).blockedOpening, shown ? opening.id : undefined, view);
  }
  S.snapOnly = null;
});

test("straight and curved wall meshes switch between demolition and ordinary materials", async t => {
  const { set_structureRoot } = await loadPlanner(t);
  const { THREE } = await import("../js/three_lazy.js");
  const { buildWall } = await import("../js/view3d/wall_build.js");
  Object.assign(THREE, await import("../vendor/three/three.core.js"));
  const wall = S.walls[1];
  S.walls = [wall];
  for (const bulge of [0, 0.25]) {
    wall.bulge = bulge;
    for (const [view, opacity] of [["all", 0.55], ["existing", 1], ["demolition", 0.55]]) {
      S.phaseView = view;
      const root = new THREE.Group();
      set_structureRoot(root);
      buildWall(wall);
      const bands = root.children[0].children.filter(mesh => mesh.userData.wallLayer);
      assert.ok(bands.length);
      for (const { material } of bands) {
        assert.equal(material.opacity, opacity, view);
        assert.equal(material.transparent, opacity < 1, view);
        assert.equal(material.color.getHex() === 0xc66b62, opacity < 1, view);
      }
    }
  }
});

test("a hidden wall offers no midpoint and its corner no snap; a corner used only by hidden walls is deselected", async t => {
  await loadPlanner(t);
  const { snapPoint } = await import("../js/interaction/wall_snap.js");
  const { planIndex } = await import("../js/spatial_index.js");
  const { selectionAfterHide } = await import("../js/layers.js");
  // wall 2 (demolition) runs from node 1 (300,0) to node 2 (150,250); its midpoint is (225,125)
  S.SC = 1;
  planIndex.invalidate();
  for (const [view, shown] of [["all", true], ["new", false]]) {
    S.phaseView = view;
    S.snapOnly = "midpoint";
    const mid = snapPoint(225, 125);
    assert.equal(!!(mid && mid.wall === S.walls[1]), shown, "midpoint in " + view);
  }
  S.snapOnly = null;
  // node 2 is shared by wall 2 (demolition) and wall 3 (new): in New it keeps wall 3
  S.phaseView = "new";
  const hid = hiddenSets().walls;
  const keep = { kind: "node", ref: 2 };
  assert.equal(selectionAfterHide(keep, hid), keep, "a corner a visible wall still uses stays selected");
  // in Existing, wall 3 (new) is hidden; node 0 joins walls 1 (existing) and 3 -> stays
  S.phaseView = "existing";
  const hid2 = hiddenSets().walls;
  setWallPhase(S.walls[0], "new"); // now node 0 joins two new walls, both hidden in Existing
  const hid3 = hiddenSets().walls;
  assert.equal(selectionAfterHide({ kind: "node", ref: 0 }, hid3), null, "a corner of hidden walls only is dropped");
  assert.equal(selectionAfterHide({ kind: "nodes", refs: [1, 0] }, hid3), null);
  assert.ok(hid2);
});
