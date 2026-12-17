/* The plan and library share the same offscreen renderer. Its background
   pictures yield to input and to the planner's last live or settling frame. */
import { quietStep } from "./plan_sprite_batch.js";
import { S } from "./state.js";

let lastInput = -Infinity, lastPlannerFrame = -Infinity;
const pressed = new Set();
let inspectorCompiling = false;

export function itemTransformHeld() {
  return pressed.size > 0 && (S.sel?.kind === "item" || S.sel?.kind === "items") &&
    (S.action === "item" || S.action === "itemRotate" || S.action === "itemElev");
}

export function notePlannerPictureFrame() {
  lastPlannerFrame = performance.now();
}

export function pictureIdleStep(urgent = false, since = -Infinity) {
  return quietStep({
    urgent, since, now: performance.now(), lastInput, lastPlannerFrame,
    pressed: pressed.size > 0, itemHeld: itemTransformHeld(),
  });
}

export function setInspectorPictureCompile(active) {
  inspectorCompiling = active;
}

export function offscreenPictureIdleStep(urgent, since) {
  const step = pictureIdleStep(urgent, since);
  // A same-task thumbnail or sprite readback would wait behind a cold
  // inspector pipeline on the shared GPU. Visible demand keeps priority.
  return !urgent && inspectorCompiling && !step.waitMs ? { waitMs: 50 } : step;
}

if (typeof window !== "undefined") {
  const note = () => { lastInput = performance.now(); };
  const capture = { capture: true, passive: true };
  window.addEventListener("pointerdown", e => { pressed.add(e.pointerId); note(); }, capture);
  window.addEventListener("pointermove", e => {
    if (e.buttons) {
      pressed.add(e.pointerId);
      note();
    } else {
      pressed.delete(e.pointerId);
    }
  }, capture);
  for (const type of ["pointerup", "pointercancel"]) {
    window.addEventListener(type, e => { pressed.delete(e.pointerId); note(); }, capture);
  }
  // A canvas can lose capture while the button still owns an edit.
  window.addEventListener("lostpointercapture", e => {
    if (!e.buttons) pressed.delete(e.pointerId);
    note();
  }, capture);
  for (const type of ["keydown", "wheel", "touchstart"]) window.addEventListener(type, note, capture);
  const clear = () => { pressed.clear(); note(); };
  window.addEventListener("blur", clear);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => { if (document.hidden) clear(); });
  }
}
