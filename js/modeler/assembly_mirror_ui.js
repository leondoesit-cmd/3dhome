/* Mirror Components in the assembly editor: the form, the opposite-hand part
   build and the unlink command. Placement math: js/core/assembly_mirror.js. */
import { mirrorText } from "../assembly_mirror_strings.js";
import { releaseRegeneration } from "../cad_feature_tree.js";
import { shapeToMeshData } from "../cad_kernel.js";
import { regenerateInCadWorker } from "../core/cad_worker_client.js";
import { definitionCentre, keepMirrorIdentity, markMirrorResult, mirrorEditPath, mirroredAssemblyDocument, mirroredOccurrence, mirroredPose, mirrorOutOfDate, mirrorPlane, mirrorResultIntact, mirrorSourceSignature, symmetryAxis, unlinkMirror } from "../core/assembly_mirror.js";
import { assemblyOriginComponent, isSubassembly, lookupAssemblyComponent } from "../core/assembly_structure.js";
import { worldFrame } from "../cad_mate_model.js";
import { clearGroup } from "../primitives.js";
import { THREE } from "../three_lazy.js";
import { assemblyPartNumber, setDocumentProperty } from "../core/custom_properties.js";
import { compileKernelFeatureTree } from "../core/kernel_feature_adapter.js";
import { mirrorPartBodies } from "../core/opposite_hand_part.js";
import { cloneData, mirrorProjectionPart, resetClonedPartIdentity } from "../modeler_part_geometry.js";
import { openQuickForm } from "./command_manager.js";
import { pushUndo } from "./document_history.js";
import { flash } from "./drawing_sheet_touch.js";
import { cutTargetFeatureId, publishExactBodies } from "./feature_create.js";
import { btn, el } from "./editor_dom.js";
import { invalidateInterference } from "./library_assembly_state.js";
import { setMode } from "./library_io.js";
import { buildComponentGroup, renderPreview } from "./library_panel.js";
import { activeParts, componentDef, componentWorldBounds } from "./library_store.js";
import { fitPreview } from "./view_modes.js";
import { uid } from "../state.js";
import { E, refreshAll } from "../modeler.js";

const label = component => component.name || component.modelKey || component.assemblyKey || String(component.id);
const mirrorable = assembly => (assembly?.components || []).filter(component => !component.componentPattern && !component.suppressed);

/* The component's centre and vertices in its own space, measured once per
   published set of meshes. */
const measuredShapes = new WeakMap();
function localShape(component) {
  const def = isSubassembly(component) ? null : componentDef(component);
  const meshes = def ? activeParts(def).map(part => part.meshData) : [];
  const known = def && measuredShapes.get(def);
  if (known && known.meshes.length === meshes.length && known.meshes.every((mesh, index) => mesh === meshes[index])) return known.shape;
  const box = componentWorldBounds({ ...component, transform: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 }, explodedOffset: null });
  const centre = box ? { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2, z: (box.z0 + box.z1) / 2 } : { x: 0, y: 0, z: 0 };
  const positions = [];
  let complete = !isSubassembly(component);
  for (const part of complete ? activeParts(def) : []) {
    const mesh = part.meshData?.positions;
    if (!mesh) { complete = false; break; }
    for (let i = 0; i < mesh.length; i++) positions.push(mesh[i]);
  }
  const shape = { centre: (!isSubassembly(component) && definitionCentre(def)) || centre, symmetry: complete ? symmetryAxis(positions) : null };
  if (def) measuredShapes.set(def, { shape, meshes });
  return shape;
}

/* A new part document whose geometry is the mirror of `definition` about its
   own X = 0 plane. Parametric parts gain a Mirror feature on every body, so the
   copy stays exact and rebuildable. */
export async function mirroredDefinition(definition, name) {
  const copy = cloneData(definition);
  copy.key = (definition.key || "part") + "-mirror-" + uid();
  copy.name = name;
  const partNumber = assemblyPartNumber({ def: definition }, definition);
  if (partNumber) setDocumentProperty(copy, "PartNo", partNumber + "-M");
  if (copy.metadata?.authoringSystem !== "parametric-v1") {
    copy.parts = copy.parts.map(part => {
      const mirrored = mirrorProjectionPart(resetClonedPartIdentity(cloneData(part)), "plane:right");
      if (!mirrored) throw new Error(label(part));
      return mirrored;
    });
    return copy;
  }
  if (!mirrorPartBodies(copy, activeParts, cutTargetFeatureId).length) throw new Error(name);
  const compiled = compileKernelFeatureTree(copy);
  if (!compiled.ok) throw new Error(compiled.issues[0]?.message || name);
  const execution = compiled.document;
  execution.features = compiled.features;
  const run = await regenerateInCadWorker(execution, { restoreMode: "mesh" });
  try {
    const published = await publishExactBodies(activeParts(copy), run, copy, async body => {
      const mesh = body.verifiedSerializedExact === true ? cloneData(body.workerMeshData) : await shapeToMeshData(body, { deflection: 0.28, angle: 0.18 });
      mesh.topology = cloneData(body.topology || []);
      delete mesh.normals;
      delete mesh.colors;
      return mesh;
    });
    const broken = published.find(part => !part.meshData || part.exactError);
    if (broken || !published.length) throw new Error(broken?.exactError || run.issues?.[0]?.message || name);
  } finally {
    releaseRegeneration(run);
  }
  return copy;
}

/* The same source mirrored twice shares one part number and one BOM line. */
function sharedOpposite(assembly, signature) {
  const twin = (assembly.components || []).find(component => component.mirrorSource === signature && mirrorResultIntact(component));
  return twin && (twin.asm ? { asm: twin.asm } : { definition: twin.def, modelKey: twin.modelKey });
}

const isStandard = component => !!(component.standardPart || component.def?.standardPart || (componentDef(component)?.parts || []).some(part => part.standardPart));
/* A symmetric part or a purchased one is the same part on the other side; a
   handed one is not (a mirrored screw would have a left-hand thread). */
function suggestedHand(component) {
  if (isStandard(component)) return "same";
  if (isSubassembly(component)) return "opposite";
  const symmetry = localShape(component).symmetry;
  return symmetry && !symmetry.symmetric ? "opposite" : "same";
}

/* The opposite-hand content of one component, built once per distinct source. */
async function buildOpposite(assembly, source, signature, built) {
  const known = built.get(signature) || sharedOpposite(assembly, signature);
  if (known) return known;
  flash(mirrorText("building"));
  let made;
  if (isSubassembly(source)) {
    const children = new Map();
    const collect = async asm => {
      for (const child of asm.components) {
        if (child.suppressed) continue;
        if (isSubassembly(child)) await collect(child.asm);
        else if (isStandard(child)) { const shape = localShape(child); children.set(child, { axis: shape.symmetry?.axis || "x", centre: shape.centre }); }
        else {
          const twin = await buildOpposite(assembly, child, mirrorSourceSignature(child), built);
          children.set(child, { ...twin, name: mirrorText("mirroredName", { name: label(child) }) });
        }
      }
    };
    await collect(source.asm);
    const name = mirrorText("mirroredName", { name: label(source) });
    made = { asm: mirroredAssemblyDocument(source.asm, child => children.get(child), (source.asm.key || "assembly") + "-mirror-" + uid(), name) };
  } else {
    const definition = await mirroredDefinition(componentDef(source), mirrorText("mirroredName", { name: label(source) }));
    made = { definition, modelKey: definition.key };
  }
  built.set(signature, made);
  return made;
}

const poseStamp = assembly => JSON.stringify(assembly.components.map(component => [component.id, component.transform]));
const stillThere = (assembly, stamp) => E.docType === "assembly" && E.assembly === assembly && stamp === poseStamp(assembly);

function chosenPlane(values, faces) {
  const face = faces.get(values.plane);
  return mirrorPlane(face || values.plane, Number(values.offset) || 0);
}

async function mirrorComponents(values, faces) {
  const assembly = E.assembly, hands = JSON.parse(values.components || "{}");
  const chosen = mirrorable(assembly).filter(component => ["same", "opposite"].includes(hands[component.id]));
  if (!chosen.length) { flash(mirrorText("none")); return false; }
  const plane = chosenPlane(values, faces), linked = !!values.linked, stamp = poseStamp(assembly);
  const copies = [], lopsided = [], built = new Map();
  for (const source of chosen) {
    const opposite = hands[source.id] === "opposite", shape = localShape(source);
    const signature = opposite || isSubassembly(source) ? mirrorSourceSignature(source) : null;
    let made = {};
    if (opposite) {
      try { made = await buildOpposite(assembly, source, signature, built); }
      catch (error) { flash(mirrorText("failed", { why: String(error.message || error) }), 8000); return false; }
      if (made.asm) made = { asm: cloneData(made.asm) };
    } else if (shape.symmetry && !shape.symmetry.symmetric && !isStandard(source)) lopsided.push(label(source));
    const copy = mirroredOccurrence(source, {
      ...made, id: uid(), plane, axis: values.axis === "auto" ? shape.symmetry?.axis || "x" : values.axis, centre: shape.centre, linked, signature,
      name: mirrorText(opposite ? "mirroredName" : "copyName", { name: label(source) }),
    });
    if (opposite) { copy.mirrorSource = signature; markMirrorResult(copy); }
    const override = opposite && assemblyPartNumber(source, null);
    if (override) setDocumentProperty(copy, "PartNo", override + "-M");
    copies.push(copy);
  }
  if (!stillThere(assembly, stamp)) { flash(mirrorText("changed"), 6000); return false; }
  pushUndo(mirrorText("command"));
  assembly.components.push(...copies);
  invalidateInterference();
  E.componentSel = copies;
  E.sel = copies[0];
  E.topologySelection = [];
  refreshAll();
  document.querySelector("#mdInstructions")?.dispatchEvent(new Event("partschange"));
  fitPreview();
  flash(lopsided.length ? mirrorText("notSymmetric", { names: lopsided.join(", ") }) : "✓ " + mirrorText("done", { n: copies.length }), lopsided.length ? 8000 : 2500);
  return true;
}

/* ---- preview: translucent copies on the far side, no document change ---- */
let mirrorGhosts = null;

function dropMirrorPreview(render = true) {
  const group = mirrorGhosts?.group;
  mirrorGhosts = null;
  if (!group) return;
  group.parent?.remove(group);
  clearGroup(group);
  if (render) renderPreview();
}

function ghostOf(component) {
  const ghost = buildComponentGroup({ ...component, explodedOffset: null }, null, "", true);
  ghost?.traverse(object => {
    delete object.userData.cadComponent; delete object.userData.cadSubComponent; delete object.userData.cadPart;
    object.userData.cadOverlay = true;
    if (!object.material) return;
    const faded = [].concat(object.material).map(material => {
      const copy = material.clone();
      copy.transparent = true; copy.opacity = 0.38; copy.depthWrite = false;
      return copy;
    });
    object.material = Array.isArray(object.material) ? faded : faded[0];
  });
  return ghost;
}

function showMirrorPreview(values, faces) {
  const scene = E.pv?.grp;
  if (!scene || !THREE) return;
  if (!mirrorGhosts || mirrorGhosts.group.parent !== scene) {
    dropMirrorPreview(false);
    const group = new THREE.Group();
    group.userData.cadInterference = "mirror";
    mirrorGhosts = { group, parts: new Map() };
    scene.add(group);
  }
  const plane = chosenPlane(values, faces), hands = JSON.parse(values.components || "{}"), n = plane.normal, o = plane.origin;
  const reflection = new THREE.Matrix4().set(
    1 - 2 * n.x * n.x, -2 * n.x * n.y, -2 * n.x * n.z, 0, -2 * n.y * n.x, 1 - 2 * n.y * n.y, -2 * n.y * n.z, 0,
    -2 * n.z * n.x, -2 * n.z * n.y, 1 - 2 * n.z * n.z, 0, 0, 0, 0, 1);
  const shift = 2 * (o.x * n.x + o.y * n.y + o.z * n.z);
  reflection.setPosition(n.x * shift, n.y * shift, n.z * shift);
  for (const component of mirrorable(E.assembly)) {
    const hand = hands[component.id], wanted = hand === "same" || hand === "opposite";
    let ghost = mirrorGhosts.parts.get(component.id);
    if (!ghost && wanted) {
      ghost = ghostOf(component);
      if (!ghost) continue;
      mirrorGhosts.parts.set(component.id, ghost);
      mirrorGhosts.group.add(ghost);
    }
    if (!ghost) continue;
    ghost.visible = wanted;
    if (!wanted) continue;
    const shape = localShape(component);
    const pose = hand === "opposite" ? component.transform : mirroredPose(component.transform, plane, values.axis === "auto" ? shape.symmetry?.axis || "x" : values.axis, shape.centre);
    const turn = Math.PI / 180;
    ghost.matrixAutoUpdate = false;
    ghost.matrix.compose(new THREE.Vector3(pose.x || 0, pose.y || 0, pose.z || 0),
      new THREE.Quaternion().setFromEuler(new THREE.Euler((pose.rx || 0) * turn, (pose.ry || 0) * turn, (pose.rz || 0) * turn)), new THREE.Vector3(1, 1, 1));
    if (hand === "opposite") ghost.matrix.premultiply(reflection);
    ghost.matrixWorldNeedsUpdate = true;
  }
  renderPreview();
}

/* Planar faces and planes picked before the command, in assembly space. */
function pickedPlanes() {
  const faces = new Map();
  for (const reference of E.topologySelection || []) {
    const frame = reference.frame || reference.descriptor;
    if (!frame?.origin || !frame.normal || (frame.surface && frame.surface !== "plane")) continue;
    const holder = lookupAssemblyComponent(E.assembly, reference.componentId);
    const world = worldFrame(frame, holder || assemblyOriginComponent(), "component");
    faces.set("picked" + faces.size, { origin: world.origin, normal: world.normal, name: holder ? label(holder) : "" });
  }
  return faces;
}

export function openMirrorComponentsForm() {
  if (E.docType !== "assembly" || !E.assembly) return;
  const candidates = mirrorable(E.assembly);
  if (!candidates.length) return;
  const faces = pickedPlanes();
  let selected = candidates.filter(component => (E.componentSel || []).includes(component));
  /* A face was picked to be the mirror, not to choose the part it belongs to. */
  if (!selected.length || (faces.size && selected.length === 1 && candidates.length > 1)) {
    const others = candidates.filter(component => !selected.includes(component));
    selected = [others[others.length - 1]];
  }
  const boxes = selected.map(component => componentWorldBounds(component)).filter(Boolean);
  const edge = boxes.length ? Math.max(...boxes.map(box => box.x1)) : 0;
  const crosses = !faces.size && boxes.some(box => box.x0 < -1e-6) && edge > 1e-6;
  const choice = (value, key) => ({ value, label: mirrorText(key) });
  const rows = [...selected, ...candidates.filter(component => !selected.includes(component))];
  setMode("3d");
  const inputs = openQuickForm({
    action: "mirrorcomponent", icon: "ph-flip-horizontal", title: mirrorText("title"), hint: mirrorText("hint"),
    fields: [
      { key: "components", label: mirrorText("components"), type: "choice-rows", rows: rows.map(component => ({ value: String(component.id), label: label(component) })),
        value: Object.fromEntries(selected.map(component => [component.id, suggestedHand(component)])), choices: [choice("no", "kindNo"), choice("same", "kindCopy"), choice("opposite", "kindOpposite")] },
      { key: "plane", label: mirrorText("plane"), type: "select", value: faces.size ? "picked0" : "right",
        choices: [...Array.from(faces, ([value, face]) => ({ value, label: mirrorText("planePicked", { name: face.name }) })), choice("right", "planeRight"), choice("top", "planeTop"), choice("front", "planeFront")] },
      /* A part straddling the Right plane would be mirrored onto itself. */
      { key: "offset", label: mirrorText("offset"), type: "number", unit: "length", value: crosses ? Math.round(edge * 1000) / 1000 : 0, step: 0.1 },
      { key: "axis", label: mirrorText("axis"), type: "select", value: "auto", choices: [choice("auto", "axisAuto"), choice("x", "axisX"), choice("y", "axisY"), choice("z", "axisZ")] },
      { key: "linked", label: mirrorText("linked"), type: "boolean", value: true },
    ],
    onLive: values => { if (Number.isFinite(values.offset)) showMirrorPreview(values, faces); },
    onCancel: () => dropMirrorPreview(false), onDismiss: () => dropMirrorPreview(),
    onApply: async values => {
      const applied = await mirrorComponents(values, faces);
      if (applied) dropMirrorPreview(false);
      return applied;
    },
  });
  inputs?.components.dispatchEvent(new Event("input", { bubbles: true }));
}

export function unlinkMirroredComponents() {
  if (E.docType !== "assembly" || !E.assembly) return;
  const selected = (E.componentSel || []).filter(component => component.mirrorOf);
  const targets = selected.length ? selected : E.assembly.components.filter(component => component.mirrorOf);
  if (!targets.length) return;
  pushUndo(mirrorText("unlink"));
  for (const component of targets) { unlinkMirror(component); component.grounded = false; }
  refreshAll();
  flash("✓ " + mirrorText("unlinked"));
}

/* Editing a linked copy opens its original: the copy takes its shape from there. */
export function mirrorEditTarget(path) {
  const target = mirrorEditPath(E.assembly, path);
  if (target.some((id, index) => String(id) !== String(path[index]))) flash(mirrorText("editsOriginal"), 6000);
  return target;
}

/* True, with a message, when a change to this component would be overwritten. */
export function mirrorLinkBlocks(component) {
  if (!component?.mirrorOf) return false;
  flash(mirrorText("unlinkFirst"), 6000);
  return true;
}

export const mirrorNeedsUpdate = component => mirrorOutOfDate(E.assembly, component);

/* Rebuild every opposite-hand part whose source changed since it was made. The
   part keeps its key, name and part number, so BOM rows and balloons hold. */
export async function updateMirroredComponents() {
  const assembly = E.assembly;
  if (E.docType !== "assembly" || !assembly) return;
  const stale = assembly.components.filter(component => mirrorOutOfDate(assembly, component));
  if (!stale.length) { flash(mirrorText("upToDate")); return; }
  const stamp = poseStamp(assembly), built = new Map(), changes = [];
  for (const component of stale) {
    const source = lookupAssemblyComponent(assembly, component.mirrorOf.sourceId), signature = mirrorSourceSignature(source);
    if (component.mirrorOf.hand !== "opposite") { changes.push({ component, signature, asm: cloneData(source.asm) }); continue; }
    try {
      const made = await buildOpposite(assembly, source, signature, built);
      changes.push({ component, signature, asm: made.asm && { ...cloneData(made.asm), key: component.asm?.key || made.asm.key, name: component.asm?.name || made.asm.name },
        def: made.definition && Object.assign(made.definition, { key: component.def?.key || made.definition.key, name: component.def?.name || made.definition.name }) });
    } catch (error) { flash(mirrorText("failed", { why: String(error.message || error) }), 8000); return; }
  }
  if (!stillThere(assembly, stamp)) { flash(mirrorText("changed"), 6000); return; }
  pushUndo(mirrorText("update"));
  for (const change of changes) {
    if (change.asm) change.component.asm = keepMirrorIdentity(change.asm, change.component.asm);
    if (change.def) { change.component.def = change.def; change.component.modelKey = change.def.key; }
    if (change.component.mirrorSource) { change.component.mirrorSource = change.signature; markMirrorResult(change.component); }
    change.component.mirrorOf.signature = change.signature;
  }
  invalidateInterference();
  refreshAll();
  flash("✓ " + mirrorText("updated", { n: changes.length }));
}

/* What the inspector says about a mirrored component; true when it is linked. */
export function mirrorInspectorNote(host, component) {
  const link = component?.mirrorOf;
  if (!link) return false;
  const source = lookupAssemblyComponent(E.assembly, link.sourceId);
  host.appendChild(el("p", "md-note", ""));
  host.lastChild.textContent = mirrorText(link.hand === "opposite" ? "noteOpposite" : "noteSame", { name: source ? label(source) : "" });
  if (mirrorOutOfDate(E.assembly, component)) {
    const warning = el("p", "md-note", "");
    warning.setAttribute("role", "status");
    warning.textContent = mirrorText("stale");
    host.appendChild(warning);
    host.appendChild(btn('<i class="ph ph-arrow-clockwise"></i> ' + mirrorText("update"), updateMirroredComponents, "md-wide"));
  }
  host.appendChild(btn('<i class="ph ph-link-break"></i> ' + mirrorText("unlink"), unlinkMirroredComponents, "md-wide"));
  return true;
}
