import test from "node:test";
import assert from "node:assert/strict";
import { glazedWalls } from "../js/plan_recog/glazed_walls.js";
import { visibleInk } from "../js/plan_recog/hidden_ink.js";
import { floorEdge, onFloor } from "../js/plan_recog/wall_tones.js";
import { recognizeVectorPlan } from "../js/plan_recog/vector_plan.js";

const box = (x, y, w, h, fill, more = {}) => ({
  fill, stroke: null, lineWidth: 0, ...more,
  subpaths: [{ closed: true, points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] }],
});
const boundsOf = (pts) => ({
  x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)),
  y0: Math.min(...pts.map((p) => p.y)), y1: Math.max(...pts.map((p) => p.y)),
});

// lines along x (across: false) or y, in the recognizer's own form
const X = { th: 0, u: { x: 1, y: 0 }, n: { x: 0, y: 1 } };
const Y = { th: Math.PI / 2, u: { x: 0, y: 1 }, n: { x: 1, y: 0 } };
const wall = (dir, c, t0, t1, thickness = 20) => ({ ...dir, c, t0, t1, thickness, filled: true });
const rail = (c, t0 = 10, t1 = 490, more = {}) => ({ ...X, c, t0, t1, L: t1 - t0, lineWidth: 0.5, strokeInk: 0, ...more });

// a 500 × 400 room whose south side (y = 400) is missing
const room = () => [wall(X, 0, 0, 500), wall(Y, 0, 0, 410), wall(Y, 500, 0, 410)];
const front = (extra = []) => [...room(), wall(X, -300, 0, 500), ...extra];
const paper = () => null;

test("rails between two piers with open air on one side are a glazed wall", () => {
  const found = glazedWalls(front(), [rail(394), rail(400), rail(406)], 1, paper);
  assert.equal(found.length, 1);
  assert.equal(found[0].glazed, true);
  assert.equal(found[0].c, 400);
  assert.equal(found[0].thickness, 12);
  assert.ok(found[0].t0 <= 10 && found[0].t1 >= 490, "runs on to both side walls");
});

test("one line, pale tile lines, boards ruled over and over and short rails are no glass", () => {
  const none = (lines, message) => assert.deepEqual(glazedWalls(front(), lines, 1, paper), [], message);
  none([rail(400)], "a single line is an edge of something");
  none([rail(394, 10, 490, { strokeInk: 220 }), rail(406, 10, 490, { strokeInk: 220 })], "tile grid");
  none(Array.from({ length: 12 }, (_, i) => rail(120 + i * 25)), "floor boards");
  none([rail(394, 100, 400), rail(406, 100, 400)], "furniture touching no wall");
});

test("rails inside a room, or beside a wall that is there already, add nothing", () => {
  const closed = front([wall(X, 420, 0, 500)]);
  assert.deepEqual(glazedWalls(closed, [rail(200), rail(210)], 1, paper), [], "a wardrobe across the room");
  assert.deepEqual(glazedWalls(closed, [rail(436), rail(442)], 1, paper), [], "a sill beside the wall");
});

test("glass set to one side of its pier takes the pier's line and depth", () => {
  const pier = wall(X, 392, -60, 5, 30);
  const [w] = glazedWalls(front([pier]), [rail(398), rail(404)], 1, paper);
  assert.equal(w.c, 392);
  assert.equal(w.thickness, 30);
});

test("a stroke is cut only where a later opaque wall fill lies on both sides of it", () => {
  const stroke = { subpaths: [], stroke: [0, 0, 0], fill: null };
  const isInk = (p) => p.fill[0] < 245;
  const a = { x: 0, y: 50 }, b = { x: 300, y: 50 };
  const cut = (over) => visibleInk([stroke, over], isInk, boundsOf)(a, b, 0);
  const pieces = cut(box(100, 0, 100, 100, [90, 90, 90], { covers: true }));
  assert.equal(pieces.length, 2);
  assert.ok(Math.abs(pieces[0][1].x - 100) < 3 && Math.abs(pieces[1][0].x - 200) < 3);
  const whole = [[a, b]];
  assert.deepEqual(cut(box(100, 0, 100, 100, [90, 90, 90])), whole, "see-through or loosely clipped fill");
  assert.deepEqual(cut(box(100, 0, 100, 100, [255, 255, 255], { covers: true })), whole, "white mask");
  assert.deepEqual(cut(box(100, 50, 100, 100, [90, 90, 90], { covers: true })), whole, "the fill's own outline");
  const under = visibleInk([box(100, 0, 100, 100, [90, 90, 90], { covers: true }), stroke], isInk, boundsOf);
  assert.deepEqual(under(a, b, 1), whole, "drawn over the fill");
});

test("the edge between a wall and a tinted floor is a face, a seam inside a wall is not", () => {
  const line = { ...X, c: 100, t0: 0, t1: 300 };
  const beside = (p) => (p.y < 80 ? null : p.y < 100 ? 120 : 230);
  assert.equal(floorEdge(line, beside, 75), true);
  assert.equal(floorEdge(line, (p) => (p.y > 80 && p.y < 120 ? 120 : null), 75), false, "one tone on both sides");
  assert.equal(floorEdge(line, (p) => (p.y < 90 || p.y > 110 ? null : p.y < 100 ? 120 : 160), 75), false, "two narrow strips");
});

test("a strip on a floor is no wall, a strip of fill of a wall's breadth is", () => {
  const line = { ...X, c: 95, t0: 0, t1: 300 };
  assert.equal(onFloor(line, 100, 0, 300, () => 230, 75), true);
  assert.equal(onFloor(line, 100, 0, 300, (p) => (p.y > 90 && p.y < 110 ? 120 : null), 75), false);
});

test("a living room front of glass closes the apartment in a whole reading", () => {
  const grey = [120, 120, 120], pen = { stroke: [0, 0, 0], fill: null, lineWidth: 0.6 };
  const line = (x0, y0, x1, y1) => ({ ...pen, subpaths: [{ closed: false, points: [{ x: x0, y: y0 }, { x: x1, y: y1 }] }] });
  const paths = [
    box(100, 100, 820, 20, grey), box(100, 100, 20, 520, grey), box(900, 100, 20, 520, grey),
    box(500, 100, 12, 520, grey), box(100, 600, 412, 20, grey),
    line(512, 604, 900, 604), line(512, 610, 900, 610), line(512, 616, 900, 616),
  ];
  const q = recognizeVectorPlan({ paths, texts: [], width: 1100, height: 800 }, { cmPerUnit: 1 });
  const glass = q.walls.filter((w) => Math.abs(w.a.y - 610) < 6 && Math.abs(w.b.y - 610) < 6 && Math.max(w.a.x, w.b.x) > 850);
  assert.equal(glass.length, 1);
});

test("a thinner solid wall between two piers stays a wall, not an opening", () => {
  const grey = [90, 90, 90];
  const paths = [
    box(100, 100, 630, 30, grey), box(100, 100, 30, 500, grey), box(700, 100, 30, 500, grey),
    box(100, 570, 200, 30, grey), box(300, 577.5, 200, 15, grey), box(500, 570, 230, 30, grey),
  ];
  const q = recognizeVectorPlan({ paths, texts: [], width: 900, height: 800 }, { cmPerUnit: 1 });
  assert.equal(q.openings.length, 0);
  assert.ok(q.walls.some((w) => Math.abs(w.a.y - 585) < 3 && Math.abs(w.b.y - 585) < 3 && Math.abs(w.thickness - 15) < 1));
});

test("the outline of a tinted floor is a wall face only on a sheet of white walls", () => {
  const pen = { stroke: [0, 0, 0], lineWidth: 0.8 }, floor = [225, 215, 200];
  const cut = (fill) => [
    box(100, 100, 820, 20, fill, pen), box(100, 120, 20, 700, fill, pen), box(900, 120, 20, 700, fill, pen),
    box(100, 820, 820, 20, fill, pen), box(500, 120, 20, 700, fill, pen), box(120, 450, 380, 20, fill, pen),
    box(520, 450, 380, 20, fill, pen),
  ];
  const read = (paths) => recognizeVectorPlan({ paths, texts: [], width: 1100, height: 1200 }, { cmPerUnit: 1 }).walls;
  // two tinted floors side by side leave a wall-wide strip of bare paper
  const floors = [box(120, 860, 380, 250, floor), box(520, 860, 380, 250, floor)];
  const between = (walls) => walls.filter((w) => Math.min(w.a.y, w.b.y) > 850);
  assert.deepEqual(between(read([...cut([110, 110, 110]), ...floors])), []);
  assert.equal(read(cut([110, 110, 110])).length, read([...cut([110, 110, 110]), ...floors]).length);
  // white walls: one outer outline, and only the tinted rooms' edges inside it
  const rooms = [box(120, 120, 380, 330, floor), box(520, 120, 380, 330, floor), box(120, 470, 380, 350, floor), box(520, 470, 380, 350, floor)];
  assert.equal(read([...rooms, box(100, 100, 820, 740, null, pen)]).length, 6);
});
