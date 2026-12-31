import test from "node:test";
import assert from "node:assert/strict";
import { buildBvh, meshDistance, raycast } from "../js/core/mesh_bvh.js";
import { DRAFT_CLASS, NO_VALUE, draftAnalysis, overhangAnalysis, suggestOrientations, thicknessAnalysis, triangleFrame } from "../js/core/mesh_analysis.js";

/* Extrude an (x, y) outline along z. Face id = outline edge index, then the two caps. */
function prism(outline, depth, caps, { x = 0, y = 0, z = 0, body = 0, face = 0 } = {}) {
  const positions = [], faces = [], bodies = [], add = (id, ...points) => { for (const p of points) positions.push(p[0] + x, p[1] + y, p[2] + z); faces.push(face + id); bodies.push(body); };
  outline.forEach((a, i) => { const b = outline[(i + 1) % outline.length]; add(i, [...a, 0], [...b, 0], [...b, depth]); add(i, [...a, 0], [...b, depth], [...a, depth]); });
  for (const [i, j, k] of caps) { add(outline.length, [...outline[i], depth], [...outline[j], depth], [...outline[k], depth]); add(outline.length + 1, [...outline[i], 0], [...outline[k], 0], [...outline[j], 0]); }
  return { positions: Float64Array.from(positions), faces: Int32Array.from(faces), bodies: Int32Array.from(bodies) };
}
const join = (a, b) => ({ positions: Float64Array.from([...a.positions, ...b.positions]), faces: Int32Array.from([...a.faces, ...b.faces]), bodies: Int32Array.from([...a.bodies, ...b.bodies]) });
const box = (w, h, d, at) => prism([[0, 0], [w, 0], [w, h], [0, h]], d, [[0, 1, 2], [0, 2, 3]], at);
// A "C" open to +x: base 0..2, slot 2..4, top arm 4..5.
const channel = prism([[0, 0], [10, 0], [10, 2], [3, 2], [3, 4], [10, 4], [10, 5], [0, 5]], 6, [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 7], [4, 6, 7], [4, 5, 6]]);
const close = (a, b, tolerance = 1e-3) => assert.ok(Math.abs(a - b) <= tolerance, `${a} vs ${b}`);

test("draft: tapered walls pass, vertical walls need draft, a side slot is an undercut", () => {
  const taper = Math.tan(5 * Math.PI / 180) * 10;
  const wedge = draftAnalysis(prism([[0, 0], [20, 0], [20 - taper, 10], [taper, 10]], 8, [[0, 1, 2], [0, 2, 3]]), [0, 1, 0], { minDraft: 3 });
  assert.equal(wedge.undercuts.length, 0);
  assert.deepEqual(wedge.needsDraft.map((f) => f.face).sort(), [4, 5]);      // the two plane caps
  const sloped = wedge.values.findIndex((v, t) => Math.abs(v - 5) < 1e-3 && wedge.classes[t] === DRAFT_CLASS.positive);
  assert.ok(sloped >= 0);
  const slot = draftAnalysis(channel, [0, 1, 0]);
  assert.deepEqual(slot.undercuts.map((f) => f.face).sort(), [2, 4].sort().concat(3).sort());
  close(slot.areas[DRAFT_CLASS.undercut], 7 * 6 * 2 + 2 * 6, 0.5);
  assert.equal(draftAnalysis(channel, [1, 0, 0]).undercuts.length, 0);       // pulling out of the slot
});

test("wall thickness: ray and ball agree on a plate; the thin arm is the listed spot", () => {
  for (const method of ["ray", "ball"]) {
    const plate = thicknessAnalysis(box(10, 0.4, 10), { method, min: 0.5 });
    close(plate.min, 0.4); assert.equal(plate.spots[0].value.toFixed(3), "0.400");
  }
  const arm = thicknessAnalysis(channel, { method: "ray", min: 1.5 });
  assert.equal(arm.spots.length, 2);                                          // upper and lower side of the 1 cm arm
  close(arm.spots[0].value, 1); close(arm.thinArea, 2 * 7 * 6, 6);
  const two = thicknessAnalysis(join(box(5, 1, 5), box(5, 1, 5, { y: 1.1, body: 1 })), { min: 0.5 });
  assert.equal(two.spots.length, 0);                                          // the gap between bodies is not a wall
  const open = thicknessAnalysis({ positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), faces: [0], bodies: [0] });
  assert.ok(open.values.every((v) => v === NO_VALUE)); assert.equal(open.min, null);
});

test("overhang: the slot roof needs support in Y, and lying on its back it needs none", () => {
  const upright = overhangAnalysis(channel, [0, 1, 0]);
  close(upright.footprint, 42, 0.01); close(upright.volume, 84, 0.1); close(upright.contact, 60, 0.01); close(upright.worst, 90);
  const best = suggestOrientations(channel, { current: [0, 1, 0] });
  close(best.current.area, 42, 0.01); close(best.best[0].area, 0); assert.ok(best.best[0].contact > 0);
  // 45° itself is printable; a 50° lean is not.
  const lean = (deg) => { const s = Math.tan(deg * Math.PI / 180) * 4; return overhangAnalysis(prism([[0, 0], [4, 0], [4 + s, 4], [s, 4]], 3, [[0, 1, 2], [0, 2, 3]]), [0, 1, 0], { limit: 45 }).area; };
  close(lean(45), 0); assert.ok(lean(50) > 10);
});

test("minimum distance: edges, faces, containment and overlap", () => {
  const a = buildBvh(box(1, 1, 1).positions), gap = (options) => meshDistance(a, buildBvh(box(1, 1, 1, options).positions));
  close(gap({ x: 3 }).distance, 2, 1e-12);
  const corner = gap({ x: 2, y: 2, z: 2 });
  close(corner.distance, Math.sqrt(3), 1e-12); assert.deepEqual([corner.pointA, corner.pointB], [[1, 1, 1], [2, 2, 2]]);
  assert.equal(gap({ x: 0.5, y: 0.5, z: 0.5 }).overlap, true);
  const inside = meshDistance(buildBvh(box(9, 9, 9, { x: -4, y: -4, z: -4 }).positions), a);
  assert.equal(inside.distance, 0); assert.equal(inside.overlap, true);
});

test("the tree finds the same ray hits as testing every triangle", () => {
  const p = []; let seed = 7; const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < 400; i++) { const c = [random() * 10, random() * 10, random() * 10]; for (let k = 0; k < 9; k++) p.push(c[k % 3] + random()); }
  const tree = buildBvh(Float64Array.from(p));
  for (let i = 0; i < 200; i++) {
    const o = [random() * 10, random() * 10, -1], d = [random() - 0.5, random() - 0.5, 1];
    let brute = null; for (let t = 0; t < 400; t++) { const hit = raycast(buildBvh(Float64Array.from(p.slice(t * 9, t * 9 + 9))), o, d); if (hit && (!brute || hit.distance < brute)) brute = hit.distance; }
    assert.equal(raycast(tree, o, d)?.distance ?? null, brute);
  }
  assert.ok(triangleFrame(p, 0).area > 0);
});
