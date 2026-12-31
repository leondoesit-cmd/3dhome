import "./helpers/israel_region.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const box = new Map();
globalThis.localStorage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => void box.set(k, String(v)), removeItem: (k) => void box.delete(k) };
globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.document = { documentElement: { dataset: {} }, body: { classList: { contains: () => false } }, addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
const { S } = await import("../js/state.js");
const { layoutCab, makeSpec } = await import("../js/cabinet.js");
const { finishKind, finishPartsOf, scopeItems } = await import("../js/finish_actions.js");
const { BODY_MATS } = await import("../js/cabinet_mesh.js");
const { whatMoves } = await import("../js/ui/what_moves.js");
const cabinet = (id, preset, w = 120, h = 240, d = 60) => ({ id, type: "cabsys", x: 0, z: 0, rot: 0, w, h, d, cab: makeSpec(preset, w, h, d) });

test("the same type means the same kind of cabinet, not every designed one", () => {
  const robe = cabinet(1, "w_classic"), other = cabinet(2, "w_classic"), base = cabinet(3, "w_classic", 60, 90, 60);
  base.cab.fam = "kitchenBase";
  S.items = [robe, other, base, { id: 4, type: "sofa3", x: 0, z: 0, w: 200, d: 90, h: 80, rot: 0 }];
  assert.notEqual(finishKind(robe), finishKind(base));
  assert.deepEqual(scopeItems(robe, "type_home").map((o) => o.id), [1, 2]);
});

test("looking at the finish parts does not redesign a cabinet that was just resized", () => {
  const robe = cabinet(1, "w_classic", 85);
  robe.w = 240;
  const before = structuredClone(robe);
  assert.ok(finishPartsOf(robe).length > 1);
  assert.deepEqual(robe, before);
});

test("the body finish covers boards only: no mirror, screen, appliance or clothes", () => {
  for (const mat of ["mirror", "screen", "appliance", "garment", "glass", "handle", "rail", "led", "dark", "leather", "fabric", "metal", "top", "front"]) assert.equal(BODY_MATS.has(mat), false, mat);
  const mats = new Set(layoutCab(cabinet(1, "w_classic")).parts.map((p) => p.mat));
  assert.ok([...mats].some((m) => BODY_MATS.has(m)));
});

test("the sentence of a wall edit says which way each wall goes", () => {
  S.nodes = [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 300 }, { x: 0, z: 300 }];
  S.walls = [[0, 1], [1, 2], [2, 3], [3, 0]].map(([a, b], i) => ({ id: i + 1, a, b, thickness: 10 }));
  const plan = { nodes: [{ index: 0, to: { x: 0, z: 50 } }, { index: 1, to: { x: 400, z: 50 } }, { index: 3, to: { x: 0, z: 330 } }, { index: 2, to: { x: 400, z: 330 } }],
    walls: S.walls.map((w) => ({ id: w.id, moved: 1 })), maxMove: 50 };
  const said = whatMoves(plan);
  assert.match(said, /50/);
  assert.match(said, /30/, "a wall that moves another distance gets its own sentence");
  assert.ok(said.indexOf("W1") < said.indexOf("W3"));
  assert.doesNotMatch(said, /W2|W4/, "walls that only stretch are left to the table");
});

test("an older cabinet that names only its preset keeps its own family", () => {
  const upper = cabinet(1, "k_upper", 80, 72, 35), tv = cabinet(2, "tv_unit", 180, 50, 40);
  delete upper.cab.fam;
  S.items = [upper, tv];
  assert.notEqual(finishKind(upper), finishKind(tv));
  assert.deepEqual(scopeItems(tv, "type_home").map((o) => o.id), [2]);
});

test("a held length from end to end of a wall is called by that wall", async () => {
  const { addDistance, conLabelText, nodeAnchor } = await import("../js/wall_constraints.js");
  S.nodes = [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 300 }];
  S.walls = [{ id: 7, a: 0, b: 1, thickness: 10 }, { id: 8, a: 1, b: 2, thickness: 10 }];
  S.wallCons = [];
  const along = addDistance(nodeAnchor(0), nodeAnchor(1), null, "a"), across = addDistance(nodeAnchor(0), nodeAnchor(2), null, "a");
  assert.match(conLabelText(S.wallCons.find((c) => c.id === (along?.id ?? along)) || S.wallCons[0], (k) => k), /W7/);
  assert.match(conLabelText(S.wallCons.find((c) => c.id === (across?.id ?? across)) || S.wallCons[1], (k) => k), /V.*→.*V/);
});

test("the held distance between the ends of a curved wall is not called its length", async () => {
  const { addDistance, conLabelText, nodeAnchor } = await import("../js/wall_constraints.js");
  S.nodes = [{ x: 0, z: 0 }, { x: 300, z: 0 }];
  S.walls = [{ id: 7, a: 0, b: 1, thickness: 10, geometry: { type: "arc", center: { x: 150, z: 0 }, sweep: Math.PI } }];
  S.wallCons = [];
  addDistance(nodeAnchor(0), nodeAnchor(1), null, "a");
  assert.match(conLabelText(S.wallCons[0], (k) => k), /V.*→.*V/);
});
