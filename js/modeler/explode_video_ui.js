/* Records the exploded-view animation to a video file, and puts the assembly on
   screen at one moment of that animation (also used by the playback panel). */
import { uiDir } from "../text_dir.js";
import { cadflowText } from "../cadflow_strings.js";
import { explodeTargets } from "../cad_exploded_view.js";
import { boxFitDistance, poseExplodedGroup, recordVideo, VIDEO_MOTIONS, VIDEO_SECONDS, VIDEO_SIZES, videoType, withWebmDuration } from "../core/explode_video.js";
import { captureNamedCameraPose, restoreNamedCameraPose } from "../core/named_camera_views.js";
import { normalizeTransform } from "../modeler_part_geometry.js";
import { namedCameraCenterY, openQuickForm } from "./command_manager.js";
import { flash } from "./drawing_sheet_touch.js";
import { el } from "./editor_dom.js";
import { downloadBytes } from "./export_measure.js";
import { suspendViewHistory } from "./view_history_ui.js";
import { setMode } from "./library_io.js";
import { assemblyBounds } from "./library_store.js";
import { E, explodedPlaybackStop, refreshAll, root } from "../modeler.js";
import { getLang } from "../i18n.js";

/** Moves the drawn components to `progress` of the saved steps, without a rebuild. */
export function poseExplodedView(assembly, viewId, progress) {
  poseExplodedGroup(E.pv?.grp, assembly, viewId, progress, normalizeTransform);
}

/** Remembers the camera and the explode state; the result puts both back. */
export function holdPresentation(assembly) {
  const view = E.pv, centerY = namedCameraCenterY(), camera = captureNamedCameraPose(view, centerY), exploded = assembly.exploded;
  const offsets = explodeTargets(assembly).map(({ component }) => [component, component.explodedOffset ? { ...component.explodedOffset } : component.explodedOffset]);
  suspendViewHistory(true);
  return () => {
    for (const [component, offset] of offsets) if (offset === undefined) delete component.explodedOffset; else component.explodedOffset = offset;
    if (exploded === undefined) delete assembly.exploded; else assembly.exploded = exploded;
    try {
      if (E.pv === view && E.assembly === assembly) {
        refreshAll({ assemblyPoseOnly: true, skipAssemblySolve: true });
        restoreNamedCameraPose(view, camera, centerY);
      }
    } finally { suspendViewHistory(false); }
  };
}

export function openExplodeVideo() {
  const assembly = E.assembly, type = videoType();
  if (!type) { flash(cadflowText("videoUnsupported"), 7000); return; }
  const views = (assembly.explodedViews || []).filter(view => view.steps?.length);
  if (!views.length) { flash(cadflowText("videoNoView"), 7000); return; }
  if (explodedPlaybackStop) explodedPlaybackStop();
  const current = views.find(view => view.id === assembly.activeExplodedView) || views[0];
  const choices = (keys, prefix) => keys.map(value => ({ value, label: cadflowText(prefix + value) }));
  openQuickForm({
    action: "explodevideo", icon: "ph-video-camera", title: cadflowText("videoCommand"), hint: cadflowText("videoHint"), presentationOnly: true,
    fields: [
      { key: "view", label: cadflowText("videoView"), type: "select", value: current.id, choices: views.map(view => ({ value: view.id, label: view.name || view.id })) },
      { key: "motion", label: cadflowText("videoMotion"), type: "select", value: "explode", choices: choices(VIDEO_MOTIONS, "motion_") },
      { key: "seconds", label: cadflowText("videoSeconds"), type: "number", value: current.animationDurationSeconds || Math.max(4, current.steps.length), min: VIDEO_SECONDS.min, max: VIDEO_SECONDS.max, step: 1 },
      { key: "size", label: cadflowText("videoSize"), type: "select", value: "hd", choices: choices(Object.keys(VIDEO_SIZES), "size_") },
      { key: "fit", label: cadflowText("videoFit"), type: "boolean", value: true },
    ],
    onApply: values => {
      const seconds = Number(values.seconds);
      if (!(seconds >= VIDEO_SECONDS.min && seconds <= VIDEO_SECONDS.max)) { flash(cadflowText("videoBadLength", VIDEO_SECONDS)); return false; }
      if (E.assembly !== assembly) return false;
      setTimeout(() => recordExplodeVideo(assembly, { ...values, seconds, type }), 0);   // after the form has closed and redrawn
      return true;
    },
  });
}

/** Resolves to the Blob it downloaded, or null after Cancel or a failure. */
export async function recordExplodeVideo(assembly, { view: viewId, motion, seconds, size, fit, type }) {
  if (!E.pv || E.assembly !== assembly) return null;
  // Changing the mode fits the view, so the camera is remembered first.
  const mode = E.mode, restore = holdPresentation(assembly);
  if (mode !== "3d") setMode("3d");
  const view = E.pv, [width, height] = VIDEO_SIZES[size], picture = document.createElement("canvas"), stop = new AbortController();
  const dialog = el("dialog", "pro-dialog md-recording"), title = el("h2"), bar = el("progress"), cancel = el("button");
  dialog.dir = uiDir(getLang());
  title.textContent = cadflowText("videoRecording");
  title.id = "mdRecordingTitle";
  dialog.setAttribute("aria-labelledby", title.id);
  bar.max = 1;
  bar.setAttribute("aria-labelledby", title.id);
  cancel.type = "button";
  cancel.textContent = cadflowText("cancel");
  cancel.onclick = () => stop.abort();
  dialog.append(title, bar, cancel);
  dialog.addEventListener("cancel", event => { event.preventDefault(); stop.abort(); });
  dialog.addEventListener("keydown", event => event.stopPropagation());
  picture.width = width;
  picture.height = height;
  const ctx = picture.getContext("2d", { alpha: false }), backdrop = backgroundOf(view.rr.domElement);
  let blob = null, failure = null;
  try {
    root.append(dialog);
    dialog.showModal();
    view.setCaptureSize({ width, height });
    if (fit) frameMotion(assembly, viewId, view);
    blob = await recordVideo({
      canvas: picture, motion, seconds, type, signal: stop.signal,
      prepare: async () => { for (let i = 0; i < 3; i++) { view.render(); ctx.drawImage(view.rr.domElement, 0, 0); ctx.getImageData(0, 0, 1, 1); await new Promise(done => setTimeout(done, 30)); } },
      onProgress: part => { bar.value = part; },
      draw: progress => {
        if (!E.open || E.pv !== view || E.assembly !== assembly) { stop.abort(); return; }
        poseExplodedView(assembly, viewId, progress);
        view.render();
        ctx.fillStyle = backdrop;
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(view.rr.domElement, 0, 0, width, height);   // same task as the render, before the browser clears the canvas
      },
    });
  } catch (error) { failure = error; }
  finally {
    view.setCaptureSize(null);
    restore();
    if (mode !== "3d" && E.open && E.assembly === assembly) setMode(mode);
    dialog.close();
    dialog.remove();
  }
  if (failure) { flash(cadflowText("videoFailed", { why: failure.message || failure }), 7000); return null; }
  if (!blob) { flash(cadflowText("videoCancelled")); return null; }
  if (blob.size < 512) {   // a container header and no pictures
    flash(cadflowText("videoFailed", { why: cadflowText("videoEmpty") }), 7000);
    return null;
  }
  const webm = blob.type.startsWith("video/webm"), bytes = new Uint8Array(await blob.arrayBuffer());
  downloadBytes(webm ? withWebmDuration(bytes, seconds * 1000) : bytes, (assembly.name || "assembly") + "-exploded." + (webm ? "webm" : "mp4"), blob.type);
  flash("✓ " + cadflowText("videoSaved"));
  return blob;
}

/* Fills the picture with everything the parts pass through, first to last step. */
function frameMotion(assembly, viewId, view) {
  const all = { x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity };
  for (const progress of [0, 1]) {
    poseExplodedView(assembly, viewId, progress);
    const box = assemblyBounds();
    for (const axis of box ? ["x", "y", "z"] : []) {
      all[axis + "0"] = Math.min(all[axis + "0"], box[axis + "0"]);
      all[axis + "1"] = Math.max(all[axis + "1"], box[axis + "1"]);
    }
  }
  if (!Number.isFinite(all.x0)) return;
  const origin = view.fixedFrame?.origin || { x: 0, y: 0, z: 0 };
  view.frame(1, all);
  if (!view.fixedFrame && !view.cam.isOrthographicCamera) {
    const drawn = view.dist;
    view.place();
    const scale = Math.hypot(view.cam.position.x - view.target.x, view.cam.position.y - namedCameraCenterY() - view.target.y, view.cam.position.z - view.target.z) / drawn;
    view.dist = Math.max(1, boxFitDistance(all, { az: view.az, el: view.el, fov: view.cam.fov, aspect: view.cam.aspect }) / scale / (view.cam.zoom || 1));
  }
  view.target.set((all.x0 + all.x1) / 2 - origin.x, (all.y0 + all.y1) / 2 - origin.y, (all.z0 + all.z1) / 2 - origin.z);
}

/* The view may draw on a transparent canvas; the film needs what is behind it. */
function backgroundOf(node) {
  for (; node; node = node.parentElement) {
    const color = getComputedStyle(node).backgroundColor;
    if (color && color !== "transparent" && !/,\s*0\)$/.test(color)) return color;
  }
  return "black";
}
