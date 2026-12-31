import { inRoom } from "./geometry/room_boundary.js";
import { S, WALL_H, touchItem3D } from "./state.js";
import { sceneCycles } from "./geometry/room_cycles.js";
import { polygonAreaWithin } from "./polygon_area.js";
import { detectRooms, pointInPoly, rayIntersect } from "./geometry.js";
import { itemVSpan } from "./furniture_api.js";
import { wallSnapSegments } from "./item_orient.js";
import { prepareWallDrag, preparedWallPoseFits, resolveItemDrag, wallPoseFits } from "./item_wall_snap.js";
import { embedDepth } from "./item_embedding.js";
import { carryChildren, descendantsOf, hostOf, reseat, withStackIndex } from "./stack.js";
import { physicalCorners } from "./placement_resolver.js";
import { openingCorners } from "./slab_openings.js";

// Physical constraints without magnetic snapping. Coordinates and heights
// are relative to the active storey, including in the elevation view.
export function constrainItemPosition(item, x, z, opts = {}) {
  const walls = opts.walls ?? wallSnapSegments(item, opts.state);
  const result = resolveItemDrag({ item, target: { x, z }, walls, snap: false });
  return { x: result.x, z: result.z };
}

function roomsForSurfaces(state) {
  if (state === S) return state.walls.length ? detectRooms() : [];
  return state.rooms ?? (state.nodes?.length ? sceneCycles(state, state.walls || [])
    .filter(room => !state.roomMeta?.[room.key]?.noRoom) : []);
}

function roomOverlapsFootprint(room, footprint) {
  if (footprint.some(p => pointInPoly(p.x, p.z, room)) ||
      room.some(p => pointInPoly(p.x, p.z, footprint))) return true;
  // A narrow rectangle can cross both sides of a room with every corner
  // outside. Ray directions here span exactly one edge, so the hit is a
  // fraction of its length.
  return footprint.some((a, i) => {
    const b = footprint[(i + 1) % footprint.length];
    return room.some((c, j) => {
      const d = room[(j + 1) % room.length];
      const t = rayIntersect(a.x, a.z, b.x - a.x, b.z - a.z, c.x, c.z, d.x, d.z);
      return t != null && t < 1;
    });
  });
}

function elevationRange(item, x, z, opts, requested = Infinity) {
  const span = opts.height == null ? itemVSpan(item) : null;
  const height = Math.max(0, opts.height ?? (span.hi - span.lo));
  const rooms = opts.rooms ?? roomsForSurfaces(opts.state ?? S);
  const holes = opts.slabOpenings ?? (opts.state ? opts.state.slabOpenings : opts.rooms ? [] : S.slabOpenings);
  let footprint;
  function corners() {
    return footprint ??= physicalCorners(item, x, z, item.rot);
  }
  const floorLimit = 0 - embedDepth(item, "floor", height);
  const ceilingAllowance = embedDepth(item, "ceiling", height);
  const ceiling = rooms.reduce((lowest, r) => {
    const h = r.ceilH || WALL_H;
    // A placement that already clears this room's ceiling needs no polygon
    // query, even if we have to raise it up to the floor.
    if (h >= lowest || h >= Math.max(requested, floorLimit) + height - ceilingAllowance) return lowest;
    const hits = inRoom(r, x, z) || (r.holes?.length
      ? polygonAreaWithin([[corners()], [r.pts], r.holes], ([item, inside, hole]) => item && inside && !hole) > 0
      : roomOverlapsFootprint(r.pts, corners()));
    return hits ? h : lowest;
  }, Infinity);
  const max = ceiling - height + ceilingAllowance;
  const clearFloor = (requested === Infinity || Math.min(requested, max) < floorLimit) && holes?.some(hole => {
    const polygon = openingCorners(hole);
    return corners().every(p => pointInPoly(p.x, p.z, polygon));
  });
  return { min: clearFloor ? -Infinity : floorLimit, max };
}

export function constrainItemElevation(item, elev, x = item.x, z = item.z, opts = {}) {
  const limits = elevationRange(item, x, z, opts, elev);
  return Math.max(limits.min, Math.min(limits.max, elev));
}

export function itemFitsSurfaceHeight(item, x = item.x, z = item.z, elev = itemVSpan(item).lo, opts = {}) {
  const limits = elevationRange(item, x, z, opts, elev);
  return elev >= limits.min - 1e-5 && elev <= limits.max + 1e-5;
}

export function fitsSurfacePose(item, x = item.x, z = item.z, opts = {}) {
  return wallPoseFits(item, x, z, opts.walls ?? wallSnapSegments(item, opts.state)) &&
    itemFitsSurfaceHeight(item, x, z, item.elev ?? itemVSpan(item).lo, opts);
}

export function canTranslateAssembly(items, dx, dz) {
  return withStackIndex(() => {
    const moving = new Set(items);
    for (const root of items) descendantsOf(root, moving, []);
    const opts = { rooms: roomsForSurfaces(S), slabOpenings: S.slabOpenings };
    return [...moving].every(r => fitsSurfacePose(r, r.x + dx, r.z + dz, opts));
  });
}

export function constrainStackElevation(item, elev, x = item.x, z = item.z) {
  const span = itemVSpan(item), dx = x - item.x, dz = z - item.z;
  const limits = elevationRange(item, x, z, { height: span.hi - span.lo });
  const stack = [item, ...descendantsOf(item)].map(part => ({ part, bottom: itemVSpan(part).lo }));
  for (const { part, bottom } of stack.slice(1)) {
    const range = elevationRange(part, part.x + dx, part.z + dz, {});
    limits.min = Math.max(limits.min, range.min - bottom + span.lo);
    limits.max = Math.min(limits.max, range.max - bottom + span.lo);
  }
  const target = Math.max(limits.min, Math.min(elev, limits.max));
  if (target === span.lo) return target;
  function clearsWalls(y) {
    return stack.every(({ part, bottom }) => {
      const candidate = { ...part, x: part.x + dx, z: part.z + dz, elev: bottom + y - span.lo };
      return wallPoseFits(candidate, candidate.x, candidate.z, wallSnapSegments(candidate));
    });
  }
  if (clearsWalls(target)) return target;
  // Lowering onto a low wall must stop at its top, including when a single
  // pointer event travels past it.
  let clear = span.lo, blocked = target;
  if (!clearsWalls(clear)) return clear;
  for (let i = 0; i < 14; i++) {
    const mid = (clear + blocked) / 2;
    if (clearsWalls(mid)) clear = mid; else blocked = mid;
  }
  return clear;
}

// Check a carried stack before committing a horizontal drag. Rotation uses
// the same pivot as rotateWith, and a table support sets the stack's bottom.
export function stackDropElevation(item, target, yaw, host, preparedWalls) {
  const span = itemVSpan(item), h = span.hi - span.lo;
  const desired = item.on != null && !host ? itemVSpan({ ...item, elev: undefined }).lo : span.lo;
  const root = { ...item, x: target.x, z: target.z, rot: (item.rot || 0) + yaw };
  const rooms = roomsForSurfaces(S);
  const opts = { height: h, rooms, slabOpenings: S.slabOpenings };
  const requested = host ? itemVSpan(host).hi : desired;
  const limits = elevationRange(root, root.x, root.z, opts, requested);
  const bottom = host ? requested : Math.max(limits.min, Math.min(limits.max, requested));
  if (bottom < limits.min - 1e-5 || bottom > limits.max + 1e-5) return null;
  root.elev = bottom;
  // The magnetic and physical passes already classified every wall and door
  // for this stack's vertical span. A change in height needs a fresh set.
  const walls = bottom === span.lo && preparedWalls ? preparedWalls : prepareWallDrag(wallSnapSegments(root));
  if (!preparedWallPoseFits(root, root.x, root.z, walls)) return null;
  const angle = yaw * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
  const fits = descendantsOf(item).every(child => {
    const dx = child.x - item.x, dz = child.z - item.z;
    const proposed = { ...child, x: target.x + dx*c - dz*s, z: target.z + dx*s + dz*c,
      elev: itemVSpan(child).lo + bottom - span.lo, rot: (child.rot || 0) + yaw };
    return fitsSurfacePose(proposed, proposed.x, proposed.z, { rooms, slabOpenings: S.slabOpenings });
  });
  return fits ? bottom : null;
}

export function stackFitsAt(item, target, yaw, host) {
  return stackDropElevation(item, target, yaw, host) != null;
}

export function surfaceTurnPosition(item, deg) {
  const p = constrainItemPosition({ ...item, rot: deg }, item.x, item.z);
  return stackFitsAt(item, p, deg - (item.rot || 0), hostOf(item)) ? p : null;
}

export function fitItemToSurfaces(item, p = constrainItemPosition(item, item.x, item.z)) {
  const dx = p.x - item.x, dz = p.z - item.z;
  if (dx || dz) {
    Object.assign(item, p);
    for (const rider of carryChildren(item, dx, dz, new Set([item]))) touchItem3D(rider, "move");
  }
  fitItemHeight(item);
}

export function fitItemHeight(item) {
  const span = itemVSpan(item);
  const y = constrainItemElevation(item, span.lo, item.x, item.z, { height: span.hi - span.lo });
  if (y !== span.lo) {
    item.elev = y;
    reseat(item);
  }
}
