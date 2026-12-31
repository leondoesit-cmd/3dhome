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

// A long filled exterior run may end at a door on one side and a glazed
// corner on the other. Its closed leaf should hit the jamb, parallel to
// the wall and pointing away from it. Rounded fixture corners lack this reach.
function doorAtEnd(w, swings, k) {
  const d = sub(w.b, w.a), L = len(d);
  if (L * k < 120 || w.thickness * k < 8) return false;
  for (const a of swings) {
    for (const tip of [a.start, a.end]) {
      const leaf = sub(tip, a.center);
      const along = dot(d, leaf) / L;
      if (Math.abs(along) < 0.995 * a.r) continue;
      const meets = (p, end) => {
        const gap = sub(p, end);
        return Math.abs(dot(d, gap)) / L <= 10 / k &&
          Math.abs(d.x * gap.y - d.y * gap.x) / L <= w.thickness / 2 + 3 / k;
      };
      // the wall is the jamb the leaf closes on, or the one it hangs from
      if (meets(tip, along > 0 ? w.a : w.b) || meets(a.center, along > 0 ? w.b : w.a)) return true;
    }
  }
  return false;
}

function keepMainNetwork(walls, k, arcs = []) {
  const swings = arcs.filter(a => a.r * k >= 55 && a.r * k <= 110 && a.sweep >= Math.PI / 4 && a.sweep <= Math.PI * 0.6);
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
  const size = new Map(), filled = new Map(), thick = new Map(), substantial = new Set(), structural = new Set();
  walls.forEach((w, i) => {
    const r = joined.find(i);
    if (wallLen(w) * k >= 60 || w.thickness * k >= 7) substantial.add(r);
    if (w.thickness * k >= 7) structural.add(r);
    size.set(r, (size.get(r) || 0) + wallLen(w));
    if (w.filled) filled.set(r, (filled.get(r) || 0) + wallLen(w));
    // A squat pier at a corner can be wider than either adjoining wall.
    // Judge detached runs by their walls, excluding these short caps.
    if (wallLen(w) >= w.thickness) thick.set(r, Math.max(thick.get(r) || 0, w.thickness));
  });
  let biggest = 0, main = -1;
  for (const [r, v] of size) if (substantial.has(r) && v > biggest) { biggest = v; main = r; }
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
    const w = walls[i];
    const r = joined.find(i);
    if (!substantial.has(r)) return false;
    // A row of separate thin frames can accumulate the length of a wall.
    // Keep thin returns and piers connected to a structural component.
    if (structural.has(main) && !structural.has(r) && bridged.find(i) !== mainBridged) return false;
    return size.get(r) >= 0.35 * biggest || bridged.find(i) === mainBridged
      || (filledSheet && w.filled && swings.length && doorAtEnd(w, swings, k))
      || (filledSheet && (filled.get(r) || 0) >= Math.max(0.6 * size.get(r), 0.08 * biggest) && (thick.get(r) ?? Infinity) <= 1.35 * usual);
  };
  return walls.filter((_, i) => keep(i));
}

export { acrossOpening, dropLattices, keepMainNetwork };

// Test the actual bands after openings and junctions have been joined.
// Separate faces can produce disjoint pairs which only then occupy the
// same run. Compare in the wall's frame, including the width of a pen.
export function distinctWalls(walls, k, wallStyles, angleTol) {
  const runs = [];
  for (const w of walls) {
    const { u, n } = w.line, length = len(sub(w.b, w.a));
    if (length * k < 1) continue;
    // White polygons and pale bands have their own style. A rare heavy
    // facade stroke was admitted individually, outside the learned pens.
    const extra = w.line.styles.some(s => s.startsWith("band|") || (!wallStyles.has(s) && s.startsWith("|")));
    runs.push({ w, u, n, length, extra });
  }
  // Prefer a solid run over a pen along its face, then the continuous
  // wall over a shorter layer. Do not extrapolate either layer's width.
  runs.sort((a, b) => a.extra - b.extra || Number(b.w.filled) - Number(a.w.filled) ||
    b.length - a.length || b.w.thickness - a.w.thickness);
  const kept = new Set();
  for (const { w, u, n, length, extra } of runs) {
    if (!extra) {
      kept.add(w);
      continue;
    }
    let duplicate = false;
    for (const other of kept) {
      if (Math.abs(dot(other.line.u, n)) > angleTol) continue;
      const a = sub(other.a, w.a), b = sub(other.b, w.a);
      const reach = (w.thickness + other.thickness) / 2 + 0.25 / k;
      const s = dot(a, u), t = dot(b, u);
      const start = Math.max(0, Math.min(s, t)), end = Math.min(length, Math.max(s, t));
      if (end - start <= length / 2) continue;
      const slope = (dot(b, n) - dot(a, n)) / (t - s);
      const off = x => Math.abs(dot(a, n) + (x - s) * slope);
      if (off(start) <= reach && off(end) <= reach) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) kept.add(w);
  }
  return walls.filter(w => kept.has(w));
}

// Judge trim only at the chosen scale. A wrong trial scale can make
// whole partitions look like trim and distort the scale comparison.
// A solid piece that joins crossing walls at both ends is no trim.
export function pruneFittings(plan) {
  if (!plan.diagnostics.poche) return;
  const k = plan.cmPerUnit, index = new Map();
  const thin = w => w.thickness < (w.filled ? 6 : 7) && len(sub(w.b, w.a)) * k < 90;
  const hosts = plan.walls.filter(w => !thin(w));
  const meets = (p, w) => hosts.some(o => {
    const d = sub(o.b, o.a), L = len(d) || 1;
    if (Math.abs(dot(d, sub(w.b, w.a))) > 0.3 * L * len(sub(w.b, w.a))) return false;
    const t = Math.max(0, Math.min(1, dot(sub(p, o.a), d) / (L * L)));
    return Math.hypot(p.x - o.a.x - d.x * t, p.y - o.a.y - d.y * t) * k <= o.thickness / 2 + 4;
  });
  plan.walls = plan.walls.filter((w, i) => {
    if (thin(w) && !(w.filled && meets(w.a, w) && meets(w.b, w))) return false;
    index.set(i, index.size);
    return true;
  });
  plan.openings = plan.openings.filter(o => index.has(o.wall));
  for (const op of plan.openings) op.wall = index.get(op.wall);
}
