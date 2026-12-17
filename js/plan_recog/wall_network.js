/* The vector recognizer's wall network — which recognized walls belong to
   the building — split out of js/plan_recog/vector_plan.js (its geometry
   helpers come from there). */
import { dot, len, segmentsCross, sub, unionFind } from "./vector_plan.js";

// Two walls on one line with a door- or window-sized gap between them (up to
// 260 cm): the same wall, interrupted by an opening. Without this a plan
// whose outer walls meet the partitions only across doorways falls apart
// into pieces, and the network test below throws the outer walls away.
function acrossOpening(a, b, k) {
  const d = sub(a.b, a.a), L = len(d) || 1, ux = d.x / L, uy = d.y / L;
  const e = sub(b.b, b.a), M = len(e) || 1;
  // one wall on both sides: about the same thickness, and real pieces, not a
  // door frame or a cabinet front lying on the wall's line
  if (Math.max(a.thickness, b.thickness) > 1.6 * Math.min(a.thickness, b.thickness)) return false;
  if (Math.min(L, M) < Math.max(40 / k, 2 * Math.max(a.thickness, b.thickness))) return false;
  if (Math.abs(ux * e.y / M - uy * e.x / M) > 0.02) return false;
  const off = (p) => Math.abs((p.x - a.a.x) * -uy + (p.y - a.a.y) * ux);
  if (Math.max(off(b.a), off(b.b)) > Math.max(a.thickness, b.thickness) / 2) return false;
  const t0 = (b.a.x - a.a.x) * ux + (b.a.y - a.a.y) * uy, t1 = (b.b.x - a.a.x) * ux + (b.b.y - a.a.y) * uy;
  const gap = Math.max(0, Math.min(t0, t1) - L, -Math.max(t0, t1));
  return gap <= 260 / k;
}

// Real walls meet at corners and T-junctions; they seldom run through one
// another. A cluster of walls that mostly pass clean through several others
// (each crossing well inside both) is a pattern the pairing step read as
// walls: paving or tiling drawn as a grid of strokes (youvalim-b9536611's
// yard became 1,560 planner walls). On the gold set a real wall crosses at
// most two others; a paving grid's strokes cross dozens. Only a detached
// cluster goes, and only while the sheet has another, ordinary cluster (the
// building): a plan drawn as one grid of through-running walls is kept.
function dropLattices(walls, k, maxCrossings = 3) {
  const crosses = (s, o) => {
    const gx = s.b.x - s.a.x, gy = s.b.y - s.a.y, L = Math.hypot(gx, gy);
    const dx = o.b.x - o.a.x, dy = o.b.y - o.a.y, M = Math.hypot(dx, dy);
    const c = gx * dy - gy * dx;
    if (!L || !M || Math.abs(c) < 1e-9 * L * M) return false;
    const x = o.a.x - s.a.x, y = o.a.y - s.a.y;
    const t = (x * dy - y * dx) / c, u = (x * gy - y * gx) / c;
    // well inside both: farther from every end than the thicker wall
    const m = Math.max(s.thickness, o.thickness) / k;
    return t * L > m && (1 - t) * L > m && u * M > m && (1 - u) * M > m;
  };
  const tol = 4 / k;
  const touches = (p, w) => {
    const d = sub(w.b, w.a), L = len(d) || 1;
    const t = Math.max(0, Math.min(1, dot(sub(p, w.a), d) / (L * L)));
    return Math.hypot(p.x - (w.a.x + d.x * t), p.y - (w.a.y + d.y * t)) <= w.thickness / 2 + tol;
  };
  const counts = walls.map(() => 0), parts = unionFind(walls.length);
  for (let i = 0; i < walls.length; i++) {
    for (let j = i + 1; j < walls.length; j++) {
      const a = walls[i], b = walls[j];
      if (crosses(a, b)) { counts[i]++; counts[j]++; parts.union(i, j); }
      else if (touches(a.a, b) || touches(a.b, b) || touches(b.a, a) || touches(b.b, a)) parts.union(i, j);
    }
  }
  const total = new Map(), lattice = new Map();
  walls.forEach((_, i) => {
    const r = parts.find(i);
    total.set(r, (total.get(r) || 0) + 1);
    if (counts[i] >= maxCrossings) lattice.set(r, (lattice.get(r) || 0) + 1);
  });
  const isLattice = (r) => (lattice.get(r) || 0) >= 0.5 * total.get(r);
  // the ordinary clusters a sheet must have for a lattice to be dropped: a
  // few walls at least, so a stray pair does not count as the building
  const ordinary = [...total.keys()].some((r) => !isLattice(r) && total.get(r) >= 4);
  if (!ordinary) return walls;
  return walls.filter((_, i) => !isLattice(parts.find(i)));
}

function keepMainNetwork(walls, k) {
  walls = dropLattices(walls, k);
  const tol = 4 / k;
  const wallLen = (w) => len(sub(w.b, w.a));
  // where most walls are filled, only filled walls bridge (furniture
  // outlines are not filled)
  const filledSheet = walls.reduce((t, w) => t + (w.filled ? wallLen(w) : 0), 0) >= 0.5 * walls.reduce((t, w) => t + wallLen(w), 0);
  const touches = (p, w) => {
    const d = sub(w.b, w.a), L = len(d) || 1;
    const t = Math.max(0, Math.min(1, dot(sub(p, w.a), d) / (L * L)));
    return Math.hypot(p.x - (w.a.x + d.x * t), p.y - (w.a.y + d.y * t)) <= w.thickness / 2 + tol;
  };
  // walls that touch (joined at an end, or crossing mid-span: a partition
  // through a wall), and the same plus walls joined across an opening
  const joined = unionFind(walls.length), bridged = unionFind(walls.length);
  for (let i = 0; i < walls.length; i++) {
    for (let j = i + 1; j < walls.length; j++) {
      const a = walls[i], b = walls[j];
      if (touches(a.a, b) || touches(a.b, b) || touches(b.a, a) || touches(b.b, a) || segmentsCross(a.a, a.b, b.a, b.b)) {
        joined.union(i, j);
        bridged.union(i, j);
      } else if ((!filledSheet || (a.filled && b.filled)) && acrossOpening(a, b, k)) bridged.union(i, j);
    }
  }
  const size = new Map(), filled = new Map(), thick = new Map();
  walls.forEach((w, i) => {
    const r = joined.find(i);
    size.set(r, (size.get(r) || 0) + wallLen(w));
    if (w.filled) filled.set(r, (filled.get(r) || 0) + wallLen(w));
    thick.set(r, Math.max(thick.get(r) || 0, w.thickness));
  });
  let biggest = 0, main = -1;
  for (const [r, v] of size) if (v > biggest) { biggest = v; main = r; }
  // one building is one connected wall network; a detached cluster has to be
  // substantial (an annex, a separate unit), reach the main network across
  // an opening, or — on a sheet that fills its walls — be a filled run of
  // some length. The bar is set on touching walls alone, so bridged-in
  // pieces do not raise it.
  const mainBridged = main >= 0 ? bridged.find(main) : -1;
  // the main network's thick filled walls (outer walls are the thickest): a
  // detached filled run thicker still is a cabinet or a counter block
  const mainThick = walls.filter((w, i) => w.filled && joined.find(i) === main).map((w) => w.thickness).sort((p, q) => p - q);
  const usual = mainThick.length ? mainThick[Math.floor(0.9 * (mainThick.length - 1))] : Infinity;
  const keep = (i) => {
    const r = joined.find(i);
    return size.get(r) >= 0.35 * biggest || bridged.find(i) === mainBridged
      || (filledSheet && (filled.get(r) || 0) >= Math.max(0.6 * size.get(r), 0.08 * biggest) && thick.get(r) <= 1.35 * usual);
  };
  return walls.filter((_, i) => keep(i));
}

export { acrossOpening, dropLattices, keepMainNetwork };
