/* What a run owns is carried by one of its units: the first has the worktop,
   the cornice, the light rail and the worktop equipment. The designer shows one unit, so
   this hands back that unit's own stretch of those parts, in its own frame;
   the two end units keep the overhang. Display only: nothing here reaches a cut
   list or a price. */
import { cabRun, cabRunGroup, layoutCab } from "../cabinet.js";

/* A part the first unit draws for the whole run. */
export const sinkPart = (p) => ["applSink", "applBasin", "applDrain", "applTap"].includes(p.role);
export const runOwned = (p) => sinkPart(p) || p.role === "applHob" || p.role === "applBody" ||
  p.run === 1 && ["worktop", "cornice", "pelmet"].includes(p.role);

/* The part of a polygon (plan points {x, z}) with lo <= x <= hi. */
function clipX(pts, lo, hi) {
  const half = (list, edge, side) => list.flatMap((p, i) => {
    const q = list[(i + 1) % list.length], inP = side * (p.x - edge) >= 0, inQ = side * (q.x - edge) >= 0;
    const out = inP ? [p] : [];
    if (inP !== inQ) out.push({ x: edge, z: p.z + ((q.z - p.z) * (edge - p.x)) / (q.x - p.x) });
    return out;
  });
  return half(half(pts, lo, 1), hi, -1);
}

export function runSliceParts(it, items) {
  if (!it?.cab) return [];
  const run = cabRun(it, items);
  if (run.n < 2) return [];
  const first = cabRunGroup(it, items)[0];
  const L = layoutCab(first, cabRun(first, items));
  // this unit's centre in the first unit's frame, and the stretch it covers
  const at = -first.w / 2 + run.before + it.w / 2;
  const lo = run.first ? -Infinity : at - it.w / 2, hi = run.last ? Infinity : at + it.w / 2;
  const out = [];
  for (const p of L.parts) {
    if (!runOwned(p)) continue;
    if (p.k === "box") {
      const x0 = Math.max(p.x0, lo), x1 = Math.min(p.x1, hi);
      if (x1 - x0 < 0.05) continue;
      const cutouts = (p.cutouts || []).filter((h) => h.x1 > x0 && h.x0 < x1).map((h) => ({ ...h, x0: h.x0 - at, x1: h.x1 - at }));
      out.push({ ...p, x0: x0 - at, x1: x1 - at, ...(p.cutouts ? { cutouts } : {}) });
    } else if (p.k === "poly" && p.pts[0]?.x != null) {
      const pts = clipX(p.pts, lo, hi);
      if (pts.length < 3) continue;
      out.push({ ...p, pts: pts.map((q) => ({ x: q.x - at, z: q.z })), x0: Math.min(...pts.map((q) => q.x)) - at, x1: Math.max(...pts.map((q) => q.x)) - at });
    } else if (p.x != null && p.x >= lo && p.x < hi) out.push({ ...p, x: p.x - at });
  }
  return out;
}
