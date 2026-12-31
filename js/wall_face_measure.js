// Distances are in plan centimetres. Sides are signed against each wall's
// own a->b normal, even when the two segments run in opposite directions.
import { wallCurveGeom } from "./wall_curves.js";
import { finishedWallFaces } from "./wall_gap.js";
import { planWallEdit } from "./wall_solve_plan.js";

function line(state, wall) {
  const w = typeof wall === "object" ? wall : state.walls.find(q => q.id === wall);
  if (!w) return null;
  const g = wallCurveGeom(w, state.nodes);
  if (!g || g.kind === "arc" || !g.L) return null;
  const { thickness, offset } = finishedWallFaces(state, w, g);
  if (!(thickness > 0)) return null;
  const ux = (g.b.x - g.a.x) / g.L, uz = (g.b.z - g.a.z) / g.L;
  return { w, a: g.a, b: g.b, ux, uz, length: g.L, offset, half: thickness / 2 };
}

function surface(g, side) {
  const d = g.offset + side * g.half;
  return { x: g.a.x - g.uz * d, z: g.a.z + g.ux * d };
}

const along = (g, p) => (p.x - g.a.x) * g.ux + (p.z - g.a.z) * g.uz;
const across = (g, p) => (p.z - g.a.z) * g.ux - (p.x - g.a.x) * g.uz;

// at is a station along A or a world point projected onto A. With no
// station, return the range over the common span for a tapered gap.
export function faceGap(state, wallA, wallB, at) {
  const a = line(state, wallA), b = line(state, wallB);
  if (!a || !b || a.w.id === b.w.id) return null;
  const dot = a.ux * b.ux + a.uz * b.uz, cross = a.ux * b.uz - a.uz * b.ux;
  if (Math.abs(dot) < Math.cos(15 * Math.PI / 180)) return null;
  const side = Math.sign(across(a, surface(b, 0)) + cross * b.length / 2 - a.offset);
  const face = surface(b, -side * Math.sign(dot));
  const start = along(a, face), end = start + dot * b.length;
  const lo = Math.max(0, Math.min(start, end)), hi = Math.min(a.length, Math.max(start, end));
  if (hi <= lo) return null;
  const gap = s => side * (across(a, face) + (s - start) * cross / dot - a.offset) - a.half;
  const first = gap(lo), last = gap(hi);
  if (Math.min(first, last) < -1e-8) return null;
  if (at != null) {
    const station = typeof at === "number" ? at : along(a, at);
    return station >= lo && station <= hi ? Math.max(0, gap(station)) : null;
  }
  if (Math.abs(cross) < 1e-10) return Math.max(0, first);
  return { min: Math.max(0, Math.min(first, last)), max: Math.max(first, last) };
}

export function planAlignWall(state, wallId, target, { by = "face", side = -1, split, anchored = [] } = {}) {
  const a = line(state, wallId);
  const point = Number.isFinite(target?.x) && Number.isFinite(target?.z);
  const b = point ? null : line(state, target?.wall ?? target);
  const invalid = () => planWallEdit(state, { move: [{ node: -1 }] });
  if (!a || (!point && !b) || b?.w.id === wallId) return invalid();
  const sign = by === "centre" ? 0 : side === 1 ? 1 : -1;
  const dot = b ? a.ux * b.ux + a.uz * b.uz : 1;
  if (Math.abs(dot) < Math.cos(15 * Math.PI / 180)) return invalid();
  const targetSide = sign && (target?.side ?? sign * Math.sign(dot));
  const p = point ? target : surface(b, targetSide);
  const normal = b || a;
  const delta = across(normal, p) - across(normal, surface(a, sign));
  const dx = -normal.uz * delta, dz = normal.ux * delta;
  const options = { anchored: b ? [...anchored, b.w.id] : anchored };
  if (split) {
    const at = typeof split === "number" ? split : split.at;
    const part = split.part ?? (a.a.x <= a.b.x ? "a" : "b");
    return planWallEdit(state, { split: { wall: wallId, at, part, dx, dz } }, options);
  }
  // A collinear continuation shares the target's node. Hang the requested
  // face on that line instead of moving the shared corner or breaking it.
  if (b && [a.w.a, a.w.b].some(i => i === b.w.a || i === b.w.b)) {
    const sideOnNode = Math.abs(b.offset + targetSide * b.half) < 1e-7;
    if (sideOnNode && Math.abs(dot) > 0.99999) {
      const fields = { loc: sign ? "face" : "center", dimSide: sign,
        datum: sign ? b.w.datum ?? (sign === 1 ? "side-b" : "side-a") : "center", coreFace: false };
      return planWallEdit(state, { wall: { id: wallId, fields } }, options);
    }
  }
  const move = [a.w.a, a.w.b].map(node => {
    const n = state.nodes[node];
    const shift = b ? across(b, p) - across(b, n) - dot * (a.offset + sign * a.half) : delta;
    return { node, x: n.x - normal.uz * shift, z: n.z + normal.ux * shift };
  });
  return planWallEdit(state, { move, activeWalls: [wallId] }, options);
}
