// Labelled plan → the vision-blueprint input that compileVisionBlueprint opens.
// A label (tools/plan_review.html, version 2; image pixels) draws each room on the
// INNER faces of its walls, the apartment outline on the OUTER faces of the exterior
// walls, doors/windows as segments across their openings, and one printed dimension.
// Walls are not drawn: every two parallel faces that look at each other across a gap
// become one wall (centre line midway, thickness = the gap). Faces of neighbouring
// rooms that touch (no gap) become a room divider. Pure geometry: no DOM, no three.

const EPS = 1e-9;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const len = a => Math.hypot(a[0], a[1]);

export function pointInPolygon(poly, [x, y]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// A point well inside a polygon: the centroid when it is inside, otherwise the middle
// of the widest inside span on the horizontal line through the centroid.
export function interiorPoint(poly) {
  const c = mul(poly.reduce((s, p) => add(s, p), [0, 0]), 1 / poly.length);
  if (pointInPolygon(poly, c)) return c;
  const xs = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    if ((a[1] > c[1]) !== (b[1] > c[1])) xs.push(a[0] + (c[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
  }
  xs.sort((u, v) => u - v);
  let best = null;
  for (let i = 0; i + 1 < xs.length; i += 2) if (!best || xs[i + 1] - xs[i] > best[1] - best[0]) best = [xs[i], xs[i + 1]];
  return best ? [(best[0] + best[1]) / 2, c[1]] : c;
}

// Every edge of a polygon with its unit direction and the unit normal that points into
// the wall: away from a room's floor, or inwards from the outer outline.
function faces(poly, owner, wallOutside) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], L = len(sub(b, a));
    if (L < 1) continue;
    const u = mul(sub(b, a), 1 / L);
    let n = [-u[1], u[0]];
    const probe = add(mul(add(a, b), 0.5), mul(n, Math.max(0.5, L * 0.01)));
    if (pointInPolygon(poly, probe) === wallOutside) n = mul(n, -1);
    out.push({ a, b, u, n, L, owner });
  }
  return out;
}

// The part of face f that face g looks at: [s0, s1] along f, and the gap between them.
function facing(f, g, maxGap) {
  if (Math.abs(cross(f.u, g.u)) > 0.06 || dot(f.n, g.n) > -0.97) return null;
  const gap = dot(sub(g.a, f.a), f.n);
  if (gap < -0.5 || gap > maxGap) return null;
  const t0 = dot(sub(g.a, f.a), f.u), t1 = dot(sub(g.b, f.a), f.u);
  const s0 = Math.max(0, Math.min(t0, t1)), s1 = Math.min(f.L, Math.max(t0, t1));
  if (s1 - s0 < Math.max(2, Math.min(gap, 6))) return null;
  return { s0, s1, gap: Math.max(0, gap) };
}

// Pieces of f covered by its nearest facing partners (a face can see several).
function coverage(f, candidates) {
  const free = [[0, f.L]], pieces = [];
  for (const c of candidates.sort((p, q) => p.gap - q.gap)) {
    for (let k = 0; k < free.length; k++) {
      const [lo, hi] = free[k], s0 = Math.max(lo, c.s0), s1 = Math.min(hi, c.s1);
      if (s1 - s0 < 2) continue;
      pieces.push({ ...c, s0, s1 });
      free.splice(k, 1, ...[[lo, s0], [s1, hi]].filter(([x, y]) => y - x >= 2));
      k = -1;
    }
  }
  return pieces;
}

function mergeCollinear(walls) {
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < walls.length; i++) for (let j = i + 1; j < walls.length; j++) {
      const A = walls[i], B = walls[j];
      if (A.divider !== B.divider) continue;
      const d = sub(A.b, A.a), L = len(d), u = mul(d, 1 / L), n = [-u[1], u[0]];
      if (Math.abs(cross(u, mul(sub(B.b, B.a), 1 / len(sub(B.b, B.a))))) > 0.03) continue;
      const t = Math.max(A.t, B.t);
      if (Math.abs(dot(sub(B.a, A.a), n)) > Math.max(1.5, 0.3 * t) || Math.abs(A.t - B.t) > Math.max(2, 0.3 * t)) continue;
      const bs = [dot(sub(B.a, A.a), u), dot(sub(B.b, A.a), u)].sort((x, y) => x - y);
      if (bs[0] > L + 1.6 * t + 2 || bs[1] < -1.6 * t - 2) continue;
      const lo = Math.min(0, bs[0]), hi = Math.max(L, bs[1]), w = (A.t * L + B.t * (bs[1] - bs[0])) / (L + bs[1] - bs[0]);
      walls[i] = { ...A, a: add(A.a, mul(u, lo)), b: add(A.a, mul(u, hi)), t: w };
      walls.splice(j, 1); merged = true; break outer;
    }
  }
  return walls;
}

// Stretch or trim each wall end to the centre line of the wall it runs into, so corners
// and T-junctions meet (face-derived centre lines stop half a thickness short).
function joinEnds(walls) {
  for (const W of walls) for (const end of ['a', 'b']) {
    const P = W[end], other = end === 'a' ? W.b : W.a, out = mul(sub(P, other), 1 / len(sub(P, other)));
    let best = null;
    for (const V of walls) {
      if (V === W) continue;
      const v = sub(V.b, V.a), Lv = len(v), vu = mul(v, 1 / Lv), den = cross(out, vu);
      if (Math.abs(den) < 0.3) continue;
      const k = cross(sub(V.a, P), vu) / den, I = add(P, mul(out, k));
      const along = dot(sub(I, V.a), vu), reach = W.t / 2 + 2;
      if (k < -(V.t / 2 + 1) || k > V.t / 2 + W.t / 2 + Math.max(V.t, W.t) || along < -reach || along > Lv + reach) continue;
      if (!best || Math.abs(k) < Math.abs(best.k)) best = { k, I };
    }
    if (best) W[end] = best.I;
  }
  return walls;
}

export function labelWalls(label, { maxWallCm = 60 } = {}) {
  const rooms = (label.rooms || []).filter(r => Array.isArray(r.poly) && r.poly.length >= 3);
  const cmPerPx = label.scale?.cm ? label.scale.cm / len(sub(label.scale.b, label.scale.a)) : null;
  const size = Math.max(label.width || 0, label.height || 0) || 1000;
  const maxGap = cmPerPx ? maxWallCm / cmPerPx : size * 0.05;
  const minGap = cmPerPx ? 3 / cmPerPx : 1.5;
  const roomFaces = rooms.flatMap((r, i) => faces(r.poly, i, true));
  const outerFaces = Array.isArray(label.outline) && label.outline.length >= 3 ? faces(label.outline, 'outline', false) : [];
  const all = [...roomFaces, ...outerFaces], walls = [];
  for (const f of roomFaces) {
    const candidates = all.filter(g => g.owner !== f.owner).map(g => ({ g, ...facing(f, g, maxGap) })).filter(c => c.s1 !== undefined);
    for (const p of coverage(f, candidates)) {
      // A room–room wall is seen from both rooms: keep it once, from the lower room index.
      if (p.g.owner !== 'outline' && p.g.owner < f.owner) continue;
      const divider = p.gap < minGap, t = divider ? 0 : p.gap, mid = mul(f.n, t / 2);
      walls.push({ a: add(add(f.a, mul(f.u, p.s0)), mid), b: add(add(f.a, mul(f.u, p.s1)), mid), t, divider,
        exterior: p.g.owner === 'outline' });
    }
  }
  return { walls: joinEnds(mergeCollinear(walls)), cmPerPx };
}

function openingOn(walls, seg) {
  const c = mul(add(seg.a, seg.b), 0.5), d = sub(seg.b, seg.a), w = len(d);
  if (w < 2) return null;
  let best = null;
  walls.forEach((W, i) => {
    if (W.divider) return;
    const v = sub(W.b, W.a), L = len(v), u = mul(v, 1 / L);
    if (Math.abs(cross(u, mul(d, 1 / w))) > 0.25) return;
    const along = dot(sub(c, W.a), u), off = Math.abs(cross(u, sub(c, W.a)));
    if (along < -w / 2 || along > L + w / 2 || off > W.t / 2 + Math.max(3, 0.3 * w)) return;
    if (!best || off < best.off) best = { i, off, x: W.a[0] + u[0] * along, y: W.a[1] + u[1] * along };
  });
  return best && { wall: best.i, x: best.x, y: best.y, width: w };
}

// The data object compileVisionBlueprint expects, plus the options that pin its scale
// to the labelled dimension.
export function labelToVisionData(label) {
  const { walls, cmPerPx } = labelWalls(label);
  const wallKinds = {};
  walls.forEach((w, i) => { if (w.divider) wallKinds[i] = 'roomDivider'; });
  const doors = [], windows = [], unplaced = [];
  for (const [list, out, type] of [[label.doors || [], doors, 'door'], [label.windows || [], windows, 'window']]) for (const seg of list) {
    const o = openingOn(walls, seg);
    if (!o) { unplaced.push(type); continue; }
    out.push(type === 'door' ? [o.wall, o.x, o.y, o.width, seg.swing || 'L_IN'] : [o.wall, o.x, o.y, o.width]);
  }
  const rooms = (label.rooms || []).filter(r => r.poly?.length >= 3).map(r => {
    const [x, y] = interiorPoint(r.poly);
    return { label: r.name || r.type, type: r.type, x, y };
  });
  const dimensions = label.scale?.cm ? [{ x1: label.scale.a[0], y1: label.scale.a[1], x2: label.scale.b[0], y2: label.scale.b[1],
    valueCm: label.scale.cm, text: String(label.scale.cm) }] : [];
  const warnings = [];
  if (!cmPerPx) warnings.push('The label has no scale; wall thicknesses and sizes are estimated.');
  if (!label.outline) warnings.push('The label has no outline; exterior walls are missing.');
  if (unplaced.length) warnings.push(unplaced.length + ' labelled openings did not sit on a derived wall.');
  return {
    data: { walls: walls.map(w => [w.a[0], w.a[1], w.b[0], w.b[1], w.divider ? 1 : w.t]), wallKinds, doors, windows, rooms, dimensions, warnings },
    cmPerPx, walls,
  };
}
