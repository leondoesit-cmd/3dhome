import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { jointContext, pointInPoly, wallClearLength, wallOutline } from "../js/geometry.js";
import { ownedCores, ownedCoreSolids } from "../js/wall_cores.js";

function star(arms) {
  S.nodes = [{ x: 0, z: 0 }];
  S.openings = [];
  S.walls = arms.map(([angle, thickness, height = 270], i) => {
    const r = angle * Math.PI / 180;
    S.nodes.push({ x: 200 * Math.cos(r), z: 200 * Math.sin(r) });
    // half of the walls are stored the other way round
    return { id: i + 1, a: i % 2 ? i + 1 : 0, b: i % 2 ? 0 : i + 1, thickness, height };
  });
  return jointContext();
}

const shapes = context => S.walls.flatMap(w =>
  [wallOutline(w, undefined, context), ...ownedCores(w, undefined, context).map(core => core.points)]);

/* How much of the patches lies inside a wall that is already drawn, cm². */
function doubled(context, step = 0.5) {
  const cores = S.walls.flatMap(w => ownedCores(w, undefined, context).map(core => core.points));
  const walls = S.walls.map(w => wallOutline(w, undefined, context));
  let sum = 0;
  for (let x = -60; x < 60; x += step) for (let z = -60; z < 60; z += step)
    if (inside(x + 0.13, z + 0.17, cores) && inside(x + 0.13, z + 0.17, walls)) sum += step * step;
  return sum;
}

const inside = (x, z, polys) => polys.some(poly => pointInPoly(x, z, poly));

/* Cells near the corner that no wall touches: those the outside cannot reach
   are holes. A cell counts as touched when any of five points in it is. */
function survey(polys, half = 40, step = 1) {
  const n = Math.round(2 * half / step), open = new Uint8Array(n * n), seen = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) {
    const x = -half + (i % n + 0.5) * step, z = -half + (Math.floor(i / n) + 0.5) * step, d = step * 0.49;
    open[i] = [[0, 0], [d, d], [-d, d], [d, -d], [-d, -d]].some(([u, v]) => inside(x + u, z + v, polys)) ? 0 : 1;
  }
  const queue = [];
  for (let i = 0; i < n * n; i++)
    if (open[i] && (i < n || i >= n * (n - 1) || i % n === 0 || i % n === n - 1)) { seen[i] = 1; queue.push(i); }
  while (queue.length) {
    const i = queue.pop();
    for (const j of [i - 1, i + 1, i - n, i + n])
      if (j >= 0 && j < n * n && open[j] && !seen[j]) { seen[j] = 1; queue.push(j); }
  }
  let holes = 0, outside = 0;
  for (let i = 0; i < n * n; i++) if (open[i]) seen[i] ? outside++ : holes++;
  return { holes: holes * step * step, outside: outside * step * step };
}
const holes = (...args) => survey(...args).holes;

test("a thin slanted wall meeting a thick bent wall leaves no hole", () => {
  const context = star([[-90, 20], [40, 20], [138, 7]]);
  assert.ok(holes(S.walls.map(w => wallOutline(w, undefined, context)), 20, 0.5) > 40);
  assert.equal(holes(shapes(context), 20, 0.5), 0);
  const owners = S.walls.filter(w => ownedCores(w, undefined, context).length);
  assert.equal(owners.length, 1);
  assert.equal(owners[0].thickness, 20);
});

test("three slanted walls close every corner without painting outside it", () => {
  let seed = 7, before = 0;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < 90; i++) {
    const arms = [0, 1, 2].map(k => [k * 120 + random() * 70, [7, 10, 12, 20, 30][Math.floor(random() * 5)]]);
    // a run passing straight through is cut by another rule
    if (arms.some(([a], k) => Math.abs(Math.abs(a - arms[(k + 1) % 3][0]) - 180) < 6)) continue;
    const context = star(arms);
    const open = survey(S.walls.map(w => wallOutline(w, undefined, context)), 70, 1);
    const closed = survey(shapes(context), 70, 1);
    if (open.holes > 4) before++;
    assert.ok(closed.holes <= 4, JSON.stringify([closed, arms]));
    assert.ok(doubled(context, 1) <= 8, JSON.stringify([doubled(context, 1), arms]));
    // the grid may count a patch as outside where two walls only touch
    assert.ok(open.outside - closed.outside <= 400, JSON.stringify(arms));
  }
  assert.ok(before > 30);
});

test("a slanted wall meets a straight run without a notch", () => {
  for (const angle of [30, 45, 60, 90, 130]) {
    const context = star([[0, 10], [angle, 10], [180, 10]]);
    assert.equal(holes(shapes(context), 40, 0.5), 0, String(angle));
  }
});

test("a thin wall joins the outer corner of a thick wall's short slanted piece", () => {
  // The thick wall turns twice within 25 cm; the thin one meets the lower turn.
  S.nodes = [{ x: 250, z: 0 }, { x: 0, z: 0 }, { x: -19, z: -16 }, { x: -19, z: -300 }, { x: -83, z: 35 }];
  S.openings = [];
  S.walls = [[0, 1, 20], [1, 2, 20], [2, 3, 20], [4, 1, 7]].map(([a, b, thickness], i) => ({ id: i + 1, a, b, thickness, height: 270 }));
  const context = jointContext();
  assert.equal(holes(shapes(context), 40, 0.5), 0);
  const [bottom, slant, , thin] = S.walls.map(w => wallOutline(w, undefined, context));
  const touches = (p, poly) => poly.some(q => Math.hypot(p.x - q.x, p.z - q.z) < 0.01);
  // its lower face runs into the bottom wall, its upper face into the slant
  assert.ok(thin.some(p => Math.abs(p.z - 10) < 0.01 && touches(p, bottom)));
  assert.ok(thin.some(p => touches(p, slant) && !touches(p, bottom)));
});

test("a square T needs no patch, and a low wall ends the patch at its top", () => {
  let context = star([[0, 10], [90, 10], [180, 10]]);
  assert.deepEqual(S.walls.flatMap(w => ownedCores(w, undefined, context)), []);
  context = star([[-90, 20], [40, 20], [138, 7, 110]]);
  const solids = S.walls.flatMap(w => ownedCoreSolids(w, 270, context));
  assert.deepEqual(solids.map(s => [s.bottom, s.top]), [[0, 110]]);
});

test("walls that already cover the corner get no patch on top", () => {
  const context = star([[0, 30], [150, 10], [210, 10]]);
  assert.ok(doubled(context, 0.25) <= 1);
  assert.equal(holes(shapes(context)), 0);
});

test("a patch stops at the jamb of a door beside the corner, and closes above it", () => {
  const context = star([[0, 10], [90, 10], [45, 10]]), diagonal = S.walls[2];
  S.openings = [{ id: 9, wall: diagonal.id, type: "door", s: 52.071, width: 90, height: 205, sill: 0 }];
  const solids = S.walls.flatMap(w => ownedCoreSolids(w, 270, jointContext()));
  assert.ok(context && solids.length >= 2);
  const reach = solid => Math.max(...solid.points.map(p => (p.x + p.z) / Math.SQRT2));
  assert.deepEqual(solids.map(s => [s.bottom, s.top]), [[0, 205], [205, 270]]);
  assert.ok(reach(solids[0]) <= 7.072, String(reach(solids[0])));
  assert.ok(reach(solids[1]) > 10);
});

test("a copy of a wall joins, and owns its patch, like the wall itself", () => {
  const context = star([[0, 20], [90, 10], [210, 10, 110]]);
  for (const w of S.walls) {
    assert.deepEqual(wallOutline({ ...w }, 0, context), wallOutline(w, 0, context));
    assert.equal(ownedCores({ ...w }, 0, context).length, ownedCores(w, 0, context).length);
  }
  star([[0, 20], [90, 10]]);
  const corner = jointContext();
  for (const w of S.walls) assert.deepEqual(wallOutline({ ...w }, 0, corner), wallOutline(w, 0, corner));
});

test("a railing's curb and a curved wall close the corner too", () => {
  for (const change of [{ kind: "railing", curbHeight: 25 }, { bulge: 0.3 }, { bulge: -0.3 }]) {
    star([[0, 10], [120, 10], [240, 10]]);
    Object.assign(S.walls[2], change);
    assert.ok(inside(1, 0, shapes(jointContext())), JSON.stringify(change));
  }
});

test("the area report subtracts the patch", async () => {
  const { activeFloorArea } = await import("../js/area_snapshot.js");
  const { ownedCores: cores } = await import("../js/wall_cores.js");
  S.nodes = [[0, 0], [600, 0], [600, 600], [0, 600], [300, 300], [500, 300], [200, 473.2], [200, 126.8]].map(([x, z]) => ({ x, z }));
  S.walls = [[0, 1, 10], [1, 2, 10], [2, 3, 10], [3, 0, 10], [4, 5, 30], [4, 6, 30], [4, 7, 30]]
    .map(([a, b, thickness], i) => ({ id: i + 1, a, b, thickness, height: 270 }));
  S.openings = [];
  const patches = S.walls.flatMap(w => cores(w, undefined, jointContext()));
  assert.equal(patches.length, 1);
  const report = activeFloorArea();
  const clear = JSON.stringify(report);
  assert.match(clear, /33\.04[89]/, clear.slice(0, 300));
});

test("a branch with a stepped end fills only the gap beside the step", () => {
  for (const arms of [[[0, 10], [45, 20], [180, 20]], [[0, 20], [30, 30], [180, 30]]]) {
    const context = star(arms);
    assert.equal(survey(shapes(context), 50, 1).holes, 0, JSON.stringify(arms));
    assert.ok(doubled(context, 1) <= 1, JSON.stringify(arms));
  }
});

test("random corners with one very short wall have no hole and no doubled wall", () => {
  let seed = 5;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < 40; i++) {
    const count = 3 + i % 2, start = random() * 360, cuts = Array.from({ length: count }, random);
    const total = cuts.reduce((a, b) => a + b, 0);
    let angle = start;
    const arms = cuts.map(cut => {
      const at = angle;
      angle += 30 + (360 - count * 30) * cut / total;
      return [at % 360, [7, 10, 12, 20, 30][Math.floor(random() * 5)]];
    });
    star(arms);
    const k = (15 + random() * 30) / 200, far = S.walls[0].a === 0 ? S.walls[0].b : S.walls[0].a;
    S.nodes[far] = { x: S.nodes[far].x * k, z: S.nodes[far].z * k };
    const context = jointContext();
    assert.ok(survey(shapes(context), 50, 1.5).holes <= 4, JSON.stringify([k, arms]));
    assert.ok(doubled(context, 1.5) <= 8, JSON.stringify([k, arms]));
  }
});

// How much two walls' own outlines lie over each other, cm².
function crossed(context, step = 0.5) {
  const walls = S.walls.map(w => wallOutline(w, undefined, context));
  let sum = 0;
  for (let x = -60; x < 60; x += step) for (let z = -60; z < 60; z += step)
    if (walls.filter(poly => pointInPoly(x + 0.13, z + 0.17, poly)).length > 1) sum += step * step;
  return sum;
}

test("a patch is a simple outline: its triangles cover no wall and no more than its area", async () => {
  const { ShapeUtils, Vector2 } = await import("../vendor/three/three.core.js");
  const context = star([[0, 10], [Math.atan2(150, 120) * 180 / Math.PI, 30], [180, 30]]);
  const area = pts => Math.abs(pts.reduce((sum, p, i) => sum + p.x * pts[(i + 1) % pts.length].z - pts[(i + 1) % pts.length].x * p.z, 0)) / 2;
  let outline = 0, faces = 0;
  for (const w of S.walls) for (const { points } of ownedCores(w, undefined, context)) {
    outline += area(points);
    for (const t of ShapeUtils.triangulateShape(points.map(p => new Vector2(p.x, p.z)), [])) faces += area(t.map(i => points[i]));
  }
  assert.ok(outline > 50);
  assert.ok(Math.abs(faces - outline) < 0.1, `${faces} ${outline}`);
  assert.ok(doubled(context, 0.25) <= 1);
  assert.equal(survey(shapes(context), 40, 0.5).holes, 0);
});

test("a thick wall ends at the corner of two thin walls leaning away from it", () => {
  const context = star([[0, 30], [150, 10], [210, 10]]);
  assert.ok(crossed(context, 0.25) < 1, String(crossed(context, 0.25)));
  assert.ok(doubled(context, 0.25) <= 1);
  assert.equal(survey(shapes(context), 40, 0.5).holes, 0);
  assert.ok(Math.abs(wallClearLength(S.walls[0]) - 184.019) < 0.001); // what is stated stays
});

test("a half wall stands as high as its height field, an old one without it at the usual height", async () => {
  const { wallSolidTop } = await import("../js/geometry.js");
  const { setWallKind } = await import("../js/wall_curves.js");
  const wall = setWallKind({ id: 1, a: 0, b: 1, thickness: 20, height: 270 }, "half");
  assert.equal(wallSolidTop(wall), 110);
  wall.height = 150;
  assert.equal(wallSolidTop(wall), 150);
  assert.equal(wallSolidTop({ kind: "half", height: 270 }), 110);
  assert.equal(wallSolidTop({ kind: "half", height: 270, halfHeight: 90 }), 90);
});

test("a curved wall's patch is on the sheet", async () => {
  const { drawingSnapshot } = await import("../js/drawing_snapshot.js");
  star([[0, 10], [120, 10], [240, 20]]);
  S.walls[2].bulge = 0.3;
  S.items = [];
  const polys = drawingSnapshot().walls.map(wall => wall.points || wall.poly || wall);
  assert.ok(inside(1, 0, polys) && inside(5, 1, polys));
});
