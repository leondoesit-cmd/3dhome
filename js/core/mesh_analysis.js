// Draft, wall-thickness and print-overhang analyses over world-space triangles.
//
// A mesh here is { positions, faces, bodies, faceNames }: 9 coordinates per
// triangle (centimetres, Y up), the CAD face and the body each belongs to.
// Results carry their own refined triangles, one value per triangle, so the
// viewport can colour exactly what was measured.
//
// Every analysis is a generator that yields its progress (0..1). The worker
// steps it and can stop between steps; the plain functions run it to the end.
import { buildBvh, closestPoint, raycast } from "./mesh_bvh.js";

const finish = (steps) => { for (;;) { const step = steps.next(); if (step.done) return step.value; } };
const STRIDE = 500;

export const NO_VALUE = -1;
const DEG = 180 / Math.PI;
const unit = (v) => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

export function triangleFrame(p, at) {
  const ux = p[at + 3] - p[at], uy = p[at + 4] - p[at + 1], uz = p[at + 5] - p[at + 2], vx = p[at + 6] - p[at], vy = p[at + 7] - p[at + 1], vz = p[at + 8] - p[at + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
  return { normal: l ? [nx / l, ny / l, nz / l] : [0, 0, 0], area: l / 2, center: [(p[at] + p[at + 3] + p[at + 6]) / 3, (p[at + 1] + p[at + 4] + p[at + 7]) / 3, (p[at + 2] + p[at + 5] + p[at + 8]) / 3] };
}

export function meshExtents(p) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) { const k = i % 3; if (p[i] < lo[k]) lo[k] = p[i]; if (p[i] > hi[k]) hi[k] = p[i]; }
  return { lo, hi, size: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) };
}

/* Split long triangles so a flat 2-triangle face still gets a map. Edges are
   halved longest-first; the target edge grows until the budget holds. */
export function refineMesh(mesh, { target, budget = 60000 } = {}) {
  const p = mesh.positions, count = p.length / 9;
  let edge = target || meshExtents(p).size / 60;
  const cost = (limit) => {
    let total = 0;
    for (let t = 0; t < count; t++) {
      const a = t * 9, longest = Math.max(Math.hypot(p[a] - p[a + 3], p[a + 1] - p[a + 4], p[a + 2] - p[a + 5]), Math.hypot(p[a + 3] - p[a + 6], p[a + 4] - p[a + 7], p[a + 5] - p[a + 8]), Math.hypot(p[a + 6] - p[a], p[a + 7] - p[a + 1], p[a + 8] - p[a + 2]));
      const area = triangleFrame(p, a).area;
      total += longest <= limit ? 1 : Math.max(1, Math.min(longest / limit * longest / limit, 3 * area / (limit * limit) + 2 * longest / limit));
    }
    return total;
  };
  while (cost(edge) > Math.max(budget, count * 1.2)) edge *= 1.25;
  const positions = [], faces = [], bodies = [], parents = [];
  const stack = [];
  for (let t = 0; t < count; t++) {
    stack.push(Array.from(p.subarray ? p.subarray(t * 9, t * 9 + 9) : p.slice(t * 9, t * 9 + 9)));
    while (stack.length) {
      const v = stack.pop(), lengths = [0, 1, 2].map((k) => { const a = k * 3, b = (k + 1) % 3 * 3; return Math.hypot(v[a] - v[b], v[a + 1] - v[b + 1], v[a + 2] - v[b + 2]); });
      const k = lengths.indexOf(Math.max(...lengths));
      if (lengths[k] <= edge) { for (const x of v) positions.push(x); faces.push(mesh.faces?.[t] ?? 0); bodies.push(mesh.bodies?.[t] ?? 0); parents.push(t); continue; }
      const a = v.slice(k * 3, k * 3 + 3), b = v.slice((k + 1) % 3 * 3, (k + 1) % 3 * 3 + 3), c = v.slice((k + 2) % 3 * 3, (k + 2) % 3 * 3 + 3), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      stack.push([...a, ...m, ...c], [...m, ...b, ...c]);
    }
  }
  return { positions: Float64Array.from(positions), faces: Int32Array.from(faces), bodies: Int32Array.from(bodies), parents: Int32Array.from(parents), edge };
}

export const DRAFT_CLASS = { positive: 0, needs: 1, negative: 2, undercut: 3 };

/* One search tree per body. Each is measured against itself: a neighbour's face
   is neither this wall's far side nor what stops this body leaving its mould. */
function bodyTrees(mesh) {
  const trees = new Map(), source = mesh.positions;
  for (let t = 0; t < source.length / 9; t++) { const body = mesh.bodies?.[t] ?? 0; if (!trees.has(body)) trees.set(body, []); trees.get(body).push(t); }
  for (const [body, list] of trees) {
    const own = new Float64Array(list.length * 9), normals = new Float64Array(list.length * 3);
    list.forEach((t, i) => { for (let k = 0; k < 9; k++) own[i * 9 + k] = source[t * 9 + k]; normals.set(triangleFrame(source, t * 9).normal, i * 3); });
    trees.set(body, { bvh: buildBvh(own), normals });
  }
  return trees;
}

/* Draft angle = how far a face leans open towards the pull. A face is an
   undercut when the way out of the mould on its own side is blocked by the
   body: +pull for positive faces, -pull for negative, either for walls. */
export const draftAnalysis = (mesh, pull, options) => finish(draftSteps(mesh, pull, options));
export function* draftSteps(mesh, pull, { minDraft = 3, budget = 40000 } = {}) {
  const d = unit(pull), back = d.map((v) => -v), refined = refineMesh(mesh, { budget }), p = refined.positions, count = p.length / 9;
  const trees = bodyTrees(mesh), size = meshExtents(mesh.positions).size, lift = size * 1e-5;
  const values = new Float32Array(count), classes = new Uint8Array(count), faces = new Map(), areas = [0, 0, 0, 0];
  for (let t = 0; t < count; t++) {
    if (t % STRIDE === 0) yield t / count;
    const { normal, area, center } = triangleFrame(p, t * 9);
    if (!area) { classes[t] = DRAFT_CLASS.positive; continue; }
    const angle = Math.asin(Math.max(-1, Math.min(1, normal[0] * d[0] + normal[1] * d[1] + normal[2] * d[2]))) * DEG;
    const start = center.map((v, k) => v + normal[k] * lift * 4);
    const wall = Math.abs(angle) < 1e-3;
    const blocked = (direction) => !!raycast(trees.get(refined.bodies[t]).bvh, start, direction, { from: lift });
    const undercut = wall ? blocked(d) && blocked(back) : blocked(angle > 0 ? d : back);
    values[t] = angle;
    classes[t] = undercut ? DRAFT_CLASS.undercut : Math.abs(angle) < minDraft - 1e-6 ? DRAFT_CLASS.needs : angle > 0 ? DRAFT_CLASS.positive : DRAFT_CLASS.negative;
    areas[classes[t]] += area;
    const id = refined.faces[t], face = faces.get(id) || { face: id, body: refined.bodies[t], area: 0, undercutArea: 0, needsArea: 0, min: Infinity, max: -Infinity, point: null, normal: null, largest: 0 };
    face.area += area; face.min = Math.min(face.min, angle); face.max = Math.max(face.max, angle);
    if (undercut) face.undercutArea += area;
    if (classes[t] === DRAFT_CLASS.needs) face.needsArea += area;
    if (area > face.largest && (undercut || !face.undercutArea)) { face.largest = area; face.point = center; face.normal = normal; }
    faces.set(id, face);
  }
  const list = [...faces.values()].map(({ largest, ...face }) => face);
  return {
    positions: p, values, classes, areas,
    // A few grazing samples on a facet seam are tessellation, not an undercut.
    undercuts: list.filter((f) => f.undercutArea > Math.max(f.area * 0.01, size * size * 1e-8)).sort((a, b) => b.undercutArea - a.undercutArea),
    needsDraft: list.filter((f) => f.needsArea > f.area * 0.01).sort((a, b) => b.needsArea - a.needsArea),
  };
}

/* Diameter of the largest ball that fits inside, touching at the sample. Only
   walls facing the sample within 60° of parallel stop the ball: at a square
   edge the neighbouring face would otherwise report every edge as thin. */
function ballThickness(bvh, normals, point, normal, limit) {
  let diameter = limit;
  for (let i = 0; i < 40; i++) {
    const r = diameter / 2, center = point.map((v, k) => v - normal[k] * r);
    const hit = closestPoint(bvh, center, { within: r * (1 - 1e-6), accept: (t) => normals[t * 3] * normal[0] + normals[t * 3 + 1] * normal[1] + normals[t * 3 + 2] * normal[2] < -0.5 });
    if (!hit) break;
    const q = point.map((v, k) => v - hit.point[k]), reach = q[0] * normal[0] + q[1] * normal[1] + q[2] * normal[2];
    if (reach <= 0) break;
    const next = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2]) / reach;
    if (!(next < diameter * (1 - 1e-6))) break;
    diameter = next;
  }
  return diameter;
}

export const THICKNESS_FLAG = { fine: 0, thin: 1, thick: 2 };
export const thicknessAnalysis = (mesh, options) => finish(thicknessSteps(mesh, options));
export function* thicknessSteps(mesh, { method = "ray", min = 0.1, max = Infinity, budget = 60000 } = {}) {
  const refined = refineMesh(mesh, { budget }), p = refined.positions, count = p.length / 9, values = new Float32Array(count).fill(NO_VALUE);
  const size = meshExtents(mesh.positions).size, lift = size * 1e-7;
  const trees = bodyTrees(mesh);
  let total = 0, low = Infinity, high = 0, sum = 0, thin = 0, thick = 0, unknown = 0;
  // Judged once, on the full-precision distance: a wall exactly as thick as the
  // limit passes, and the areas, the list and the map cannot disagree.
  const areas = new Float64Array(count), flags = new Uint8Array(count), slack = (limit) => limit * 1e-6 + size * 2e-7;
  for (let t = 0; t < count; t++) {
    if (t % STRIDE === 0) yield t / count;
    const { normal, area, center } = triangleFrame(p, t * 9);
    if (!area) continue;
    const tree = trees.get(refined.bodies[t]), inward = normal.map((v) => -v);
    const hit = raycast(tree.bvh, center, inward, { from: lift, side: 1 });
    areas[t] = area; total += area;
    if (!hit) { unknown += area; continue; }
    const value = method === "ball" ? ballThickness(tree.bvh, tree.normals, center, normal, hit.distance) : hit.distance;
    values[t] = value; low = Math.min(low, value); high = Math.max(high, value); sum += value * area;
    if (value < min - slack(min)) { flags[t] = THICKNESS_FLAG.thin; thin += area; } else if (max < Infinity && value > max + slack(max)) { flags[t] = THICKNESS_FLAG.thick; thick += area; }
  }
  return { positions: p, values, flags, min: low === Infinity ? null : low, max: low === Infinity ? null : high, mean: total > unknown ? sum / (total - unknown) : null,
    area: total, thinArea: thin, thickArea: thick, unknownArea: unknown, spots: valueSpots(p, values, areas, refined, (t) => flags[t] === THICKNESS_FLAG.thin) };
}

/* Connected patches of samples that satisfy `wanted`, worst first. */
function valueSpots(p, values, areas, refined, wanted) {
  const count = values.length, parent = new Int32Array(count).map((_, i) => i), at = new Map();
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const step = meshExtents(p).size * 1e-7 || 1;
  for (let t = 0; t < count; t++) if (wanted(t)) for (let k = 0; k < 3; k++) {
    const i = t * 9 + k * 3, key = refined.bodies[t] + ":" + Math.round(p[i] / step) + "," + Math.round(p[i + 1] / step) + "," + Math.round(p[i + 2] / step);
    if (at.has(key)) parent[find(t)] = find(at.get(key)); else at.set(key, t);
  }
  const spots = new Map();
  for (let t = 0; t < count; t++) if (wanted(t)) {
    const root = find(t), spot = spots.get(root) || { value: Infinity, area: 0, point: null, normal: null, face: 0, body: refined.bodies[t] };
    spot.area += areas[t];
    if (values[t] < spot.value) { const f = triangleFrame(p, t * 9); spot.value = values[t]; spot.point = f.center; spot.normal = f.normal; spot.face = refined.faces[t]; }
    spots.set(root, spot);
  }
  return [...spots.values()].sort((a, b) => a.value - b.value || b.area - a.area);
}

/* How far a down-facing triangle leans past vertical, in degrees: 0 for a wall,
   90 for a ceiling. The common "45° rule" supports anything beyond 45. */
export const overhangAnalysis = (mesh, up, options) => finish(overhangSteps(mesh, up, options));
export function* overhangSteps(mesh, up, { limit = 45, budget = 40000 } = {}) {
  const d = unit(up), down = d.map((v) => -v), refined = refineMesh(mesh, { budget }), p = refined.positions, count = p.length / 9;
  const height = (q) => q[0] * d[0] + q[1] * d[1] + q[2] * d[2];
  let floor = Infinity, top = -Infinity;
  for (let i = 0; i < p.length; i += 3) { const h = p[i] * d[0] + p[i + 1] * d[1] + p[i + 2] * d[2]; floor = Math.min(floor, h); top = Math.max(top, h); }
  const slack = Math.max((top - floor) * 1e-4, 1e-5), bvh = buildBvh(mesh.positions), values = new Float32Array(count), flags = new Uint8Array(count);
  let area = 0, footprint = 0, volume = 0, contact = 0, worst = 0;
  for (let t = 0; t < count; t++) {
    if (t % STRIDE === 0) yield t / count;
    const f = triangleFrame(p, t * 9), lean = -(f.normal[0] * d[0] + f.normal[1] * d[1] + f.normal[2] * d[2]);
    values[t] = Math.asin(Math.max(-1, Math.min(1, lean))) * DEG;
    if (lean <= 0 || !f.area) continue;
    const h = height(f.center) - floor;
    if (values[t] > 89 && h <= slack) { flags[t] = 2; contact += f.area; continue; }     // resting on the plate
    if (values[t] <= limit + 1e-4) continue;
    flags[t] = 1; area += f.area; footprint += f.area * lean; worst = Math.max(worst, values[t]);
    // Support stands on whatever is below: the plate or the part itself.
    const hit = raycast(bvh, f.center, down, { from: slack });
    volume += f.area * lean * Math.min(hit ? hit.distance : Infinity, h);
  }
  return { positions: p, values, flags, up: d, area, footprint, volume, contact, worst, height: top - floor };
}

function supportCost(frames, points, d, limit) {
  let floor = Infinity, top = -Infinity, area = 0, volume = 0, contact = 0;
  for (let i = 0; i < points.length; i += 3) { const h = points[i] * d[0] + points[i + 1] * d[1] + points[i + 2] * d[2]; if (h < floor) floor = h; if (h > top) top = h; }
  const slack = Math.max((top - floor) * 1e-4, 1e-5), bound = Math.sin(limit / DEG);
  for (const f of frames) {
    const lean = -(f.normal[0] * d[0] + f.normal[1] * d[1] + f.normal[2] * d[2]);
    if (lean <= 0) continue;
    const h = f.center[0] * d[0] + f.center[1] * d[1] + f.center[2] * d[2] - floor;
    if (lean > 0.99985 && h <= slack) contact += f.area;
    else if (lean > bound + 1e-6) { area += f.area; volume += f.area * lean * h; }
  }
  return { up: d, area, volume, contact, height: top - floor };
}

/* Candidate orientations: every large flat side laid on the plate, the 26
   axis/edge/corner directions, then a local search round the best few. */
export const suggestOrientations = (mesh, options) => finish(orientationSteps(mesh, options));
export function* orientationSteps(mesh, { limit = 45, keep = 5, current = [0, 1, 0] } = {}) {
  const p = mesh.positions, frames = [], groups = new Map();
  for (let t = 0; t < p.length / 9; t++) {
    const f = triangleFrame(p, t * 9); if (!f.area) continue;
    const key = f.normal.map((v) => Math.round(v * 200)).join(","), group = groups.get(key);
    if (group) { group.area += f.area; group.center = group.center.map((v, k) => v + (f.center[k] - v) * f.area / group.area); group.spread = Math.max(group.spread, Math.abs(f.normal.reduce((s, v, k) => s + v * (f.center[k] - group.at[k]), 0))); }
    else groups.set(key, { normal: f.normal, area: f.area, center: f.center, at: f.center, spread: 0 });
    frames.push(f);
  }
  // Thousands of facets on a smooth body collapse to their direction groups;
  // coplanar groups keep an exact height, others keep their triangles.
  const planar = [...groups.values()].filter((g) => g.spread < 1e-6), work = frames.length > 20000 && planar.length === groups.size ? planar : frames;
  const candidates = [unit(current)];
  [...groups.values()].sort((a, b) => b.area - a.area).slice(0, 40).forEach((g) => candidates.push(g.normal.map((v) => -v)));
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (x || y || z) candidates.push(unit([x, y, z]));
  const total = frames.reduce((s, f) => s + f.area, 0), size = meshExtents(p).size || 1;
  // Least support first; then less support height, a wider base and a lower print.
  const score = (c) => c.area / total + 0.15 * c.volume / (total * size) - 0.02 * c.contact / total + 0.01 * c.height / size + (c.contact ? 0 : 0.03);
  const seen = [], results = [];
  const evaluate = (d) => {
    if (seen.some((q) => q[0] * d[0] + q[1] * d[1] + q[2] * d[2] > 0.99999)) return null;
    seen.push(d);
    const result = supportCost(work, p, d, limit); result.score = score(result); results.push(result); return result;
  };
  for (const [i, candidate] of candidates.entries()) { yield 0.6 * i / candidates.length; evaluate(candidate); }
  let step = 0.25;
  for (let round = 0; round < 4; round++, step /= 2.5) for (const best of results.slice().sort((a, b) => a.score - b.score).slice(0, 3)) {
    yield 0.6 + 0.1 * round;
    const [x, y, z] = best.up, side = Math.abs(x) < 0.8 ? unit([0, z, -y]) : unit([-z, 0, x]), other = [y * side[2] - z * side[1], z * side[0] - x * side[2], x * side[1] - y * side[0]];
    for (let k = 0; k < 6; k++) { const c = Math.cos(k * Math.PI / 3) * step, s = Math.sin(k * Math.PI / 3) * step; evaluate(unit(best.up.map((v, i) => v + side[i] * c + other[i] * s))); }
  }
  results.sort((a, b) => a.score - b.score);
  const ranked = [];
  for (const r of results) { if (ranked.length >= keep) break; if (ranked.every((q) => q.up[0] * r.up[0] + q.up[1] * r.up[1] + q.up[2] * r.up[2] < 0.94)) ranked.push(r); }
  return { evaluated: results.length, current: results.find((r) => r.up === seen[0]), best: ranked };
}
