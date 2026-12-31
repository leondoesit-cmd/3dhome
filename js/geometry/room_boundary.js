/* A saved key identifies the outer walk. Reverse walks around isolated
   components have the same convention: the room is on the left. */

export function pointInPoly(x, z, pts) {
  var inside = false,
    i,
    j;
  for (i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    var xi = pts[i].x,
      zi = pts[i].z,
      xj = pts[j].x,
      zj = pts[j].z;
    if (zi > z != zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-9) + xi)
      inside = !inside;
  }
  return inside;
}

export function inRoom(room, x, z, contains = pointInPoly) {
  return contains(x, z, room.pts) && !room.holes?.some(loop => contains(x, z, loop));
}

export function roomAtPoint(rooms, x, z) {
  return rooms.find(room => inRoom(room, x, z)) || null;
}

// Preserve repeated ids: a spur can face one room twice.
export function roomBoundaries(room) {
  const outer = { pts: room.pts, nidx: room.nidx, edgeIds: room.edgeIds, ids: String(room.key ?? "").split(",") };
  return [outer, ...(room.holes || []).map((pts, i) => ({
    pts, nidx: room.holeNodes?.[i], ids: room.holeWallIds?.[i] || [], edgeIds: room.holeWallIds?.[i], inner: true,
  }))];
}

export function boundaryWallIds(room) {
  // Worker snapshots carry the complete list without node indices.
  return room.wallIds?.map(String) ?? roomBoundaries(room).flatMap(loop => loop.ids);
}

export function roomsAtWall(rooms, id) {
  return rooms.filter(room => boundaryWallIds(room).includes(String(id)));
}

// The key is sorted. The walk identifies the wall at each step, even when
// two arcs share both ends. Older traces have only the boundary's id set.
export function boundaryWallAt(loop, k, wallById) {
  const nodes = loop.nidx;
  if (!nodes?.length) return null;
  const a = nodes[k], b = nodes[(k + 1) % nodes.length];
  const matches = w => w && (w.a === a && w.b === b || w.b === a && w.a === b);
  if (loop.edgeIds) {
    const w = wallById(String(loop.edgeIds[k]));
    return matches(w) ? w : null;
  }
  const candidates = loop.ids.map(id => wallById(String(id))).filter(matches);
  return new Set(candidates).size === 1 ? candidates[0] : null;
}

export function boundaryDirection(room, wall) {
  for (const { nidx, ids, edgeIds } of roomBoundaries(room)) {
    if (!nidx || !ids.includes(String(wall.id))) continue;
    for (let i = 0; i < nidx.length; i++) {
      if (edgeIds && String(edgeIds[i]) !== String(wall.id)) continue;
      const a = nidx[i], b = nidx[(i + 1) % nidx.length];
      if (a === wall.a && b === wall.b) return 1;
      if (a === wall.b && b === wall.a) return -1;
    }
  }
  return 0;
}

// A walk gives the side even when a probe skips a narrow room. Keep the
// probes for freestanding partitions and partial traces.
export function roomsOnSides(rooms, wall, point, normal, distance) {
  const probe = sign => roomAtPoint(rooms, point.x + sign * normal.x * distance, point.z + sign * normal.z * distance);
  let a = probe(1), b = probe(-1);
  for (const room of roomsAtWall(rooms, wall.id)) {
    const side = boundaryDirection(room, wall);
    if (side === 1) a = room;
    if (side === -1) b = room;
  }
  return { a, b };
}
