import test from "node:test";
import assert from "node:assert/strict";
import { recognizeVectorPlan } from "../js/plan_recog/vector_plan.js";

const stroke = (points, lineWidth, curved = false) => ({
  subpaths: [{ points, curved }], stroke: [0, 0, 0], lineWidth,
});
const line = (x, y, X, Y, pen = 1) => stroke([{ x, y }, { x: X, y: Y }], pen);
const read = (paths, options = { cmPerUnit: 1 }) => recognizeVectorPlan({ paths, texts: [] }, options);
const near = (n, target) => assert.ok(Math.abs(n - target) < 0.1, `${n} expected near ${target}`);

// Draw the two faces separately. Clip the diagonals against the ends as
// a PDF exporter does, including the short strokes at the jambs.
function band(x, y, length, width, { pitch = 8, cross = false, pen = 1, vertical = false } = {}) {
  const draw = (s, t, u, v, p) => vertical ? line(x + t, y + s, x + v, y + u, p) : line(x + s, y + t, x + u, y + v, p);
  const paths = [draw(0, 0, length, 0, pen), draw(0, width, length, width, pen)];
  for (let i = -width + 1; i < length; i += pitch) {
    const a = Math.max(0, i), b = Math.min(length, i + width);
    paths.push(draw(a, a - i, b, b - i, 0.2));
    if (cross) paths.push(draw(a, width - a + i, b, width - b + i, 0.2));
  }
  return paths;
}

test("clipped hatching survives a T junction and stops at a swinging door", () => {
  const arc = Array.from({ length: 13 }, (_, i) => {
    const a = i * Math.PI / 24;
    return { x: 500 + 85 * Math.cos(a), y: 110 + 85 * Math.sin(a) };
  });
  const plan = read([
    ...band(100, 100, 190, 20), ...band(310, 100, 190, 20),
    line(290, 100, 310, 100), ...band(290, 120, 250, 20, { vertical: true }),
    ...band(585, 100, 300, 20), stroke(arc, 0.4, true),
  ]);
  assert.equal(plan.walls.length, 2);
  assert.ok(plan.walls.every((w) => w.filled));
  const branch = plan.walls.find((w) => Math.abs(w.a.x - w.b.x) < 1);
  near(branch.a.y, 110);
  near(branch.a.x, 300);
  assert.equal(plan.openings.length, 1);
  const [door] = plan.openings;
  assert.equal(door.type, "door");
  near(door.width, 85);
  near(door.center.x, 542.5);
});

test("cross-hatching on a rotated sheet gives one filled wall", () => {
  const paths = band(0, 0, 450, 24, { cross: true });
  for (const p of paths) for (const pt of p.subpaths[0].points) {
    const { x, y } = pt;
    pt.x = 0.8 * x - 0.6 * y;
    pt.y = 0.6 * x + 0.8 * y;
  }
  const { walls } = read(paths);
  assert.equal(walls.length, 1);
  assert.ok(walls[0].filled);
  near(walls[0].thickness, 24);
});

test("a plaster strip shares the core's ends, a shorter counter does not", () => {
  const { walls } = read([...band(100, 200, 400, 20), line(100, 194, 500, 194, 0.5),
    line(100, 197, 500, 197, 0.5), line(130, 228, 340, 228, 0.3)]);
  assert.equal(walls.length, 1);
  assert.ok(walls[0].filled);
  near(walls[0].thickness, 26);
  near(walls[0].a.y, 207);
});

function rotate30(paths) {
  const c = Math.cos(Math.PI / 6);
  for (const p of paths) for (const pt of p.subpaths[0].points) {
    const { x, y } = pt;
    pt.x = c * x - 0.5 * y;
    pt.y = 0.5 * x + c * y;
  }
  return paths;
}

test("a dimension string beside the core doesn't become plaster even with heavier ticks", () => {
  for (const [tick, pitch] of [[0.5, 8], [1, 8], [1, 13]]) {
    const paths = [...band(100, 200, 400, 20, { pen: 2, pitch }), line(100, 190, 500, 190, 0.5),
      line(97, 187, 103, 193, tick), line(497, 187, 503, 193, tick)];
    const { walls } = read(paths);
    assert.equal(walls.length, 1);
    assert.ok(walls[0].filled);
    near(walls[0].thickness, 20);
    near(walls[0].a.y, 210);
    const rotated = read(rotate30(paths));
    assert.equal(rotated.walls.length, 1);
    near(rotated.walls[0].thickness, 20);
  }
});

function paving(size, falling = false) {
  const paths = [];
  for (let x = 0; x <= 300; x += size) paths.push(line(x, 0, x, 40));
  for (let y = 0; y <= 40; y += size) paths.push(line(0, y, 300, y));
  for (let x = 0; x < 300; x += size) for (let y = 0; y < 40; y += size) {
    paths.push(line(x, falling ? y + size : y, x + size, falling ? y : y + size, 0.2));
  }
  return paths;
}

for (const size of [10, 5, 20]) {
  test(`diagonally divided ${size} cm paving squares are not walls`, () => {
    for (const falling of [false, true]) {
      const paths = paving(size, falling);
      assert.equal(read(paths).walls.length, 0);
      assert.equal(read(rotate30(paths)).walls.length, 0);
    }
  });
}

test("regular cross lines or long interior seams independently rule out hatch fill", () => {
  const across = band(0, 0, 300, 20, { pitch: 9 });
  for (let x = 0; x <= 300; x += 15) across.push(line(x, 0, x, 20));
  assert.equal(read(across).walls.length, 0);
  const along = band(0, 0, 300, 40, { pitch: 11 });
  for (let y = 10; y < 40; y += 10) along.push(line(0, y, 300, y));
  assert.equal(read(along).walls.length, 0);
});

test("paving leaves the adjacent hatched wall's shared edge intact", () => {
  const { walls } = read([...paving(10), ...band(0, -20, 300, 20)]);
  assert.equal(walls.length, 1);
  assert.ok(walls[0].filled);
  near(walls[0].a.y, -10);
  near(walls[0].thickness, 20);
});

test("with no scale hint, the same repeat at different paper sizes is fill", () => {
  for (const s of [0.15, 1, 5]) {
    const plan = read(band(0, 0, 800 * s, 16 * s, { pitch: 7 * s }), {});
    assert.equal(plan.scale.source, "none");
    assert.equal(plan.walls.length, 1);
    assert.ok(plan.walls[0].filled);
    near(plan.walls[0].thickness / plan.cmPerUnit, 16 * s);
  }
});

test("treads, floor tiles, wardrobe rails and a crossed shaft are not walls", () => {
  const details = [];
  for (let i = 0; i <= 300; i += 30) {
    details.push(line(i, 20, i, 130), line(400 + i, 20, 400 + i, 320), line(400, 20 + i, 700, 20 + i));
  }
  details.push(line(0, 20, 300, 20), line(0, 130, 300, 130));
  for (let i = 0; i < 300; i += 10) {
    details.push(line(i, 220, i + 3, 235), line(i + 3, 235, i, 250));
  }
  details.push(line(0, 220, 300, 220), line(0, 250, 300, 250),
    line(0, 340, 100, 440), line(100, 340, 0, 440));
  assert.ok(!read(details).walls.some((w) => w.filled));
  // Place them against a cut wall as well, so network pruning alone
  // cannot dispose of them as a detached group.
  const plan = read([...band(0, 0, 700, 20, { pen: 2 }), ...details]);
  assert.equal(plan.walls.length, 1);
  near(plan.walls[0].a.y, 10);
});

test("no fill for lawns, terraces or a whole hatched neighbouring unit", () => {
  for (const width of [80, 250, 500]) {
    const plan = read(band(100, 100, 1600, width, { pitch: 15, cross: true }));
    assert.equal(plan.walls.length, 0);
  }
});

test("light balcony and furniture outlines cannot borrow a cut wall's hatch", () => {
  const paths = [...band(100, 100, 500, 20, { pen: 2 }),
    ...band(100, 120, 200, 15, { vertical: true, pen: 0.5 }),
    ...band(100, 320, 500, 15, { pen: 0.5 }),
    ...band(200, 120, 150, 35, { vertical: true, pen: 0.3 })];
  const { walls } = read(paths);
  assert.equal(walls.length, 1);
  near(walls[0].a.y, 110);
});

test("a change of thickness along a hatched facade survives opening joining", () => {
  const { walls } = read([...band(0, 100, 400, 30), ...band(400, 100, 400, 20)]);
  assert.equal(walls.length, 2);
  walls.sort((a, b) => a.a.x - b.a.x);
  near(walls[0].thickness, 30);
  near(walls[1].thickness, 20);
});

test("unevenly spaced diagonal strokes are not fill", () => {
  const paths = [line(0, 0, 300, 0), line(0, 20, 300, 20)];
  for (const x of [5, 9, 20, 24, 39, 45, 61, 66, 80, 83, 98, 108]) paths.push(line(x, 0, x + 20, 20));
  assert.ok(!read(paths).walls.some((w) => w.filled));
});

// A thin partition with a repeating pair of strokes. Round to a tenth
// of a page unit, as in a PDF with a coarse coordinate grid.
function doubleHatch(length, width, gaps, run = width) {
  const paths = [line(0, 0, length, 0), line(0, width, length, width)];
  const round = (x) => Math.round(10 * x) / 10;
  for (let x = 1, i = 0; x + run < length; x += gaps[i++ % gaps.length]) {
    paths.push(line(round(x), 0, round(x + run), width, 0.5));
  }
  return paths;
}

test("paired strokes fill thin partitions in either phase, including a short return", () => {
  for (const gaps of [[2.37, 4.74], [4.74, 2.37], [1.5, 5]]) {
    const paths = doubleHatch(56, 5.3, gaps);
    for (const vertical of [false, true]) {
      if (vertical) for (const p of paths) for (const pt of p.subpaths[0].points) [pt.x, pt.y] = [pt.y, pt.x];
      const { walls } = read(paths, { cmPerUnit: 1.9 });
      assert.equal(walls.length, 1);
      assert.ok(walls[0].filled);
      near(walls[0].thickness, 10.07);
    }
  }
});

test("vertical stroke pairs fill an oblique partition in the faces' frame", () => {
  const paths = doubleHatch(160, 6, [4, 2], 4.5);
  for (const p of paths) for (const pt of p.subpaths[0].points) {
    const { x, y } = pt;
    pt.x = 0.8 * x - 0.6 * y;
    pt.y = 0.6 * x + 0.8 * y;
  }
  const { walls } = read(paths, { cmPerUnit: 1.8 });
  assert.equal(walls.length, 1);
  assert.ok(walls[0].filled);
  near(walls[0].thickness, 10.8);
});

test("a shorter hatch against a solid wall preserves the full length of both", () => {
  const paths = doubleHatch(150, 10, [4, 8]);
  paths.push({ fill: [90, 90, 90], subpaths: [{ closed: true, points: [
    { x: 0, y: 10 }, { x: 300, y: 10 }, { x: 300, y: 30 }, { x: 0, y: 30 },
  ] }] });
  const { walls } = read(paths);
  assert.equal(walls.length, 2);
  for (const [y, length] of [[5, 150], [20, 300]]) {
    const w = walls.find((w) => Math.abs(w.a.y - y) < 0.1);
    assert.ok(w?.filled);
    near(w.b.x - w.a.x, length);
  }
});

test("two gap sizes alone, broad repeats and tapered overhangs do not establish fill", () => {
  const wedge = [line(0, 0, 200, 0), line(0, 0, 200, 15)];
  for (let x = 4; x < 180; x += 12) for (const t of [x, x + 4]) {
    wedge.push(line(t, 0, t + t * 0.075, t * 0.075, 0.5));
  }
  for (const paths of [doubleHatch(200, 10, [4, 8, 8, 4]), doubleHatch(500, 20, [10, 24]), wedge]) {
    assert.ok(!read(paths).walls.some((w) => w.filled));
  }
});
