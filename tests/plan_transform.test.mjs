// Mirroring and quarter-turning a whole storey: geometry, handing, dimensions.
import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { mkItem } from "../js/furniture_api.js";
import { detectRooms, wallGeom, wallPointAt } from "../js/geometry.js";
import { installSpatialProject } from "../js/core/spatial_project.js";
import { addAxisDistance, addJointAngle, addOffset, addWallRelation, conCurrent, conError, nodeAnchor, wallCons } from "../js/wall_constraints.js";
import { PLAN_OPS, planIsometry, sceneBox, transformScene } from "../js/plan_transform.js";

const FACES = ["x", "z"];
function plan() {
  installSpatialProject(S);
  S.nodes = [{ x: 0, z: 0 }, { x: 510, z: 0 }, { x: 510, z: 330 }, { x: 0, z: 330 }, { x: 200, z: 0 }, { x: 200, z: 330 }];
  const wall = (id, a, b, extra) => ({ id, a, b, thickness: 10, height: 270, kind: "normal", ...extra });
  S.walls = [
    wall(1, 0, 4, { loc: "face", dimSide: 1, thickness: 20, wallTypeId: "ext", datum: "exterior" }),
    wall(2, 4, 1), wall(3, 1, 2, { geometry: { kind: "arc", type: "arc", bulge: -0.3 } }),
    wall(4, 2, 5), wall(5, 5, 3), wall(6, 3, 0), wall(7, 4, 5, { lockAng: 90 }),
  ];
  S.wallTypes = [{ id: "ext", layers: [{ thickness: 5 }, { thickness: 15 }] }];
  S.openings = [
    { id: 20, wall: 7, type: "door", s: 90, width: 80, height: 210, swingDir: "L_IN" },
    { id: 21, wall: 1, type: "window", s: 100, width: 60, height: 120, sill: 90 },
  ];
  S.items = [mkItem("desk", 100, 60, 0), mkItem("sofa", 380, 280, 180), mkItem("chair", 90, 120, 30)];
  S.items[1].variant = "sectionalL";
  S.items[0].hold = { wall: 1, gap: 0, side: 1 };
  S.items[2].keep = [{ axis: { x: -1, z: 0 }, sign: 1, ref: { kind: "wall", id: 6, side: -1 }, value: 40 }];
  S.markers = [{ id: 30, x: 200, y: 120, z: 100, surface: "wall", wall: 7, nx: -1, nz: 0 }];
  S.slabOpenings = [{ id: 31, x: 60, z: 260, w: 100, d: 60, rot: 90 }];
  S.annotations = [{ id: 32, kind: "dimension", x: 0, z: -40, x2: 510, z2: -40 }, { id: 33, kind: "note", x: 20, z: 30, text: "hi" }];
  S.mep = { nodes: [{ id: "n", sys: "power", k: "socket", x: 210, z: 100, wall: 7, s: 100 }], runs: [{ id: "r", pts: [{ x: 210, z: 100 }, { x: 210, z: 300 }] }] };
  S.roof = { type: "gable", x0: -30, x1: 540, z0: -30, z1: 360, base: 270 };
  S.wallCons = []; S.roomMeta = {}; S.northAngle = 20; S.blueprintTrace = null; S.site = { offX: 0, offZ: 0, groundRot: -20 };
  detectRooms().forEach((r) => { S.roomMeta[r.key] = { name: r.key, cx: r.cx, cz: r.cz }; });
  addOffset(7, 6); addWallRelation("vertical", 7);
  addJointAngle(nodeAnchor(4), 1, 7); addAxisDistance("axisDistX", nodeAnchor(0), nodeAnchor(1));
}
const lists = () => JSON.parse(JSON.stringify({
  nodes: S.nodes, walls: S.walls, openings: S.openings, items: S.items, markers: S.markers, slab: S.slabOpenings,
  notes: S.annotations, mep: S.mep, roof: S.roof, cons: S.wallCons, rooms: S.roomMeta, north: S.northAngle,
}));
const run = (op) => { transformScene(S, planIsometry(op, sceneBox([S]))); };
const areas = () => Object.fromEntries(detectRooms().map((r) => [r.key, Math.round(r.area * 1e6) / 1e6]));

test("a second mirror, or the opposite or fourth turn, gives the first plan back", () => {
  for (const seq of [["flipH", "flipH"], ["flipV", "flipV"], ["cw", "ccw"], ["cw", "cw", "cw", "cw"]]) {
    plan(); run(seq[0]); if (seq.length === 4) seq.slice(1).forEach(run); else run(seq[1]);
    const got = lists(); plan(); const want = lists();
    for (const l of [got, want]) l.walls.forEach((w) => { w.layersReversed = !!w.layersReversed; });
    // anchors get fresh ids on every build of the fixture
    for (const l of [got, want]) { l.nodes.forEach((n) => delete n.vid); l.items.forEach((i) => { i.id = 0; }); l.cons.forEach((c) => { c.id = 0; delete c.a; delete c.b; delete c.joint; }); }
    assert.deepEqual(got, want, seq.join("+"));
  }
});

test("every transform keeps room areas, satisfies the same dimensions and moves everything together", () => {
  for (const op of PLAN_OPS) {
    plan();
    const before = areas(), T = planIsometry(op, sceneBox([S]));
    const mid = S.walls.map((w) => wallPointAt(w, wallGeom(w).L * 0.3)), old = JSON.parse(JSON.stringify(S.items));
    assert.ok(wallCons().every((c) => conError(c) < 1e-6));
    transformScene(S, T);
    const after = areas();
    assert.deepEqual(Object.keys(after), Object.keys(before));
    for (const k in before) assert.ok(Math.abs(after[k] - before[k]) < 1e-3, `${op} area ${before[k]} -> ${after[k]}`);
    // the walls as BUILT (measured face and curve included) are the mapped walls
    S.walls.forEach((w, i) => {
      const p = wallPointAt(w, wallGeom(w).L * 0.3), q = T.point(mid[i]);
      FACES.forEach((k) => assert.ok(Math.abs(p[k] - q[k]) < 1e-6, `${op} wall ${w.id} ${k}`));
    });
    wallCons().forEach((c) => assert.ok(conError(c) < 1e-6, `${op} ${c.type} now ${conCurrent(c)} wants ${c.value}`));
    // a piece's front still faces the same (mapped) way
    S.items.forEach((it, i) => {
      const front = (r) => ({ x: -Math.sin(r * Math.PI / 180), z: Math.cos(r * Math.PI / 180) });
      const a = front(it.rot), b = T.vec(front(old[i].rot));
      FACES.forEach((k) => assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${op} ${it.type} front`));
    });
  }
});

test("a mirror changes hands; a turn does not", () => {
  plan(); run("flipH");
  assert.equal(S.openings[0].swingDir, "L_OUT");
  assert.equal(S.openings[0].s, 90);
  assert.equal(S.items[1].variant, "sectionalR");
  assert.equal(S.items[0].mirrored, true);
  assert.equal(S.items[2].mirrored, undefined, "a chair is its own mirror image");
  assert.equal(S.items[0].hold.side, -1);
  assert.equal(S.walls[0].layersReversed, true);
  assert.equal(S.markers[0].nx, 1);
  assert.equal(S.northAngle, 340);
  plan(); run("cw");
  assert.equal(S.openings[0].swingDir, "L_IN");
  assert.equal(S.items[1].variant, "sectionalL");
  assert.equal(S.northAngle, 110);
});

test("a modular cabinet is mirrored in its design; a corner unit swaps its sides", () => {
  const sp = { cols: [{ w: 40, door: { t: "hinged", leaves: 1, hinge: "L" } }, { w: 80, door: null }] };
  const scene = { nodes: [], walls: [], items: [
    { id: 1, type: "cabsys", x: 0, z: 0, w: 120, d: 60, h: 90, rot: 0, cab: sp },
    { id: 2, type: "cabsys", x: 200, z: 100, w: 95, d: 85, h: 90, rot: 0, cab: { corner: "diag", cols: [{ door: { t: "hinged", hinge: "R" } }] } },
  ] };
  const T = planIsometry("flipH", sceneBox([scene]));
  transformScene(scene, T);
  assert.deepEqual(scene.items[0].cab.cols.map((c) => c.w), [80, 40]);
  assert.equal(scene.items[0].cab.cols[1].door.hinge, "R");
  assert.deepEqual([scene.items[1].w, scene.items[1].d, scene.items[1].rot], [85, 95, 90]);
  transformScene(scene, T);
  assert.deepEqual([scene.items[1].w, scene.items[1].d, scene.items[1].rot % 360], [95, 85, 90 * 0]);
});
