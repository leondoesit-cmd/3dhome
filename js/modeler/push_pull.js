// Push/Pull (Instant3D face extrude): with one planar face picked, sketch on
// that face, copy its exact outline (associative, as Copy face boundary does),
// finish the sketch and open Extrude, or Extrude Cut for the "cut" variant,
// with its drag arrow live. Additive: plain face drags still orbit.
import { E, H, openParametricFeature } from "../modeler.js";
import { currentHistoryNode } from "./document_history.js";
import { flash } from "./drawing_sheet_touch.js";
import { topologyEntriesForPart } from "../modeler/library_store.js";
import { selectedSolid } from "../modeler/part_commands.js";
import { copyFaceBoundary, modelRebuildPending } from "../modeler/sketch_entities.js";
import { copiedOutlineExtent, pushPullFeatureType, pushPullStartDepth, pushPullText } from "./push_pull_text.js";
import { lengthFromDocument } from "../core/document_length_units.js";
import { ensureSketch } from "../sketch_solver.js";
import { chooseSketchReference, finishSketchWorkflow, modelLengthUnit, selectedSketchableFace } from "../modeler/sketch_workflow.js";

export async function openPushPull(id) {
  if (E.authoring && E.authoring.phase === "sketch") { flash(pushPullText("inSketch")); return false; }
  let reference = selectedSketchableFace();
  if (!reference || !reference.descriptor || reference.descriptor.surface !== "plane") { flash(pushPullText("need")); return false; }
  const doc = E.def, generation = H.generation, history = currentHistoryNode();
  const authoring = E.authoring, selection = E.topologySelection, selected = E.sel, form = E.quickFormInstance;
  const phase = authoring?.phase, activeSketch = doc.activeSketch;
  const sessionIsCurrent = () => E.open && E.docType === "part" && E.def === doc && H.generation === generation;
  const pickIsCurrent = () => sessionIsCurrent() && currentHistoryNode() === history && E.authoring === authoring
    && E.authoring?.phase === phase && doc.activeSketch === activeSketch && E.quickFormInstance === form
    && E.sel === selected && E.topologySelection === selection && selection.find(ref => ref.kind === "face") === reference;
  let part = reference.partId != null ? doc.parts.find(p => p.id === reference.partId) : selectedSolid();
  const faceId = reference.persistentId;
  if (!part) {
    const owners = (doc.parts || []).filter(p => topologyEntriesForPart(p).some(e => e.kind === "face" && e.persistentId === faceId));
    if (owners.length === 1) part = owners[0];
  }
  if (!part || !doc.parts.includes(part)) { flash(pushPullText("need")); return false; }
  const partId = part.id;
  /* A face picked while the last rebuild is still running carries that run's
     preliminary name; sketching on it right after OK left the new sketch on a
     reference the finished rebuild no longer has. Wait for the rebuild, then
     take the face again from the finished topology. */
  if (modelRebuildPending()) {
    flash(pushPullText("waiting"));
    const deadline = Date.now() + 60000;
    while (pickIsCurrent() && modelRebuildPending() && Date.now() < deadline) await new Promise(function (r) { setTimeout(r, 60); });
    if (!pickIsCurrent()) return false;
    if (modelRebuildPending()) { flash(pushPullText("waiting")); return false; }
    part = doc.parts.find(p => p.id === partId);
    const face = part && topologyEntriesForPart(part).find(e => e.kind === "face" && e.persistentId === faceId);
    reference = face && { ...face, partId };
  }
  if (reference?.descriptor?.surface !== "plane") { flash(pushPullText("need")); return false; }
  chooseSketchReference(reference);
  const sketch = ensureSketch(doc), sketchAuthoring = E.authoring;
  const sketchIsCurrent = () => sessionIsCurrent() && E.authoring === sketchAuthoring && E.authoring.phase === "sketch"
    && E.authoring.sketchId === sketch.id && E.def.activeSketch === sketch.id;
  if (!sketchIsCurrent() || !sketch.support) return false;
  return copyFaceBoundary(part, sketch.support, sketch, 0, sketchIsCurrent).then(function (made) {
    if (!made || !sketchIsCurrent()) return false;
    finishSketchWorkflow();
    const extent = copiedOutlineExtent(sketch, made);
    const depth = pushPullStartDepth(extent, lengthFromDocument(1, modelLengthUnit()));
    const params = depth ? { depth } : {};
    if (id === "pushpullcut") {
      E.sel = part;
      Object.assign(params, { endCondition: "blind", direction: "reverse" });
    }
    openParametricFeature(pushPullFeatureType(id), params);
    return true;
  }, function (error) { flash(String(error && error.message || error)); return false; });
}
