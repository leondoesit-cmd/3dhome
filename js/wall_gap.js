// Finished wall strips shared by furniture placement and clear-width measurements.
import { WALL_H, WALL_T } from "./state.js";
import { normalizeWallKind, normalizeWallProfile, wallCurveGeom, wallProfileHeight } from "./wall_curves.js";
import { wallLocationOffset, wallReferenceOffset, BUILTIN_WALL_TYPES } from "./wall_types.js";

// Signed centre offset from the saved node line, along the a->b normal.
// Resolve the assembly on a copy since the datum reader normalizes its input.
export function finishedWallFaces(state, wall, geometry = wallCurveGeom(wall, state.nodes)) {
  const id = wall.wallTypeId || wall.typeId || wall.type;
  const layers = wall.layers?.length ? wall.layers :
    (state.wallTypes?.find(t => t.id === id) || BUILTIN_WALL_TYPES.find(t => t.id === id))?.layers;
  const thickness = layers?.reduce((n,l) => n + Number(l.thickness), 0) ?? wall.thickness ?? wall.t ?? WALL_T;
  const copy = { ...wall, thickness };
  const offset = geometry?.kind === "arc" ? 0 : wallLocationOffset(copy,state);
  const datum = wall.datum != null && wall.datum !== "center"
    ? wallReferenceOffset(structuredClone(copy), { walls: [], wallTypes: structuredClone(state.wallTypes || []) }) : 0;
  return { thickness, offset: offset - datum };
}

function wallFaceSegments(state, spans = [], gaps = new Map()) {
  var out = [];
  if (!state.walls?.length) return out;
  const bottom = spans.length ? Math.min(...spans.map(span => span.lo)) : -Infinity;
  if (spans.length && spans.every(span => span.hi <= 0 && span.lo < 0)) return out;
  state.walls.forEach(function (w) {
    const g = wallCurveGeom(w, state.nodes || []);
    if (!g || !isFinite(g.L) || g.L <= 0) return;
    const kind = normalizeWallKind(w);
    const top = kind === "half" ? w.halfHeight ?? w.capHeight ?? w.height ?? 110
      : kind === "railing" ? w.railingHeight ?? w.railHeight ?? w.height ?? 100 : w.height ?? WALL_H;
    if (bottom >= top) return;
    const { thickness: t, offset } = finishedWallFaces(state, w, g);
    const datum = -offset, phys = w.physical !== false && kind !== "roomDivider";
    const curve = g.curve || (g.kind === "arc" ? g : null);
    function point(s) {
      if (!curve) return { x: g.a.x + g.ux*s + g.uz*datum, z: g.a.z + g.uz*s - g.ux*datum };
      const angle = curve.startAngle + curve.sweep * s / g.L;
      const radius = curve.radius + Math.sign(curve.sweep) * datum;
      return { x: curve.center.x + Math.cos(angle)*radius, z: curve.center.z + Math.sin(angle)*radius };
    }
    const holes = gaps.get(String(w.id)) || [];
    const shaped = w.profile || w.wallProfile || w.heightProfile ? { ...w, length: g.L } : null;
    const profile = shaped ? normalizeWallProfile(shaped) : [];
    if (!curve && !holes.length && !profile.length) {
      out.push({ id: w.id, a: {x:g.a.x + g.uz*datum, z:g.a.z - g.ux*datum},
        b: {x:g.b.x + g.uz*datum, z:g.b.z - g.ux*datum}, t, physical: phys });
      return;
    }
    const radius = curve ? curve.radius + Math.sign(curve.sweep) * datum : 0;
    // Aim for half a millimetre between arc and chord. The conservative
    // strip below still encloses the surface on very large arcs at the cap.
    const halfAngle = curve ? Math.acos(Math.max(-1, 1 - 0.05 / Math.max(0.05, radius))) : 0;
    const steps = curve ? Math.min(512, Math.max(4, Math.ceil(Math.abs(curve.sweep) / (2 * halfAngle)))) : 1;
    const cuts = Array.from({ length: steps + 1 }, (_, i) => g.L * i / steps);
    let run;
    for (const [a,b] of holes) cuts.push(Math.max(0,a), Math.min(g.L,b));
    if (profile.length) {
      const controls = [0, ...profile.map(p => p.s), g.L];
      for (let i = 1; i < controls.length; i++) {
        const a = controls[i-1], b = controls[i];
        const ha = wallProfileHeight(shaped, a, top);
        const hb = wallProfileHeight(shaped, b, top);
        cuts.push(b);
        if ((ha-bottom)*(hb-bottom)<0) cuts.push(a + (b-a)*(bottom-ha)/(hb-ha));
      }
    }
    cuts.sort((a,b) => a-b);
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i-1], b = cuts[i], mid = (a+b)/2;
      if (a < 0 || b > g.L || b <= a) continue;
      if (holes.some(([lo,hi]) => lo < mid && mid < hi) ||
          (profile.length && bottom >= wallProfileHeight(shaped, mid, top))) {
        run = null;
        continue;
      }
      const seg = { id: w.id, a: point(a), b: point(b), t, physical: phys };
      if (profile.length) {
        seg.heightStart = a > 0 && wallProfileHeight(shaped,a,top) <= bottom + 1e-6;
        seg.heightEnd = b < g.L && wallProfileHeight(shaped,b,top) <= bottom + 1e-6;
      }
      if (curve) {
        const arc = Math.abs(curve.sweep) * (b - a) / (2 * g.L);
        const sag = radius * (1 - Math.cos(arc));
        const angle = curve.startAngle + curve.sweep * mid / g.L;
        const nx = Math.cos(angle), nz = Math.sin(angle);
        const end = t / 2 * Math.sin(arc) * Math.sign(curve.sweep);
        seg.a.x += nx*sag/2 + nz*end;
        seg.a.z += nz*sag/2 - nx*end;
        seg.b.x += nx*sag/2 - nz*end;
        seg.b.z += nz*sag/2 + nx*end;
        run ??= { start:a, end:b };
        run.end = b;
        if (seg.heightStart) run.heightStart = true;
        if (seg.heightEnd) run.heightEnd = true;
        Object.assign(seg, { t: t+sag, station:a, endStation:b, curve, radius, thickness:t, run });
      }
      const previous = out.at(-1);
      if (!curve && previous?.id === w.id && previous.b.x === seg.a.x && previous.b.z === seg.a.z) {
        previous.b = seg.b;
        previous.heightEnd = seg.heightEnd;
        continue;
      }
      out.push(seg);
    }
  });
  return out;
}

export { wallFaceSegments };

const EPS = 1e-6;
const PARALLEL = Math.cos(5 * Math.PI / 180);
const validPoint = p => Number.isFinite(p?.x) && Number.isFinite(p?.z);
const idOf = wall => wall?.id ?? wall;
const same = (a, b) => String(idOf(a)) === String(idOf(b));
const fail = (reason, wallIds = []) => ({ ok: false, reason, wallIds, gap: null });

// Accept planner walls, plain chord strips, or the prepared drag segments.
export function gapSegments(state) {
  const walls = state.walls || [];
  const strips = walls.some(w => w.ux == null && !validPoint(w.a)) ? wallFaceSegments(state) : walls;
  return strips.filter(w => w.physical !== false && w.kind !== "roomDivider").map(w => {
    if (w.nx != null && w.ax != null) return w;
    if (!validPoint(w.a) || !validPoint(w.b)) return null;
    const dx = w.b.x - w.a.x, dz = w.b.z - w.a.z, L = Math.hypot(dx, dz);
    const ux = dx / L, uz = dz / L;
    return { id: w.id, ax: w.a.x, az: w.a.z, ux, uz, nx: -uz, nz: ux, L,
      ...(w.heightStart && {heightStart:true}), ...(w.heightEnd && {heightEnd:true}),
      ...(w.curve && {curve:w.curve, radius:w.radius, thickness:w.thickness,
        run:w.run, station:w.station, endStation:w.endStation}),
      t: Math.max(0, w.t ?? w.thickness ?? WALL_T) };
  }).filter(w => w?.L > EPS);
}

// Intersect a line with the *face*, checking the station there, not on the axis.
function faceHit(w, point, dir) {
  const dot = w.nx * dir.x + w.nz * dir.z;
  if (Math.abs(dot) < EPS) return null;
  const dx = point.x - w.ax, dz = point.z - w.az;
  const offset = dx * w.nx + dz * w.nz;
  const side = offset < 0 ? -1 : 1;
  if (w.curve) {
    const {curve} = w;
    const x = point.x - curve.center.x, z = point.z - curve.center.z;
    const radius = w.radius - side * Math.sign(curve.sweep) * w.thickness / 2;
    const along = x * dir.x + z * dir.z;
    const delta = radius ** 2 - (x * dir.z - z * dir.x) ** 2;
    if (radius <= 0 || delta < 0) return null;
    const distance = -along + (along < 0 ? -1 : 1) * Math.sqrt(delta);
    const hit = { x: point.x + dir.x * distance, z: point.z + dir.z * distance };
    const angle = Math.atan2(hit.z - curve.center.z, hit.x - curve.center.x);
    const turn = (angle - curve.startAngle) * Math.sign(curve.sweep);
    const tau = 2 * Math.PI;
    const station = Math.abs(turn) < EPS ? 0 : ((turn + tau) % tau) * curve.radius;
    if (station < w.station - EPS || station > w.endStation + EPS) return null;
    return { wall:w, side, distance, station, ...hit };
  }
  const distance = (side * w.t / 2 - offset) / dot;
  const station = (dx + distance * dir.x) * w.ux + (dz + distance * dir.z) * w.uz;
  if (station < -EPS || station > w.L + EPS) return null;
  return { wall: w, side, distance, station, x: point.x + dir.x * distance, z: point.z + dir.z * distance };
}

function measure(walls, point, direction) {
  const length = Math.hypot(direction.x, direction.z);
  if (!(length > EPS)) return fail("direction");
  const dir = { x: direction.x / length, z: direction.z / length };
  let left, right;
  for (const w of walls) {
    const hit = faceHit(w, point, dir);
    if (!hit) continue;
    const along = hit.side * (w.nx * dir.x + w.nz * dir.z);
    if (along > 0 && (!left || hit.distance > left.distance)) left = hit;
    if (along < 0 && (!right || hit.distance < right.distance)) right = hit;
  }
  const wallIds = [left, right].filter(Boolean).map(h => h.wall.id);
  if (!left || !right || same(left.wall, right.wall)) return fail("missing", wallIds);
  const gap = right.distance - left.distance;
  if (gap <= EPS || left.distance > EPS || right.distance < -EPS) return fail("overlap", wallIds);
  return { ok: true, reason: null, gap, wallIds, direction: dir, faces: [left, right] };
}

// A chosen pair must have a common run at the pick. Reverse wall endpoints
// are equivalent. Use the first wall's normal so a skew pair measures locally.
function chosenPair(a, b, point) {
  const ids = [a.id, b.id];
  if (Math.abs(a.ux * b.ux + a.uz * b.uz) < PARALLEL) return fail("parallel", ids);
  if (a.curve || b.curve) {
    const axis = a.curve ? b : a;
    return measure([a,b],point,{x:axis.nx,z:axis.nz});
  }
  const start = (b.ax - a.ax) * a.ux + (b.az - a.az) * a.uz;
  const end = start + b.L * (b.ux * a.ux + b.uz * a.uz);
  const lo = Math.max(0, Math.min(start, end)), hi = Math.min(a.L, Math.max(start, end));
  if (hi - lo <= EPS) return fail("span", ids);
  const s = (point.x - a.ax) * a.ux + (point.z - a.az) * a.uz;
  if (s < lo - EPS || s > hi + EPS) return fail("span", ids);
  const result = measure([a, b], point, { x: a.nx, z: a.nz });
  return result.ok ? result : fail("facing", ids);
}

// Openings are deliberately ignored: this measures the finished wall lines.
export function gapBetween(state, point, wallA, wallB) {
  if (!validPoint(point)) return fail("point");
  if (wallA == null || wallB == null || same(wallA, wallB)) return fail("walls");
  const walls = gapSegments(state);
  const first = walls.filter(w => same(w, wallA)), second = walls.filter(w => same(w, wallB));
  let result = fail("missing");
  for (const a of first) {
    for (const b of second) {
      const pair = chosenPair(a, b, point);
      if (pair.ok) return pair;
      if (pair.reason !== "parallel" || result.reason === "missing") result = pair;
    }
  }
  return result;
}

export function gapAt(state, point, direction, wallB) {
  if (!validPoint(point)) return fail("point");
  if (wallB != null) return gapBetween(state, point, direction, wallB);
  if (direction?.wallA != null) return gapBetween(state, point, direction.wallA, direction.wallB);
  if (!validPoint(direction)) return fail("direction");
  return measure(gapSegments(state), point, direction);
}
