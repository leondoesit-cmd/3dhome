import test from "node:test";
import assert from "node:assert/strict";
import { booleanBrep, disposeBrep, makeBrepPrimitive, placeBrep } from "../js/cad_kernel.js";
import { combineIntegrals, exactBodyDistance, exactPlaneSection } from "../js/cad_kernel/evaluate_bodies.js";
import { nestLoops, sectionProperties } from "../js/core/section_properties.js";

const near = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) <= tolerance, `${a} vs ${b}`);
const placed = (body, x, y, z) => placeBrep(body, { translation: { x, y, z } });

test("exact distance: sphere to box, touching and overlapping bodies are told apart", async () => {
  const ball = await makeBrepPrimitive({ type: "sphere", r: 2 }), box = await makeBrepPrimitive({ type: "box", w: 4, h: 4, d: 4 }), made = [ball, box];
  try {
    const away = await placed(ball, 9, 2, 2), touch = await placed(box, 4, 0, 0), into = await placed(box, 3, 1, 1), within = await placed(await placed(ball, 0, 0, 0), 2, 2, 2);
    made.push(away, touch, into, within);
    const gap = await exactBodyDistance(box, away);
    near(gap.distance, 3); near(gap.pointA.x, 4); near(gap.pointB.x, 7); near(gap.pointB.y, 2); assert.equal(gap.overlap, false);
    const contact = await exactBodyDistance(box, touch); near(contact.distance, 0); assert.equal(contact.overlap, false);
    assert.equal((await exactBodyDistance(box, into)).overlap, true);
  } finally { made.forEach(disposeBrep); }
});

test("exact section of a bored block: faces, holes and second moments match the closed form", async () => {
  const box = await makeBrepPrimitive({ type: "box", w: 10, h: 6, d: 8 }), pin = await makeBrepPrimitive({ type: "cylinder", x: 3, y: -1, z: 4, r: 1.5, h: 9 });
  const body = await booleanBrep("subtract", box, pin);
  try {
    const cut = await exactPlaneSection(body, { origin: [0, 2, 0], u: [1, 0, 0], v: [0, 0, -1], normal: [0, 1, 0] });
    assert.equal(cut.loops.length, 2);
    const p = sectionProperties(nestLoops(cut.loops), { torsion: false, integrals: cut.integrals });
    const hole = Math.PI * 2.25, area = 80 - hole, u = (80 * 5 - hole * 3) / area;
    near(p.area, area); near(p.centroid.u, u); near(p.centroid.v, -4); near(p.perimeter, 36 + 3 * Math.PI);
    near(p.ix, 10 * 512 / 12 - Math.PI * 1.5 ** 4 / 4); assert.equal(p.holeCount, 1);
    near(p.iy, 8 * 1000 / 12 + 80 * (5 - u) ** 2 - Math.PI * 1.5 ** 4 / 4 - hole * (3 - u) ** 2);
    const twice = combineIntegrals([cut.integrals, { ...cut.integrals, u: cut.integrals.u + 20 }]);
    near(twice.area, 2 * area); near(twice.uu, 2 * p.iy + 2 * area * 100, 1e-5);
    assert.deepEqual((await exactPlaneSection(body, { origin: [0, 60, 0], u: [1, 0, 0], v: [0, 0, -1], normal: [0, 1, 0] })).loops, []);
  } finally { [box, pin, body].forEach(disposeBrep); }
});
