/* Openings in a run's worktop: where the slab may be jointed, what the board
   under it has to leave open, and how the worktop dialog edits the list.
   Positions in cm. Pure. */
import { applById, SINK_DEPTH } from "./appliances.js";

export const JOINT_CLEAR = 5; // least worktop left between an opening and a joint
const RAIL_MIN = 3; // a front or back rail narrower than this is not worth cutting

/* Where the slabs of a worktop meet: [x0, …joints…, x1]. Even lengths, as
   always, unless a joint would run through an opening: then the joints that
   move least and stay clear of every opening. `clash` when there are none. */
export function slabEdges(x0, length, holes, most) {
  const x1 = x0 + length, least = Math.max(1, Math.ceil(length / most));
  const even = (n) => Array.from({ length: n + 1 }, (_, i) => (i === n ? x1 : x0 + (length / n) * i));
  const clear = (x) => holes.every((h) => x <= h.x0 - JOINT_CLEAR + 1e-6 || x >= h.x1 + JOINT_CLEAR - 1e-6);
  if (even(least).slice(1, -1).every(clear)) return { edges: even(least), clash: false };
  for (let n = least; n <= least + 2; n++) {
    const ideal = even(n).slice(1, -1), points = [...ideal, ...holes.flatMap((h) => [h.x0 - JOINT_CLEAR, h.x1 + JOINT_CLEAR])];
    // the farthest reach of a full slab from either end is a candidate too
    for (let i = 1; i < n; i++) points.push(x0 + most * i, x1 - most * i);
    const usable = [...new Set(points)].filter((x) => x > x0 + 20 && x < x1 - 20 && clear(x)).sort((a, b) => a - b);
    let best = null;
    const walk = (at, i, taken, cost) => {
      if (best && cost >= best.cost) return;
      if (i === n - 1) { if (x1 - at <= most + 1e-6) best = { cost, taken }; return; }
      for (const x of usable) if (x > at + 20 && x - at <= most + 1e-6) walk(x, i + 1, [...taken, x], cost + Math.abs(x - ideal[i]));
    };
    walk(x0, 0, [], 0);
    if (best) return { edges: [x0, ...best.taken, x1], clash: false };
  }
  return { edges: even(least), clash: true };
}

/* How far below the worktop's face an opening has to stay free. */
const depthOf = (hole) => { const a = applById(hole.appl); return a ? a.body.h + (a.vent.below || 0) : hole.kind === "sink" ? SINK_DEPTH : 5.5; };

/* The top board of one unit. Under a sink or a hob a solid board would sit
   inside the appliance, so it becomes a front and a back rail. */
export function topBoards(L, zb, zc) {
  const x0 = -L.w / 2 + L.t, x1 = L.w / 2 - L.t, top = L.sp.top || 0, shift = -L.w / 2 - (L.run.before || 0);
  const over = !top ? [] : (L.sp.worktopCutouts || []).filter((h) => depthOf(h) > top && h.x1 + shift > x0 + 0.05 && h.x0 + shift < x1 - 0.05);
  if (!over.length) return [{ x0, x1, z0: zb, z1: zc }];
  const back = Math.min(...over.map((h) => h.z0)), front = Math.max(...over.map((h) => h.z1));
  L.topOpen = { back: back - zb >= RAIL_MIN, front: zc - front >= RAIL_MIN };
  return [[zb, back], [front, zc]].filter(([a, b]) => b - a >= RAIL_MIN).map(([z0, z1]) => ({ x0, x1, z0, z1 }));
}

/* The worktop dialog's answer. `v` is { kind, centre, width, depth }, `shown`
   what those fields held when they were filled in from an opening. The opening
   of that kind is changed where it is; every other one stays. An opening whose
   size was typed over is no longer the appliance class it was cut for. */
export function editCutouts(old, v, shown) {
  if (v.kind === "none") return [];
  const list = (old || []).map((h) => ({ ...h })), hole = list.find((h) => h.kind === v.kind), same = (k) => shown && Math.abs(v[k] - shown[k]) < 0.005;
  if (!hole) return [...list, { kind: v.kind, x0: v.centre - v.width / 2, x1: v.centre + v.width / 2, z0: -v.depth / 2, z1: v.depth / 2 }];
  const mid = same("centre") ? (hole.x0 + hole.x1) / 2 : v.centre, w = same("width") ? hole.x1 - hole.x0 : v.width;
  if (!same("centre") || !same("width")) { hole.x0 = mid - w / 2; hole.x1 = mid + w / 2; }
  if (!same("depth")) { const z = (hole.z0 + hole.z1) / 2; hole.z0 = z - v.depth / 2; hole.z1 = z + v.depth / 2; }
  if (!same("width") || !same("depth")) delete hole.appl;
  return list;
}
/* Two openings closer than `gap`. */
export const cutoutsTouch = (list, gap) => list.some((a, i) => list.slice(i + 1).some((b) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.z0 < b.z1 + gap && b.z0 < a.z1 + gap));

/* The openings of a worktop board on its own cut blank, in mm, as the loops
   onSheet() takes: `along` runs along the slab from its cut end, `across` from
   its back edge. A banded end comes off the blank before the opening is
   measured, and nothing runs past the blank. */
export function cutoutLoops(part) {
  const holes = part?.cutoutsMm, done = part?.finished;
  if (!holes?.length || !done) return [];
  const long = done.alongGrain >= done.acrossGrain, blank = part.rough || part.substrate || done, e = part.edges;
  const ends = [e?.lengthStart?.thicknessMm || 0, e?.widthStart?.thicknessMm || 0];
  const [da, dc] = long ? ends : [ends[1], ends[0]], [A, C] = long ? [blank.length, blank.width] : [blank.width, blank.length];
  const clamp = (v, hi) => Math.round(Math.max(0, Math.min(hi, v)) * 100) / 100;
  return holes.map((h) => {
    const a0 = clamp(h.x0 - da, A), a1 = clamp(h.x1 - da, A), c0 = clamp(h.z0 - dc, C), c1 = clamp(h.z1 - dc, C);
    return a1 > a0 && c1 > c0 ? { kind: h.kind, loop: [{ along: a0, across: c0 }, { along: a1, across: c0 }, { along: a1, across: c1 }, { along: a0, across: c1 }] } : null;
  }).filter(Boolean);
}
