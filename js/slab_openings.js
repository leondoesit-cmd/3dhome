/* Stairwell / slab openings.

   Storeys are separate scene snapshots (js/floors.js). A void lives on the
   floor whose SLAB it cuts — typically the storey above the stairs. Stairs
   stay ordinary furniture on the lower floor; this opening is the hole that
   lets the well exist in 2D and 3D.

   Shape is a rotated rectangle: {id, x, z, w, d, rot, stairsId?, stairsFloorId?, name}. */

import { polygonCells, polygonDifferenceArea } from "./polygon_area.js";
import { boundToFlight } from "./stair_links.js";
import { sceneDefaults } from "./core/spatial_project.js";
import { canEditPlan, S, uid, fin } from "./state.js";
import { pointInPoly, detectRooms } from "./geometry.js";
import { layerRank } from "./layers.js";

export function slabOpenings() {
  if (!S.slabOpenings) S.slabOpenings = [];
  return S.slabOpenings;
}

export function openingCorners(o) {
  var A = ((o.rot || 0) * Math.PI) / 180,
    c = Math.cos(A),
    s = Math.sin(A),
    hw = (Number(o.w) || 0) / 2,
    hd = (Number(o.d) || 0) / 2;
  return [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ].map(function (p) {
    return { x: o.x + p[0] * c - p[1] * s, z: o.z + p[0] * s + p[1] * c };
  });
}

/* A void is a hole cut in the structure's slab, so it answers to the STRUCTURE
   layer: hide or ghost structure and the void stops being a pick target along
   with the walls it belongs to. */
export function hitSlabOpening(px, pz, pad) {
  if (layerRank("structure") === Infinity) return null;
  pad = pad || 0;
  var list = slabOpenings(), i, o;
  for (i = list.length - 1; i >= 0; i--) {
    o = list[i];
    if (!fin(o.x) || !fin(o.z) || !(o.w > 0) || !(o.d > 0)) continue;
    var angle = (o.rot || 0) * Math.PI / 180;
    var c = Math.cos(angle), s = Math.sin(angle);
    var dx = px - o.x, dz = pz - o.z;
    if (Math.abs(dx * c + dz * s) <= o.w / 2 + pad &&
        Math.abs(dz * c - dx * s) <= o.d / 2 + pad) return o;
  }
  return null;
}

export function addSlabOpening(fields) {
  var o = Object.assign({
    id: uid(),
    x: 0,
    z: 0,
    w: 100,
    d: 250,
    rot: 0,
    name: "",
  }, fields || {});
  o.w = Math.max(40, Number(o.w) || 100);
  o.d = Math.max(40, Number(o.d) || 250);
  o.rot = Number(o.rot) || 0;
  slabOpenings().push(o);
  return o;
}

export function removeSlabOpening(o) {
  if (!canEditPlan()) return;
  S.slabOpenings = slabOpenings().filter(function (x) { return x !== o && x.id !== (o && o.id); });
}

export function openingFromRect(a, b) {
  var x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
  var z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
  var w = x1 - x0, d = z1 - z0;
  if (w < 40 || d < 40) return null;
  return addSlabOpening({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: w, d: d, rot: 0 });
}

/* The void a flight of stairs needs, as plain fields — the caller decides
   which storey it lands on (js/floors.js addSlabOpeningToFloor). */
export function stairVoidFields(it, stairsFloorId = S.items?.includes(it) ? S.workspace?.activeFloor : undefined) {
  if (!it) return null;
  return {
    id: uid(),
    x: it.x,
    z: it.z,
    w: Math.max(40, it.w || 100),
    d: Math.max(40, it.d || 250),
    rot: it.rot || 0,
    stairsId: it.id,
    stairsFloorId,
    name: "Stairwell",
  };
}

/* `stairsId` used to be written and never read, so a void stayed behind when
   its flight moved. Re-seat any void in `list` that belongs to these stairs.
   Returns true when something actually changed. */
export function applyStairMoveTo(list, it, hostId, sourceId, state = S) {
  if (!Array.isArray(list) || !it || it.id == null) return false;
  var changed = false;
  list.forEach(function (o) {
    if (!boundToFlight(o, it, state, hostId, sourceId)) return;
    var w = Math.max(40, it.w || 100), d = Math.max(40, it.d || 250), rot = it.rot || 0;
    if (o.x === it.x && o.z === it.z && o.w === w && o.d === d && o.rot === rot) return;
    o.x = it.x;
    o.z = it.z;
    o.w = w;
    o.d = d;
    o.rot = rot;
    changed = true;
  });
  return changed;
}

function onLoop(p, pts) {
  return pts.some((a, i) => {
    const b = pts[(i + 1) % pts.length], dx = b.x - a.x, dz = b.z - a.z;
    const length2 = dx * dx + dz * dz;
    const t = length2 ? Math.max(0, Math.min(1, ((p.x-a.x)*dx+(p.z-a.z)*dz)/length2)) : 0;
    return Math.hypot(p.x-a.x-t*dx, p.z-a.z-t*dz) <= 1e-6;
  });
}

/* Hole loops for a room polygon, in the same XZ point shape polyMesh wants.
   Include centres on the boundary too, so a dividing wall cannot drop a void. */
export function holesForRoom(roomPts, openings) {
  if (!roomPts || roomPts.length < 3) return [];
  return (openings || slabOpenings()).filter(function (o) {
    if (!fin(o.x) || !fin(o.z) || !(o.w >= 40) || !(o.d >= 40)) return false;
    return pointInPoly(o.x, o.z, roomPts) || onLoop(o, roomPts);
  }).map(function (o) {
    var cs = openingCorners(o);
    // Earcut wants hole winding opposite the outer contour. Reverse if the
    // hole's signed area shares the room's sign.
    var roomArea = signedArea(roomPts), holeArea = signedArea(cs);
    if (roomArea && holeArea && (roomArea > 0) === (holeArea > 0)) cs = cs.slice().reverse();
    return cs;
  });
}

function signedArea(pts) {
  var a = 0, i, j;
  for (i = 0, j = pts.length - 1; i < pts.length; j = i++)
    a += (pts[j].x * pts[i].z - pts[i].x * pts[j].z);
  return a / 2;
}

// Keep ordinary, disjoint interior loops intact (including their winding
// and order). If an opening crosses ANY boundary, use the union of cuts
// clipped to this floor. The opening centre may lie in another room.
function floorCuts(room, openings, voids, minSize = 40) {
  const holes = [...(room.holes || [])];
  let crossing = false;
  for (const o of openings || slabOpenings()) {
    if (!fin(o.x) || !fin(o.z) || !(o.w >= minSize) || !(o.d >= minSize)) continue;
    const loop = openingCorners(o);
    const outside = polygonDifferenceArea([loop], [room.pts]);
    const size = o.w * o.d;
    if (outside >= size - 1e-7) continue;
    const free = polygonDifferenceArea([loop], holes);
    if (free < 1e-7) continue;
    // A touching contour also needs cells: a hole must lie strictly inside.
    if (outside > 1e-7 || free < size - 1e-7 || [room.pts, ...holes].some(boundary =>
      loop.some(p => onLoop(p, boundary)) || boundary.some(p => onLoop(p, loop)))) crossing = true;
    if (voids) voids.push({ id: o.id, footprint: loop.slice() });
    if (signedArea(room.pts) > 0) loop.reverse();
    holes.push(loop);
  }
  return { holes, crossing };
}

// Only simple interior holes can be sent to Earcut. A notch, or a void
// that splits a floor in two, needs new exterior contours instead.
export function floorSurface(room, openings, { includeVoids = false, minSize } = {}) {
  const voids = includeVoids ? [] : null;
  const { holes, crossing } = floorCuts(room, openings, voids, minSize);
  if (crossing) return { cells: polygonCells(room.pts, holes) };
  return includeVoids ? { holes, voids } : { holes };
}

export function floorHoles(room, openings) {
  const { holes, crossing } = floorCuts(room, openings);
  return crossing ? polygonCells(room.pts, holes, true).map(cell => cell.reverse()) : holes;
}

export function roomsWithOpenings() {
  return detectRooms().map(function (r) {
    return { room: r, holes: floorHoles(r) };
  });
}

/* One void per flight: a "cut stairwell" pressed twice used to stack a second
   void on the first, so later duplicates sharing a `stairsId` are dropped. */
export function normalizeSlabOpenings(list) {
  var bound = new Set();
  return (Array.isArray(list) ? list : []).filter(function (o) {
    if (!(o && fin(o.x) && fin(o.z) && Number(o.w) >= 40 && Number(o.d) >= 40)) return false;
    if (o.stairsId == null) return true;
    var k = JSON.stringify([o.stairsFloorId, String(o.stairsId)]);
    if (bound.has(k)) return false;
    bound.add(k);
    return true;
  }).map(function (o) {
    return {
      id: o.id != null ? o.id : uid(),
      x: o.x,
      z: o.z,
      w: Math.max(40, Number(o.w) || 100),
      d: Math.max(40, Number(o.d) || 250),
      rot: Number(o.rot) || sceneDefaults.slab.rot,
      stairsId: o.stairsId,
      ...(o.stairsFloorId != null ? { stairsFloorId: o.stairsFloorId } : {}),
      name: typeof o.name === "string" ? o.name : sceneDefaults.slab.name,
    };
  });
}
