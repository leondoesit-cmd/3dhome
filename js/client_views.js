/* The presentation's 3D pictures, taken from the app's own 3D view so a client
   sees the same light and materials. Structural sync waits meanwhile, and the
   floor, camera, lens, hour and selection come back on every way out. */
import { S } from "./state.js";
import { recallView } from "./camera_views_ui.js";
import { applyLens } from "./view3d/gizmo_env.js";
import { currentLens } from "./view3d/view_lens.js";
import { ensureBuilt, frameView, getNavigationView, has3D, init3D, restoreNavigationView, snapshot3D } from "./view3d.js";
import { setHour } from "./ui/sun_controls.js";
import { floorById, switchFloorAndWait } from "./floors.js";
import { pauseStructureSync } from "./plan_sync.js";
import { render2D } from "./plan2d.js";
import { heldSelection } from "./client_capture.js";

/* Rebuilt once nothing has changed the scene for a moment (late textures). */
async function settled() {
  let changedAt = performance.now();
  const limit = changedAt + 6000, mark = () => { changedAt = performance.now(); };
  window.addEventListener("scene3d:rebuilt", mark);
  do { ensureBuilt(); await new Promise(done => setTimeout(done, 120)); } while (performance.now() - changedAt < 480 && performance.now() < limit);
  window.removeEventListener("scene3d:rebuilt", mark);
}

/* 3D that has just started draws nothing until its shaders are ready. */
function blank(canvas) {
  const small = document.createElement("canvas"), g = small.getContext("2d", { willReadFrequently: true });
  small.width = 48; small.height = 32;
  g.drawImage(canvas, 0, 0, 48, 32);
  const data = g.getImageData(0, 0, 48, 32).data;
  return canvas.width < 40 || !data.some((value, i) => i % 4 !== 3 && value > 24);
}

/* As a JPEG: pages of PNGs would be tens of megabytes. */
export async function picture3D(gone = () => false) {
  await settled();
  for (let tries = 0; tries < 40 && !gone(); tries++) {
    const png = await snapshot3D(), image = new Image(), out = document.createElement("canvas");
    if (png) {
      image.src = png;
      await image.decode();
      out.width = image.naturalWidth; out.height = image.naturalHeight;
      out.getContext("2d").drawImage(image, 0, 0);
      if (!blank(out)) return out.toDataURL("image/jpeg", 0.92);
    }
    await new Promise(done => setTimeout(done, 300));
    if (gone()) return null;
    ensureBuilt();
  }
  return null;
}

export async function clientViews(snapshot, shots, gone) {
  if (!has3D()) await init3D();
  if (gone() || !has3D()) return;
  const floor = S.workspace.activeFloor, nav = getNavigationView(), lens = currentLens(), selected = heldSelection(S);
  const capture = {workspace:S.workspace, floor, referenceFloor:S.workspace.referenceFloor, visiting:floor};
  const resume = pauseStructureSync();
  S.presentationCapture = capture;
  try {
    S.sel = null;
    if (!document.body.classList.contains("used-3d")) frameView();
    shots.hero = await picture3D(gone);
    for (const view of snapshot.views) {
      if (gone() || S.workspace !== capture.workspace || S.workspace.activeFloor !== capture.visiting) return;
      try {
        if (!await recallView(view.id, (hour, lighting) => {
          capture.visiting = S.workspace.activeFloor;
          capture.light = {hour, lighting, floor:capture.visiting};
        })) continue;
        S.sel = null;
        const src = await picture3D(gone);
        if (src) shots.pictures.push({ id: view.id, name: view.name, src });
      } finally {
        // Leaving a floor captures its live hour into the stored scene.
        const light = capture.light;
        if (light && S.workspace === capture.workspace && S.workspace.activeFloor === light.floor && S.hour === light.lighting)
          setHour(light.hour, true);
        capture.light = null;
      }
    }
  } finally {
    try {
      if (S.workspace === capture.workspace && S.workspace.activeFloor === capture.visiting) {
        if (floorById(floor) && S.workspace.activeFloor !== floor) await switchFloorAndWait(floor);
        if (S.workspace === capture.workspace && S.workspace.activeFloor === floor) {
          applyLens(lens); restoreNavigationView(nav);
          S.sel = selected();
        }
      }
    } finally { delete S.presentationCapture; resume(); render2D(); }
  }
}
