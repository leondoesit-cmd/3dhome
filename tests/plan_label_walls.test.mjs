import test from 'node:test';
import assert from 'node:assert/strict';
import { labelWalls, labelToVisionData, interiorPoint, pointInPolygon } from '../js/core/plan_label_walls.js';
import { compileVisionBlueprint } from '../js/core/blueprint_vision.js';

// Two 300 × 300 cm rooms (1 px = 1 cm), a 10 cm wall between them, 20 cm exterior walls.
const twoRooms = {
  width: 700, height: 400,
  rooms: [
    { type: 'bedroom', name: 'שינה', poly: [[20, 20], [320, 20], [320, 320], [20, 320]] },
    { type: 'living', name: 'סלון', poly: [[330, 20], [630, 20], [630, 320], [330, 320]] },
  ],
  outline: [[0, 0], [650, 0], [650, 340], [0, 340]],
  doors: [{ a: [325, 120], b: [325, 200], swing: 'L_IN' }],
  windows: [{ a: [100, 330], b: [220, 330] }],
  scale: { a: [20, 360], b: [630, 360], cm: 610 },
};
const near = (a, b, tol = 0.6) => Math.abs(a - b) <= tol;
const hasWall = (walls, [x0, y0, x1, y1], t) => walls.some(w => near(w.t, t)
  && ((near(w.a[0], x0) && near(w.a[1], y0) && near(w.b[0], x1) && near(w.b[1], y1))
    || (near(w.a[0], x1) && near(w.a[1], y1) && near(w.b[0], x0) && near(w.b[1], y0))));

test('faces across a gap become centre-line walls with the gap as thickness', () => {
  const { walls, cmPerPx } = labelWalls(twoRooms);
  assert.equal(cmPerPx, 1);
  assert.equal(walls.length, 5);
  assert.ok(hasWall(walls, [325, 10, 325, 330], 10), 'interior wall meets both exterior centre lines');
  assert.ok(hasWall(walls, [10, 10, 640, 10], 20), 'top exterior wall is one piece, corner to corner');
  assert.ok(hasWall(walls, [10, 330, 640, 330], 20));
  assert.ok(hasWall(walls, [10, 10, 10, 330], 20));
  assert.ok(hasWall(walls, [640, 10, 640, 330], 20));
});

test('touching rooms without a gap become a room divider', () => {
  const open = { ...twoRooms, rooms: [twoRooms.rooms[0], { ...twoRooms.rooms[1], poly: [[320, 20], [630, 20], [630, 320], [320, 320]] }] };
  const { data } = labelToVisionData(open);
  const dividers = Object.entries(data.wallKinds).filter(([, k]) => k === 'roomDivider');
  assert.equal(dividers.length, 1);
  const w = data.walls[dividers[0][0]];
  assert.ok(near(w[0], 320) && near(w[2], 320));
});

test('a chamfered corner keeps its diagonal wall', () => {
  const room = { type: 'bedroom', name: 'ממ"ד', poly: [[40, 20], [300, 20], [300, 300], [20, 300], [20, 40]] };
  const label = { width: 400, height: 400, rooms: [room], outline: [[20, 0], [320, 0], [320, 320], [0, 320], [0, 20]],
    scale: { a: [20, 350], b: [300, 350], cm: 280 } };
  const { walls } = labelWalls(label);
  const diagonal = walls.find(w => Math.abs(Math.abs(w.b[0] - w.a[0]) - Math.abs(w.b[1] - w.a[1])) < 1 && Math.abs(w.b[0] - w.a[0]) > 5);
  assert.ok(diagonal, 'a 45° wall is derived');
  // Faces x+y=60 and x+y=20: 40/√2 apart across the wall, not 20 or 40 along an axis.
  assert.ok(Math.abs(diagonal.t - 40 * Math.SQRT1_2) < 1.5, 'its thickness is measured across, not along an axis');
});

test('openings land on the wall they were drawn across', () => {
  const { data } = labelToVisionData(twoRooms);
  assert.equal(data.doors.length, 1);
  const [wall, x, , width, swing] = data.doors[0];
  assert.ok(near(data.walls[wall][0], 325) && near(data.walls[wall][2], 325));
  assert.ok(near(x, 325) && near(width, 80) && swing === 'L_IN');
  assert.equal(data.windows.length, 1);
  assert.ok(near(data.walls[data.windows[0][0]][1], 330));
});

test('room labels sit inside L-shaped rooms', () => {
  const L = [[0, 0], [100, 0], [100, 20], [20, 20], [20, 100], [0, 100]];
  assert.ok(pointInPolygon(L, interiorPoint(L)));
});

test('the label opens through compileVisionBlueprint at the labelled scale', () => {
  const { data } = labelToVisionData(twoRooms);
  const result = compileVisionBlueprint(data, { width: twoRooms.width, height: twoRooms.height });
  const graph = result.reconstruction;
  assert.equal(result.recognition.scale, 'printed');
  assert.ok(near(result.referenceCalibration.cmPerPx, 1, 0.01));
  assert.ok(graph.walls.length >= 5);
  assert.equal(graph.openings.filter(o => o.type === 'door').length, 1);
  assert.equal(graph.openings.filter(o => o.type === 'window').length, 1);
  const thick = graph.walls.map(w => Math.round(w.thickness)).sort((a, b) => a - b);
  assert.equal(thick[0], 10);
  assert.equal(thick.at(-1), 20);
  assert.deepEqual(graph.rooms.map(r => r.name).sort(), ['סלון', 'שינה'].sort());
});
