import { boundaryWallIds, inRoom } from "../geometry/room_boundary.js";
/* "Furnish this room": the generator's room templates on a room the user drew.
   Pressing again cycles through the other arrangements, best first. Each press
   is one undo step; locked and pinned pieces stay and are furnished around. */
import { canEditPlan, S } from "../state.js";
import { removeStairVoids } from "../stair_floors.js";
import { orphanChildren, releaseLockedRiders } from "../stack.js";
import { refLocked } from "../user_layers.js";
import { detectRooms, roomName } from "../geometry.js";
import { roomTypeOf } from "../room_types.js";
import { roomPreset } from "../room_presets.js";
import { commitArrangement, furnishable, roomArrangements } from "./furnish.js";
import { FINISH_STYLES, wallRuns } from "./frame.js";

const kept = it => it.locked || it.pinned || it.fixed || it.mep || it.groupId != null;
const inside = room => S.items.filter(it => inRoom(room, it.x, it.z));
/* What a new arrangement would take away. */
export function replaceable(room) {
  const keep = new Set();
  for (const it of inside(room)) if (kept(it) || refLocked(it)) for (const rider of [it, ...ridersOf(it)]) keep.add(rider);
  return inside(room).filter(it => !keep.has(it));
}
const ridersOf = it => S.items.filter(o => o !== it && (o.on === it.id || o.supportId === it.id));

export const roomFurnishCommand = Object.freeze({
  id: "room.auto_furnish",
  failureCodes: Object.freeze(["ROOM_NOT_FOUND", "ROOM_TYPE_MISSING", "ROOM_NOT_SQUARE", "NO_ARRANGEMENT", "VIEW_ONLY", "INVALID_GENERATOR_ENVIRONMENT"]),
  prepare(params, env) {
    if (!env || env.state !== S) return { ok: false, reason: "INVALID_GENERATOR_ENVIRONMENT" };
    if (!canEditPlan()) return { ok: false, reason: "VIEW_ONLY" };
    const room = detectRooms().find(r => r.key === params?.roomKey);
    if (!room) return { ok: false, reason: "ROOM_NOT_FOUND" };
    const type = roomTypeOf(S.roomMeta[room.key]);
    if (!type || !furnishable(type)) return { ok: false, reason: "ROOM_TYPE_MISSING" };
    if (!wallRuns(room)) return { ok: false, reason: "ROOM_NOT_SQUARE" };
    const version = env.version && typeof env.version.current === "function" ? env.version.current() : null;
    return { ok: true, plan: { command: "room.auto_furnish", expectedVersion: version,
      params: { roomKey: room.key, type, index: Math.max(0, Math.floor(Number(params.index) || 0)), style: FINISH_STYLES[params.style] ? params.style : null } } };
  },
  preview: plan => plan && { kind: "room", roomKey: plan.params.roomKey },
  apply(plan) {
    if (!canEditPlan()) return { ok: false, reason: "VIEW_ONLY" };
    const { roomKey, type, index, style } = plan.params, room = detectRooms().find(r => r.key === roomKey);
    if (!room) return { ok: false, reason: "ROOM_NOT_FOUND" };
    const gone = new Set(replaceable(room)), before = S.items;
    S.items = S.items.filter(it => !gone.has(it));
    const list = roomArrangements(room, type, { style, count: 8, seed: 1, name: roomName(roomKey), frame: neighbours(room) });
    if (!list.length) { S.items = before; return { ok: false, reason: "NO_ARRANGEMENT" }; }
    releaseLockedRiders(gone);
    removeStairVoids([...gone]);
    orphanChildren(null);
    const made = commitArrangement(list[index % list.length]);
    made.items.forEach(it => { delete it.keepClear; delete it.useZone; });
    return { ok: true, created: made.items.map(it => ({ kind: "item", id: it.id })), changed: [], effects: { dirty3D: true, refreshTree: true, refreshInspector: true, updateCost: true,
      events: [{ type: "planner-room-furnished", roomKey, index: index % list.length, count: list.length }] } };
  },
});
/* What the rest of the home already has, so a living room does not get a
   second dining table and a hall by the front door gets the shoe cabinet. */
function neighbours(room) {
  const types = detectRooms().filter(r => r.key !== room.key).map(r => roomTypeOf(S.roomMeta[r.key]));
  const shared = new Map();
  for (const r of detectRooms()) for (const id of boundaryWallIds(r)) shared.set(id, (shared.get(id) || 0) + 1);
  const front = S.openings.find(o => o.type === "door" && room.key.split(",").includes(String(o.wall)) && shared.get(String(o.wall)) === 1);
  return { hasDiningRoom: types.includes("dining"), homeHasShower: types.some(q => q === "bathroom" || q === "ensuite"), isEntrance: !!front, frontDoorId: front ? front.id : null };
}
export const needsType = room => { const type = roomTypeOf(S.roomMeta[room.key]); return !type || !roomPreset(type) || !furnishable(type); };
