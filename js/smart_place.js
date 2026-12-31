import { inRoom } from "./geometry/room_boundary.js";
/* Where a new library piece belongs once it has been dropped near something:
   art centred over the sofa, a rug under the seating, a lamp over the table, a
   curtain on its window, a bedside table at the pillows. Runs after facing and
   wall contact (js/item_orient.js seatNewPiece), so the 3D ghost and the click
   agree. Object snapping off, or the orientation held, leaves the piece where
   it was dropped. A piece that would stand in another one moves to the nearest
   free spot. */
import { S, WALL_T } from "./state.js";
import { detectRooms, wallGeom } from "./geometry.js";
import { FRONT_CLEARANCE, OVERLAY, frontVector } from "./apartment_rules.js";
import { itemVSpan } from "./furniture_api.js";
import { itemCorners } from "./measure.js";
import { seatNewPiece, wallSnapSegments } from "./item_orient.js";
import { prepareWallDrag, preparedWallPoseFits } from "./item_wall_snap.js";
import { polygonsOverlap } from "./placement_resolver.js";

const WALL_ART = new Set(["art", "wallMirror", "clock", "wallShelf"]);
const CEILING = new Set(["ceilingLight", "pendant", "chandelier", "ceilingFan"]);
const TABLES = new Set(["table", "roundTable", "island", "desk", "coffee"]);
const LOOSE = new Set(["chair", "barstool", "officeChair", "stool"]);
const across = (dx, dz, f) => dx * f.z - dz * f.x; // along a piece's width
const ahead = (dx, dz, f) => dx * f.x + dz * f.z;
const local = (host, u, v) => { const f = frontVector(host.rot); return { x: host.x + f.z * u + f.x * v, z: host.z - f.x * u + f.z * v }; };
const nearest = (items, x, z, reach) => items.map(it => ({ it, d: Math.hypot(it.x - x, it.z - z) })).filter(q => q.d <= reach + Math.max(q.it.w, q.it.d) / 2).sort((a, b) => a.d - b.d)[0]?.it || null;

/* On the wall behind the piece: { wall, s, n } or null. */
function wallAt(it) {
  const f = frontVector(it.rot);
  let best = null;
  for (const wall of S.walls) {
    const g = wallGeom(wall);
    if (!g || g.curve || !(g.L > 0) || Math.abs(g.ux * f.x + g.uz * f.z) > 0.02) continue;
    const s = (it.x - g.a.x) * g.ux + (it.z - g.a.z) * g.uz, out = (it.x - g.a.x) * f.x + (it.z - g.a.z) * f.z;
    if (s < -1 || s > g.L + 1 || out < 0 || out > 60) continue;
    if (!best || out < best.out) best = { wall, g, s, out };
  }
  return best;
}
/* Every stationary centre a hanging piece may take on its wall. */
function wallStation(it, at) {
  const f = frontVector(it.rot), marks = [];
  for (const o of S.items) {
    if (OVERLAY.has(o.type) || o.mounted || (o.w || 0) < 45 || o.on != null) continue;
    const dx = o.x - it.x, dz = o.z - it.z, out = ahead(dx, dz, f);
    if (out < -5 || out > 130) continue;
    marks.push({ s: at.s + dx * at.g.ux + dz * at.g.uz, reach: Math.min(45, o.w / 2), below: o });
  }
  const edges = [0, at.g.L];
  for (const o of S.openings) if (o.wall === at.wall.id) edges.push(o.s - o.width / 2, o.s + o.width / 2);
  edges.sort((a, b) => a - b);
  for (let i = 0; i + 1 < edges.length; i++) if (at.s > edges[i] && at.s < edges[i + 1]) marks.push({ s: (edges[i] + edges[i + 1]) / 2, reach: 18 });
  return marks.filter(m => Math.abs(m.s - at.s) <= m.reach).sort((a, b) => !!b.below - !!a.below || Math.abs(a.s - at.s) - Math.abs(b.s - at.s))[0] || null;
}

const RULES = {
  curtain(it) {
    const at = wallAt(it);
    if (!at) return null;
    const window = S.openings.filter(o => o.wall === at.wall.id && o.type === "window" && Math.abs(o.s - at.s) < o.width / 2 + 40).sort((a, b) => Math.abs(a.s - at.s) - Math.abs(b.s - at.s))[0];
    if (!window) return null;
    const move = window.s - at.s, w = Math.round(Math.min(window.width + 50, 2 * Math.min(window.s, at.g.L - window.s) - WALL_T));
    return { x: it.x + at.g.ux * move, z: it.z + at.g.uz * move, ...(w >= window.width && { w }) };
  },
  art(it) {
    const at = wallAt(it), mark = at && wallStation(it, at);
    if (!at) return null;
    const move = mark ? mark.s - at.s : 0, top = mark?.below ? itemVSpan(mark.below).hi : 0;
    // the middle at eye height, clear of what stands below
    const elev = Math.min(Math.max(150 - it.h / 2, top + 12), (at.wall.height || 270) - it.h - 10);
    return { x: it.x + at.g.ux * move, z: it.z + at.g.uz * move, ...(elev > top && { elev: Math.round(elev) }) };
  },
  ceiling(it, items) {
    const host = nearest(items.filter(o => TABLES.has(o.type) && o.type !== "desk"), it.x, it.z, 25);
    if (host) return { x: host.x, z: host.z, rot: host.rot };
    const room = detectRooms().find(r => inRoom(r, it.x, it.z));
    if (!room) return null;
    const xs = room.pts.map(p => p.x), zs = room.pts.map(p => p.z), c = { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 };
    return { x: Math.abs(c.x - it.x) < 40 ? c.x : it.x, z: Math.abs(c.z - it.z) < 40 ? c.z : it.z };
  },
  rug(it, items) {
    const host = nearest(items.filter(o => ["sofa", "bed", "table", "roundTable"].includes(o.type)), it.x, it.z, 90);
    if (!host) return null;
    if (host.type.endsWith("able")) return { x: host.x, z: host.z, rot: host.rot };
    const f = frontVector(host.rot), out = ahead(it.x - host.x, it.z - host.z, f);
    if (Math.abs(across(it.x - host.x, it.z - host.z, f)) > host.w / 2 || out < 0) return null;
    return { ...local(host, 0, host.type === "bed" ? host.d / 2 - it.d * 0.2 : host.d / 2 - 20 + it.d / 2), rot: host.rot };
  },
  coffee(it, items) {
    const sofa = nearest(items.filter(o => o.type === "sofa"), it.x, it.z, 110);
    if (!sofa) return null;
    const f = frontVector(sofa.rot);
    if (ahead(it.x - sofa.x, it.z - sofa.z, f) < sofa.d / 2 || Math.abs(across(it.x - sofa.x, it.z - sofa.z, f)) > sofa.w / 2) return null;
    return { ...local(sofa, 0, sofa.d / 2 + 40 + it.d / 2), rot: sofa.rot };
  },
  nightstand(it, items) {
    const bed = nearest(items.filter(o => o.type === "bed" || o.type === "crib"), it.x, it.z, 70);
    if (!bed) return null;
    const f = frontVector(bed.rot), side = Math.sign(across(it.x - bed.x, it.z - bed.z, f)) || 1;
    return { ...local(bed, side * ((bed.w + it.w) / 2 + 6), -(bed.d - it.d) / 2), rot: bed.rot };
  },
  beside(it, items) {
    const sofa = nearest(items.filter(o => o.type === "sofa" || o.type === "armchair"), it.x, it.z, 45);
    if (!sofa) return null;
    const f = frontVector(sofa.rot), side = across(it.x - sofa.x, it.z - sofa.z, f);
    if (Math.abs(side) < sofa.w * 0.3) return null;
    return { ...local(sofa, Math.sign(side) * ((sofa.w + it.w) / 2 + 6), -(sofa.d - it.d) / 2 + 4), rot: sofa.rot };
  },
  screen(it, items) {
    // square in front of the sofa it is watched from
    const f = frontVector(it.rot);
    const sofa = items.filter(o => o.type === "sofa").map(o => ({ o, out: ahead(o.x - it.x, o.z - it.z, f), off: across(o.x - it.x, o.z - it.z, f), g: frontVector(o.rot) }))
      .filter(q => q.out > 120 && q.out < 600 && Math.abs(q.off) < 60 && q.g.x * f.x + q.g.z * f.z < -0.95).sort((a, b) => Math.abs(a.off) - Math.abs(b.off))[0];
    return sofa ? { x: it.x + f.z * sofa.off, z: it.z - f.x * sofa.off } : null;
  },
};
const ruleOf = type => type === "curtain" ? RULES.curtain : WALL_ART.has(type) ? RULES.art : CEILING.has(type) ? RULES.ceiling : type === "rug" ? RULES.rug : type === "coffee" ? RULES.coffee :
  type === "nightstand" ? RULES.nightstand : type === "floorLamp" || type === "sideTable" ? RULES.beside : type === "tv" || type === "tvunit" || type === "tvWall" ? RULES.screen : null;

const solid = it => !OVERLAY.has(it.type) && it.type !== "curtain" && !it.mounted && it.on == null && !((it.elev || 0) > 60);
function clashes(it, items, pose) {
  const at = { ...it, ...pose }, poly = itemCorners(at);
  return items.some(o => Math.hypot(o.x - at.x, o.z - at.z) < (o.w + o.d + at.w + at.d) / 2 && polygonsOverlap(poly, itemCorners(o)));
}
/* The nearest free pose: along the wall for a piece that stands against one,
   in any direction otherwise. `stands(pose)` is the caller's wall check. */
export function nearestFree(it, stands = () => true, reach = 180) {
  const items = S.items.filter(o => o !== it && o.id !== it.id && solid(o) && (o.h || 0) > 3);
  if (!solid(it) || LOOSE.has(it.type) || !clashes(it, items, {})) return null;
  const f = frontVector(it.rot), wallBound = !!FRONT_CLEARANCE[it.type] || !!wallAt({ ...it, x: it.x, z: it.z }) && ["sofa", "bed", "bunk", "tvunit", "nightstand"].includes(it.type);
  const dirs = wallBound ? [[f.z, -f.x], [-f.z, f.x]] : [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];
  for (let r = 4; r <= reach; r += 4) for (const [ux, uz] of dirs) {
    const pose = { x: Math.round((it.x + ux * r) / 2) * 2, z: Math.round((it.z + uz * r) / 2) * 2 };
    // keep the exact stand-off from the wall
    if (wallBound) { const slip = (pose.x - it.x) * f.x + (pose.z - it.z) * f.z; pose.x -= f.x * slip; pose.z -= f.z * slip; }
    if (!clashes(it, items, pose) && stands(pose)) return pose;
  }
  return null;
}
/* The composed pose for a freshly dropped piece, or null to leave it. */
export function smartPose(it, stands = () => true) {
  const items = S.items.filter(o => o !== it && o.id !== it.id), rule = ruleOf(it.type);
  const found = rule && rule(it, items);
  const pose = found && stands(found) && (!solid(it) || !clashes(it, items.filter(o => solid(o) && (o.h || 0) > 3), found)) ? found : null;
  const free = nearestFree({ ...it, ...pose }, stands);
  return free ? { ...pose, ...free } : pose;
}
/* What the library click and its 3D preview call: the wall and facing rules
   first, then the composition above. */
export function seatInRoom(it, x, z, ctx) {
  const r = seatNewPiece(it, x, z, ctx);
  if (!it || S.orientHold || S.snapObj === false || it.locked || ctx?.host && ctx.host !== it || !Number.isFinite(it.x)) return r;
  const walls = prepareWallDrag(ctx?.walls ?? wallSnapSegments(it));
  const pose = smartPose(it, p => preparedWallPoseFits({ ...it, ...p }, p.x, p.z, walls));
  if (pose) Object.assign(it, pose);
  return r;
}
