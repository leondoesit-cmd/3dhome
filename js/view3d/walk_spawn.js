/* Where Walk mode puts the person on entry: pure plan geometry, no three.js.
   Picks the room holding the orbit target (else the largest room), a spot a
   little back from its walls, and a heading along its longest clear sightline,
   so the first frame shows the room instead of a wall a step away. */

function inPoly(x, z, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) c = !c;
  }
  return c;
}

function edgeDistance(x, z, pts) {
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[j], b = pts[i], dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
    const t = l2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / l2)) : 0;
    best = Math.min(best, Math.hypot(x - (a.x + t * dx), z - (a.z + t * dz)));
  }
  return best;
}

// distance from (x,z) along (dx,dz) to the polygon boundary
function rayLength(x, z, dx, dz, pts) {
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[j], b = pts[i], ex = b.x - a.x, ez = b.z - a.z;
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((a.x - x) * ez - (a.z - z) * ex) / den, u = ((a.x - x) * dz - (a.z - z) * dx) / den;
    if (t > 1e-6 && u >= 0 && u <= 1) best = Math.min(best, t);
  }
  return best;
}

function roomArea(room) {
  if (Number.isFinite(room.area) && room.area > 0) return room.area;
  let s = 0;
  for (let i = 0, j = room.pts.length - 1; i < room.pts.length; j = i++)
    s += room.pts[j].x * room.pts[i].z - room.pts[i].x * room.pts[j].z;
  return Math.abs(s) / 2;
}

/* rooms: [{pts:[{x,z}], cx, cz, area?}]; target: {x,z} or null; isClear(x,z)
   optional walkability test. Returns {x, z, yaw} (yaw: facing (sin, cos)) or
   null when there is no usable room. */
export function pickWalkSpawn(rooms, target, isClear) {
  const usable = (rooms || []).filter((r) => r && Array.isArray(r.pts) && r.pts.length >= 3);
  if (!usable.length) return null;
  let room = target ? usable.find((r) => inPoly(target.x, target.z, r.pts)) : null;
  if (!room) room = usable.reduce((a, b) => (roomArea(b) > roomArea(a) ? b : a));
  const pts = room.pts;
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (const p of pts) {
    minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x);
    minz = Math.min(minz, p.z); maxz = Math.max(maxz, p.z);
  }
  const cx = Number.isFinite(room.cx) ? room.cx : (minx + maxx) / 2;
  const cz = Number.isFinite(room.cz) ? room.cz : (minz + maxz) / 2;
  const step = Math.max(20, Math.min(60, Math.max(maxx - minx, maxz - minz) / 24));
  const cands = [{ x: cx, z: cz }];
  for (let x = minx; x <= maxx; x += step) for (let z = minz; z <= maxz; z += step) cands.push({ x, z });
  const dirs = 24;
  let best = null;
  for (const c of cands) {
    if (!inPoly(c.x, c.z, pts)) continue;
    const wall = edgeDistance(c.x, c.z, pts);
    if (wall < 35) continue;
    if (isClear && !isClear(c.x, c.z)) continue;
    let ray = 0, yaw = 0;
    for (let k = 0; k < dirs; k++) {
      const a = (k / dirs) * Math.PI * 2, len = rayLength(c.x, c.z, Math.sin(a), Math.cos(a), pts);
      if (len > ray) { ray = len; yaw = a; }
    }
    // stand back from the walls, see far, stay near the middle
    const score = Math.min(wall, 120) * 2 + Math.min(ray, 800) * 0.5 - Math.hypot(c.x - cx, c.z - cz) * 0.4;
    if (!best || score > best.score) best = { x: c.x, z: c.z, yaw, score };
  }
  if (!best) return null;
  return { x: best.x, z: best.z, yaw: best.yaw };
}
