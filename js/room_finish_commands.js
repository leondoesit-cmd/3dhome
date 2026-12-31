/* The way in from the ribbon and the command search: each command opens its
   section of the inspector on the selected room or wall, and picks the
   obvious one when nothing is selected. */
import { S } from "./state.js";
import { detectRooms, roomHidden } from "./geometry.js";
import { roomInHand } from "./room_in_hand.js";
import { pickRoom } from "./room_pick.js";
import { flash, select } from "./ui.js";
import { finishText as T } from "./room_finishes_strings.js";
import { showRoomFinish } from "./ui_room_finishes.js";
import { takesZones } from "./wall_finish_zones.js";

export { roomInHand };

export function openRoomFinish(part, key) {
  const room = detectRooms().find((r) => r.key === key) || roomInHand(S.sel, detectRooms().filter((r) => !roomHidden(r.key)));
  if (!room) { pickRoom(() => T("clickRoom"), picked => openRoomFinish(part, picked)); return true; }
  showRoomFinish(part, () => select({ kind: "room", ref: room.key }));
  return true;
}

export function openWallZones() {
  const walls = S.walls.filter(takesZones), sel = S.sel?.kind === "wall" ? S.sel.ref : walls.length === 1 ? walls[0] : null;
  if (!sel) { flash(T("pickWall")); return false; }
  select({ kind: "wall", ref: sel });
  document.querySelector('#w_tabs button[data-wtab="finish"]')?.click();
  document.getElementById("w_zones")?.scrollIntoView({ block: "nearest" });
  return true;
}
