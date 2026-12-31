// The one Evaluate tool that owns the card at a time: its worker job, its 3D
// layer, its clicks, and the guarantee that closing it removes all of them.
import { assemblyHasExplodedOffsets } from "../cad_exploded_view.js";
import { evaluateInCadWorker } from "../core/cad_worker_client.js";
import { resolveAttachmentPayload } from "../core/attachment_store.js";
import { documentBodies } from "../core/evaluate_document.js";
import { tessellatePart } from "../core/part_tessellate.js";
import { formatDocumentLength, lengthFromDocument, lengthToDocument } from "../core/document_length_units.js";
import { t } from "../modeler_strings.js";
import { E, viewportPartByMesh } from "../modeler.js";
import { THREE } from "../three_lazy.js";
import { currentHistoryNode } from "./document_history.js";
import { measureWorldDirection, measureWorldPoint } from "./document_outputs.js";
import { btn, el } from "./editor_dom.js";
import { evalCardActions, openEvalCard } from "./export_measure.js";
import { cutTargetFeatureId } from "./feature_create.js";
import { modelParameterOverrides } from "./inspector.js";
import { setMode } from "./library_io.js";
import { activeParts, componentDef, defBounds, assemblyBounds } from "./library_store.js";
import { modelLengthUnit } from "./sketch_workflow.js";
import { pickOwnerChain } from "./topology_pick.js";
import { clearEvaluateLayer } from "./evaluate_overlay.js";
import { evalText, evaluateErrorText, evaluateLabel } from "./evaluate_strings.js";

let active = null;

const activeDocument = () => E.docType === "assembly" ? E.assembly : E.def;
const stampNow = () => ({ type: E.docType, document: activeDocument(), node: currentHistoryNode(), edit: E.massEditRevision || 0, tracked: E.trackedRevision || 0 });
const sameStamp = (a, b) => a.type === b.type && a.document === b.document && a.node === b.node && a.edit === b.edit && a.tracked === b.tracked;

export const evaluateTool = () => active;

/* Open the card for a tool. Opening another one, or this one again, first ends
   whatever ran before. `pick(event, view)` takes viewport clicks. */
export function openEvaluateTool(owner, hooks = {}) {
  endEvaluateTool();
  if (E.mode !== "3d") setMode("3d");
  const body = openEvalCard(owner, t("cmdEvaluate"), evaluateLabel(owner));
  if (!body) return null;
  const actions = evalCardActions();
  E.evaluateTool = owner;
  const tool = active = { owner, body, actions, ...hooks, controller: null, stamp: null, status: el("p", "md-evaluate-status"), result: el("div", "md-evaluate-result") };
  tool.status.setAttribute("role", "status");
  return tool;
}

export function endEvaluateTool() {
  const tool = active; if (!tool) return;
  active = null; E.evaluateTool = null;
  tool.controller?.abort();
  clearEvaluateLayer();
  tool.end?.();
}

/* A viewport click while a tool is open. True when the tool used it. */
export function evaluatePick(event, view) {
  if (!active?.pick) return false;
  active.pick(event, view);
  return true;
}

/* After every document refresh: a result of an older model is not shown. */
export function syncEvaluateTool() {
  const tool = active;
  if (!tool?.stamp || sameStamp(tool.stamp, stampNow())) return;
  tool.controller?.abort(); tool.controller = null; tool.stamp = null;
  clearEvaluateLayer(); tool.result.replaceChildren(); tool.stale?.();
  tool.status.textContent = evalText("stale");
}

/* Run one worker request for the open tool. A newer run, Cancel, closing the
   card or an edit of the model ends it; only the live run reaches `done`. */
export async function runEvaluate(tool, prepare, done, { keep = false } = {}) {
  tool.controller?.abort();
  const controller = tool.controller = new AbortController(), stamp = tool.stamp = stampNow(), live = () => active === tool && tool.controller === controller;
  if (!keep) tool.result.replaceChildren();
  const text = el("span"), cancel = btn(evalText("cancel"), () => controller.abort());
  text.textContent = evalText("working"); tool.status.replaceChildren(text, cancel);
  try {
    const request = await prepare();
    if (!live() || controller.signal.aborted) throw new DOMException("cancelled", "AbortError");
    const result = await evaluateInCadWorker(request, { signal: controller.signal, onProgress(progress) {
      if (live()) text.textContent = progress.percent != null ? evalText("percent", { n: progress.percent }) : ["rebuild", "mesh"].includes(progress.stage) && progress.name ? evalText("building", { name: progress.name }) : evalText("working");
    } });
    if (!live()) return;
    tool.controller = null; tool.status.replaceChildren();
    if (!sameStamp(stamp, stampNow())) { syncEvaluateTool(); return; }
    await done(result);
  } catch (error) {
    if (!live()) return;
    tool.controller = null; tool.stamp = null; clearEvaluateLayer();
    tool.status.textContent = error?.name === "AbortError" ? evalText("cancelled") : evaluateErrorText(error);
  }
}

/* ---- what there is to evaluate ---- */

/* Triangles the viewport draws for a body without exact history, placed where
   the mates put it (not where an exploded view shows it). */
function sceneTriangles({ path, partIds, placement }) {
  const out = [];
  E.pv?.grp.updateWorldMatrix(true, true);
  E.pv?.grp.traverse((mesh) => {
    if (!mesh.isMesh || !partIds.includes(mesh.userData.cadPart)) return;
    const owner = pickOwnerChain(mesh, E.pv.grp), own = owner.component ? [owner.component.id, ...owner.path].map(String) : [];
    if (own.join("/") === path.join("/")) placedTriangles(mesh, owner.group, placement, null, out);
  });
  return out;
}
/* A plain box is drawn with rounded edges for looks only: its own twelve
   triangles are measured. Null for every other drawn body. */
export function authoredBox(mesh) {
  const part = viewportPartByMesh.get(mesh)?.part;
  return part?.kind === "box" && (!part.meshData || part.exactPending) ? tessellatePart(part)?.positions || null : null;
}
/* `only` = a set of triangle numbers, or null for the whole mesh. */
export function placedTriangles(mesh, group, placement, only, out = []) {
  const point = new THREE.Vector3(), relative = new THREE.Matrix4(), place = new THREE.Matrix4();
  if (placement) { const m = placement.matrix, o = placement.translation; place.set(m[0], m[1], m[2], o.x, m[3], m[4], m[5], o.y, m[6], m[7], m[8], o.z, 0, 0, 0, 1); }
  const box = authoredBox(mesh);
  mesh.updateWorldMatrix(true, false); relative.copy(box ? mesh.parent.matrixWorld : mesh.matrixWorld);
  if (group) relative.premultiply(new THREE.Matrix4().copy(group.matrixWorld).invert()).premultiply(place);
  if (box) { for (let i = 0; i < box.length; i += 3) if (!only || only.has(Math.floor(i / 9))) { point.fromArray(box, i).applyMatrix4(relative); out.push(point.x, point.y, point.z); } return out; }
  const at = mesh.geometry.getAttribute("position"), index = mesh.geometry.getIndex(), n = index ? index.count : at.count;
  for (let i = 0; i < n; i++) if (!only || only.has(Math.floor(i / 3))) { point.fromBufferAttribute(at, index ? index.getX(i) : i).applyMatrix4(relative); out.push(point.x, point.y, point.z); }
  return out;
}

export const documentLookups = () => ({
  docType: E.docType, def: E.def, assembly: E.assembly, componentDef, activeParts, headOf: cutTargetFeatureId,
  parameterOverrides: E.docType === "part" ? { ...E.def?.parameterOverrides, ...modelParameterOverrides() } : null,
});
export const evaluationDocument = () => documentBodies({ ...documentLookups(), referenceMeshes: activeDocument()?.referenceMeshes, trianglesOf: sceneTriangles });

/* Fine enough for the size of the model, and bounded either way. */
export function evaluationDeflection() {
  const b = E.docType === "assembly" ? assemblyBounds() : activeParts(E.def).length ? defBounds(E.def) : null;
  return Math.max(0.001, Math.min(0.05, b ? Math.hypot(b.x1 - b.x0, b.y1 - b.y0, b.z1 - b.z0) * 0.0005 : 0.01));
}

/* Payloads may be saved as attachments; the worker gets the bytes. */
export async function resolvedBodies(bodies) {
  return Promise.all(bodies.map(async ({ request }) => request.payload ? { ...request, payload: { ...request.payload, data: await resolveAttachmentPayload(request.payload.data) } } : request));
}

/* The body under a click: the exact or display body, or a reference mesh when
   it is nearer (`meshHit` from reference_mesh_ui.js). */
export function bodyOfHit(object, bodies) {
  const owner = pickOwnerChain(object, E.pv.grp), path = owner.component ? [owner.component.id, ...owner.path].map(String).join("/") : "";
  return bodies.find((body) => body.kind !== "reference" && body.path.join("/") === path && body.partIds.includes(owner.partId)) || null;
}

/* ---- small form and value helpers ---- */

export function evalField(host, label, control) {
  const row = el("label", "md-evaluate-field"), title = el("span"), words = el("bdi"); words.textContent = label; title.appendChild(words); row.append(title, control); host.appendChild(row);
  return control;
}
export function numberField(host, label, value, { min, max, step = "any", placeholder } = {}) {
  const input = el("input"); input.type = "number"; input.step = step; input.inputMode = "decimal"; input.dir = "ltr";
  if (min != null) input.min = min; if (max != null) input.max = max; if (placeholder) input.placeholder = placeholder;
  input.value = value ?? "";
  return evalField(host, label, input);
}
export function selectField(host, label, choices, value) {
  const select = el("select");
  choices.forEach(([key, text]) => { const option = el("option"); option.value = key; option.textContent = text; select.appendChild(option); });
  if (value != null) select.value = value;
  return evalField(host, label, select);
}
/* Names may be Hebrew or Latin; isolate them and never read them as HTML. */
export function resultRow(host, label, value, swatch) {
  const row = el("div", "md-eval-row"), title = el("span"), text = el("b");
  if (swatch) { const chip = el("i", "md-evaluate-swatch"); chip.style.background = swatch; title.append(chip, " "); }
  const caption = el("bdi"); caption.textContent = label; title.append(caption); const words = el("bdi"); words.textContent = value; text.appendChild(words); row.append(title, text); host.appendChild(row);
  return row;
}
export function noteLine(host, text) { const note = el("p", "md-note"); note.textContent = text; note.dir = "auto"; host.appendChild(note); return note; }

export const lengthText = (cm, digits = 5) => formatDocumentLength(cm, modelLengthUnit(), digits) + " " + modelLengthUnit();
export function powerText(value, power, digits = 5) {
  const scaled = value * lengthToDocument(1, modelLengthUnit()) ** power;
  return String(Number(scaled.toPrecision(digits))) + " " + modelLengthUnit() + ["", "", "²", "³", "⁴"][power];
}
export const lengthInput = (cm) => { const value = lengthToDocument(cm, modelLengthUnit()); return Number(value.toPrecision(6)); };
export const lengthValue = (input) => lengthFromDocument(input.valueAsNumber, modelLengthUnit());

/* Whole model or one body. Clicking a body in the view chooses it. */
export function scopeField(host, bodies) {
  return selectField(host, evalText("scope"), [["", evalText("scopeAll")], ...bodies.map((body) => [body.key, body.label])], "");
}
export const scopedBodies = (bodies, select) => select.value ? bodies.filter((body) => body.key === select.value) : bodies;

export function selectedFaceFrame() {
  const face = (E.topologySelection || []).filter((item) => item.kind === "face" && item.descriptor?.surface === "plane" && item.descriptor.normal);
  if (face.length !== 1) return null;
  const { descriptor, componentId } = face[0], at = descriptor.origin || descriptor.center; if (!at) return null;
  // An assembly pick is stored in its component's own space.
  const component = componentId ? E.assembly?.components.find((item) => item.id === componentId) : null;
  const n = measureWorldDirection(component, descriptor.normal), o = measureWorldPoint(component, at);
  return { normal: [n.x, n.y, n.z], origin: [o.x, o.y, o.z] };
}
export const isExploded = () => E.docType === "assembly" && assemblyHasExplodedOffsets(E.assembly);
