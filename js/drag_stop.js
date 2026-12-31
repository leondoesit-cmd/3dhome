/* Why the last dragged piece did not reach the pointer. The answer holds only
   while that piece stands where the drag left it, so an Undo, another move or
   a new size clears it. The reasons come from js/item_wall_snap.js. */
const FAR = 20; // cm between the pointer and the piece before a wall is worth a word
let note = null;

const poseOf = it => [it.x, it.z, it.rot, it.w, it.d].join();

export function noteDragStop(it, result, to) {
  const walls = result?.blocked && (result.reason === "gap" || result.reason === "wall");
  const short = walls ? Math.hypot(to.x - it.x, to.z - it.z) : 0;
  note = walls && result.wallIds?.length && (result.reason === "gap" || short > FAR)
    ? { id: it.id, pose: poseOf(it), reason: result.reason, wallIds: result.wallIds, gap: result.gap ?? null, need: result.need ?? null, to: { x: to.x, z: to.z } }
    : null;
}

export function dragStopOf(it) {
  return note && it && note.id === it.id && note.pose === poseOf(it) ? note : null;
}

export function clearDragStop() { note = null; }
