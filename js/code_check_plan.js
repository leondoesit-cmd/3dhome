import { windowArea } from "./code_check.js";
import { boundaryWallIds, roomsAtWall } from "./geometry/room_boundary.js";
/* The live plan, described the way js/code_check.js reads it: one record per
   detected room with its type, clear area, clear width, clear height, the
   windows serving it and whether it has a door to the outside; the stair
   flights; the railing walls.

   Approximations, stated in the report so nobody mistakes them for survey
   data: the clear height is the lowest wall height round the room (no slab or
   ceiling build-up subtracted), the clear width is the short side of the
   room's interior bounding box except around islands, and window areas are rough openings. */
import { S, WALL_H, WALL_T } from "./state.js";
import { detectRoomCycles, detectRooms } from "./geometry.js";
import { roomDisplayName } from "./generator/room_names.js";
import { isSafeRoom, roomTypeOf } from "./room_types.js";
import { facesOutside, interiorBox, openingSides, polyArea } from "./apartment_rules.js";
import { openingCorners } from "./slab_openings.js";
import { polygonBooleanArea } from "./polygon_area.js";
import { activeFloorArea } from "./area_snapshot.js";
import { roomMeasurements } from "./room_summary.js";
import { roomClearArea } from "./room_area.js";
import { roomMinDim } from "./room_cons.js";
import { halfWallTop, normalizeWallKind } from "./wall_curves.js";
import { stairCodeReport, stairLayout, stairVariantShape } from "./stair_layout.js";

// Keep the rulebook's existing approximation for simple outlines. It has
// no way to clip a slab cut to finished faces or to exclude an island.
function approximateArea(room, voids) {
  if (room.holes?.length || (voids.length &&
    polygonBooleanArea([[room.pts], voids], ([floor, cut]) => floor && cut) !== 0)) return null;
  const n = room.pts.length;
  const perimeter = room.pts.reduce((sum, p, i) => sum + Math.hypot(room.pts[(i + 1) % n].x - p.x, room.pts[(i + 1) % n].z - p.z), 0);
  return (polyArea(room.pts) - perimeter * WALL_T / 2 + n * WALL_T * WALL_T / 4) / 10000;
}

export function planForCodeCheck(state = S) {
  const walls = state.walls || [], openings = state.openings || [], items = state.items || [];
  const rooms = detectRooms(), enclosures = detectRoomCycles(), meta = state.roomMeta || {};
  const voids = (state.slabOpenings || []).map(openingCorners);
  let exact = null;
  try { exact = activeFloorArea(); } catch { exact = null; }
  const exactArea = new Map((exact && exact.entries || []).map((e) => [e.key, e.area]));
  const wallById = new Map(walls.map((w) => [String(w.id), w]));
  const perRoom = new Map(rooms.map((r) => [r.key, { windows: [], glazing: 0, exteriorDoor: false }]));

  openings.forEach((op) => {
    if (op.type !== "window" && op.type !== "door") return;
    // Declining a room label does not turn an enclosed space into outdoors.
    const sides = openingSides(op, walls, enclosures);
    if (!sides) return;
    new Set([sides.a, sides.b]).forEach((room) => {
      const rec = room && perRoom.get(room.key);
      if (!rec) return;
      if (op.type === "window") {
        rec.windows.push({ id: op.id, width: op.width, height: op.height, sill: op.sill || 0,
          exterior: facesOutside(sides, room, meta) });
        const area = windowArea(op);
        if (!Number.isFinite(area)) rec.glazing = null;
        else if (rec.glazing != null) rec.glazing += area;
      } else if (!sides.a || !sides.b) rec.exteriorDoor = true;
    });
  });

  const typeOf = room => isSafeRoom(meta[room.key]) ? "safeRoom" : roomTypeOf(meta[room.key]);
  // a safe room's walls, by what lies behind each (js/safe_room_rules.js)
  const safeWalls = (room, own) => own.map((w) => {
    const behind = roomsAtWall(enclosures, w.id).find(r => r !== room);
    return { id: w.id, thickness: Number(w.thickness) || WALL_T,
      side: !behind ? "outer" : typeOf(behind) === "safeRoom" ? "shared" : "inner",
      window: openings.some((o) => o.type === "window" && String(o.wall) === String(w.id)) };
  });
  const planRooms = rooms.map((room) => {
    const b = interiorBox(room);
    const safe = typeOf(room) === "safeRoom";
    const own = boundaryWallIds(room).map((id) => wallById.get(id)).filter(Boolean)
      .filter((w) => normalizeWallKind(w) === "normal" || safe && normalizeWallKind(w) === "half");
    const partial = own.filter(w => normalizeWallKind(w) === "half");
    // Only the footprint uses the half wall as a solid. Its cap is not a ceiling.
    const floor = partial.length && {...state, walls:walls.map(w=>partial.includes(w) ? {...w,kind:"normal"} : w)};
    const span = floor && roomMeasurements(floor, room)?.interior;
    const heights = own.filter(w=>!partial.includes(w)).map((w) => Number(w.height)).filter((h) => Number.isFinite(h) && h > 0);
    const thick = own.map((w) => Number(w.thickness)).filter((t) => Number.isFinite(t) && t > 0);
    const area = floor ? roomClearArea(floor, room).area : exactArea.get(room.key) ?? roomClearArea(state, room).area;
    const estimate = Number.isFinite(area) ? null : approximateArea(room, voids);
    return {
      key: room.key,
      name: roomDisplayName(meta[room.key]) || null,
      type: typeOf(room),
      area: Number.isFinite(area) ? area : estimate,
      ...(estimate != null ? { areaEstimated: true } : {}),
      width: room.holes?.length ? roomMinDim(room.key)
        : span ? Math.min(span.width, span.depth) : Math.min(b.x1 - b.x0, b.z1 - b.z0),
      ceiling: heights.length ? Math.min(...heights) : (own.length > partial.length ? WALL_H : null),
      wallThickness: thick.length ? Math.min(...thick) : (own.length ? WALL_T : null),
      ...(safe ? { walls: safeWalls(room, own) } : {}),
      ...(partial.length ? { halfWalls:partial.map(w=>({id:w.id, height:halfWallTop(w)})) } : {}),
      ...perRoom.get(room.key),
    };
  });

  const stairs = items.filter((it) => it.type === "stairs").map((it) => {
    // one layout for the plan, the model and this check (js/stair_layout.js);
    // a legacy flight is measured only when it is straight, a designed one
    // always (its smallest going, winders at the walking line)
    const lay = stairLayout(it, stairVariantShape(it.variant));
    const going = lay.designed ? (stairCodeReport(lay, { minTread: 0 }).find((r) => r.rule === "stairMinTread") || {}).value : null;
    return {
      id: it.id,
      riser: Number(it.riserHeight) || lay.riser,
      tread: lay.designed ? (going > 0 ? going : null)
        : lay.shape === "straight" ? (Number(it.treadDepth) || lay.going) : null,
    };
  });
  const guards = walls.filter((w) => normalizeWallKind(w) === "railing")
    .map((w) => ({ id: w.id, height: Number(w.height) || 0 }));
  // enclosed spaces the user chose not to make into rooms
  const keys = new Set(rooms.map(r => r.key));
  const declinedRooms = enclosures.filter(r => !keys.has(r.key))
    .map(r => ({key:r.key, name:roomDisplayName(meta[r.key]) || null}));
  return { rooms: planRooms, stairs, guards, declined:declinedRooms.length, declinedRooms };
}
