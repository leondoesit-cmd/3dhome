/* Putting finishes on the plan: which parts a piece has, which pieces a scope
   covers, and the undoable edits behind the finishes dialog and the gallery. */
import { flash } from "./ui.js";
import { t } from "./i18n.js";
import { boundaryWallIds, roomsAtWall } from "./geometry/room_boundary.js";
import { wallRoomFaces } from "./room_finishes.js";
import { paintFace } from "./wall_face_finish.js";
import { canEditPlan, S, touchItem3D } from "./state.js";
import { loadThree, THREE } from "./three_lazy.js";
import { FURN, buildItem, flabel } from "./furniture.js";
import { clearGroup, recordSourceColors } from "./primitives.js";
import { quietPbrLoads } from "./pbr_material.js";
import { rolesForColors } from "./item_finishes.js";
import { partsOfLook, putLook, withChoices } from "./item_look_draft.js";
import { famLabel, famOf, layoutCab, presetById } from "./cabinet.js";
import { detectRooms, detectRoomCycles } from "./geometry.js";
import { guardedWallTool } from "./interaction/wall_edit.js";
import { refLocked } from "./user_layers.js";
import { onAfterRestore, pushHistory } from "./history.js";
import { render2D } from "./plan2d.js";
import { fillProps } from "./ui_props.js";
import { applyStyle, itemsInRooms, styleById } from "./style_palettes.js";
import { isMaterialRef } from "./material_library.js";

const roleCache = new Map();
/** The finishable parts of a piece. Needs three (await loadThree() first). */
export function rolesOfItem(it) {
  if (!it || !FURN[it.type] || it.cab || it.type === "cabsys") return [];
  const key = it.type + ":" + (it.variant || "");
  let roles = roleCache.get(key);
  if (!roles) {
    const g = new THREE.Group(), f = FURN[it.type];
    try {
      roles = rolesForColors(recordSourceColors(() => quietPbrLoads(() =>
        buildItem(g, { type: it.type, variant: it.variant, x: 0, z: 0, w: f.w, d: f.d, h: f.h, rot: 0 }))));
    } finally { clearGroup(g); }
    if (!f.custom) roleCache.set(key, roles);
  }
  return roles;
}

export function roomOfItem(it, rooms = detectRooms()) {
  return rooms.find((r) => itemsInRooms([it], [r]).length) || null;
}

// an older save may name only its preset, which says more than its size does
const familyOf = (it) => it.cab?.fam || presetById(it.cab?.preset)?.fam || famOf(it);
/** What counts as "the same type": a designed cabinet goes by its family, so a wardrobe is no kitchen unit. */
export function finishKind(it) {
  return it.cab || it.type === "cabsys" ? "cabsys:" + familyOf(it) : it.type;
}
export function finishKindLabel(it) {
  const family = (it.cab || it.type === "cabsys") && familyOf(it);
  return family && family !== "free" ? famLabel(family) : flabel(it.type);
}

/** Scope → pieces of this floor: "one" | "type_room" | "type_home" | "room" (every piece in its room). Locked ones are left out. */
export function scopeItems(it, scope) {
  let list = [it];
  if (scope === "type_home") list = S.items.filter((o) => finishKind(o) === finishKind(it));
  else if (scope === "type_room" || scope === "room") {
    const room = roomOfItem(it);
    if (room) list = itemsInRooms(S.items, [room]).filter((o) => scope === "room" || finishKind(o) === finishKind(it));
  }
  return list.filter((o) => !refLocked(o));
}

function refresh() {
  showWallColor();
  render2D();
  fillProps();
}

/* The global wall colour field shows the state, also after an undo. */
function showWallColor() {
  const input = document.getElementById("wallcol");
  if (input) input.value = "#" + S.wallColor.toString(16).padStart(6, "0");
}
onAfterRestore(showWallColor);

/** The parts of a piece the finish window offers. */
export function finishPartsOf(it) {
  if (!it.cab && it.type !== "cabsys") return partsOfLook(it, rolesOfItem(it));
  const parts = layoutCab(structuredClone(it)).parts; // a layout may bring the stored design up to date; looking must not
  return partsOfLook(it, [], {
    fronts: parts.some((p) => p.mat === "front" || p.mat === "doorPanel" || p.mat === "batten"),
    top: parts.some((p) => p.mat === "top"),
  });
}

/** The pieces a scope would change with these choices ([{ part, ref, more }]). */
export function piecesForChoices(it, choices, scope) {
  return scopeItems(it, scope).filter((o) => finishPartsOf(o).some((p) => choices.some((c) => c.part === p.id)));
}

/** One undo step: every choice of the window on every piece in scope. Returns how many pieces changed. */
export function applyFinishChoices(it, choices, scope) {
  if (!canEditPlan() || !choices.length) return 0;
  const looks = piecesForChoices(it, choices, scope).map((o) => [o, withChoices(o, choices, finishPartsOf(o))])
    .filter(([o, look]) => putLook({ ...o }, look));
  if (!looks.length) return 0;
  pushHistory();
  for (const [o, look] of looks) { putLook(o, look); touchItem3D(o, "build"); }
  refresh();
  return looks.length;
}

/** A whole-piece material on every piece in scope (the caller owns the undo step).
    It replaces the finishes of single parts, which would cover it. */
export function setItemTexture(it, scope, fields) {
  if (!canEditPlan()) return 0;
  const list = scopeItems(it, scope);
  for (const o of list) { putLook(o, fields); touchItem3D(o, "build"); }
  return list.length;
}

/** One undo step: a style on one room, or on the whole floor. */
export async function putStyle(styleId, { roomKey, walls, floors, furniture, cabinets }) {
  const style = styleById(styleId);
  await loadThree();
  if (!canEditPlan()) return null;
  const rooms = detectRooms().filter((r) => !roomKey || r.key === roomKey);
  if (!style || (!rooms.length && roomKey)) return null;
  return guardedWallTool(()=>{
    pushHistory();
    const done = applyStyle(S, style, { rooms, whole: !roomKey, walls, floors, furniture, cabinets, rolesOf: (it) => rolesOfItem(it).map((r) => r.id) });
    if (cabinets) for (const it of S.items) if (it.cab) touchItem3D(it, "build");
    S.dirty3D = true;
    refresh();
    return done;
  });
}

/** One undo step: wall paint in one room, or (no roomKey) on the whole floor. */
export function putPaint(color, sheen, roomKey) {
  if (!canEditPlan()) return false;
  return guardedWallTool(()=>applyWallPaint(color,sheen,roomKey));
}

function applyWallPaint(color,sheen,roomKey) {
  const rooms = detectRooms(), room = roomKey && rooms.find((r) => r.key === roomKey);
  if (roomKey && !room) return false;
  const ids = room ? new Set(boundaryWallIds(room)) : null;
  const boundaries = room && detectRoomCycles();
  // on a wall shared with another room only this room's face is painted
  const faces = S.walls.filter((w) => !ids || ids.has(String(w.id))).map((w) => {
    if (!room) return [w, 0];
    const seen = wallRoomFaces(w, boundaries), mine = seen.filter(f => f.room === room);
    const owners = roomsAtWall(boundaries, w.id);
    if (!mine.length || owners.some(r => !seen.some(f => f.room === r))) return [w, null];
    if (owners.length === 1) return [w, 0];
    return [w, mine.length === 1 && seen.every(f => f.room === room || f.side !== mine[0].side) ? mine[0].side : null];
  });
  if (faces.some(([, side]) => side === null)) {
    flash(t("paint_face_unknown"), "error");
    return false;
  }
  pushHistory();
  if (color != null) {
    if (room) (S.roomMeta[room.key] ||= {}).wall = color;
    else {
      S.wallColor = color;
      for (const r of rooms) if (S.roomMeta[r.key]) delete S.roomMeta[r.key].wall;
    }
  }
  for (const [w, side] of faces) paintFace(w, side, { covers: color != null, sheen });
  S.dirty3D = true;
  refresh();
  return true;
}
