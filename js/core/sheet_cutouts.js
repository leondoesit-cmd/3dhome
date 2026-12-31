/* The holes and cutouts of a sheet-metal base plate as closed loops on its flat
   blank: plate coordinates in cm, x along the width and y along the height.
   Only what a cutter can follow is accepted. A pocket, a slanted cut, a notch
   or a cut across a bend is refused with a reason instead of left out. */
import { extrusionMapPoint } from "./extrude_extent.js";
import { holeToolPlacements } from "./hole_geometry.js";
import { holeLoop } from "./profile_mesh_geometry.js";
import { pointInLoop } from "../sketch_regions.js";

const EPS = 1e-5;
const refuse = (why) => new Error("The flat pattern cannot include " + why + ".");

/* A finely sampled circle leaves as a circle: {x, y, r}. */
function circleOf(points) {
  if (points.length < 12) return null;
  const x = points.reduce((s, p) => s + p.x, 0) / points.length, y = points.reduce((s, p) => s + p.y, 0) / points.length;
  const r = Math.hypot(points[0].x - x, points[0].y - y), step = 2 * r * Math.sin(Math.PI / points.length);
  return points.every((p, i) => {
    const q = points[(i + 1) % points.length];
    return Math.abs(Math.hypot(p.x - x, p.y - y) - r) < 1e-4 * r && Math.abs(Math.hypot(q.x - p.x, q.y - p.y) - step) < 1e-3 * r;
  }) ? { x, y, r } : null;
}
const ringOf = ({ x, y, r }) => Array.from({ length: 48 }, (_, i) => ({ x: x + r * Math.cos(i * Math.PI / 24), y: y + r * Math.sin(i * Math.PI / 24) }));

export function plateCutouts(part, plate) {
  const { along, across, up, corners: [origin], thickness } = plate, out = [];
  const local = (p) => {
    const d = { x: p.x - origin.x, y: p.y - origin.y, z: p.z - origin.z }, on = (v) => d.x * v.x + d.y * v.y + d.z * v.z;
    return { x: on(along), y: on(across), w: on(up) };
  };
  const loop = (points) => {
    const clean = points.filter((p, i) => { const q = points[(i + 1) % points.length]; return Math.hypot(p.x - q.x, p.y - q.y) > 1e-7; }).map(({ x, y }) => ({ x, y }));
    if (clean.length > 2) { const circle = circleOf(clean); out.push(circle ? { points: clean, circle } : { points: clean }); }
  };
  const through = (a, b) => {
    const lo = Math.min(a, b), hi = Math.max(a, b);
    if (hi <= EPS || lo >= thickness - EPS) return false; // it passes the plate by
    if (lo > EPS || hi < thickness - EPS) throw refuse("a hole or pocket that stops inside the sheet");
    return true;
  };
  for (const hole of part.holes || []) loop(holeLoop(hole).map((p) => local(extrusionMapPoint(part.kind === "box" ? { axis: "y" } : part, p.u, p.v, 0))));
  for (const cut of part.cuts3d || []) {
    if (cut.suppressed) continue;
    if (cut.kind === "hole") {
      const P = plate.corners, tops = P.map((p) => ({ x: p.x + up.x * thickness, y: p.y + up.y * thickness, z: p.z + up.z * thickness })), all = [...P, ...tops];
      const reach = (f) => ({ x: f(...all.map((p) => p.x)), y: f(...all.map((p) => p.y)), z: f(...all.map((p) => p.z)) });
      for (const { origin: from, axis, depth } of holeToolPlacements(cut.params, { min: reach(Math.min), max: reach(Math.max) })) {
        if (Math.abs(axis.x * up.x + axis.y * up.y + axis.z * up.z) < 1 - 1e-9) throw refuse("a hole that is not square to the sheet");
        const a = local(from), b = local({ x: from.x + axis.x * depth, y: from.y + axis.y * depth, z: from.z + axis.z * depth });
        if (!through(a.w, b.w)) continue;
        if (cut.params.kind === "cone") throw refuse("a countersink; make the hole plain for the blank");
        const circle = { x: a.x, y: a.y, r: Number(cut.params.diameter || cut.params.diameter1) / 2 };
        if (!(circle.r > 0)) throw refuse("a hole without a diameter");
        out.push({ points: ringOf(circle), circle });
      }
      continue;
    }
    if (!Array.isArray(cut.loop) || cut.loop.length < 3 || cut.draftAngle || !Number.isFinite(cut.from) || !Number.isFinite(cut.to)) throw refuse("a cut that is not a straight one through the sheet");
    const near = cut.loop.map((p) => local(extrusionMapPoint(cut, p.u, p.v, cut.from))), far = cut.loop.map((p) => local(extrusionMapPoint(cut, p.u, p.v, cut.to)));
    if (near.some((p, i) => Math.hypot(p.x - far[i].x, p.y - far[i].y) > EPS)) throw refuse("a cut that is not square to the sheet");
    if (through(near[0].w, far[0].w)) loop(near);
  }
  return out;
}

const crosses = (a, b, c, d) => {
  const turn = (p, q, r) => { const v = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x); return Math.abs(v) < 1e-9 ? 0 : Math.sign(v); };
  const box = (k) => Math.max(Math.min(a[k], b[k]), Math.min(c[k], d[k])) <= Math.min(Math.max(a[k], b[k]), Math.max(c[k], d[k])) + 1e-9;
  return box("x") && box("y") && turn(a, b, c) * turn(a, b, d) <= 0 && turn(c, d, a) * turn(c, d, b) <= 0;
};
const meet = (p, q) => p.some((a, i) => q.some((c, j) => crosses(a, p[(i + 1) % p.length], c, q[(j + 1) % q.length])));
const within = (p, loop) => pointInLoop({ u: p.x, v: p.y }, loop.map(({ x, y }) => ({ u: x, v: y })));

/* The cutouts that lie on the blank, checked against its outline, the bend
   zones ({x0, y0, x1, y1} is the flat part of the base) and one another. */
export function blankCutouts(cutouts, outline, flat) {
  const kept = cutouts.filter(({ points }) => {
    const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
    return Math.max(...xs) > flat.w0 && Math.min(...xs) < flat.w1 && Math.max(...ys) > flat.h0 && Math.min(...ys) < flat.h1;
  });
  kept.forEach(({ points }, i) => {
    if (meet(points, outline) || !within(points[0], outline)) throw refuse("a cut that breaks through the edge of the sheet");
    if (points.some((p) => p.x < flat.x0 - EPS || p.x > flat.x1 + EPS || p.y < flat.y0 - EPS || p.y > flat.y1 + EPS)) throw refuse("a hole that reaches into a bend");
    for (const other of kept.slice(0, i))
      if (meet(points, other.points) || within(points[0], other.points) || within(other.points[0], points)) throw refuse("two cuts that overlap");
  });
  return kept;
}
