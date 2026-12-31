/* Walking a staircase that is not one straight flight (L, U, curved, or a
   designed stair with landings), from the same steps the plan and the model
   use (js/stair_layout.js). Pure; used by js/navigation_geometry.js, which
   keeps its plain ramp for a straight flight.

   Points are item-local (x right, z toward the front). Heights run smoothly
   up the treads, the way the straight ramp does, and stay level on a landing
   once its riser is climbed; the side of a flight and the corner an L leaves
   empty are not stairs. */
import { stairLayout, stairVariantShape } from "./stair_layout.js";

const cache = new WeakMap();
const SAMPLE_CM = 2, EPS = 1e-6;

function holds(poly, p) {
  let odd = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) odd = !odd;
  }
  return odd;
}
function onSegment(a, b, p) {
  const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz;
  const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / L2)) : 0;
  return { t, dist: Math.hypot(a.x + dx * t - p.x, a.z + dz * t - p.z) };
}

function walkingLine(lay) {
  if (lay.designed) return lay.walk;
  const path = lay.walk.slice(), last = path.length - 1;
  if (lay.shape === "curved") {
    const { cx, cz, ri, ro } = lay.legacy, r = (ri + ro) / 2;
    path.unshift({ x: cx, z: cz + r });
    path.push({ x: cx + r, z: cz });
  } else {
    path[0] = { ...path[0], z: lay.d / 2 };
    path[last] = lay.shape === "L" ? { ...path[last], x: lay.w / 2 } : { ...path[last], z: lay.d / 2 };
  }
  return path;
}

// Subtract shared runs, including a flight that meets only part of a landing edge.
function boundaries(steps, path) {
  const edges = steps.flatMap(({ poly }) => poly.map((a, i) => ({ a, b: poly[(i + 1) % poly.length] })));
  const sides = [], ends = [];
  for (const edge of edges) {
    const { a, b } = edge, dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
    if (len < EPS) continue;
    const offset = p => ((p.x - a.x) * dz - (p.z - a.z) * dx) / len;
    const along = p => ((p.x - a.x) * dx + (p.z - a.z) * dz) / len;
    const at = t => ({ x: a.x + t * dx / len, z: a.z + t * dz / len });
    let runs = [[0, len]];
    for (const other of edges) {
      if (edge === other || Math.abs(offset(other.a)) > EPS || Math.abs(offset(other.b)) > EPS) continue;
      const u = along(other.a), v = along(other.b);
      const lo = Math.min(u, v), hi = Math.max(u, v);
      runs = runs.flatMap(([l, h]) => [[l, Math.min(h, lo)], [Math.max(l, hi), h]].filter(([x, y]) => y - x > EPS));
      if (!runs.length) break;
    }
    for (const [l, h] of runs) {
      const segment = { a: at(l), b: at(h) };
      if (onSegment(segment.a, segment.b, path[0]).dist < EPS) ends[0] = segment;
      else if (onSegment(segment.a, segment.b, path.at(-1)).dist < EPS) ends[1] = segment;
      else sides.push(segment);
    }
  }
  return { sides, ends };
}

function build(it) {
  const lay = stairLayout(it, stairVariantShape(it.variant));
  if (lay.shape === "straight" || lay.walk.length < 2) return null;
  const line = [], path = walkingLine(lay);
  let s = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i], b = path[i + 1], len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 1e-6) continue;
    line.push({ a, b, len, s, ux: (b.x - a.x) / len, uz: (b.z - a.z) / len });
    s += len;
  }
  if (!line.length) return null;
  // where along the walking line each step begins and ends
  const steps = lay.steps.map((st) => ({ poly: st.poly, kind: st.kind, k: st.k, from: Infinity, to: -Infinity }));
  line.forEach((sg) => {
    for (let d = 0; d <= sg.len; d += SAMPLE_CM) {
      const p = { x: sg.a.x + sg.ux * d, z: sg.a.z + sg.uz * d }, st = steps.find((x) => holds(x.poly, p));
      if (st) { st.from = Math.min(st.from, sg.s + d); st.to = Math.max(st.to, sg.s + d); }
    }
  });
  const goings = lay.flights.map((f) => f.going).filter((g) => g > 0);
  if (lay.winderGoing > 0) goings.push(lay.winderGoing);
  return { steps, line, ...boundaries(steps, path), riser: lay.riser, going: goings.length ? Math.min(...goings) : s / steps.length };
}

/** The walkable form of a staircase with turns, or null for a straight one. */
export function turnedStair(it) {
  const key = [it.w, it.d, it.h, it.variant, it.steps, JSON.stringify(it.configuration || null)].join("|");
  const old = cache.get(it);
  if (old && old.key === key) return old.stair;
  const stair = build(it);
  cache.set(it, { key, stair });
  return stair;
}

/** Height above the stair's foot for a body at local point q, or null when it
 *  is not on the stair. The floor just before the first step and just past the
 *  last one counts (0 and the full rise): the body is still over the stair. */
export function turnedStairHeight(stair, q, radius) {
  if (stair.sides.some(({ a, b }) => onSegment(a, b, q).dist < radius - EPS)) return null;
  const st = stair.steps.find((x) => holds(x.poly, q));
  if (st) {
    if (!(st.to > st.from)) return (st.k + 1) * stair.riser;
    let best = null;
    stair.line.forEach((sg) => {
      if (sg.s + sg.len < st.from || sg.s > st.to) return;
      const hit = onSegment(sg.a, sg.b, q);
      if (!best || hit.dist < best.dist) best = { dist: hit.dist, s: sg.s + hit.t * sg.len };
    });
    const along = Math.max(st.from, Math.min(st.to, best.s)) - st.from;
    const climb = st.kind === "landing" ? Math.min(stair.going, st.to - st.from) : st.to - st.from;
    return (st.k + Math.min(1, along / climb)) * stair.riser;
  }
  const past = edge => {
    if (!edge) return false;
    const hit = onSegment(edge.a, edge.b, q);
    const width = Math.hypot(edge.b.x - edge.a.x, edge.b.z - edge.a.z);
    return hit.dist <= radius + EPS && Math.min(hit.t, 1 - hit.t) * width >= radius - EPS;
  };
  if (past(stair.ends[0])) return 0;
  if (past(stair.ends[1])) return stair.steps.length * stair.riser;
  return null;
}

/** Distance from a local point to the nearest step (0 on one). */
export function turnedStairDistance(stair, q) {
  let best = Infinity;
  stair.steps.forEach(({ poly }) => {
    if (holds(poly, q)) best = 0;
    for (let i = 0; best > 0 && i < poly.length; i++) best = Math.min(best, onSegment(poly[i], poly[(i + 1) % poly.length], q).dist);
  });
  return best;
}
