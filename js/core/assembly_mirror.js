/* Mirror Components: the placement math and the associative replay.
 *
 * A rigid pose cannot reflect, so a mirrored occurrence is one of two things:
 *   - the same part turned over (R' = M·R·S, with S a flip about one of the
 *     part's own centre planes) — exact when the part is symmetric about it;
 *   - an opposite-hand part whose geometry is already reflected about its own
 *     local plane S, posed with R' = M·R·S so every point lands on the mirror
 *     image of the original.
 * Both are `mirroredPose` with a different local centre. A linked occurrence
 * carries `mirrorOf` and is replayed from its source after every solve. */
import { apply, mul, rotationOf, setRotation } from "../cad_mate_model.js";
import { assemblyPartNumber, documentProperty, setDocumentProperty } from "./custom_properties.js";
import { sha256 } from "./sha256.js";

const PLANE_NORMALS = { front: { x: 0, y: 0, z: 1 }, top: { x: 0, y: 1, z: 0 }, right: { x: 1, y: 0, z: 0 } };
const FLIPS = { x: [-1, 1, 1], y: [1, -1, 1], z: [1, 1, -1] };

/* `id` names an assembly plane; a picked face passes its { origin, normal }. */
export function mirrorPlane(id, offset = 0) {
  const picked = typeof id === "object" && id ? id : null;
  const raw = picked?.normal || PLANE_NORMALS[id] || PLANE_NORMALS.right;
  const size = Math.hypot(raw.x, raw.y, raw.z) || 1;
  const normal = { x: raw.x / size, y: raw.y / size, z: raw.z / size };
  const d = Number(offset) || 0, o = picked?.origin || { x: 0, y: 0, z: 0 };
  return { origin: { x: o.x + normal.x * d, y: o.y + normal.y * d, z: o.z + normal.z * d }, normal };
}

const reflectionMatrix = n => [0, 1, 2].map(row => [0, 1, 2].map(column => {
  const v = [n.x, n.y, n.z];
  return (row === column ? 1 : 0) - 2 * v[row] * v[column];
}));

export function reflectPoint(point, plane) {
  const n = plane.normal, o = plane.origin;
  const distance = (point.x - o.x) * n.x + (point.y - o.y) * n.y + (point.z - o.z) * n.z;
  return { x: point.x - 2 * distance * n.x, y: point.y - 2 * distance * n.y, z: point.z - 2 * distance * n.z };
}

const flipMatrix = axis => (FLIPS[axis] || FLIPS.x).map((value, row) => [0, 1, 2].map(column => row === column ? value : 0));
const clean = value => Math.abs(value) < 1e-9 ? 0 : value;

export function mirroredPose(transform, plane, axis = "x", centre = { x: 0, y: 0, z: 0 }) {
  const rotation = rotationOf(transform || {});
  const position = { x: Number(transform?.x) || 0, y: Number(transform?.y) || 0, z: Number(transform?.z) || 0 };
  const turned = mul(mul(reflectionMatrix(plane.normal), rotation), flipMatrix(axis));
  const c = apply(rotation, centre);
  const target = reflectPoint({ x: position.x + c.x, y: position.y + c.y, z: position.z + c.z }, plane);
  const back = apply(turned, centre);
  return setRotation({ x: clean(target.x - back.x), y: clean(target.y - back.y), z: clean(target.z - back.z) }, turned);
}

/* How symmetric a vertex cloud is about each of its own centre planes: the
   share of sampled vertices whose reflection meets a vertex. `axis` is the best
   one; `symmetric` says the copy can stand in for a true mirror image. */
export function symmetryAxis(positions, tolerance = 0.01) {
  const count = Math.floor((positions?.length || 0) / 3);
  if (!count) return { axis: "x", score: 0, symmetric: false, centre: null };
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count * 3; i++) {
    low[i % 3] = Math.min(low[i % 3], positions[i]);
    high[i % 3] = Math.max(high[i % 3], positions[i]);
  }
  const centre = low.map((value, k) => (value + high[k]) / 2);
  const cell = Math.max(tolerance, Math.hypot(...high.map((value, k) => value - low[k])) * 1e-4);
  const keys = new Set();
  for (let i = 0; i < count; i++) keys.add([0, 1, 2].map(k => Math.round(positions[i * 3 + k] / cell)).join(","));
  const meets = point => {
    const base = point.map(value => Math.round(value / cell));
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      if (keys.has((base[0] + x) + "," + (base[1] + y) + "," + (base[2] + z))) return true;
    }
    return false;
  };
  const step = Math.max(1, Math.floor(count / 600));
  let best = { axis: "x", score: -1 };
  for (const [k, axis] of ["x", "y", "z"].entries()) {
    let hit = 0, total = 0;
    for (let i = 0; i < count; i += step, total++) {
      const point = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
      point[k] = 2 * centre[k] - point[k];
      if (meets(point)) hit++;
    }
    const score = hit / total;
    if (score > best.score + 1e-9) best = { axis, score };
  }
  return { ...best, symmetric: best.score > 0.995, centre: { x: centre[0], y: centre[1], z: centre[2] } };
}

/* The box middle of a definition's published meshes, or null when a body has no
   mesh or is posed by a pattern (the stored centre is kept then). Rebuilds
   replace meshData objects, so each mesh is measured once. */
const measuredMeshes = new WeakMap();
function meshBox(mesh) {
  let box = measuredMeshes.get(mesh);
  if (box) return box;
  box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i++) {
    const value = Number(mesh.positions[i]), k = i % 3;
    if (value < box[k]) box[k] = value;
    if (value > box[k + 3]) box[k + 3] = value;
  }
  measuredMeshes.set(mesh, box);
  return box;
}

export function definitionCentre(definition) {
  const parts = (definition?.parts || []).filter(part => !part.suppressed && !part.previewOnly);
  if (!parts.length || parts.some(part => !(part.meshData?.positions?.length >= 9) || part.patternRotation || part.patternRotations?.length)) return null;
  const boxes = parts.map(part => meshBox(part.meshData));
  const middle = k => (Math.min(...boxes.map(box => box[k])) + Math.max(...boxes.map(box => box[k + 3]))) / 2;
  const centre = { x: middle(0), y: middle(1), z: middle(2) };
  return Object.values(centre).every(Number.isFinite) ? centre : null;
}

/* What a mirrored part or sub-assembly was made from. Derived geometry is left
   out, so a rebuild of an unchanged source does not look like a change. */
export function mirrorSourceSignature(component) {
  const round = value => Math.round((Number(value) || 0) * 1e6) / 1e6;
  const derived = new Set(["state", "diagnostics", "status", "lastResult", "meshData", "exactTopologyCache", "exactBuildToken", "topology", "libraryLink", "explodedOffset", "thumb", "thumbnail"]);
  const describe = item => {
    if (isAssemblyOccurrence(item)) return { sub: (item.asm.components || []).filter(child => !child.suppressed).map(child => ({
      pose: ["x", "y", "z", "rx", "ry", "rz"].map(key => round(child.transform?.[key])), visible: child.visible !== false, part: describe(child),
    })) };
    const def = item.def || {};
    const parametric = def.metadata?.authoringSystem === "parametric-v1";
    return { key: item.modelKey || def.key || "", configuration: item.configurationId || def.activeConfiguration || "",
      features: def.features || null, sketches: def.sketches || null, parameters: def.parameters || null,
      parts: parametric ? (def.parts || []).map(part => [part.id, part.color || "", part.material || "", !!part.suppressed]) : def.parts || [] };
  };
  const text = JSON.stringify(describe(component), function (key, value) {
    // The picked faces and edges of a feature are intent; their measured descriptors are not.
    if (key === "topology" && Array.isArray(value) && Array.isArray(this.sketches) && Array.isArray(this.features)) return value.map(item => item?.persistentId || item);
    return derived.has(key) ? undefined : value;
  });
  return Array.from(sha256(text), byte => byte.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

const isAssemblyOccurrence = item => !!(item?.kind === "assembly" && Array.isArray(item.asm?.components));

/* Put every linked mirrored occurrence back opposite its source. A same-part
   copy also shares its source's current definition, as a pattern copy does; an
   opposite-hand part or a sub-assembly keeps its content until it is updated
   (mirrorOutOfDate). A copy whose source was deleted stays where it is and
   becomes an ordinary component. Returns how many copies moved. */
export function replayMirrors(assembly) {
  const components = assembly?.components || [];
  if (!components.some(component => component.mirrorOf)) return 0;
  const byId = new Map(components.map(component => [String(component.id), component]));
  let moved = 0;
  const seen = new Set();
  const place = component => {
    const link = component.mirrorOf;
    if (!link || seen.has(component)) return;
    seen.add(component);
    const source = byId.get(String(link.sourceId));
    if (!source || source === component) { unlinkMirror(component); return; }
    place(source);
    if (link.hand !== "opposite" && !isAssemblyOccurrence(source) && source.def) {
      component.def = source.def;
      // Always: a configuration is switched inside the shared definition.
      for (const key of ["modelKey", "configurationId", "parameterOverrides", "libraryLink"]) {
        if (source[key] === undefined) delete component[key]; else component[key] = source[key];
      }
    }
    if (link.hand !== "opposite" && component.def) link.centre = definitionCentre(component.def) || link.centre;
    const next = mirroredPose(source.transform, link.plane, link.axis, link.centre);
    const before = component.transform || {};
    if (["x", "y", "z", "rx", "ry", "rz"].some(key => Math.abs((Number(before[key]) || 0) - next[key]) > 1e-7)) moved++;
    component.transform = next;
    component.grounded = true;
  };
  components.forEach(place);
  return moved;
}

/* A copy that stops following must stop sharing the original's definition too,
   or an edit of one would show up in the other. */
export function unlinkMirror(component) {
  if (component.mirrorOf?.hand === "same" && component.def) component.def = structuredClone(component.def);
  delete component.mirrorOf;
}

/* Whether an unlinked or linked opposite-hand occurrence still is what was
   built from `mirrorSource`; replacing or editing it makes it a part of its own. */
export const markMirrorResult = component => { component.mirrorResult = mirrorSourceSignature(component); return component; };
export const mirrorResultIntact = component => !!component?.mirrorResult && component.mirrorResult === mirrorSourceSignature(component);

/* A linked copy gets its content from its original, so an edit belongs there.
   Follows every link on `path` and answers the path to edit instead. */
export function mirrorEditPath(assembly, path) {
  const out = [];
  let components = assembly?.components || [];
  for (const id of path || []) {
    let component = components.find(item => String(item.id) === String(id));
    for (let guard = 0; component?.mirrorOf && guard < components.length; guard++) {
      const source = components.find(item => String(item.id) === String(component.mirrorOf.sourceId));
      if (!source || source === component) break;
      component = source;
    }
    out.push(component ? component.id : id);
    components = component?.asm?.components || [];
  }
  return out;
}

const mateNames = (mate, ids) => ["a", "b", "c"].some(key => ids.has(String(typeof mate[key] === "object" ? mate[key]?.componentId : mate[key])));
export function mirrorCopiesMated(assembly) {
  const ids = new Set((assembly?.components || []).filter(component => component.mirrorOf).map(component => String(component.id)));
  return ids.size > 0 && (assembly.mates || []).concat(assembly.topologyMates || []).some(mate => !mate.suppressed && mateNames(mate, ids));
}

/* The source changed after its opposite-hand part (or sub-assembly copy) was made. */
export function mirrorOutOfDate(assembly, component) {
  const link = component?.mirrorOf;
  if (!link?.signature) return false;
  const source = (assembly?.components || []).find(item => String(item.id) === String(link.sourceId));
  return !!source && mirrorSourceSignature(source) !== link.signature;
}

/* The content of a sub-assembly reflected about its own Right plane.
   `childOf(child)` answers { definition, modelKey, name } for an opposite-hand
   part or { axis, centre } for one that is only turned over. Children were
   already solved, and mates name faces that no longer exist: they are fixed in
   place inside the rigid copy instead. */
export function mirroredAssemblyDocument(asm, childOf, key, name) {
  const plane = mirrorPlane("right");
  const components = (asm.components || []).filter(child => !child.suppressed).map(child => {
    const answer = isAssemblyOccurrence(child)
      ? { asm: mirroredAssemblyDocument(child.asm, childOf, child.asm.key + "-mirror", child.asm.name) }
      : childOf(child);
    const copy = mirroredOccurrence(child, { ...answer, id: child.id, plane, axis: answer.axis || "x", centre: answer.centre, linked: false, name: answer.name || child.name });
    copy.visible = child.visible !== false;
    copy.grounded = true;
    // A number typed on the occurrence would otherwise name both hands alike.
    const number = (answer.definition || answer.asm) && assemblyPartNumber(child, null);
    if (number) setDocumentProperty(copy, "PartNo", number + "-M");
    return copy;
  });
  const { componentPatterns, explodedViews, motionStudies, instructions, ...rest } = asm;
  return { ...structuredClone({ ...rest, components: [] }), key, name, components, mates: [], topologyMates: [] };
}

/* A rebuilt copy of a sub-assembly keeps what its nested parts were called:
   names, numbers and properties typed on the copy, and the keys that BOM rows
   and balloons point at. A nested part made from a different part is new. */
export function keepMirrorIdentity(next, prior) {
  const before = new Map((prior?.components || []).map(child => [String(child.id), child]));
  const origin = child => String(child.def?.key || child.asm?.key || child.modelKey || "").replace(/(-mirror(-[^-]+)?)+$/, "");
  for (const child of next?.components || []) {
    const old = before.get(String(child.id));
    if (!old || origin(old) !== origin(child)) continue;
    child.name = old.name;
    if (old.customProperties) child.customProperties = structuredClone(old.customProperties);
    else delete child.customProperties;
    if (child.def && old.def) {
      for (const key of ["key", "name"]) if (old.def[key] !== undefined) child.def[key] = old.def[key];
      const number = documentProperty(old.def, "PartNo");
      if (number) setDocumentProperty(child.def, "PartNo", number);
      if (old.modelKey !== undefined) child.modelKey = old.modelKey;
    }
    if (child.asm && old.asm) {
      child.asm.key = old.asm.key;
      child.asm.name = old.asm.name;
      keepMirrorIdentity(child.asm, old.asm);
    }
  }
  return next;
}

const ORIGIN = { x: 0, y: 0, z: 0 };
/* One new occurrence opposite `source`. `definition` (part) or `asm`
   (sub-assembly) is the opposite-hand document when geometry itself is mirrored. */
export function mirroredOccurrence(source, options) {
  const { id, plane, linked, name, definition, asm, modelKey, signature } = options;
  const opposite = !!(definition || asm);
  const axis = opposite ? "x" : options.axis || "x", centre = opposite ? ORIGIN : options.centre || ORIGIN;
  const component = { ...structuredClone({ ...source, def: undefined, asm: undefined }), id, name };
  delete component.def;
  delete component.asm;
  for (const key of ["mirrorOf", "mirrorSource", "mirrorResult", "componentPattern", "explodedOffset", "explode", "explodeOffset", "explodedTransform", "inContext", "contextIssue"]) delete component[key];
  if (opposite) {
    for (const key of ["libraryLink", "configurationId", "parameterOverrides"]) delete component[key];
  }
  if (asm) { component.asm = asm; component.assemblyKey = asm.key; }
  else if (source.asm) component.asm = structuredClone(source.asm);
  if (definition) {
    component.def = definition;
    component.modelKey = modelKey;
  } else if (source.def) component.def = linked ? source.def : structuredClone(source.def);
  component.visible = true;
  component.grounded = !!linked;
  component.transform = mirroredPose(source.transform, plane, axis, centre);
  if (linked) component.mirrorOf = { sourceId: source.id, plane: structuredClone(plane), axis, centre: { ...centre }, hand: opposite ? "opposite" : "same", ...(signature ? { signature } : {}) };
  return component;
}
