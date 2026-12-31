import test from "node:test";
import assert from "node:assert/strict";
import { drawnShape, rememberDrawn, runsOff, sizeDrawnShape, sizeSeparator } from "../js/modeler/drawn_size.js";
import { solveSketch } from "../js/sketch_solver.js";

function drawnRect() {
  const points = [[10, 20], [52, 20], [52, 48], [10, 48]].map(([x, y], i) => ({ id: "p" + i, x, y }));
  const entities = points.map((p, i) => ({ id: "l" + i, type: "line", a: p.id, b: points[(i + 1) % 4].id }));
  const constraints = entities.map((line, i) => ({ id: "c" + i, type: i % 2 ? "vertical" : "horizontal", entity: line.id }));
  const sketch = { id: "s", plane: "top", points, entities, constraints };
  const state = { tool: "srect", def: { sketches: [sketch] }, ssel: entities.slice(), sselAuto: true };
  rememberDrawn(state, "srect", { u: 10, v: 20 }, { u: 52, v: 48 }, entities);
  return { state, sketch };
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-4, `${a} is not ${b}`);

test("a rectangle takes the size typed after it was drawn, from its first corner", () => {
  const { state, sketch } = drawnRect();
  sizeDrawnShape(sketch, drawnShape(state), { width: 12, height: 6 }, () => solveSketch(sketch));
  const at = id => sketch.points.find(p => p.id === id);
  near(at("p0").x, 10); near(at("p0").y, 20); near(at("p2").x, 22); near(at("p2").y, 26);
  assert.equal(sketch.constraints.filter(c => c.type === "distance").length, 2, "typed sizes stay as dimensions");
  assert.equal(at("p0").fixed, undefined, "the corner is held only while it is sized");
});
test("one typed size leaves the other side as drawn", () => {
  const { state, sketch } = drawnRect();
  sizeDrawnShape(sketch, drawnShape(state), { width: 12 }, () => solveSketch(sketch), false);
  const corner = sketch.points[2];
  near(corner.x, 22); near(corner.y, 48);
  assert.equal(sketch.constraints.length, 4, "no dimension is left when they are switched off");
});
test("a circle takes a typed diameter", () => {
  const circle = { id: "k", type: "circle", c: "p", r: 9 }, sketch = { id: "s", plane: "top", points: [{ id: "p", x: 3, y: 4 }], entities: [circle], constraints: [] };
  const state = { tool: "scirc", def: { sketches: [sketch] }, ssel: [circle], sselAuto: true };
  rememberDrawn(state, "scirc", { u: 3, v: 4 }, { u: 12, v: 4 }, circle);
  sizeDrawnShape(sketch, drawnShape(state), { diameter: 5 }, () => solveSketch(sketch));
  near(circle.r, 2.5); near(sketch.points[0].x, 3);
});
test("digits are shortcuts again once the shape is no longer the last thing done", () => {
  for (const change of [s => { s.tool = "select"; }, s => { s.sselAuto = false; }, s => { s.ssel = []; }, s => { s.drag = {}; }, s => { s.def.sketches[0].entities = []; }]) {
    const { state } = drawnRect();
    assert.ok(drawnShape(state)); change(state); assert.equal(drawnShape(state), null);
  }
});
test("x between two typed numbers goes on to the second size", () => {
  const input = { field: "width", values: { width: "60", height: "" } };
  for (const key of ["x", "X", "×", "*", ",", "ס"]) assert.ok(sizeSeparator(key, input), key);
  assert.ok(!sizeSeparator("x", { field: "width", values: { width: "" } }), "x without a number stays a shortcut");
  assert.ok(!sizeSeparator("x", null));
  assert.ok(!sizeSeparator("m", input), "a unit is not a separator");
});
test("a shape sized past the drawing area is noticed", () => {
  const { state, sketch } = drawnRect(), px = (u, v) => ({ x: u * 2, y: v * 2 });
  assert.ok(!runsOff(sketch, drawnShape(state), px, 200, 200));
  assert.ok(runsOff(sketch, drawnShape(state), px, 100, 200));
  const circle = { id: "k", type: "circle", c: "p", r: 9 }, round = { points: [{ id: "p", x: 10, y: 10 }], entities: [circle] };
  assert.ok(!runsOff(round, { ids: ["k"] }, px, 60, 60));
  assert.ok(runsOff(round, { ids: ["k"] }, px, 30, 60));
});
