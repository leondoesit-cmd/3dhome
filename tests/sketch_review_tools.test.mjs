import test from "node:test";
import assert from "node:assert/strict";
import { eligibleConflictDimensions, sketchConflictTrial } from "../js/core/sketch_conflict_resolution.js";
import { pickSnap, resolveSnapCycle, sketchSnapCandidateKey, sketchSnapTargets } from "../js/modeler_inference.js";
import { expressionInputs, resolveEquations } from "../js/sketch_equations.js";
import { entityPoints, solveSketch } from "../js/sketch_solver.js";
import { sketchMobility } from "../js/sketch_solver/mobility.js";

function lineSketch() {
  return {
    id: "plan",
    points: [{id: "a", x: 0, y: 0, fixed: true}, {id: "b", x: 6, y: 8}],
    entities: [{id: "edge", type: "line", a: "a", b: "b"}],
    constraints: [{id: "length", type: "distance", entity: "edge", name: "Span", value: 10}],
  };
}

test("mobility projects the solver's rotational direction at a free endpoint", () => {
  const sketch = lineSketch();
  const info = solveSketch(sketch);
  const mobility = sketchMobility(sketch);
  assert.equal(mobility.degreesOfFreedom, info.degreesOfFreedom);
  assert.deepEqual(mobility.points.get("a"), []);
  const [direction] = mobility.points.get("b");
  assert.ok(Math.abs(direction.u * 6 + direction.v * 8) < 1e-8);
  assert.equal(mobility.entities.get("edge").movable, true);
  sketch.constraints.push({id: "stationary", type: "fixed", point: "b", x: 6, y: 8});
  assert.equal(sketchMobility(sketch).entities.get("edge").movable, false);
});

test("a free radius is shown as scalar movement even with a fixed center", () => {
  const sketch = {points: [{id: "a", x: 4, y: 5, fixed: true}],
    entities: [{id: "circle", type: "circle", c: "a", r: 7}], constraints: []};
  const mobility = sketchMobility(sketch);
  assert.equal(mobility.degreesOfFreedom, 1);
  assert.deepEqual(mobility.points.get("a"), []);
  assert.deepEqual(mobility.entities.get("circle"), {movable: true, scalars: ["r"]});
});

test("conflict conversion measures the changed geometry on a copy with the proposal active", () => {
  const sketch = lineSketch();
  const document = {sketches: [sketch], variables: []};
  const proposed = {id: "newLen", type: "distance", entity: "edge", value: 15};
  const measure = (trial) => {
    const [a, b] = entityPoints(trial, trial.entities[0]);
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const snapshot = structuredClone(sketch);
  assert.equal(sketchConflictTrial(document, sketch, [proposed], [], measure).legal, false);
  const preview = sketchConflictTrial(document, sketch, [proposed], ["length"], measure);
  assert.equal(preview.legal, true);
  assert.equal(preview.report.degreesOfFreedom, 1);
  assert.equal(preview.measured[0].driven, true);
  assert.ok(Math.abs(preview.measured[0].value - 15) < 1e-7);
  assert.ok(Math.abs(preview.maxMovement - 5) < 1e-7);
  assert.deepEqual(sketch, snapshot);
});

test("formula dependencies report real sources across sketches and protect driving inputs", () => {
  const sketch = lineSketch();
  const gap = {id: "gap", name: "Gap", expr: "2"};
  const neck = {id: "n", name: "Neck", expr: "Span / 2 + Gap + 3mm + sin(pi)", value: 0, type: "distance"};
  const next = {id: "offset", constraints: [neck]};
  const document = {sketches: [sketch, next], variables: [gap]};
  assert.deepEqual(resolveEquations(document).errors, []);
  assert.deepEqual(expressionInputs(neck, document).map(({name, node, sketch}) => [name, node.value, sketch?.id]),
    [["Span", 10, "plan"], ["Gap", 2, undefined]]);
  assert.deepEqual(eligibleConflictDimensions(document, sketch, ["length"]), []);
  assert.deepEqual(eligibleConflictDimensions(document, next, ["n"]), [neck]);
});

test("snap cycling retains the selected target as nearby priorities change, then resets out of range", () => {
  const targets = sketchSnapTargets({...lineSketch(), points: [{id: "a", x: 0, y: 0}, {id: "b", x: 1, y: 0}]});
  const at = (u) => pickSnap({u, v: 0}, targets, {scale: 8});
  const first = resolveSnapCycle(at(0), null);
  const midpoint = first.candidates.find((snap) => snap.k === "m");
  const key = sketchSnapCandidateKey(midpoint);
  assert.equal(resolveSnapCycle(at(.9), key).snap.k, "m");
  assert.equal(resolveSnapCycle(at(1.8), key).selected, null);
  assert.equal(resolveSnapCycle(at(1.8), key).snap.pointId, "b");
});

test("legacy line-circle tangency is serialized and stays on the stored branch after a large move", () => {
  const sketch = {
    points: [{id: "a", x: 0, y: 0, fixed: true}, {id: "b", x: 12, y: 0, fixed: true}, {id: "c", x: 6, y: -2}],
    entities: [{id: "line", type: "line", a: "a", b: "b"}, {id: "circle", type: "circle", c: "c", r: 2, fixed: true}],
    constraints: [{id: "tan", type: "tangent", a: "line", b: "circle"}],
  };
  assert.equal(solveSketch(sketch).converged, true);
  const restored = JSON.parse(JSON.stringify(sketch));
  assert.equal(restored.constraints[0].tangentSide, 1);
  restored.points[2].y = 30;
  assert.equal(solveSketch(restored).converged, true);
  assert.ok(Math.abs(restored.points[2].y + 2) < 1e-7);
  restored.constraints[0].tangentSide = -1;
  assert.equal(solveSketch(restored).converged, true);
  assert.ok(Math.abs(restored.points[2].y - 2) < 1e-7);
});

test("a contained circle remains inside across a move until external tangency is chosen", () => {
  const sketch = {
    points: [{id: "a", x: 0, y: 0, fixed: true}, {id: "b", x: 3, y: 0}],
    entities: [{id: "outer", type: "circle", c: "a", r: 5, fixed: true},
      {id: "inner", type: "circle", c: "b", r: 2, fixed: true}],
    constraints: [{id: "tan", type: "tangent", a: "outer", b: "inner"}],
  };
  assert.equal(solveSketch(sketch).converged, true);
  assert.equal(sketch.constraints[0].tangency, "internal");
  const documentCopy = structuredClone(sketch);
  documentCopy.points[1].x = 20;
  assert.equal(solveSketch(documentCopy).converged, true);
  assert.ok(Math.abs(documentCopy.points[1].x - 3) < 1e-7);
  documentCopy.constraints[0].tangency = "external";
  assert.equal(solveSketch(documentCopy).converged, true);
  assert.ok(Math.abs(documentCopy.points[1].x - 7) < 1e-7);
});
