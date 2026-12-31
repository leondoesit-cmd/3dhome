/* Circular strokes and tessellated arcs from vector_plan.js. */
import { DEG } from "./vector_plan.js";

function fitCircle(points) {
  // algebraic (Kåsa) least-squares circle
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
  const n = points.length;
  for (const p of points) {
    const z = p.x * p.x + p.y * p.y;
    sx += p.x; sy += p.y; sxx += p.x * p.x; syy += p.y * p.y; sxy += p.x * p.y;
    sxz += p.x * z; syz += p.y * z; sz += z;
  }
  const A = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]], B = [-sxz, -syz, -sz];
  const det3 = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det3(A);
  if (!(Math.abs(D) > 1e-9)) return null;
  const col = (k) => A.map((row, i) => row.map((v, j) => (j === k ? B[i] : v)));
  const a = det3(col(0)) / D, b = det3(col(1)) / D, c = det3(col(2)) / D;
  const cx = -a / 2, cy = -b / 2, r = Math.sqrt(Math.max(0, cx * cx + cy * cy - c));
  return r > 0 && Number.isFinite(r) ? { x: cx, y: cy, r } : null;
}

function arcOf(points) {
  if (points.length < 3) return null;
  const c = fitCircle(points);
  if (!c) return null;
  const err = points.reduce((m, p) => Math.max(m, Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - c.r)), 0);
  if (err > Math.max(0.5, c.r * 0.04)) return null;
  let sweep = 0;
  for (let i = 1; i < points.length; i++) {
    let d = Math.atan2(points[i].y - c.y, points[i].x - c.x) - Math.atan2(points[i - 1].y - c.y, points[i - 1].x - c.x);
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    sweep += d;
  }
  return {
    center: { x: c.x, y: c.y }, r: c.r, sweep: Math.abs(sweep),
    start: points[0], end: points[points.length - 1], mid: points[Math.floor(points.length / 2)],
  };
}

// Many CAD exports flatten arcs into polylines before writing the PDF, so a
// door swing arrives as a run of short straight segments. A run of at least
// four segments of similar length, each turning the same way by a small
// angle, that sits on a circle, is marked curved — as if it had been drawn
// with Bézier curves.
function markTessellatedArcs(pts, kinds) {
  const n = pts.length - 1; // segments 1..n (segment i = pts[i-1] → pts[i])
  if (n < 4) return kinds;
  const dir = [], len = [];
  for (let i = 1; i <= n; i++) {
    dir[i] = Math.atan2(pts[i].y - pts[i - 1].y, pts[i].x - pts[i - 1].x);
    len[i] = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  const turn = (i) => {
    let d = dir[i + 1] - dir[i];
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return d;
  };
  const out = kinds.slice();
  let s = 1;
  while (s < n) {
    let e = s;
    const sign = Math.sign(turn(s));
    while (e < n) {
      const d = turn(e);
      if (Math.sign(d) !== sign || Math.abs(d) < 0.5 * DEG || Math.abs(d) > 25 * DEG) break;
      if (len[e + 1] > 2.5 * len[s] || len[e + 1] < len[s] / 2.5) break;
      e++;
    }
    if (e - s + 1 >= 4) {
      const arc = arcOf(pts.slice(s - 1, e + 1));
      if (arc && arc.sweep > 20 * DEG) for (let i = s; i <= e; i++) out[i] = true;
    }
    s = e > s ? e + 1 : s + 1;
  }
  return out;
}

// Some exporters go further and write every piece of a flattened arc as its
// own two-point path. Chain stroked segments of one pen that meet end to end
// (where exactly two meet) into polylines, and turn the arc-like runs of
// those into arcs; everything else stays a segment.
function chainArcs(segments, arcs) {
  const key = (p) => Math.round(p.x * 20) + "," + Math.round(p.y * 20);
  const ends = new Map();
  segments.forEach((s, i) => {
    if (!s.lineWidth || s.fill) return;
    const L = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
    if (L > 40) return; // arc pieces are short
    for (const p of [s.a, s.b]) {
      const k = key(p);
      if (!ends.has(k)) ends.set(k, []);
      ends.get(k).push(i);
    }
  });
  const consumed = new Set(), seen = new Set();
  const pen = (s) => s.lineWidth.toFixed(2) + "/" + Math.round(s.strokeInk);
  const next = (i, p) => {
    const list = ends.get(key(p)) || [];
    if (list.length !== 2) return -1;
    const j = list[0] === i ? list[1] : list[0];
    return j !== i && !seen.has(j) && pen(segments[j]) === pen(segments[i]) ? j : -1;
  };
  for (const [, list] of ends) {
    for (const start of list) {
      if (seen.has(start)) continue;
      // grow a chain both ways from `start`
      seen.add(start);
      const s0 = segments[start];
      let pts = [s0.a, s0.b], ids = [start];
      for (const forward of [true, false]) {
        let cur = start, tip = forward ? s0.b : s0.a;
        for (let guard = 0; guard < 10000; guard++) {
          const j = next(cur, tip);
          if (j < 0) break;
          seen.add(j);
          const sj = segments[j];
          const far = key(sj.a) === key(tip) ? sj.b : sj.a;
          if (forward) {
            pts.push(far);
            ids.push(j);
          } else {
            pts.unshift(far);
            ids.unshift(j);
          }
          cur = j;
          tip = far;
        }
      }
      if (ids.length < 4) continue;
      const kinds = markTessellatedArcs(pts, pts.map(() => false));
      let run = null;
      const flush = () => {
        if (run && run.ids.length >= 4) {
          const arc = arcOf(run.pts);
          if (arc) {
            arcs.push(arc);
            run.ids.forEach((id) => consumed.add(id));
          }
        }
        run = null;
      };
      for (let i = 1; i < pts.length; i++) {
        if (kinds[i]) {
          if (!run) run = { pts: [pts[i - 1]], ids: [] };
          run.pts.push(pts[i]);
          run.ids.push(ids[i - 1]);
        } else flush();
      }
      flush();
    }
  }
  return consumed.size ? segments.filter((_, i) => !consumed.has(i)) : segments;
}

export { arcOf, chainArcs, markTessellatedArcs };
