import { inRoom } from "./geometry/room_boundary.js";

/* The room meant by the selection: itself, or the one a selected piece is in. */
export function roomInHand(sel, rooms) {
  if (sel?.kind === "room") return rooms.find((r) => r.key === sel.ref) || null;
  if (sel?.kind === "item" && sel.ref) return rooms.find((r) => inRoom(r, sel.ref.x, sel.ref.z)) || null;
  return rooms.length === 1 ? rooms[0] : null;
}
