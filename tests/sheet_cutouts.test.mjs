/* Holes and cutouts of a sheet-metal base on its flat blank (js/core/sheet_cutouts.js). */
import test from "node:test";
import assert from "node:assert/strict";
import { flatPattern, flatPatternSvg } from "../js/cad_sheet_metal.js";
import { flatPatternDxf } from "../js/core/dxf_sheet.js";
import { flattenDxf, parseDxf } from "../js/dxf_import.js";

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);
/* 100 x 60 mm of 1.5 mm sheet lying on the floor, a flange on the right. */
const sheet = (part, flanges = [{ id: "f", edge: "right", length: 2, angle: 90 }]) => ({
  sheetMetal: { thickness: .15, insideRadius: .15, kFactor: .4, base: { width: 10, height: 6 }, bendRule: { type: "k-factor" }, cornerRelief: null, flanges, sourcePartId: "p" },
  parts: [{ id: "p", kind: "ext", axis: "y", from: 0, to: .15, pts: [[0, 0], [10, 0], [10, 6], [0, 6]].map(([u, v]) => ({ u, v })), ...part }], features: [],
});
const box = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => ({ u, v }));
const ring = (u, v, r, n = 32) => Array.from({ length: n }, (_, i) => ({ u: u + r * Math.cos(2 * Math.PI * i / n), v: v + r * Math.sin(2 * Math.PI * i / n) }));
const drill = (params) => ({ kind: "hole", params: { diameter: .5, axis: "y", from: .15, direction: "reverse", endCondition: "through-all", centres: [{ u: 2, v: 3 }], ...params } });
const cut = (loop, more) => ({ axis: "y", from: -1, to: 1, loop, ...more });

test("holes, drilled holes and through cuts stay where they are on the base", () => {
  const { cutouts } = flatPattern(sheet({ holes: [{ points: ring(4, 1, .3) }], cuts3d: [drill(), cut(box(5, 2, 7, 4))] }));
  assert.deepEqual(cutouts.map((c) => !!c.circle), [true, true, false]);
  near(cutouts[0].circle.x, 4); near(cutouts[0].circle.y, 1); near(cutouts[0].circle.r, .3);
  near(cutouts[1].circle.x, 2); near(cutouts[1].circle.y, 3); near(cutouts[1].circle.r, .25);
  assert.deepEqual(cutouts[2].points, [{ x: 5, y: 2 }, { x: 7, y: 2 }, { x: 7, y: 4 }, { x: 5, y: 4 }]);
});

test("the DXF and SVG blanks carry them on the cut layer at true size", () => {
  const doc = sheet({ cuts3d: [drill(), cut(box(5, 2, 7, 4))] }), dxf = flatPatternDxf(flatPattern(doc)).dxf;
  assert.match(dxf, /CIRCLE/);
  const strokes = flattenDxf(parseDxf(dxf)).strokes.filter((s) => s.layer === "CUT"), widths = strokes.map((s) => Math.max(...s.points.map((p) => p.x)) - Math.min(...s.points.map((p) => p.x)));
  assert.equal(strokes.length, 3);
  assert.ok(widths.some((w) => Math.abs(w - 5) < .05) && widths.some((w) => Math.abs(w - 20) < 1e-6), String(widths));
  assert.match(flatPatternSvg(doc), /id="cut"[^>]*d="[^"]*Z M17\.5,-30 a2\.5,2\.5/);
});

test("what a flat blank cannot show is refused, not dropped", () => {
  const no = (part, why, flanges) => assert.throws(() => flatPattern(sheet(part, flanges)), why);
  no({ cuts3d: [cut(box(5, 2, 7, 4), { from: .1 })] }, /stops inside/);
  no({ cuts3d: [drill({ endCondition: "blind", depth: .05 })] }, /stops inside/);
  no({ cuts3d: [cut(box(9.5, 2, 9.9, 4))] }, /into a bend/);
  no({ cuts3d: [cut(box(-1, 2, 1, 4))] }, /edge of the sheet/);
  no({ cuts3d: [cut(box(5, 2, 7, 4)), cut(box(6, 3, 8, 5))] }, /overlap/);
  no({ cuts3d: [cut(box(1, 0, 2, .1), { axis: "z", from: 1, to: 2 })] }, /square to the sheet|stops inside|straight/);
  // the same hole is fine when nothing bends there
  assert.equal(flatPattern(sheet({ cuts3d: [cut(box(9.5, 2, 9.9, 4))] }, [])).cutouts.length, 1);
});

test("cuts beside the plate or switched off change nothing", () => {
  const plain = flatPattern(sheet({}));
  assert.deepEqual(plain.cutouts, []);
  assert.deepEqual(flatPattern(sheet({ cuts3d: [cut(box(20, 2, 22, 4)), cut(box(5, 2, 7, 4), { from: 3, to: 4 }), cut(box(5, 2, 7, 4), { suppressed: true })] })), plain);
});
