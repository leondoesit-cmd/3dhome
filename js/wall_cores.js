/* The middle of a corner where three or more walls meet.

   Every wall is cut back to the points where its faces meet its neighbours'
   faces. With walls of different thickness, or at slanted angles, those cuts
   leave a closed patch in the middle that belongs to no wall: a hole in the
   plan and in 3D. The patch is given to the thickest wall there (its owner),
   which then paints, inks, prints and builds it as a part of itself.

   The patch is clipped against whole arms, including their far-end cuts.
   The 3D reuse key must therefore include those cuts too.
   Walls are compared by id: a caller may hold a copy.
   Pure: no DOM, no three. */
import {
  jointContext, jointOpenings, tJoinStep, wallBandOutline, wallGeom, wallOutline, wallPointAt, wallSolidAtNode, wallSolidTop, wallTangentAt,
} from "./geometry.js";
import { S } from "./wall_context.js";
import { normalizeWallKind } from "./wall_curves.js";
import { wallPhase } from "./wall_types.js";
import { branchEnd } from "./wall_junctions.js";

const SAME = 0.3; // cm: two walls' face points this close are one corner
const MIN_AREA = 0.05; // cm²
const GRAZE = 1; // cm² a patch may lie over a wall

const apart = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
const sameWall = (a, b) => a === b || a.id != null && String(a.id) === String(b.id);

// Positive when the points run the way the arms are sorted, i.e. when they
// enclose a gap. Walls that overlap instead give a patch turned inside out.
function signedArea(points) {
  let sum = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    sum += p.x * q.z - q.x * p.z;
  });
  return sum / 2;
}

const TOUCH = 1e-4; // cm: rounding, not a distance

/* The same loop without repeated points, points along a straight side, and
   sides that run out and straight back. */
function tidy(points) {
  const out = [...points];
  for (let i = 0; i < out.length && out.length > 2;) {
    const n = out.length, p = out[(i + n - 1) % n], q = out[i], r = out[(i + 1) % n];
    const long = Math.max(apart(p, q), apart(q, r));
    const off = Math.abs((q.x - p.x) * (r.z - q.z) - (q.z - p.z) * (r.x - q.x));
    if (off <= TOUCH * long) { out.splice(i, 1); i = Math.max(0, i - 2); } else i++;
  }
  return out;
}

/* A line of points that crosses or touches itself bounds several patches: its
   simple loops, less those turned inside out (walls lie over each other
   there). */
function gapLoops(line) {
  const points = tidy(line), n = points.length;
  if (n < 3) return [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { // corner i on side j
    const k = (j + 1) % n, p = points[i], c = points[j], d = points[k];
    if (i === j || i === k) continue;
    const L = apart(c, d), t = ((p.x - c.x) * (d.x - c.x) + (p.z - c.z) * (d.z - c.z)) / L;
    if (t < -TOUCH || t > L + TOUCH) continue;
    if (Math.abs((p.x - c.x) * (d.z - c.z) - (p.z - c.z) * (d.x - c.x)) > TOUCH * L) continue;
    const from = (a, b) => { // the points from a round to b
      const part = [];
      for (let m = a; ; m = (m + 1) % n) { part.push(points[m]); if (m === b) return part; }
    };
    return [...gapLoops(from(i, j)), ...gapLoops(from(k, i))];
  }
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const a = points[i], b = points[i + 1], c = points[j], d = points[(j + 1) % n];
    const ux = b.x - a.x, uz = b.z - a.z, vx = d.x - c.x, vz = d.z - c.z, cross = ux * vz - uz * vx;
    if (Math.abs(cross) < 1e-9) continue;
    const t = ((c.x - a.x) * vz - (c.z - a.z) * vx) / cross, s = ((c.x - a.x) * uz - (c.z - a.z) * ux) / cross;
    if (!(t > 1e-6 && t < 1 - 1e-6 && s > 1e-6 && s < 1 - 1e-6)) continue;
    const x = { x: a.x + ux * t, z: a.z + uz * t };
    return [...gapLoops([x, ...points.slice(i + 1, j + 1)]),
      ...gapLoops([...points.slice(0, i + 1), x, ...points.slice(j + 1)])];
  }
  return signedArea(points) >= MIN_AREA ? [points] : [];
}

// The part of a patch where `depth` is not above zero.
function clipBy(points, depth) {
  const out = [];
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length], a = depth(p), b = depth(q);
    if (a <= 0) out.push(p);
    if (a < 0 && b > 0 || a > 0 && b < 0) {
      const t = a / (a - b);
      out.push({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t });
    }
  });
  return out;
}

/* The parts of a patch outside a wall's four corners. A neighbour that only
   grazes the patch leaves it whole. */
function outsideWall(points, quad) {
  const shape = signedArea(quad) < 0 ? [...quad].reverse() : quad, parts = [];
  const sides = shape.map((p, i) => {
    const q = shape[(i + 1) % shape.length];
    return r => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  });
  if (shape.some((p, i) => sides[i](shape[(i + 2) % shape.length]) <= 0)) return [points]; // too short to be a plain band
  let rest = points;
  for (const inside of sides) {
    const outer = clipBy(rest, inside);
    if (outer.length > 2 && signedArea(outer) >= MIN_AREA) parts.push(...gapLoops(outer));
    rest = clipBy(rest, r => -inside(r));
    if (rest.length < 3) return [points];
  }
  return gapLoops(rest).reduce((sum, loop) => sum + signedArea(loop), 0) > GRAZE ? parts : [points];
}

/* One wall's end at the node: its direction outwards, the outline points of
   that end from the side of the arm before it (`end`), and the wall's body as
   four-cornered pieces. An end against a run with uneven faces has a step:
   two more points on the wall's axis, and a piece for each half. */
function armAt(wall, node, atHeight, context) {
  const g = wallGeom(wall), atA = wall.a === node, half = (wall.thickness || 0) / 2;
  if (!g || !(half > 0)) return null;
  const sign = atA ? 1 : -1, p = S.nodes[node], q = S.nodes[atA ? wall.b : wall.a];
  const angle = Math.atan2(q.z - p.z, q.x - p.x);
  if (g.kind === "arc") { // cut square to its own end
    const s = atA ? 0 : g.L, at = wallPointAt(wall, s), t = wallTangentAt(wall, s);
    const nx = -t.z * sign * half, nz = t.x * sign * half;
    return { wall, angle, end: [{ x: at.x - nx, z: at.z - nz }, { x: at.x + nx, z: at.z + nz }], quads: [] };
  }
  const line = wallOutline(wall, atHeight, context);
  const band = wallBandOutline(wall, -half, half, atHeight, false, context);
  if (!band) return null;
  const a0 = band.a0, b0 = band.b0, b1 = band.b1, a1 = band.a1;
  let stepA = [], stepB = []; // the outline runs a1, b1, (step), b0, a0, (step)
  if (line?.length > 4 && (band.branchA || band.branchB)) {
    // A remote bend moves the other end's slots. Read that local
    // step directly instead of inferring its index from the outline.
    const a = !band.branchA && tJoinStep(wall,"a",atHeight,context);
    const b = !band.branchB && tJoinStep(wall,"b",atHeight,context);
    if (a) stepA = [a.minusJoint,a.plusJoint];
    if (b) stepB = [b.plusJoint,b.minusJoint];
  } else if (line?.length > 4) {
    const off = r => Math.abs((r.x - (a0.x + a1.x) / 2) * (b0.z - a0.z) - (r.z - (a0.z + a1.z) / 2) * (b0.x - a0.x));
    const middle = k => line[k] && off(line[k]) < 0.05 * Math.hypot(b0.x - a0.x, b0.z - a0.z);
    if (middle(2) && middle(3)) stepB = [line[2], line[3]];
    const k = stepB.length ? 6 : 4;
    if (middle(k) && middle(k + 1)) stepA = [line[k], line[k + 1]];
  }
  const mid = (r, t) => ({ x: (r.x + t.x) / 2, z: (r.z + t.z) / 2 });
  const quads = stepA.length || stepB.length ? [
    [a1, b1, stepB[0] || mid(b0, b1), stepA[1] || mid(a0, a1)],
    [a0, b0, stepB[1] || mid(b0, b1), stepA[0] || mid(a0, a1)],
  ] : [[a0, b0, b1, a1]];
  // round the end from the face the arm before it meets
  const end = atA ? [a0, ...stepA, a1] : [b1, ...stepB, b0];
  return { wall, angle, end, quads };
}

function ownerOf(arms) {
  const rank = w => (wallPhase(w) === "demolition" ? 0 : 1000) + (w.thickness || 0);
  return arms.map(arm => arm.wall).reduce((best, w) => rank(w) > rank(best) ? w : best);
}

function coresAt(node, atHeight, context) {
  // Reuse the exact result (including an empty patch) examined by the
  // key for this pass. Trial and historic outlines have different cuts.
  if (atHeight===0 && context.baseCores && !context.trial && !context.historic) {
    if (!context.baseCores.has(node)) context.baseCores.set(node,computeCores(node,atHeight,context));
    return context.baseCores.get(node);
  }
  return computeCores(node,atHeight,context);
}

function computeCores(node, atHeight, context) {
  const walls = (context.arms.get(node) || []).filter(w =>
    w.a !== w.b && normalizeWallKind(w) !== "roomDivider" && wallSolidAtNode(w, node, atHeight, context));
  if (walls.length < 3) return [];
  // An arm seated on the remote bevel borders no gap at this node.
  // Closing from its tip straight back to the node would cut a chord
  // across the run and create a spurious patch over the bevel.
  const local = walls.filter(w => !branchEnd(w,node,atHeight,context));
  if (local.length < 3) return [];
  const arms = local.map(w => armAt(w, node, atHeight, context));
  if (arms.some(arm => !arm)) return [];
  arms.sort((a, b) => a.angle - b.angle);
  const points = [];
  arms.forEach((arm, i) => {
    const last = arm.end.at(-1), next = arms[(i + 1) % arms.length].end[0];
    points.push(...arm.end.slice(1));
    if (apart(last, next) >= SAME) points.push(next);
  });
  let patches = gapLoops(points);
  for (const quad of arms.flatMap(arm => arm.quads)) patches = patches.flatMap(patch => outsideWall(patch, quad));
  if (!patches.length) return [];
  const owner = ownerOf(arms);
  return patches.map(patch => ({ node, points: patch, owner, walls }));
}

/* The patches at both ends of `wall`: [{ node, points, owner, walls }]. */
export function wallCoresAt(wall, atHeight, context = jointContext([wall.a, wall.b])) {
  return [...new Set([wall.a, wall.b])].flatMap(node => coresAt(node, atHeight, context));
}

/* The patches `wall` paints as its own. */
export function ownedCores(wall, atHeight, context) {
  return wallCoresAt(wall, atHeight, context).filter(core => sameWall(core.owner, wall));
}

/* The openings that come near `node`: how far from it the near jamb stands,
   along which direction, and between which heights. */
function jambsAt(node, context) {
  const jambs = [], p = S.nodes[node];
  for (const w of context.arms.get(node) || []) {
    const g = wallGeom(w);
    if (!g || !(g.L > 0)) continue;
    const atA = w.a === node, q = S.nodes[atA ? w.b : w.a], length = apart(p, q) || 1;
    for (const o of jointOpenings(context, w.id)) {
      const near = (atA ? o.s : g.L - o.s) - (o.width || 0) / 2;
      const bottom = o.type === "window" ? Math.max(0, o.sill || 0) : 0, top = bottom + (o.height || 0);
      if (near < 100 && top > bottom)
        jambs.push({ near, bottom, top, x: (q.x - p.x) / length, z: (q.z - p.z) / length });
    }
  }
  return jambs;
}

// The part of the patch on the corner's side of a jamb.
function clipAtJamb(points, origin, jamb) {
  return clipBy(points, p => (p.x - origin.x) * jamb.x + (p.z - origin.z) * jamb.z - jamb.near);
}

/* The same in 3D, where a low wall drops out of the corner above its top and
   a door or window beside the corner stays clear: [{ points, bottom, top }]
   for the part of the corner `wall` owns. `cuts` adds heights to split at. */
export function ownedCoreSolids(wall, top, context = jointContext([wall.a, wall.b]), cuts = []) {
  const solids = [];
  for (const node of new Set([wall.a, wall.b])) {
    const arms = context.arms.get(node) || [], jambs = arms.length > 2 ? jambsAt(node, context) : [];
    const heights = [...cuts, ...arms.map(w => wallSolidTop(w)), ...jambs.flatMap(j => [j.bottom, j.top])]
      .filter(h => h > 0.5 && h < top - 0.5);
    const levels = [0, ...[...new Set(heights)].sort((a, b) => a - b), top];
    for (let i = 0; i + 1 < levels.length; i++) {
      const bottom = levels[i], up = levels[i + 1];
      for (const core of coresAt(node, bottom, context)) {
        if (!sameWall(core.owner, wall)) continue;
        let loops = [core.points];
        for (const jamb of jambs)
          if (jamb.bottom < up - 0.01 && jamb.top > bottom + 0.01) loops = loops.flatMap(points => gapLoops(clipAtJamb(points, S.nodes[node], jamb)));
        for (const points of loops) solids.push({ points, bottom, top: up });
      }
    }
  }
  return solids;
}
