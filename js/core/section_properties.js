// Section properties of plane regions: area, perimeter, centroid, second
// moments, principal axes, section moduli, and a numerical torsion constant.
//
// A region is { outer: loop, holes: [loop] }. A loop is either { points:[{u,v}] }
// (a polygon) or { segments:[…] } with the typed segments of
// core/profile_curves.js. Curves are integrated on their own equation, not on
// chords, so a circle's area is πr² to rounding. Lengths in any one unit.

const TAU = Math.PI * 2;
// 10-point Gauss–Legendre on [-1, 1].
const NODES = [0.1488743389816312, 0.4333953941292472, 0.6794095682990244, 0.8650633666889845, 0.9739065285171717];
const WEIGHTS = [0.2955242247147529, 0.2692667193099963, 0.219086362515982, 0.1494513491505806, 0.0666713443086881];

const lineCurve = (a, b) => ({ line: true, at: (t) => [a.u + (b.u - a.u) * t, a.v + (b.v - a.v) * t], d: () => [b.u - a.u, b.v - a.v] });
const arcCurve = (c, rx, ry, rot, from, span) => ({
  span: Math.abs(span),
  at: (t) => { const a = from + span * t, x = rx * Math.cos(a), y = ry * Math.sin(a); return [c.u + x * Math.cos(rot) - y * Math.sin(rot), c.v + x * Math.sin(rot) + y * Math.cos(rot)]; },
  d: (t) => { const a = from + span * t, x = -rx * Math.sin(a) * span, y = ry * Math.cos(a) * span; return [x * Math.cos(rot) - y * Math.sin(rot), x * Math.sin(rot) + y * Math.cos(rot)]; },
});

function segmentCurves(segment) {
  if (segment.type === "line") return [lineCurve(segment.from, segment.to)];
  if (segment.type === "circle") return [arcCurve(segment.center, segment.radius, segment.radius, 0, 0, TAU)];
  if (segment.type === "ellipse") return [arcCurve(segment.center, segment.rx, segment.ry, segment.rot || 0, 0, TAU)];
  if (segment.type === "arc") {
    const angle = (p) => Math.atan2(p.v - segment.center.v, p.u - segment.center.u), a = angle(segment.from), turn = (x) => ((x - a) % TAU + TAU) % TAU;
    const middle = turn(angle(segment.mid)), end = turn(angle(segment.to)) || TAU, radius = segment.radius;
    const arc = arcCurve(segment.center, radius, radius, 0, a, middle <= end ? end : end - TAU);
    // Sketch endpoints may sit a solver tolerance off the circle; close the loop with the gap.
    const s = arc.at(0), e = arc.at(1);
    return [lineCurve(segment.from, { u: s[0], v: s[1] }), arc, lineCurve({ u: e[0], v: e[1] }, segment.to)];
  }
  if (segment.type === "bezier") {
    const c = segment.controls;
    return [{ span: Math.PI,
      at: (t) => { const s = 1 - t, w = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t]; return [w.reduce((n, k, i) => n + k * c[i].u, 0), w.reduce((n, k, i) => n + k * c[i].v, 0)]; },
      d: (t) => { const s = 1 - t, w = [3 * s * s, 6 * s * t, 3 * t * t]; return [w.reduce((n, k, i) => n + k * (c[i + 1].u - c[i].u), 0), w.reduce((n, k, i) => n + k * (c[i + 1].v - c[i].v), 0)]; } }];
  }
  return null;
}

/* Curves of a loop, or its polygon when a segment kind has no equation here. */
export function loopCurves(loop) {
  if (loop.segments) {
    const curves = loop.segments.map(segmentCurves);
    if (curves.every(Boolean)) return { curves: curves.flat(), exact: true };
  }
  return { curves: (loop.points || []).map((p, i, all) => lineCurve(p, all[(i + 1) % all.length])), exact: !loop.sampled };
}

/* Boundary integrals (Green) about a reference point near the shape. */
function loopIntegrals(curves, ou, ov) {
  const out = { a: 0, su: 0, sv: 0, uu: 0, vv: 0, uv: 0, length: 0 };
  for (const curve of curves) {
    const panels = curve.line ? 1 : Math.max(1, Math.ceil(curve.span / (Math.PI / 4)));
    for (let i = 0; i < panels; i++) for (let k = 0; k < 10; k++) {
      const x = k < 5 ? NODES[k] : -NODES[k - 5], w = WEIGHTS[k % 5] / 2 / panels, t = (i + (x + 1) / 2) / panels;
      const at = curve.at(t), d = curve.d(t), u = at[0] - ou, v = at[1] - ov, cross = (u * d[1] - v * d[0]) * w;
      out.a += cross / 2; out.su += u * cross / 3; out.sv += v * cross / 3;
      out.uu += u * u * cross / 4; out.vv += v * v * cross / 4; out.uv += u * v * cross / 4;
      out.length += Math.hypot(d[0], d[1]) * w;
    }
  }
  return out;
}

export function sampleLoop(loop, step = Math.PI / 90) {
  const points = [];
  for (const curve of loopCurves(loop).curves) {
    const n = curve.line ? 1 : Math.max(8, Math.ceil(curve.span / step));
    for (let i = 0; i < n; i++) { const p = curve.at(i / n); if (!points.length || Math.hypot(p[0] - points.at(-1).u, p[1] - points.at(-1).v) > 1e-12) points.push({ u: p[0], v: p[1] }); }
  }
  return points;
}

/* u is the horizontal, v the vertical section axis. Ix = ∫v²dA is bending about
   the horizontal centroidal axis, Iy = ∫u²dA about the vertical one. */
/* `integrals` replaces the boundary integration when the exact kernel already
   measured the same faces: { area, length, u, v, uu, vv, uv } about its centroid. */
export function sectionProperties(regions, { torsion = true, cells = 160, integrals = null } = {}) {
  if (!regions?.length) return null;
  const sampled = regions.map((r) => ({ outer: sampleLoop(r.outer), holes: (r.holes || []).map((h) => sampleLoop(h)) }));
  const first = sampled[0].outer[0], total = { a: 0, su: 0, sv: 0, uu: 0, vv: 0, uv: 0, length: 0 };
  let exact = true;
  regions.forEach((region) => [region.outer, ...(region.holes || [])].forEach((loop, index) => {
    const made = loopCurves(loop), part = loopIntegrals(made.curves, first.u, first.v), sign = (part.a < 0 ? -1 : 1) * (index ? -1 : 1);
    exact = exact && made.exact;
    for (const key of ["a", "su", "sv", "uu", "vv", "uv"]) total[key] += part[key] * sign;
    total.length += part.length;
  }));
  if (!(total.a > 0)) return null;
  let cu = total.su / total.a, cv = total.sv / total.a;
  let ix = total.vv - total.a * cv * cv, iy = total.uu - total.a * cu * cu, ixy = total.uv - total.a * cu * cv;
  if (integrals) {
    total.a = integrals.area; total.length = integrals.length; cu = integrals.u - first.u; cv = integrals.v - first.v;
    ix = integrals.vv; iy = integrals.uu; ixy = integrals.uv; exact = true;
  }
  const mean = (ix + iy) / 2, radius = Math.hypot((ix - iy) / 2, ixy), i1 = mean + radius, i2 = mean - radius;
  // Direction of the axis with the largest second moment, from +u, in (-90°, 90°].
  let angle = radius < 1e-9 * mean ? 0 : 0.5 * Math.atan2(-2 * ixy, ix - iy);
  if (angle <= -Math.PI / 2 + 1e-12) angle += Math.PI;
  const centroid = { u: cu + first.u, v: cv + first.v }, reach = { left: 0, right: 0, bottom: 0, top: 0, one: 0, two: 0 };
  const c = Math.cos(angle), s = Math.sin(angle);
  sampled.forEach((r) => r.outer.forEach((p) => {
    const u = p.u - centroid.u, v = p.v - centroid.v;
    reach.right = Math.max(reach.right, u); reach.left = Math.max(reach.left, -u); reach.top = Math.max(reach.top, v); reach.bottom = Math.max(reach.bottom, -v);
    reach.one = Math.max(reach.one, Math.abs(-u * s + v * c)); reach.two = Math.max(reach.two, Math.abs(u * c + v * s));
  }));
  const result = {
    area: total.a, perimeter: total.length, centroid, ix, iy, ixy, ip: ix + iy, i1, i2, angle: angle * 180 / Math.PI,
    rx: Math.sqrt(ix / total.a), ry: Math.sqrt(iy / total.a),
    sxTop: ix / reach.top, sxBottom: ix / reach.bottom, syLeft: iy / reach.left, syRight: iy / reach.right,
    s1: i1 / reach.one, s2: i2 / reach.two, reach, exact, regionCount: regions.length, holeCount: sampled.reduce((n, r) => n + r.holes.length, 0), loops: sampled, torsion: null,
  };
  if (torsion) {
    const parts = sampled.map((r) => torsionConstant(r, cells));
    result.torsionUnresolved = parts.some((part) => part.j === null);
    if (!result.torsionUnresolved) result.torsion = parts.reduce((sum, r) => ({ j: sum.j + r.j, cells: Math.min(sum.cells, r.cells) }), { j: 0, cells: Infinity });
  }
  return result;
}

/* Sides [long, short] of a plain rectangle in any position, or null. */
function rectangleSides({ outer, holes }) {
  const p = holes.length ? [] : dropCollinear(outer); if (p.length !== 4) return null;
  const side = p.map((a, i) => ({ u: p[(i + 1) % 4].u - a.u, v: p[(i + 1) % 4].v - a.v })), length = side.map((s) => Math.hypot(s.u, s.v));
  if (side.some((s, i) => Math.abs(s.u * side[(i + 1) % 4].u + s.v * side[(i + 1) % 4].v) > 1e-6 * length[i] * length[(i + 1) % 4])) return null;
  return [Math.max(length[0], length[1]), Math.min(length[0], length[1])];
}
/* Saint-Venant's series for a rectangle a × b, a ≥ b. */
export function rectangleTorsion(a, b) {
  let sum = 0; for (let n = 1; n < 60; n += 2) sum += Math.tanh(n * Math.PI * a / 2 / b) / n ** 5;
  return a * b ** 3 / 3 * (1 - 192 * b / (Math.PI ** 5 * a) * sum);
}

/* Narrowest material between two outlines of a region with holes. */
function loopGap(loops) {
  const away = (p, a, b) => { const du = b.u - a.u, dv = b.v - a.v, t = Math.max(0, Math.min(1, ((p.u - a.u) * du + (p.v - a.v) * dv) / (du * du + dv * dv || 1))); return Math.hypot(p.u - a.u - du * t, p.v - a.v - dv * t); };
  let gap = Infinity;
  loops.forEach((one, i) => loops.forEach((two, k) => { if (i !== k) for (const p of one) two.forEach((a, n) => { gap = Math.min(gap, away(p, a, two[(n + 1) % two.length])); }); }));
  return gap;
}

/* Saint-Venant torsion constant from Prandtl's stress function on a grid:
   ∇²φ = -2 in the material, φ = 0 on the outline, φ constant over each hole
   (one unknown, loaded with twice the hole's area), J = 2∫φ. Links that cross
   the outline use the true distance to it. An approximation: `cells` is the
   number of cells across the average wall. With too few of them the figure can
   be zero or twice the truth, so `j` is null: an open shape needs 5 for 5%, a
   closed tube, whose J comes from the area it encloses, 2. */
export function torsionConstant(region, cells = 160) {
  const plain = rectangleSides(region); if (plain) return { j: rectangleTorsion(...plain), cells: Infinity };
  const loops = [region.outer, ...region.holes];
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  region.outer.forEach((p) => { u0 = Math.min(u0, p.u); u1 = Math.max(u1, p.u); v0 = Math.min(v0, p.v); v1 = Math.max(v1, p.v); });
  const solve = (n) => {
    const h = Math.max(u1 - u0, v1 - v0) / n;
    // Offset the grid so symmetric outlines do not run along a grid line.
    const nu = Math.ceil((u1 - u0) / h) + 1, nv = Math.ceil((v1 - v0) / h) + 1, su = u0 - (nu * h - (u1 - u0)) / 2 + h / 2, sv = v0 - (nv * h - (v1 - v0)) / 2 + h / 2;
    const crossings = (along, across, lines, start) => {
      const rows = Array.from({ length: lines }, () => []);
      loops.forEach((loop, id) => loop.forEach((p, i) => {
        const q = loop[(i + 1) % loop.length], a = p[across], b = q[across];
        if (a === b) return;
        for (let k = Math.max(0, Math.ceil((Math.min(a, b) - start) / h - 1e-12)); k < lines && start + k * h < Math.max(a, b); k++) {
          const y = start + k * h; if (y < Math.min(a, b)) continue;
          rows[k].push([p[along] + (q[along] - p[along]) * (y - a) / (b - a), id]);
        }
      }));
      rows.forEach((row) => row.sort((x, y) => x[0] - y[0]));
      return rows;
    };
    const rows = crossings("u", "v", nv, sv), columns = crossings("v", "u", nu, su);
    const node = new Int32Array(nu * nv).fill(-1);       // -1 outside, -2-k inside hole k, ≥0 unknown
    let unknowns = region.holes.length;
    rows.forEach((row, j) => {
      for (let i = 0, at = 0, inside = new Set(); i < nu; i++) {
        while (at < row.length && row[at][0] <= su + i * h) { const id = row[at++][1]; if (inside.has(id)) inside.delete(id); else inside.add(id); }
        if (!inside.has(0)) continue;
        const hole = [...inside].find((id) => id > 0);
        node[j * nu + i] = hole ? -1 - hole : unknowns++;
      }
    });
    const diagonal = new Float64Array(unknowns), b = new Float64Array(unknowns), weight = new Float64Array(unknowns), links = [[], [], []];
    const index = (value) => value >= 0 ? value : value === -1 ? -1 : -2 - value;
    const connect = (p, q, row, x) => {
      const a = index(p), c = index(q);
      if (a < 0 && c < 0 || p < 0 && q < 0) return;
      let gap = 1;
      if (p < 0 || q < 0) {
        const cut = row.filter((r) => r[0] >= x - 1e-12 * h && r[0] <= x + h * (1 + 1e-12)), from = p < 0 ? x + h : x;
        const near = cut.length ? Math.min(...cut.map((r) => Math.abs(r[0] - from))) : h;
        gap = Math.max(near / h, 1e-3);
      }
      const g = 1 / gap;
      if (a >= 0) diagonal[a] += g; if (c >= 0) diagonal[c] += g;
      if (a >= 0 && c >= 0) { links[0].push(a); links[1].push(c); links[2].push(g); }
    };
    for (let j = 0; j < nv; j++) for (let i = -1; i < nu; i++) connect(i < 0 ? -1 : node[j * nu + i], i + 1 < nu ? node[j * nu + i + 1] : -1, rows[j], su + i * h);
    for (let i = 0; i < nu; i++) for (let j = -1; j < nv; j++) connect(j < 0 ? -1 : node[j * nu + i], j + 1 < nv ? node[(j + 1) * nu + i] : -1, columns[i], sv + j * h);
    for (const value of node) { const k = index(value); if (k >= 0) weight[k] += h * h; }
    // A hole smaller than a cell still exists: keep its unknown well posed.
    for (let k = 0; k < unknowns; k++) { if (!diagonal[k]) diagonal[k] = 1; b[k] = 2 * weight[k]; }
    const x = conjugateGradient(diagonal, links, b);
    let j = 0; for (let k = 0; k < unknowns; k++) j += 2 * x[k] * weight[k];
    return j;
  };
  // Refine until the walls hold enough cells, or the grid reaches its budget.
  let n = cells;
  const wall = 2 * (polygonArea(region.outer) - region.holes.reduce((s, h) => s + polygonArea(h), 0)) / loops.reduce((s, l) => s + polygonLength(l), 0);
  const size = Math.max(u1 - u0, v1 - v0), across = wall / (size / n);
  if (across < 10) n = Math.max(cells, Math.min(900, Math.ceil(cells * 10 / Math.max(across, 0.5))));
  const found = wall / (size / n), tube = region.holes.reduce((s, h) => s + polygonArea(h), 0) > polygonArea(region.outer) / 4;
  if (found < (tube ? 2 : 5) || region.holes.length && loopGap(loops) / (size / n) < 2) return { j: null, cells: found };
  return { j: solve(n), cells: found };
}

const polygonArea = (p) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.u * b.v - b.u * a.v; }, 0)) / 2;
const polygonLength = (p) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + Math.hypot(b.u - a.u, b.v - a.v); }, 0);

function conjugateGradient(diagonal, [from, to, g], b) {
  const n = b.length, x = new Float64Array(n), r = Float64Array.from(b), z = r.map((v, i) => v / diagonal[i]), p = Float64Array.from(z), q = new Float64Array(n);
  let rz = 0, start = 0; for (let i = 0; i < n; i++) rz += r[i] * z[i]; start = rz;
  for (let round = 0; round < 6000 && rz > start * 1e-16; round++) {
    for (let i = 0; i < n; i++) q[i] = diagonal[i] * p[i];
    for (let k = 0; k < g.length; k++) { q[from[k]] -= g[k] * p[to[k]]; q[to[k]] -= g[k] * p[from[k]]; }
    let pq = 0; for (let i = 0; i < n; i++) pq += p[i] * q[i];
    if (!(pq > 0)) break;
    const step = rz / pq; let next = 0;
    for (let i = 0; i < n; i++) { x[i] += step * p[i]; r[i] -= step * q[i]; next += r[i] * r[i] / diagonal[i]; }
    const beta = next / rz; rz = next;
    for (let i = 0; i < n; i++) p[i] = r[i] / diagonal[i] + beta * p[i];
  }
  return x;
}

/* Cut a triangle soup with the plane normal·p = offset. Returns closed loops in
   the plane's (u, v) coordinates nested into regions, and the open chains a
   non-watertight mesh leaves (they enclose nothing and are only reported). */
export function sliceMesh(positions, frame) {
  const { origin, u: U, v: V, normal: N } = frame, dot = (a, i) => a[0] * positions[i] + a[1] * positions[i + 1] + a[2] * positions[i + 2];
  const offset = N[0] * origin[0] + N[1] * origin[1] + N[2] * origin[2], ids = new Map(), count = positions.length / 3;
  let size = 0; for (let i = 0; i < positions.length; i++) size = Math.max(size, Math.abs(positions[i] - origin[i % 3]));
  const step = size * 1e-9 || 1, vertex = new Int32Array(count), side = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const key = Math.round(positions[i * 3] / step / 64) + "," + Math.round(positions[i * 3 + 1] / step / 64) + "," + Math.round(positions[i * 3 + 2] / step / 64);
    if (!ids.has(key)) ids.set(key, i);
    vertex[i] = ids.get(key); side[i] = vertex[i] === i ? dot(N, i * 3) - offset : side[vertex[i]];
  }
  const next = new Map(), at = new Map();
  const cross = (a, b) => {
    const lo = Math.min(a, b), hi = Math.max(a, b), key = lo * count + hi;
    if (!at.has(key)) {
      const t = side[lo] / (side[lo] - side[hi]), p = [0, 1, 2].map((k) => positions[lo * 3 + k] + (positions[hi * 3 + k] - positions[lo * 3 + k]) * t - origin[k]);
      at.set(key, { u: p[0] * U[0] + p[1] * U[1] + p[2] * U[2], v: p[0] * V[0] + p[1] * V[1] + p[2] * V[2] });
    }
    return key;
  };
  for (let t = 0; t < count; t += 3) {
    let up = -1, down = -1;
    for (let k = 0; k < 3; k++) {
      const a = vertex[t + k], b = vertex[t + (k + 1) % 3];
      if (a === b) continue;
      if (side[a] < 0 && side[b] >= 0) up = cross(a, b); else if (side[a] >= 0 && side[b] < 0) down = cross(a, b);
    }
    if (up >= 0 && down >= 0) { if (next.has(down)) next.get(down).push(up); else next.set(down, [up]); }
  }
  const loops = []; let open = 0;
  for (const [start, list] of next) while (list.length) {
    const keys = [start]; let key = list.pop();
    while (key !== start && next.get(key)?.length) { keys.push(key); key = next.get(key).pop(); }
    if (key !== start) { open++; continue; }
    const points = keys.map((k) => at.get(k)).filter((p, i, all) => { const q = all[(i + 1) % all.length]; return Math.hypot(p.u - q.u, p.v - q.v) > step; });
    if (points.length > 2 && polygonArea(points) > size * size * 1e-12) loops.push(dropCollinear(points));
  }
  return { regions: nestLoops(loops), open };
}

function dropCollinear(points) {
  const out = points.filter((p, i) => {
    const a = points[(i + points.length - 1) % points.length], b = points[(i + 1) % points.length];
    const cross = (p.u - a.u) * (b.v - p.v) - (p.v - a.v) * (b.u - p.u), length = Math.hypot(b.u - a.u, b.v - a.v);
    return Math.abs(cross) > 1e-9 * length * length || (p.u - a.u) * (b.u - p.u) + (p.v - a.v) * (b.v - p.v) < 0;
  });
  return out.length > 2 ? out : points;
}

const insideLoop = (q, loop) => { let odd = false; for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) { const a = loop[i], b = loop[j]; if ((a.v > q.v) !== (b.v > q.v) && q.u < (b.u - a.u) * (q.v - a.v) / (b.v - a.v) + a.u) odd = !odd; } return odd; };

export function nestLoops(loops) {
  const sorted = loops.map((points) => ({ points, area: polygonArea(points), depth: 0, holes: [] })).sort((a, b) => b.area - a.area);
  sorted.forEach((loop, i) => {
    // Majority vote over the outline: one shared vertex must not decide nesting.
    const probe = loop.points.filter((_, k) => k % Math.ceil(loop.points.length / 9) === 0).map((p) => { const k = loop.points.indexOf(p), q = loop.points[(k + 1) % loop.points.length]; return { u: (p.u + q.u) / 2, v: (p.v + q.v) / 2 }; });
    const parents = sorted.slice(0, i).filter((other) => probe.filter((q) => insideLoop(q, other.points)).length * 2 > probe.length);
    loop.depth = parents.length;
    if (loop.depth % 2) parents.at(-1).holes.push(loop);
  });
  return sorted.filter((loop) => loop.depth % 2 === 0).map((loop) => ({ outer: { points: loop.points, sampled: true }, holes: loop.holes.map((hole) => ({ points: hole.points, sampled: true })) }));
}
