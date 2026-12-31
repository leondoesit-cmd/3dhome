/* A click is not a drag. A hand shakes by a pixel or two while it clicks, and
   every drag snaps to the grid, so without this a click on a door moved it.
   An object starts to follow the pointer only after a real move. */
const FOLLOWS = new Set(["opening", "openingElev", "item", "itemElev", "itemRotate", "node", "wall", "marker",
  "markerElev", "slabvoid", "mep", "room"]);
const SLACK = 4, TOUCH_SLACK = 8; // screen pixels

let press = null;
// a press in the 3D view arrives in plan units and carries its screen point beside them
const at = e => {
  const p = e.perspectiveAnchor || e;
  return { client: p.clientX != null && { x: p.clientX, y: p.clientY }, offset: p.offsetX != null && { x: p.offsetX, y: p.offsetY } };
};
export function beginPress(e) {
  press = { at: at(e), slack: e.coarse || e.pointerType === "touch" ? TOUCH_SLACK : SLACK };
}
/** True while the pointer has not yet left the spot it pressed. */
export function stillPressing(action, e) {
  if (!press || !FOLLOWS.has(action)) return false;
  // Shift repeats the last position in the plan's own frame, without a screen one
  const now = at(e), frame = now.client && press.at.client ? "client" : "offset", a = press.at[frame], b = now[frame];
  if (!a || !b || Math.hypot(b.x - a.x, b.y - a.y) < press.slack) return true;
  press = null; // once it moves, it follows everywhere, also back to where it began
  return false;
}
