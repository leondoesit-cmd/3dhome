import { pointInPoly } from "./geometry.js";

// Closed cycles are keyed by their bounding wall ids. A resize or a split can
// change the key, but a surviving room can inherit it only once per edit.
export function matchRoomBoundaries(previous, rooms, identityOf = (room) => room.hid) {
  const unmatched = new Map(previous.map(room => [room.key, room]));
  const matched = new Map();
  for (const room of rooms) {
    if (unmatched.delete(room.key)) matched.set(room.key, room.key);
  }
  const oldRooms = [...unmatched.values()].map(room => ({ room, walls: new Set(room.key.split(",")) }));
  const candidates = [];
  for (const room of rooms) {
    if (matched.has(room.key)) continue;
    const walls = room.key.split(",");
    const identity = identityOf(room);
    for (const { room: old, walls: oldWalls } of oldRooms) {
      const sameIdentity = !!identity && identity === old.hid;
      const shared = walls.filter(id => oldWalls.has(id)).length;
      const similarity = shared / Math.max(walls.length, oldWalls.size);
      const commonBoundary = shared >= 2 && similarity >= 0.5;
      const inside = Number.isFinite(old.cx) && Number.isFinite(old.cz) && room.pts &&
        pointInPoly(old.cx, old.cz, room.pts);
      if (!sameIdentity && !commonBoundary && !inside) continue;
      const distance = Math.hypot(room.cx - old.cx, room.cz - old.cz);
      candidates.push({ key: room.key, previousKey: old.key,
        score: sameIdentity ? 2 : commonBoundary ? similarity : 0,
        inside: !!inside, distance: Number.isFinite(distance) ? distance : Infinity });
    }
  }
  candidates.sort((a, b) => b.score - a.score || Number(b.inside) - Number(a.inside) || a.distance - b.distance);
  for (const { key, previousKey } of candidates) {
    if (!matched.has(key) && unmatched.delete(previousKey)) matched.set(key, previousKey);
  }
  return matched;
}
