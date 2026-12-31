import test from "node:test";
import assert from "node:assert/strict";
import { sectionProperties, sliceMesh } from "../js/core/section_properties.js";

const near = (a, b, relative = 1e-9, label = "") => assert.ok(Math.abs(a - b) <= relative * Math.max(1e-12, Math.abs(b)) + 1e-10, `${label} ${a} vs ${b}`);
const polygon = (...p) => ({ points: p.map(([u, v]) => ({ u, v })) });
const rect = (b, h, x = 0, y = 0) => polygon([x, y], [x + b, y], [x + b, y + h], [x, y + h]);
const circle = (radius, u = 0, v = 0) => ({ segments: [{ type: "circle", center: { u, v }, radius }] });

test("rectangle: every value matches the closed form, wherever it sits", () => {
  const p = sectionProperties([{ outer: rect(4, 6, 100, -50) }]);
  near(p.area, 24); near(p.perimeter, 20); near(p.centroid.u, 102); near(p.centroid.v, -47);
  near(p.ix, 4 * 216 / 12); near(p.iy, 6 * 64 / 12); near(p.ixy, 0);
  near(p.sxTop, 4 * 36 / 6); near(p.syLeft, 6 * 16 / 6); near(p.rx, 6 / Math.sqrt(12));
  near(p.i1, 72); near(p.i2, 32); near(p.s1, 24);
  near(sectionProperties([{ outer: rect(1, 1) }]).torsion.j, 0.140577, 0.005, "square torsion");
});

test("circle and tube are integrated on the arc, not on chords; clockwise input is the same shape", () => {
  const p = sectionProperties([{ outer: circle(3, 7, 2), holes: [circle(2, 7, 2)] }]);
  assert.equal(p.exact, true);
  near(p.area, Math.PI * 5); near(p.perimeter, Math.PI * 10); near(p.ix, Math.PI * 65 / 4); near(p.iy, p.ix);
  near(p.torsion.j, Math.PI * 65 / 2, 0.01, "tube torsion");
  const cw = polygon([0, 0], [0, 2], [3, 2], [3, 0]);
  near(sectionProperties([{ outer: cw }], { torsion: false }).ix, 2);
});

test("half disc from an arc and a line: centroid 4r/3π", () => {
  const at = (u, v) => ({ u, v });
  const p = sectionProperties([{ outer: { segments: [{ type: "arc", center: at(0, 0), radius: 2, from: at(2, 0), mid: at(0, 2), to: at(-2, 0) }, { type: "line", from: at(-2, 0), to: at(2, 0) }] } }], { torsion: false });
  near(p.area, 2 * Math.PI); near(p.centroid.v, 8 / (3 * Math.PI)); near(p.iy, Math.PI * 16 / 8);
  near(p.ix, 16 * (Math.PI / 8 - 8 / (9 * Math.PI)));
});

test("equal angle: principal axes lie at 45° and Ixy has its sign", () => {
  const p = sectionProperties([{ outer: polygon([0, 0], [10, 0], [10, 1], [1, 1], [1, 10], [0, 10]) }]);
  near(p.ix, 180.0043859649123); near(p.ixy, -106.57894736842105); near(p.angle, 45);
  near(p.i1 + p.i2, p.ix + p.iy); near(p.i1, p.ix - p.ixy);
});

test("disjoint rectangles use the parallel-axis theorem", () => {
  const p = sectionProperties([{ outer: rect(4, 1, 0, 0) }, { outer: rect(4, 1, 0, 9) }], { torsion: false });
  near(p.ix, 2 * (4 / 12 + 4 * 4.5 ** 2)); assert.equal(p.regionCount, 2);
});

/* A square tube, 10×10 outside, 8×8 inside, 20 long in Y. */
function tube() {
  const ring = (s) => [[-s, -s], [s, -s], [s, s], [-s, s]], out = [], quad = (a, b, c, d) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
  const o = ring(5), n = ring(4);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4, p = (r, k, y) => [r[k][0], y, r[k][1]];
    quad(p(o, i, 0), p(o, i, 20), p(o, j, 20), p(o, j, 0));
    quad(p(n, i, 0), p(n, j, 0), p(n, j, 20), p(n, i, 20));
    quad(p(o, i, 20), p(n, i, 20), p(n, j, 20), p(o, j, 20));
    quad(p(o, i, 0), p(o, j, 0), p(n, j, 0), p(n, i, 0));
  }
  return Float64Array.from(out);
}

test("a mesh cut nests its hole, and a cut along a face plane stays closed", () => {
  const frame = (y) => ({ origin: [0, y, 0], u: [1, 0, 0], v: [0, 0, -1], normal: [0, 1, 0] });
  for (const y of [10, 20]) {
    const cut = sliceMesh(tube(), frame(y));
    if (y === 20) { assert.ok(cut.regions.length <= 1); assert.equal(cut.open, 0); continue; }
    assert.equal(cut.regions.length, 1); assert.equal(cut.regions[0].holes.length, 1); assert.equal(cut.open, 0);
    const p = sectionProperties(cut.regions, { torsion: false });
    near(p.area, 36); near(p.ix, (10 ** 4 - 8 ** 4) / 12); near(p.perimeter, 72);
  }
});
