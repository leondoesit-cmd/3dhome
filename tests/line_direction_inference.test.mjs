import test from 'node:test';
import assert from 'node:assert/strict';
import { compatibleDirectionRelations, inferLineDirectionSnap, inferLineRelations, inferTangentCircle } from '../js/modeler_inference.js';
import { solveSketch } from '../js/sketch_solver.js';

const deg = d => d * Math.PI / 180;
const ray = (origin, angle, length) => ({ u: origin.u + Math.cos(angle) * length, v: origin.v + Math.sin(angle) * length });
const slanted = { id: 'L1', a: { u: 0, v: 0 }, b: ray({ u: 0, v: 0 }, deg(30), 10) };

test('a line drawn within 3 degrees of an existing slanted line snaps parallel to it, keeping its length', () => {
  const origin = { u: 5, v: -4 };
  const result = inferLineDirectionSnap(ray(origin, deg(31.5), 8), origin, [slanted], 20);
  assert.equal(result.kind, 'par'); assert.equal(result.entityId, 'L1');
  const angle = Math.atan2(result.point.v - origin.v, result.point.u - origin.u);
  assert.ok(Math.abs(angle - deg(30)) < 1e-9);
  assert.ok(Math.abs(Math.hypot(result.point.u - origin.u, result.point.v - origin.v) - 8) < 1e-9, 'length kept');
  const reverse = inferLineDirectionSnap(ray(origin, deg(211), 8), origin, [slanted], 20);
  assert.equal(reverse.kind, 'par', 'drawn the other way it is still parallel');
});

test('square to it snaps perpendicular; far off, or an axis-aligned reference, snaps nothing', () => {
  const origin = { u: 2, v: 2 };
  const perp = inferLineDirectionSnap(ray(origin, deg(121), 6), origin, [slanted], 20);
  assert.equal(perp.kind, 'perp');
  assert.equal(inferLineDirectionSnap(ray(origin, deg(40), 6), origin, [slanted], 20).kind, null, '10 degrees off is a free line');
  const horizontal = { id: 'H', a: { u: 0, v: 0 }, b: { u: 10, v: 0 } };
  assert.equal(inferLineDirectionSnap(ray(origin, deg(1), 6), origin, [horizontal], 20).kind, null, 'horizontal is the ortho snap');
  assert.equal(inferLineDirectionSnap(ray(origin, deg(31), 200), origin, [slanted], 20).kind, null, '1 degree over 200 cm is 70 px off at 20 px/cm');
  assert.equal(inferLineDirectionSnap(ray(origin, deg(31), 6), origin, [slanted], 20, true).kind, null, 'suppressed');
});

test('the snap becomes a parallel or perpendicular relation the solver keeps', () => {
  const relations = inferLineRelations({ id: 'L2', b: 'p4' }, { u: 0, v: 0 }, { u: 1, v: 1 }, { k: 'par', entityId: 'L1' });
  assert.deepEqual(relations, [{ type: 'parallel', a: 'L2', b: 'L1' }]);
  assert.deepEqual(inferLineRelations({ id: 'L2', b: 'p4' }, { u: 0, v: 0 }, { u: 1, v: 1 }, { k: 'perp', entityId: 'L1' }), [{ type: 'perpendicular', a: 'L2', b: 'L1' }]);
  const sketch = {
    points: [{ id: 'p1', x: 0, y: 0, fixed: true }, { id: 'p2', x: 8.66, y: 5 }, { id: 'p3', x: 5, y: -4, fixed: true }, { id: 'p4', x: 12, y: 0.3 }],
    entities: [{ id: 'L1', type: 'line', a: 'p1', b: 'p2' }, { id: 'L2', type: 'line', a: 'p3', b: 'p4' }],
    constraints: [{ id: 'c1', type: 'parallel', a: 'L2', b: 'L1' }],
  };
  const report = solveSketch(sketch);
  assert.equal(report.converged, true);
  const [p3, p4] = [sketch.points[2], sketch.points[3]], [p1, p2] = [sketch.points[0], sketch.points[1]];
  const cross = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x);
  assert.ok(Math.abs(cross) < 1e-6, 'the solved lines are parallel');
});

import { inferExtensionSnap } from '../js/modeler_inference.js';

test('the pointer near a line continuation beyond its end snaps onto it; on the segment it does not', () => {
  const line = { id: 'L1', a: { u: 0, v: 0 }, b: { u: 10, v: 0 } };
  const past = inferExtensionSnap({ u: 15, v: 0.2 }, [line], 20);           // 4 px off at 20 px/cm
  assert.equal(past.kind, 'ext'); assert.equal(past.entityId, 'L1');
  assert.deepEqual(past.point, { u: 15, v: 0 });
  assert.equal(inferExtensionSnap({ u: -6, v: -0.3 }, [line], 20).kind, 'ext', 'before the start too');
  assert.equal(inferExtensionSnap({ u: 5, v: 0.1 }, [line], 20).kind, null, 'on the segment is a curve snap, not an extension');
  assert.equal(inferExtensionSnap({ u: 15, v: 1 }, [line], 20).kind, null, '20 px off is too far');
  assert.equal(inferExtensionSnap({ u: 10.2, v: 0 }, [line], 20).kind, null, 'just past the end is the endpoint snap');
});

test('an extension snap becomes a point-on-line relation the solver keeps', () => {
  assert.deepEqual(inferLineRelations({ id: 'L2', b: 'p4' }, { u: 0, v: 0 }, { u: 1, v: 1 }, { k: 'ext', entityId: 'L1' }), [{ type: 'pointOnLine', point: 'p4', entity: 'L1' }]);
  const sketch = {
    points: [{ id: 'p1', x: 0, y: 0, fixed: true }, { id: 'p2', x: 10, y: 0, fixed: true }, { id: 'p3', x: 12, y: 5, fixed: true }, { id: 'p4', x: 15, y: 0.4 }],
    entities: [{ id: 'L1', type: 'line', a: 'p1', b: 'p2' }, { id: 'L2', type: 'line', a: 'p3', b: 'p4' }],
    constraints: [{ id: 'c1', type: 'pointOnLine', point: 'p4', entity: 'L1' }],
  };
  assert.equal(solveSketch(sketch).converged, true);
  assert.ok(Math.abs(sketch.points[3].y) < 1e-6, 'the end sits on the extension');
  assert.ok(sketch.points[3].x > 10, 'beyond the original segment');
});

test('the displayed parallel relation takes priority over a conflicting tangent at placement', () => {
  const offset = 5.01 / Math.sqrt(2);
  const sketch = {
    points: [
      { id: 'a', x: 0, y: 0, fixed: true }, { id: 'b', x: 10, y: 10 },
      { id: 'r1', x: 0, y: 2, fixed: true }, { id: 'r2', x: 10, y: 12, fixed: true },
      { id: 'c', x: 5 - offset, y: 5 + offset, fixed: true },
    ],
    entities: [
      { id: 'new', type: 'line', a: 'a', b: 'b' },
      { id: 'ref', type: 'line', a: 'r1', b: 'r2' },
      { id: 'circle', type: 'circle', c: 'c', r: 5, fixed: true },
    ],
    constraints: [],
  };
  const from = { u: 0, v: 0 }, to = { u: 10, v: 10 };
  const circles = [{ id: 'circle', r: 5, center: { u: 5 - offset, v: 5 + offset } }];
  assert.equal(inferTangentCircle({ a: from, b: to }, circles, { scale: 50 })?.id, 'circle');
  const relations = inferLineRelations(sketch.entities[0], from, to, { k: 'par', entityId: 'ref' }, { tangentCircleId: 'circle' });
  const conflict = structuredClone(sketch);
  conflict.constraints.push(...relations);
  assert.equal(solveSketch(conflict).status, 'conflicting');
  assert.deepEqual(compatibleDirectionRelations(sketch, relations).map(c => c.type), ['parallel']);
  sketch.points[4].x = 5 - 5 / Math.sqrt(2);
  sketch.points[4].y = 5 + 5 / Math.sqrt(2);
  assert.deepEqual(compatibleDirectionRelations(sketch, relations).map(c => c.type), ['parallel', 'tangent']);
});
