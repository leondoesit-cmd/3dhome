// Reference meshes in the editor: importing STL, 3MF and OBJ, drawing them
// beside the solids, finding them under a click, and the card that manages
// them. The document side is described in js/core/reference_mesh.js.
import { putAttachment, resolveAttachmentPayload } from "../core/attachment_store.js";
import { evaluateInCadWorker } from "../core/cad_worker_client.js";
import { MESH_UNITS } from "../core/mesh_formats.js";
import { normalizeReferenceTransform, referenceMatrix, snapMeshPoint, transformVertices, verticesBounds } from "../core/reference_mesh.js";
import { sanitizeDisplayName } from "../safe.js";
import { uid } from "../state.js";
import { THREE } from "../three_lazy.js";
import { E } from "../modeler.js";
import { pushUndo } from "./document_history.js";
import { flash } from "./drawing_sheet_touch.js";
import { btn, el } from "./editor_dom.js";
import { lengthInput, lengthText, lengthValue, noteLine, numberField, openEvaluateTool, resultRow, runEvaluate, selectField, evalField } from "./evaluate_session.js";
import { evalText } from "./evaluate_strings.js";
import { updatePreview } from "./library_panel.js";
import { modelLengthUnit } from "./sketch_workflow.js";
import { fitPreview, sectionPlane } from "./view_modes.js";

const DEFAULT_COLOR = "#93a1ad";
const holder = () => E.docType === "assembly" ? E.assembly : E.docType === "part" ? E.def : null;
export const referenceMeshes = () => holder()?.referenceMeshes || [];

/* ---- display ---- */

/* Decoded triangles by payload: undo, visibility and moves reuse the same
   arrays. The grid's origin and step belong to the key, because one file read
   in two units packs to the same bytes. */
const displayKey = ({ meshPayload: p }) => [p.data.attachmentId || p.data.checksum, p.data.byteLength, p.step, ...p.origin].join("|");
const displays = new Map();
const CACHE_LIMIT = 6;

async function loadDisplay(mesh) {
  const slot = { state: "loading" }; displays.set(displayKey(mesh), slot);
  try {
    const payload = { ...mesh.meshPayload, data: await resolveAttachmentPayload(mesh.meshPayload.data) };
    Object.assign(slot, await evaluateInCadWorker({ kind: "mesh-display", payload }, { scope: "reference-mesh:" + mesh.id }), { state: "ready" });
  } catch (error) {
    // Opening a document resets the worker: ask again once it has settled.
    if (error?.name === "AbortError") { displays.delete(displayKey(mesh)); setTimeout(() => { if (E.open && referenceMeshes().some((item) => item.id === mesh.id)) updatePreview(); }, 400); return; }
    slot.state = "failed"; flash(evalText("loadFailed", { name: mesh.name }) + ": " + String(error.message || error), 6000); return;
  }
  if (E.open && referenceMeshes().some((item) => item.id === mesh.id)) updatePreview();
}

function place(group, transform) {
  const t = normalizeReferenceTransform(transform), turn = Math.PI / 180;
  group.position.set(t.x, t.y, t.z); group.rotation.set(t.rx * turn, t.ry * turn, t.rz * turn); group.scale.setScalar(t.scale);
}

/* Part of every viewport rebuild (js/modeler/library_panel.js). */
export function addReferenceMeshes(parent) {
  const meshes = referenceMeshes();
  if (displays.size > CACHE_LIMIT) for (const key of displays.keys()) if (!meshes.some((mesh) => displayKey(mesh) === key)) displays.delete(key);
  for (const mesh of meshes) {
    if (mesh.visible === false) continue;
    const display = displays.get(displayKey(mesh));
    if (!display) { void loadDisplay(mesh); continue; }
    if (display.state !== "ready") continue;
    const group = new THREE.Group(); group.name = mesh.name; group.userData.cadReferenceMesh = mesh.id; place(group, mesh.transform);
    const position = new THREE.BufferAttribute(display.vertices, 3), geometry = new THREE.BufferGeometry(), edges = new THREE.BufferGeometry();
    geometry.setAttribute("position", position); geometry.setIndex(new THREE.BufferAttribute(display.indices, 1));
    edges.setAttribute("position", position); edges.setIndex(new THREE.BufferAttribute(display.lines, 1));
    const color = new THREE.Color(mesh.color || DEFAULT_COLOR);
    const surface = new THREE.Mesh(geometry, new THREE.MeshStandardNodeMaterial({ color, roughness: 0.85, metalness: 0, flatShading: true, side: THREE.DoubleSide }));
    const lines = new THREE.LineSegments(edges, new THREE.LineBasicNodeMaterial({ color: color.clone().multiplyScalar(0.35), transparent: true, opacity: 0.55 }));
    // Sketch, mate and feature picks look through a reference mesh; the tools
    // that measure one ask referenceMeshHit().
    surface.raycast = lines.raycast = () => {};
    group.add(surface, lines); parent.add(group);
  }
}

export function referenceMeshBounds() {
  let out = null;
  for (const mesh of referenceMeshes()) {
    const display = displays.get(displayKey(mesh)); if (mesh.visible === false || display?.state !== "ready") continue;
    const { x0, x1, y0, y1, z0, z1 } = display.bounds, corners = [x0, x1].flatMap((x) => [y0, y1].flatMap((y) => [z0, z1].flatMap((z) => [x, y, z])));
    const b = verticesBounds(transformVertices(corners, referenceMatrix(mesh.transform)));
    out = out ? { x0: Math.min(out.x0, b.x0), x1: Math.max(out.x1, b.x1), y0: Math.min(out.y0, b.y0), y1: Math.max(out.y1, b.y1), z0: Math.min(out.z0, b.z0), z1: Math.max(out.z1, b.z1) } : b;
  }
  return out;
}

/* The reference mesh under a click, unless `other` (a solid's hit) is nearer.
   `snap` is the vertex, crease or surface point the click means. */
export function referenceMeshHit(event, view, other) {
  const groups = view?.grp?.children.filter((child) => child.userData.cadReferenceMesh) || [];
  if (!groups.length) return null;
  const rect = view.rr.domElement.getBoundingClientRect(), ray = new THREE.Raycaster(), hits = [];
  ray.setFromCamera(new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2), view.cam);
  for (const group of groups) { group.updateWorldMatrix(true, true); THREE.Mesh.prototype.raycast.call(group.children[0], ray, hits); }
  const plane = E.section?.enabled ? sectionPlane() : null;
  const hit = hits.filter((item) => !plane || plane.distanceToPoint(item.point) >= 0).sort((a, b) => a.distance - b.distance)[0];
  if (!hit || other && other.distance <= hit.distance) return null;
  const group = hit.object.parent, entry = referenceMeshes().find((mesh) => mesh.id === group.userData.cadReferenceMesh), display = entry && displays.get(displayKey(entry));
  if (display?.state !== "ready") return null;
  const local = group.worldToLocal(hit.point.clone()), radius = (view.worldPerPixelAtDistance?.(hit.distance) ?? view.worldPerPixel()) * 14 / group.scale.x;
  const snap = snapMeshPoint(local.toArray(), [hit.face.a, hit.face.b, hit.face.c], display.lines, display.vertices, radius);
  return { entry, triangle: hit.faceIndex, face: display.groups[hit.faceIndex], distance: hit.distance, snap: { ...snap, point: group.localToWorld(new THREE.Vector3(...snap.point)).toArray() } };
}

/* ---- import ---- */

export function importReferenceMesh() {
  if (!holder()) { flash(evalText("wrongDocument")); return; }
  const input = document.createElement("input"); input.type = "file"; input.accept = ".stl,.3mf,.obj,model/stl,model/3mf,model/obj";
  input.addEventListener("change", () => { const file = input.files?.[0]; if (file) void openMeshImport(file); });
  input.click();
}

export async function openMeshImport(file) {
  const tool = openEvaluateTool("meshin"); if (!tool) return;
  const heading = el("b"); heading.textContent = evalText("importTitle", { name: file.name }); heading.dir = "auto";
  tool.body.append(heading, tool.status, tool.result);
  const bytes = new Uint8Array(await file.arrayBuffer());
  await runEvaluate(tool, () => ({ kind: "mesh-read", name: file.name, bytes }), (read) => {
    const host = tool.result, unit = selectField(host, evalText("units"), Object.keys(MESH_UNITS).map((key) => [key, evalText(key)]), read.unit || "millimeter");
    const up = selectField(host, evalText("upAxis"), [["z", "Z"], ["y", "Y"]], read.format === "obj" ? "y" : "z");
    noteLine(host, evalText(read.unit ? "unitKnown" : "unitGuess"));
    const size = resultRow(host, evalText("sizeNow"), ""), sides = read.hi.map((v, k) => v - read.lo[k]);
    resultRow(host, evalText("triangles"), read.triangleCount.toLocaleString());
    const sync = () => { size.querySelector("b bdi").textContent = (up.value === "z" ? [sides[0], sides[2], sides[1]] : sides).map((v) => lengthText(v * MESH_UNITS[unit.value], 4)).join(" × "); };
    unit.addEventListener("change", sync); up.addEventListener("change", sync); sync();
    noteLine(host, evalText("meshNote"));
    tool.actions.replaceChildren(btn('<i class="ph ph-plus"></i> ' + evalText("add"), () => addMesh(tool, file, bytes, { unit: unit.value, upAxis: up.value }), "md-primary"));
  });
}

function addMesh(tool, file, bytes, { unit, upAxis }) {
  return runEvaluate(tool, () => ({ kind: "mesh-encode", name: file.name, bytes, unitCm: MESH_UNITS[unit], upAxis }), async ({ payload, format, closed }) => {
    const target = holder();
    // Kept as an attachment at once, so undo steps, drafts and saved
    // assemblies carry a short reference. Without storage it stays inline.
    if (typeof indexedDB !== "undefined") payload.data = await putAttachment(payload.data).catch(() => payload.data);
    if (holder() !== target || !tool.body.isConnected) { flash(evalText("docChanged")); return; }
    const name = sanitizeDisplayName(file.name.replace(/\.[^.]+$/, "")) || evalText("refmeshes");
    pushUndo(evalText("meshin"));
    (target.referenceMeshes ||= []).push({ id: "mesh-" + Date.now().toString(36) + "-" + uid(), name, format, unit, upAxis, visible: true, color: DEFAULT_COLOR, transform: normalizeReferenceTransform(), triangleCount: payload.triangleCount, vertexCount: payload.vertexCount, closed, meshPayload: payload });
    openReferenceMeshes(); updatePreview(); fitWhenReady(displayKey(target.referenceMeshes.at(-1)));
    flash("✓ " + evalText("added", { name }));
  }, { keep: true });
}

/* Frame the view once the new mesh is drawn, if nothing else happened. */
function fitWhenReady(key, tries = 100) {
  const display = displays.get(key);
  if (display?.state === "ready") { fitPreview(); return; }
  if (tries && E.open && display?.state !== "failed") setTimeout(() => fitWhenReady(key, tries - 1), 100);
}

/* ---- the card that manages them ---- */

function edit(label, change) { pushUndo(label); change(); updatePreview(); }

export function openReferenceMeshes() {
  const tool = openEvaluateTool("refmeshes"); if (!tool) return;
  const meshes = referenceMeshes();
  noteLine(tool.body, evalText(meshes.length ? "meshNote" : "noMeshes"));
  meshes.forEach((mesh, index) => tool.body.appendChild(meshForm(mesh, index === meshes.length - 1)));
  tool.actions.appendChild(btn('<i class="ph ph-upload-simple"></i> ' + evalText("meshin"), importReferenceMesh));
}

function meshForm(mesh, open) {
  const form = el("details", "md-evaluate-mesh"), title = el("summary"); form.open = open; title.textContent = mesh.name; title.dir = "auto"; form.appendChild(title);
  const change = (key, value) => edit(evalText("editMesh"), () => { mesh[key] = value; }), box = (type) => { const input = el("input"); input.type = type; return input; };
  const visible = evalField(form, evalText("visible"), box("checkbox")); visible.checked = mesh.visible !== false; visible.addEventListener("change", () => change("visible", visible.checked));
  const name = evalField(form, evalText("name"), box("text")); name.value = mesh.name; name.dir = "auto";
  name.addEventListener("change", () => { const next = sanitizeDisplayName(name.value) || mesh.name; name.value = next; if (next !== mesh.name) { change("name", next); title.textContent = next; } });
  const color = evalField(form, evalText("color"), box("color")); color.value = mesh.color || DEFAULT_COLOR; color.addEventListener("change", () => change("color", color.value));
  const unit = modelLengthUnit(), transform = normalizeReferenceTransform(mesh.transform), number = (label, key, length, min) => {
    const input = numberField(form, label, length ? lengthInput(transform[key]) : transform[key], { min });
    input.addEventListener("change", () => {
      const value = length ? lengthValue(input) : input.valueAsNumber, now = normalizeReferenceTransform(mesh.transform);
      if (!Number.isFinite(value) || key === "scale" && value <= 0) { input.value = length ? lengthInput(now[key]) : now[key]; return; }
      if (value !== now[key]) change("transform", { ...now, [key]: value });
    });
  };
  ["x", "y", "z"].forEach((axis) => number(evalText("move" + axis.toUpperCase(), { unit }), axis, true));
  ["x", "y", "z"].forEach((axis) => number(evalText("turn" + axis.toUpperCase()), "r" + axis, false));
  number(evalText("scaleBy"), "scale", false, 0);
  resultRow(form, evalText("triangles"), mesh.triangleCount.toLocaleString() + " · " + evalText(mesh.closed ? "closed" : "open"));
  form.appendChild(btn('<i class="ph ph-trash"></i> ' + evalText("remove"), () => { const list = holder().referenceMeshes; edit(evalText("removeMesh"), () => list.splice(list.indexOf(mesh), 1)); openReferenceMeshes(); }));
  return form;
}
