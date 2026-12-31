/* Previous / next view in the model viewport. js/core/view_history.js decides
   what one step is; this file reads and restores the camera. */
import { cadflowText } from "../cadflow_strings.js";
import { restoreNamedCameraPose } from "../core/named_camera_views.js";
import { createViewHistory } from "../core/view_history.js";
import { namedCameraCenterY, syncCommandManager } from "./command_manager.js";
import { flash } from "./drawing_sheet_touch.js";
import { E } from "../modeler.js";

let drawnCamera = "", viewOwner = "", watchedCanvas = null, suspended = false;

const viewHistory = () => E.viewHistory ||= createViewHistory({ onChange: () => { if (E.open) syncCommandManager(); } });

/* Runs after every draw, so it first compares the raw camera numbers and reads
   the rest only when one of them moved. */
export function noteViewHistory(view) {
  if (suspended || !view || !E.open || E.pvBusy) return;
  const owner = E.docType + ":" + ((E.docType === "assembly" ? E.assembly : E.def)?.key || "");
  const t = view.target, zoom = view.cam?.zoom ?? 1, f = view.fixedFrame;
  const raw = [owner, view.az, view.el, view.dist, zoom, t.x, t.y, t.z, view.getProjection(), f ? [f.origin.x, f.origin.y, f.origin.z, f.normal.x, f.normal.y, f.normal.z, f.yAxis.x, f.yAxis.y, f.yAxis.z].join() : ""].join("|");
  if (raw === drawnCamera) return;
  drawnCamera = raw;
  const history = viewHistory();
  if (owner !== viewOwner) { viewOwner = owner; history.reset(); }
  watchCanvas();
  const centerY = f ? 0 : namedCameraCenterY();
  history.seen({
    az: view.az, el: view.el, dist: view.dist, zoom, projection: view.getProjection(),
    worldTarget: f ? { x: f.origin.x + t.x, y: f.origin.y + t.y, z: f.origin.z + t.z } : { x: t.x, y: t.y + centerY, z: t.z },
    ...(f ? { frame: structuredClone({ origin: f.origin, xAxis: f.xAxis, yAxis: f.yAxis, normal: f.normal }) } : {}),
  });
}

function watchCanvas() {
  const canvas = document.querySelector("#modeler #mdPrev");
  if (!canvas || canvas === watchedCanvas) return;
  watchedCanvas = canvas;
  const down = new Set();
  canvas.addEventListener("pointerdown", event => { down.add(event.pointerId); viewHistory().hold(true); }, true);
  for (const name of ["pointerup", "pointercancel"]) window.addEventListener(name, event => { if (down.delete(event.pointerId) && !down.size) viewHistory().hold(false); }, true);
}

/* The exploded-view recording drives the camera itself. */
export function suspendViewHistory(on) { suspended = !!on; }

function stepView(pose, emptyKey) {
  if (!pose) { flash(cadflowText(emptyKey)); return false; }
  try { restoreNamedCameraPose(E.pv, pose, namedCameraCenterY()); E.pv.userFramed = true; }
  catch (error) { flash(error.message); return false; }
  return true;
}
export const previousView = () => stepView(E.viewHistory?.back(), "noPrevView");
export const nextView = () => stepView(E.viewHistory?.forward(), "noNextView");

/* Alt+← and Alt+→. Plain and Shift arrows already belong to sketch nudging and
   lists, and Ctrl+Shift+Z (the usual CAD key) is Redo here. */
export function viewHistoryKey(event, editingField) {
  if (editingField || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return false;
  event.preventDefault();                 // the browser's own Back and Forward
  if (E.mode === "3d") (event.key === "ArrowLeft" ? previousView : nextView)();
  return true;
}
