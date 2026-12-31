import { detectRooms, wallClearLength, wallGeom, wallOutline } from "../geometry.js";
import { boundaryWallIds, roomAtPoint, roomsAtWall } from "../geometry/room_boundary.js";
import { roomMeasurements } from "../room_summary.js";
import { wallCurveGeom } from "../wall_curves.js";
import { wallLayerBands, wallLocationOffset } from "../wall_types.js";
import { withWallDocument } from "../wall_context.js";
import { manuallyLocked } from "../layers.js";
import { wallObjectLocked } from "../wall_validation.js";
import { doorClearZones } from "../apartment_rules.js";
import { minSeparation, outlinesOverlap } from "../clearance.js";
import { canonicalPlacementItem, physicalCorners, piecesInTheWay, polygonInsideRoom } from "../placement_resolver.js";

const DOORWAY = 50; // cm to keep free on both faces of a door that moves

export const directions = {
  left: { axis: "x", sign: -1, size: "width" }, right: { axis: "x", sign: 1, size: "width" },
  top: { axis: "z", sign: -1, size: "depth" }, bottom: { axis: "z", sign: 1, size: "depth" },
};
const near = (a, b) => Math.abs(a - b) < 1e-5;

// A shaped room's trace follows the axes. Read the material faces at its extrema.
function clearSpan(state, room, axis) {
  const ids = new Set(boundaryWallIds(room));
  const catalog = structuredClone({ wallTypes: state.wallTypes || [], walls: [] });
  const points = room.pts.map(p => p[axis]);
  const low = Math.min(...points), high = Math.max(...points);
  const starts = [], ends = [];
  for (const original of state.walls) {
    if (!ids.has(String(original.id))) continue;
    const w = structuredClone(original), g = wallCurveGeom(w, state.nodes);
    if (!g || g.kind !== "line" || !near(g.a[axis], g.b[axis])) continue;
    const normal = axis === "x" ? -g.uz : g.ux;
    const offset = wallLocationOffset(w, catalog);
    const faces = wallLayerBands(w, catalog).flatMap(b => [b.start, b.end])
      .map(d => g.a[axis] + normal * (offset + d));
    if (near(g.a[axis], low)) starts.push(Math.max(...faces));
    if (near(g.a[axis], high)) ends.push(Math.min(...faces));
  }
  // Split walls can have different finishes. Use the outermost clear face
  // on each side, independent of the order of walls in the document.
  const start = starts.length ? Math.min(...starts) : low;
  const end = ends.length ? Math.max(...ends) : high;
  return end - start;
}
export function roomSize(state, room) {
  const m = roomMeasurements(state, room);
  if (m.interiorBounds) return m.interior;
  return { width: clearSpan(state, room, "x"), depth: clearSpan(state, room, "z") };
}

export function sideOptions(state, rooms, room, size, delta, side) {
  const ids = new Set(boundaryWallIds(room));
  const walls = state.walls.filter(w => ids.has(String(w.id)));
  const candidates = Object.keys(directions).filter(key => directions[key].size === size);
  const { axis } = directions[candidates[0]];
  const straight = walls.map(w => ({ w, g: wallGeom(w) })).filter(({g}) => !g.curve);
  const lines = straight.filter(({g}) => near(g.a[axis], g.b[axis]));
  const positions = room.pts.map(p => p[axis]);
  const low = Math.min(...positions), high = Math.max(...positions);
  if (!Number.isFinite(high - low) || near(low, high)) return [];
  return candidates.flatMap(key => {
    if (side && side !== key) return [];
    const { sign } = directions[key];
    const face = lines.filter(({g}) => near(g.a[axis], sign < 0 ? low : high));
    if (!face.length) return [];
    // A short jog can set the overall span. Prefer the main face on the other
    // side, but honor an explicit side by moving the jog that sets the size.
    const length = face.reduce((sum, {g}) => sum + g.L, 0);
    const niche = lines.some(({g}) => (g.a[axis] - (low + high) / 2) * sign > 0 && g.L > length);
    const ends = new Set(face.flatMap(({w}) => [w.a, w.b]));
    const adjoining = straight.filter(({w}) => ends.has(w.a) !== ends.has(w.b));
    const arms = adjoining.filter(({g}) => near(Math.abs(g["u" + axis]), 1));
    const shared = face.some(({w}) => roomsAtWall(rooms, w.id).length > 1);
    const distance = sign * delta;
    const move = { side: key, axis, shared, niche, distance, walls: face.map(({w}) => w.id) };
    const options = arms.map(({w}) => ({
      ...move, slide: { id: w.id, end: ends.has(w.a) ? "a" : "b", length: wallClearLength(w) + delta, preserveHolds: true },
    }));
    // A bevel ordinarily travels with the corner. If that would drag a held
    // partition, let the bevel take the change on a second, fully checked slide.
    const bevels = adjoining.filter(({g}) => !near(Math.abs(g["u" + axis]), 1) && !near(g["u" + axis], 0));
    if (!arms.length || bevels.length || face.length > 1) {
      const { w, g } = face[0];
      const shift = distance * (axis === "x" ? -g.uz : g.ux);
      const slide = { id: w.id, end: "b", face: move.walls, shift, preserveHolds: true };
      if (!arms.length || face.length > 1) options.push({ ...move, slide });
      if (bevels.length) options.push({ ...move, slide: { ...slide, stretch: bevels.map(({w}) => w.id) } });
    }
    return options;
  }).sort((a,b) => Number(!!a.slide.stretch) - Number(!!b.slide.stretch) ||
    Number(a.niche) - Number(b.niche) || Number(b.shared) - Number(a.shared));
}

export function layout(state, heights) {
  return withWallDocument(state, () => {
    const rooms = detectRooms();
    const walls = state.walls.map(w => ({ id: w.id, points: wallOutline(w) || [] }));
    const items = state.items.map(item => ({
      ...canonicalPlacementItem(item, { itemVSpan: heights }), name: item.name || item.product?.name,
    }));
    const doors = (state.openings || []).filter(o => o.type === "door" || o.type === "passage")
      .map(o => ({ id: o.id, zones: doorClearZones(o, state.walls, DOORWAY).map(z =>
        [{ x: z.x0, z: z.z0 }, { x: z.x1, z: z.z0 }, { x: z.x1, z: z.z1 }, { x: z.x0, z: z.z1 }]) }));
    return { rooms, walls, items, doors };
  });
}

const corners = item => physicalCorners(item, item.x, item.z, item.rot);
const itemFailure = (reason, item, other) => ({
  ok: false, reason, blocker: { kind: "item", id: item.id, name: item.name || item.product?.name, type: item.type },
  ...(other && { otherId: other.itemId }),
});

function linked(a, b) {
  return a.on === b.id || a.facesId === b.id || a.supportId === b.id || a.anchorId === b.id ||
    a.pair === b.id || a.pairId === b.id ||
    (a.pairId != null && a.pairId === b.pairId) || a.paired?.includes?.(b.id);
}

// The slide can carry a partition beyond the end of the requested room.
export function translatedWalls(before, draft, moves) {
  return moves.map(move => {
    const { axis, distance } = move;
    const translated = before.walls.filter(w => [w.a, w.b].every(i =>
      near(draft.nodes[i][axis] - before.nodes[i][axis], distance))).map(w => w.id);
    return { ...move, translated };
  });
}

export function carryPieces(before, after, scene, moves) {
  const shifts = new Map();
  const queue = [];
  const pieces = before.items;
  const add = (id, axis, distance) => {
    const shift = shifts.get(id) || {};
    if (shift[axis] != null) return near(shift[axis], distance);
    shift[axis] = distance;
    shifts.set(id, shift);
    queue.push({ id, axis, distance });
    return true;
  };
  for (const move of moves) {
    const faces = scene.walls.filter(w => move.translated.includes(w.id));
    for (const item of scene.items) {
      if (!faces.some(w => w.points.length && minSeparation(corners(item), w.points).gap <= 5 + 1e-6)) continue;
      if (!add(item.id, move.axis, move.distance)) return itemFailure("RESIZE_ITEM_BLOCKED", item);
    }
  }
  for (const { id, axis, distance } of queue) {
    const host = pieces.find(item => item.id === id);
    for (const item of pieces) {
      if (!linked(item, host) && !linked(host, item)) continue;
      if (!add(item.id, axis, distance)) return itemFailure("RESIZE_ITEM_BLOCKED", item);
    }
  }
  for (const [index, item] of pieces.entries()) {
    const next = after.items[index], shift = shifts.get(item.id);
    if (shift) {
      next.x = item.x + (shift.x || 0);
      next.z = item.z + (shift.z || 0);
    }
    if (item.x === next.x && item.z === next.z) continue;
    if (manuallyLocked(before, "item", item) || wallObjectLocked(before, item) || item.fixed || item.pinned)
      return itemFailure("ITEM_LOCKED", item);
  }
  return { ok: true };
}

/** A piece in front of a door that this change put there, or null. */
function blockedDoor(before, after) {
  const inFront = (door, item) => door.zones.some(zone => outlinesOverlap(corners(item), zone));
  for (const door of after.doors) {
    const old = before.doors.find(d => d.id === door.id);
    if (!old || JSON.stringify(old.zones) === JSON.stringify(door.zones)) continue;
    const item = after.items.find(it => it.blocksPlacement !== false && !it.mounted && !(it.elev >= 200) &&
      inFront(door, it) && !inFront(old, before.items.find(b => b.id === it.id)));
    if (item) return { item, door };
  }
  return null;
}

export function checkPieces(before, after) {
  for (const item of before.items) {
    const next = after.items.find(it => it.id === item.id);
    if (!next) return itemFailure("RESIZE_ITEM_BLOCKED", item);
    const old = corners(item), poly = corners(next);
    const room = roomAtPoint(before.rooms, item.x, item.z);
    const target = after.rooms.find(r => r.key === room?.key);
    if (room && (!target || roomAtPoint(after.rooms, next.x, next.z)?.key !== room.key ||
        !polygonInsideRoom(poly, target) && polygonInsideRoom(old, room)))
      return itemFailure("RESIZE_ITEM_OUTSIDE", item);
    for (const wall of after.walls) {
      if (!outlinesOverlap(poly, wall.points)) continue;
      const prior = before.walls.find(w => w.id === wall.id);
      if (!prior || !outlinesOverlap(old, prior.points)) return itemFailure("RESIZE_ITEM_IN_WALL", item);
    }
    if (item.x === next.x && item.z === next.z) continue;
    const prior = new Set(piecesInTheWay(before, item).map(hit => hit.itemId));
    const hit = piecesInTheWay(after, next).find(h => !prior.has(h.itemId));
    if (hit) return itemFailure("RESIZE_ITEM_OVERLAP", item, hit);
  }
  const door = blockedDoor(before, after);
  if (door) return itemFailure("RESIZE_ITEM_IN_DOORWAY", door.item);
  return { ok: true };
}
