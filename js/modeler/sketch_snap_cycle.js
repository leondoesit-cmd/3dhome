import { t } from "../modeler_strings.js";
import { resolveSnapCycle, sketchSnapCandidateKey } from "../modeler_inference.js";
import { sketchInstanceNames } from "../sketch_names.js";
import { ensureSketch } from "../sketch_solver.js";
import { E, SKETCH_DRAW_TOOLS } from "../modeler.js";
import { drawSketch } from "./drawing_sheet_render.js";
import { snapPt } from "./prefs_snap.js";
import { instanceLabels } from "./sketch_dimension_editor.js";
import { syncStatus } from "./sketch_entities.js";

let previous, chosen;

export function clearDraftSnap() {
  previous = chosen = null;
  E._osnap = null;
  E.inferenceCandidates = [];
  E.inferenceIndex = 0;
}

export function draftSnapActive() {
  return E.docType === "part" && SKETCH_DRAW_TOOLS.includes(E.tool) && E.osnap
    && (E.mode === "2d" || E.mode === "split" || E.mode === "3d" && E.modelPlaneActive)
    && (!E.drag || ["srect", "scirc", "spoly"].includes(E.drag.mode));
}

export function chooseDraftSnap(picked, uv, origin, hardOrtho) {
  const sketch = ensureSketch(E.def);
  if (previous?.sketch !== sketch || previous.tool !== E.tool) chosen = null;
  const {snap, candidates, selected} = resolveSnapCycle(picked, chosen);
  chosen = selected;
  previous = {sketch, tool: E.tool, candidates, uv, origin, hardOrtho, snap};
  return {snap, candidates};
}

export function cycleDraftSnap(direction) {
  if (!draftSnapActive() || E._suppressInference || previous?.sketch !== ensureSketch(E.def)
      || previous.tool !== E.tool || previous.candidates.length < 2) return false;
  const {candidates, uv, origin, hardOrtho, snap} = previous;
  const index = candidates.indexOf(snap);
  chosen = sketchSnapCandidateKey(candidates[(index + direction + candidates.length) % candidates.length]);
  E._mouse = snapPt(uv, null, origin, hardOrtho, true);
  drawSketch();
  syncStatus();
  return true;
}

export function draftSnapCaption() {
  const snap = E._osnap;
  if (!snap || !draftSnapActive() || previous?.sketch !== ensureSketch(E.def)) return "";
  const kind = {e:"sketchSnapEndpoint", o:"sketchSnapOrigin", m:"sketchSnapMidpoint", c:"sketchSnapCenter",
    q:"sketchSnapQuadrant", on:"sketchSnapCurve", h:"sketchSnapHorizontal", v:"sketchSnapVertical",
    par:"sketchSnapParallel", perp:"sketchSnapPerpendicular", ext:"sketchSnapExtension", wake:"sketchSnapAlignment"}[snap.k];
  if (!kind) return "";
  const names = sketchInstanceNames(previous.sketch, instanceLabels());
  const target = names.entities.get(snap.entityId) || names.points.get(snap.pointId)
    || (E.def.parts || []).find((part) => part.id === snap.partId)?.name || (snap.partId != null ? t("sketchSnapModel") : "");
  const endpoint = snap.k !== "c" ? names.points.get(snap.pointId) : "";
  const index = previous.candidates.findIndex((item) => sketchSnapCandidateKey(item) === sketchSnapCandidateKey(snap));
  return [t(kind), target, endpoint && endpoint !== target ? endpoint : "",
    index >= 0 && previous.candidates.length > 1 ? (index + 1) + "/" + previous.candidates.length + " · [ ]" : ""]
    .filter(Boolean).join(" · ");
}
