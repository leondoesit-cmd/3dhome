// Grip-mode geometry and strings for the planner's wall-end grips
// (js/interaction/grip_modes.js), apart so Node tests can import them.
import { getLang } from "../i18n.js";

export const GRIP_MODES = ["stretch", "rotate", "move"];
const GRIP_STRINGS = {
  stretch: ["Stretch", "מתיחה"], rotate: ["Rotate", "סיבוב"], move: ["Move", "הזזה"],
  hint: ["Tab: next grip mode", "Tab: מצב אחיזה הבא"],
};
const GRIP_ANGLE_SNAP = 15, GRIP_ANGLE_PULL = 4;

export function gripText(key) {
  const pair = GRIP_STRINGS[key];
  return pair ? (getLang() === "he" ? pair[1] : pair[0]) : key;
}

export function nextGripMode(mode) {
  const at = GRIP_MODES.indexOf(mode);
  return GRIP_MODES[(at + 1) % GRIP_MODES.length];
}

/* The grabbed end turned about the pivot toward the pointer, at the wall's
   own length. Within 4° of a 15° step it lands on the step. */
export function gripRotate(pivot, grabbed, pointer) {
  const length = Math.hypot(grabbed.x - pivot.x, grabbed.z - pivot.z);
  const dx = pointer.x - pivot.x, dz = pointer.z - pivot.z;
  if (!(length > 0) || Math.hypot(dx, dz) < 1e-9) return { x: grabbed.x, z: grabbed.z };
  let deg = Math.atan2(dz, dx) * 180 / Math.PI;
  const step = Math.round(deg / GRIP_ANGLE_SNAP) * GRIP_ANGLE_SNAP;
  if (Math.abs(deg - step) <= GRIP_ANGLE_PULL) deg = step;
  const rad = deg * Math.PI / 180;
  return { x: pivot.x + Math.cos(rad) * length, z: pivot.z + Math.sin(rad) * length };
}

/* Both ends moved by the pointer's travel from the grab, on the plan grid. */
export function gripMove(startA, startB, grab, pointer, grid) {
  const g = grid > 0 ? grid : 1;
  const dx = Math.round((pointer.x - grab.x) / g) * g, dz = Math.round((pointer.z - grab.z) / g) * g;
  return { a: { x: startA.x + dx, z: startA.z + dz }, b: { x: startB.x + dx, z: startB.z + dz } };
}
