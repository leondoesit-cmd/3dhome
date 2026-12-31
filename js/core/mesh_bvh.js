// Bounding-volume hierarchy over a triangle soup (flat xyz array, 9 numbers per
// triangle). Answers ray, closest-point and mesh-to-mesh distance queries for
// the Evaluate analyses. Pure arithmetic: runs in the analysis worker and Node.

const LEAF = 4;

export function buildBvh(positions) {
  const count = positions.length / 9, order = new Uint32Array(count), centers = new Float64Array(count * 3), box = new Float64Array(count * 6);
  for (let t = 0; t < count; t++) {
    order[t] = t;
    for (let k = 0; k < 3; k++) {
      const a = positions[t * 9 + k], b = positions[t * 9 + 3 + k], c = positions[t * 9 + 6 + k];
      box[t * 6 + k] = Math.min(a, b, c); box[t * 6 + 3 + k] = Math.max(a, b, c);
      centers[t * 3 + k] = (box[t * 6 + k] + box[t * 6 + 3 + k]) / 2;
    }
  }
  const bounds = [], left = [], right = [], start = [], size = [];
  const make = (from, to) => {
    const node = left.length, at = node * 6;
    left.push(-1); right.push(-1); start.push(from); size.push(to - from);
    bounds.push(Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity);
    for (let i = from; i < to; i++) for (let k = 0; k < 3; k++) {
      bounds[at + k] = Math.min(bounds[at + k], box[order[i] * 6 + k]);
      bounds[at + 3 + k] = Math.max(bounds[at + 3 + k], box[order[i] * 6 + 3 + k]);
    }
    return node;
  };
  const stack = count ? [make(0, count)] : [];
  while (stack.length) {
    const node = stack.pop(), from = start[node], to = from + size[node];
    if (size[node] <= LEAF) continue;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i++) for (let k = 0; k < 3; k++) { const v = centers[order[i] * 3 + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
    const spans = hi.map((v, k) => v - lo[k]), axis = spans.indexOf(Math.max(...spans));
    if (!(spans[axis] > 0)) continue;                      // coincident centres stay one leaf
    const middle = (lo[axis] + hi[axis]) / 2;
    let i = from, j = to - 1;
    while (i <= j) if (centers[order[i] * 3 + axis] < middle) i++; else { const s = order[i]; order[i] = order[j]; order[j--] = s; }
    if (i === from || i === to) continue;
    left[node] = make(from, i); right[node] = make(i, to);
    stack.push(left[node], right[node]);
  }
  return { positions, order, bounds: Float64Array.from(bounds), left: Int32Array.from(left), right: Int32Array.from(right), start: Uint32Array.from(start), size: Uint32Array.from(size), count };
}

function rayBox(b, at, o, inv, far) {
  let near = 0;
  for (let k = 0; k < 3; k++) {
    let a = (b[at + k] - o[k]) * inv[k], c = (b[at + 3 + k] - o[k]) * inv[k];
    if (a !== a) a = -Infinity;                            // 0·∞: the ray lies in this slab face
    if (c !== c) c = Infinity;
    if (a > c) { const s = a; a = c; c = s; }
    if (a > near) near = a; if (c < far) far = c;
    if (near > far * (1 + 1e-12)) return Infinity;
  }
  return near;
}

/* Nearest hit along o + t·d with t in (from, to). `side` 1 keeps only surfaces
   whose normal points along the ray (leaving material), -1 only entering ones. */
export function raycast(bvh, o, d, { from = 0, to = Infinity, side = 0, accept = null } = {}) {
  if (!bvh.count) return null;
  const p = bvh.positions, inv = [1 / d[0], 1 / d[1], 1 / d[2]], stack = [0];
  let best = to, triangle = -1;
  while (stack.length) {
    const node = stack.pop();
    if (rayBox(bvh.bounds, node * 6, o, inv, best) === Infinity) continue;
    if (bvh.left[node] >= 0) { stack.push(bvh.left[node], bvh.right[node]); continue; }
    for (let i = bvh.start[node], end = i + bvh.size[node]; i < end; i++) {
      const t = bvh.order[i], a = t * 9;
      const e1x = p[a + 3] - p[a], e1y = p[a + 4] - p[a + 1], e1z = p[a + 5] - p[a + 2], e2x = p[a + 6] - p[a], e2y = p[a + 7] - p[a + 1], e2z = p[a + 8] - p[a + 2];
      const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
      const det = e1x * px + e1y * py + e1z * pz;          // = -(normal · direction)
      if (det === 0 || (side === 1 && det > 0) || (side === -1 && det < 0)) continue;
      const tx = o[0] - p[a], ty = o[1] - p[a + 1], tz = o[2] - p[a + 2], u = (tx * px + ty * py + tz * pz) / det;
      if (u < -1e-9 || u > 1 + 1e-9) continue;
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
      if (v < -1e-9 || u + v > 1 + 1e-9) continue;
      const at = (e2x * qx + e2y * qy + e2z * qz) / det;
      if (at > from && at < best && (!accept || accept(t))) { best = at; triangle = t; }
    }
  }
  return triangle < 0 ? null : { distance: best, triangle, point: [o[0] + d[0] * best, o[1] + d[1] * best, o[2] + d[2] * best] };
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const along = (a, d, t) => [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t];
const corner = (p, t, k) => [p[t * 9 + k * 3], p[t * 9 + k * 3 + 1], p[t * 9 + k * 3 + 2]];

// Closest point on a triangle (Ericson, Real-Time Collision Detection 5.1.5).
export function closestOnTriangle(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return along(a, ab, d1 / (d1 - d3 || 1));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return along(a, ac, d2 / (d2 - d6 || 1));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return along(b, sub(c, b), (d4 - d3) / (d4 - d3 + d5 - d6 || 1));
  const sum = va + vb + vc || 1;
  return [a[0] + ab[0] * vb / sum + ac[0] * vc / sum, a[1] + ab[1] * vb / sum + ac[1] * vc / sum, a[2] + ab[2] * vb / sum + ac[2] * vc / sum];
}

function pointBoxSq(b, at, p) {
  let sum = 0;
  for (let k = 0; k < 3; k++) { const d = Math.max(b[at + k] - p[k], 0, p[k] - b[at + 3 + k]); sum += d * d; }
  return sum;
}

export function closestPoint(bvh, p, { within = Infinity, accept = null } = {}) {
  if (!bvh.count) return null;
  let best = within * within, found = null;
  const stack = [0];
  while (stack.length) {
    const node = stack.pop();
    if (pointBoxSq(bvh.bounds, node * 6, p) >= best) continue;
    const l = bvh.left[node], r = bvh.right[node];
    if (l >= 0) {
      if (pointBoxSq(bvh.bounds, l * 6, p) < pointBoxSq(bvh.bounds, r * 6, p)) stack.push(r, l); else stack.push(l, r);
      continue;
    }
    for (let i = bvh.start[node], end = i + bvh.size[node]; i < end; i++) {
      const t = bvh.order[i], q = closestOnTriangle(p, corner(bvh.positions, t, 0), corner(bvh.positions, t, 1), corner(bvh.positions, t, 2));
      const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
      if (d < best && (!accept || accept(t, q))) { best = d; found = { point: q, triangle: t }; }
    }
  }
  return found && { ...found, distance: Math.sqrt(best) };
}

function closestSegments(p1, q1, p2, q2) {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2), a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  const clamp = (v) => Math.max(0, Math.min(1, v));
  let s = 0, t = 0;
  if (a > 0 && e > 0) {
    const b = dot(d1, d2), c = dot(d1, r), denominator = a * e - b * b;
    s = denominator > 1e-14 * a * e ? clamp((b * f - c * e) / denominator) : 0;
    t = (b * s + f) / e;
    if (t < 0) { t = 0; s = clamp(-c / a); } else if (t > 1) { t = 1; s = clamp((b - c) / a); }
  } else if (a > 0) s = clamp(-dot(d1, r) / a); else if (e > 0) t = clamp(f / e);
  return [along(p1, d1, s), along(p2, d2, t)];
}

function segmentThroughTriangle(p, q, a, b, c) {
  const d = sub(q, p), e1 = sub(b, a), e2 = sub(c, a), h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]], det = dot(e1, h);
  if (Math.abs(det) < 1e-18) return null;
  const s = sub(p, a), u = dot(s, h) / det; if (u < 0 || u > 1) return null;
  const k = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]], v = dot(d, k) / det;
  if (v < 0 || u + v > 1) return null;
  const t = dot(e2, k) / det;
  return t >= 0 && t <= 1 ? along(p, d, t) : null;
}

export function triangleDistance(A, B) {
  let best = Infinity, pair = null;
  const take = (a, b) => { const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); if (d < best) { best = d; pair = [a, b]; } };
  for (let i = 0; i < 3; i++) {
    take(A[i], closestOnTriangle(A[i], ...B)); take(closestOnTriangle(B[i], ...A), B[i]);
    for (let j = 0; j < 3; j++) take(...closestSegments(A[i], A[(i + 1) % 3], B[j], B[(j + 1) % 3]));
  }
  if (best > 0) for (let i = 0; i < 3; i++) {
    const hit = segmentThroughTriangle(A[i], A[(i + 1) % 3], ...B) || segmentThroughTriangle(B[i], B[(i + 1) % 3], ...A);
    if (hit) return { distance: 0, pair: [hit, hit] };
  }
  return { distance: best, pair };
}

/* Even–odd containment by a skewed ray, so it never grazes axis-aligned faces. */
export function pointInsideMesh(bvh, point) {
  const d = [0.5773, 0.6123, 0.5402];
  let from = 0, crossings = 0;
  for (let i = 0; i < 1000; i++) {
    const hit = raycast(bvh, point, d, { from });
    if (!hit) break;
    crossings++; from = hit.distance + 1e-9 * (1 + hit.distance);
  }
  return crossings % 2 === 1;
}

/* One vertex of every connected piece of a mesh. */
function shellPoints(p) {
  const count = p.length / 9, ids = new Map(), parent = Int32Array.from({ length: count }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  let size = 0; for (let i = 0; i < p.length; i++) size = Math.max(size, Math.abs(p[i]));
  const step = size * 1e-8 || 1;
  for (let i = 0; i < count * 3; i++) {
    const key = Math.round(p[i * 3] / step) + "," + Math.round(p[i * 3 + 1] / step) + "," + Math.round(p[i * 3 + 2] / step), t = Math.floor(i / 3);
    if (ids.has(key)) parent[find(t)] = find(ids.get(key)); else ids.set(key, t);
  }
  const out = [];
  for (let t = 0; t < count; t++) if (parent[t] === t) out.push(corner(p, t, 0));
  return out;
}

/* A point of `inner` inside the solid `outer`, or null. The surfaces are known
   not to touch, so one point decides for each connected piece. */
function pieceInside(inner, outer) {
  const inBox = (q) => q.every((v, k) => v >= outer.bounds[k] && v <= outer.bounds[3 + k]);
  if ([0, 1, 2].some((k) => inner.bounds[3 + k] < outer.bounds[k] || inner.bounds[k] > outer.bounds[3 + k])) return null;
  return shellPoints(inner.positions).find((q) => inBox(q) && pointInsideMesh(outer, q)) || null;
}

/* Smallest distance between two meshes and the two points that realise it.
   One body inside the other is contact (distance 0), not the gap to its wall;
   `solidA`/`solidB` false says that side is an open surface with no inside. */
export function meshDistance(a, b, { solidA = true, solidB = true } = {}) {
  if (!a.count || !b.count) return null;
  let best = Infinity, pair = null;
  const gap = (m, n) => {
    let sum = 0;
    for (let k = 0; k < 3; k++) { const d = Math.max(a.bounds[m * 6 + k] - b.bounds[n * 6 + 3 + k], b.bounds[n * 6 + k] - a.bounds[m * 6 + 3 + k], 0); sum += d * d; }
    return Math.sqrt(sum);
  };
  const stack = [[0, 0, gap(0, 0)]];
  while (stack.length && best > 0) {
    const [m, n, reach] = stack.pop();
    if (reach >= best) continue;
    const leafA = a.left[m] < 0, leafB = b.left[n] < 0;
    if (leafA && leafB) {
      for (let i = 0; i < a.size[m]; i++) for (let j = 0; j < b.size[n]; j++) {
        const s = a.order[a.start[m] + i], t = b.order[b.start[n] + j];
        const result = triangleDistance([0, 1, 2].map((k) => corner(a.positions, s, k)), [0, 1, 2].map((k) => corner(b.positions, t, k)));
        if (result.distance < best) { best = result.distance; pair = result.pair; }
      }
      continue;
    }
    const splitA = !leafA && (leafB || a.size[m] >= b.size[n]);
    const next = (splitA ? [[a.left[m], n], [a.right[m], n]] : [[m, b.left[n]], [m, b.right[n]]]).map(([x, y]) => [x, y, gap(x, y)]);
    next.sort((x, y) => y[2] - x[2]);
    stack.push(...next.filter((item) => item[2] < best));
  }
  let overlap = best === 0;
  for (const [inner, outer, solid] of [[a, b, solidB], [b, a, solidA]]) if (solid && !overlap) {
    const at = pieceInside(inner, outer);
    if (at) { best = 0; pair = [at, at]; overlap = true; }
  }
  return { distance: best, pointA: pair[0], pointB: pair[1], overlap };
}
