// What the Evaluate commands and structured STEP ask the CAD worker for, read
// from a part or an assembly document. Pure: the editor hands in the few
// lookups that need its state, so Node tests cover the request shapes.
import { hasSingleToolboxKernelRecipe } from "../cad_assembly_toolbox.js";
import { rotationOf } from "../cad_mate_model.js";
import { flattenAssembly, isSubassembly } from "./assembly_structure.js";
import { interferenceDocument } from "./worker_interference.js";

const placementOf = (frame) => ({ matrix: [frame.x.x, frame.y.x, frame.z.x, frame.x.y, frame.y.y, frame.z.y, frame.x.z, frame.y.z, frame.z.z], translation: { ...frame.origin } });
/* One source per distinct part document. Each component carries its own copy of
   its part, so copies are told apart by content, not by object. */
function sourceList() {
  const sources = [], byObject = new Map(), byText = new Map();
  return { sources, of(document, options) {
    if (!byObject.has(document)) {
      const stripped = interferenceDocument(document), text = JSON.stringify([stripped, options || null]);
      if (!byText.has(text)) { byText.set(text, sources.length); sources.push({ document: stripped, canonical: true, ...(options ? { options } : {}) }); }
      byObject.set(document, byText.get(text));
    }
    return byObject.get(document);
  } };
}
const canonical = (def) => def?.metadata?.authoringSystem === "parametric-v1";
const componentName = (component) => component.name || component.modelKey || component.assemblyKey || String(component.id);

/* The bodies of one part document: every display part that ends the same
   feature chain is one exact body. `head` is null for a one-feature toolbox
   part, whose whole result is the body. */
export function partBodies(def, { activeParts, headOf }) {
  const parts = activeParts(def), bodies = new Map();
  if (canonical(def) && hasSingleToolboxKernelRecipe(def, parts)) return [{ head: null, exact: true, partIds: parts.map((part) => part.id), name: def.name || parts[0].name || "Part", color: parts[0].color }];
  parts.forEach((part, index) => {
    const head = canonical(def) ? headOf(part, def) : null, key = head || "part:" + part.id;
    if (bodies.has(key)) { bodies.get(key).partIds.push(part.id); return; }
    const feature = (def.features || []).find((item) => item.id === head);
    bodies.set(key, { head, exact: !!feature, partIds: [part.id], name: part.name || feature?.name || "Body " + (index + 1), color: part.color });
  });
  return [...bodies.values()];
}

/* Every body on screen as a worker request plus what the editor needs to find
   it again. `trianglesOf(entry)` supplies world triangles for a body that has
   no exact history; a body without any is left out. */
export function documentBodies({ docType, def, assembly, componentDef, parameterOverrides, referenceMeshes = [], trianglesOf = () => null, ...lookups }) {
  const { sources, of: sourceOf } = sourceList(), bodies = [];
  const add = (document, body, extra, options) => {
    const entry = { ...extra, kind: body.exact ? "exact" : "mesh", partIds: body.partIds, color: body.color };
    if (body.exact) entry.request = { source: sourceOf(document, options), head: body.head, label: extra.label, placement: extra.placement };
    else { const positions = trianglesOf(entry); if (!positions?.length) return; entry.request = { label: extra.label, positions }; }
    bodies.push(entry);
  };
  if (docType === "assembly") for (const { component, path, parents, placement } of flattenAssembly(assembly, { visibleOnly: true })) {
    const document = componentDef(component); if (!document) continue;
    const own = partBodies(document, lookups), label = parents.concat(component).map(componentName).join(" / ");
    own.forEach((body, i) => add(document, body, { key: "body:" + path.join("/") + ":" + (body.head || body.partIds[0]), path: path.map(String), label: own.length > 1 ? label + " / " + (body.name || i + 1) : label, placement: placementOf(placement) }));
  }
  else if (def) partBodies(def, lookups).forEach((body) => add(def, body, { key: "body::" + (body.head || body.partIds[0]), path: [], label: body.name }, parameterOverrides && { parameterOverrides }));
  for (const mesh of referenceMeshes) if (mesh.visible !== false) bodies.push({ key: "mesh:" + mesh.id, kind: "reference", meshId: mesh.id, path: [], partIds: [], label: mesh.name, request: { label: mesh.name, payload: mesh.meshPayload, transform: mesh.transform } });
  return { sources, bodies };
}

/* The product tree a STEP reader shows: assembly > sub-assembly > part > body.
   A part used twice is one product with two named instances. */
export function structuredStepTree({ docType, def, assembly, componentDef, parameterOverrides, ...lookups }) {
  const { sources, of: sourceOf } = sourceList(), missing = [];
  const partNode = (document, name, options) => {
    const own = document ? partBodies(document, lookups) : [];
    if (!own.length || own.some((body) => !body.exact)) { missing.push(name); return null; }
    const source = sourceOf(document, options);
    const leaf = (body, title) => ({ name: title, color: body.color, body: { source, head: body.head, label: name } });
    return own.length === 1 ? leaf(own[0], document.name || name) : { name: document.name || name, key: ["part", source, ...own.map((body) => body.color)].join(":"), children: own.map((body) => leaf(body, body.name)) };
  };
  const walk = (components) => (components || []).filter((component) => component.visible !== false).map((component) => {
    const t = component.transform || {}, name = componentName(component);
    const node = isSubassembly(component) ? { name: component.asm.name || name, children: walk(component.asm.components) } : partNode(componentDef(component), name);
    return node && (!node.children || node.children.length) ? { ...node, instanceName: name, placement: { matrix: rotationOf(t).flat(), translation: { x: Number(t.x) || 0, y: Number(t.y) || 0, z: Number(t.z) || 0 } } } : null;
  }).filter(Boolean);
  if (docType === "assembly") {
    flattenAssembly(assembly);   // replays component patterns before the tree is read
    return { root: { name: assembly.name || "Assembly", children: walk(assembly.components) }, sources, missing };
  }
  return { root: partNode(def, def.name || "Part", parameterOverrides && { parameterOverrides }), sources, missing };
}

/* A cutting plane with the section axes a drawing would use: u to the right
   and v up when looking against the normal, kept along the model axes. */
export function sectionFrame(origin, normal) {
  const length = Math.hypot(...normal), n = normal.map((v) => v / length);
  const side = Math.abs(n[1]) > 0.999999 ? [1, 0, 0] : [n[2], 0, -n[0]], s = Math.hypot(...side), u = side.map((v) => v / s + 0);
  const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]].map((x) => x + 0);
  return { origin, u, v, normal: n };
}

export const axisNormal = (axis) => axis === "x" ? [1, 0, 0] : axis === "y" ? [0, 1, 0] : [0, 0, 1];
