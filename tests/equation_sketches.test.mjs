import test from "node:test";
import assert from "node:assert/strict";
import { solveEquationSketches } from "../js/core/equation_sketches.js";
import { resolveEquations } from "../js/sketch_equations.js";

const rect = (id, width, expr) => ({
  id, plane: "front", points: [[0, 0], [width, 0], [width, 2], [0, 2]].map(([x, y], i) => ({ id: i + 1, x, y })),
  entities: [0, 1, 2, 3].map(i => ({ id: 10 + i, type: "line", a: i + 1, b: (i + 1) % 4 + 1 })),
  constraints: [{ id: "h", type: "horizontal", a: 1, b: 2 }, { id: "f", type: "fixed", point: 1, x: 0, y: 0 },
    { id: "w", type: "distance", a: 1, b: 2, value: width, ...(expr ? { expr } : {}) }],
});

test("a changed variable reaches the sketches that are not open", () => {
  const def = { variables: [{ id: "v", name: "W", expr: "4" }], sketches: [rect("open", 4, "W"), rect("other", 4, "W*2"), rect("plain", 4)] };
  def.variables[0].expr = "6";
  resolveEquations(def);
  const plain = structuredClone(def.sketches[2]);
  solveEquationSketches(def, def.sketches[0]);
  assert.ok(Math.abs(def.sketches[1].points[1].x - 12) < 1e-6, def.sketches[1].points[1].x);
  assert.equal(def.sketches[0].points[1].x, 4, "the open sketch is the editor's own to solve");
  assert.deepEqual(def.sketches[2], plain);
});
