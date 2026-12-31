// Exact bodies of a part or an assembly inside the CAD worker, for the Evaluate
// commands: minimum distance, section cuts and structured STEP. Each distinct
// document is rebuilt once however many occurrences or bodies ask for it.
import { compileKernelFeatureTree } from "./kernel_feature_adapter.js";
import { releaseRegeneration } from "../cad_feature_tree.js";
import { disposeBrep, placeBrep, shapeToMeshData, validateBrepForExport } from "../cad_kernel.js";
import { exportStructuredStep } from "../cad_kernel/step_structure.js";
import { combineIntegrals, exactBodyDistance, exactPlaneSection } from "../cad_kernel/evaluate_bodies.js";
import { triangleFrame } from "./mesh_analysis.js";
import { buildBvh, closestPoint, meshDistance } from "./mesh_bvh.js";
import { decodeMeshPayload, meshFeatures, referenceMatrix, transformVertices } from "./reference_mesh.js";
import { nestLoops, sectionProperties, sliceMesh } from "./section_properties.js";
import { createTopologyRegistry, resolveTopologyReference } from "./topology.js";

const DEFAULTS = { compile: compileKernelFeatureTree, release: releaseRegeneration, place: placeBrep, dispose: disposeBrep,
  validate: validateBrepForExport, write: exportStructuredStep, distance: exactBodyDistance, section: exactPlaneSection };

/* A request body is { source, head, label, placement }; `source` indexes
   request.sources = [{ document, canonical, options }]. `use` gets the native
   shapes and must not keep them: every rebuild is released when it returns. */
export async function withSources(request, rebuild, progress, deps, use) {
  const runs = new Map();
  const shapeOf = async (body) => {
    if (!runs.has(body.source)) {
      const source = request.sources[body.source];
      progress({ stage: "rebuild", name: body.label });
      let document = source.document;
      if (source.canonical) {
        const compiled = deps.compile(document);
        if (!compiled.ok) throw new Error((body.label || "") + ": " + (compiled.issues[0]?.message || "Invalid feature history"));
        document = { ...compiled.document, features: compiled.features };
      }
      const { run } = await rebuild(document, source.options || {}, progress);
      runs.set(body.source, run);
      if (!run.ok) throw new Error((body.label || "") + ": " + (run.issues?.find((issue) => issue.severity === "error")?.message || "The exact body could not be rebuilt"));
    }
    const run = runs.get(body.source), shape = body.head ? run.results.get(body.head) : run.finalShape;
    if (!shape?.shape) throw new Error((body.label || "A body") + ": no exact solid");
    return shape;
  };
  try { return await use(shapeOf); } finally { runs.forEach((run) => deps.release(run)); }
}

export async function workerStructuredStep(request, rebuild, progress = () => {}, overrides = {}) {
  const deps = { ...DEFAULTS, ...overrides }, limit = { maxToleranceCm: request.maxToleranceCm };
  return withSources(request, rebuild, progress, deps, async (shapeOf) => {
    const checked = new Set(); let bodies = 0;
    const resolve = async (node) => {
      if (node.children) { const children = []; for (const child of node.children) children.push(await resolve(child)); return { ...node, children }; }
      const brep = await shapeOf(node.body), key = "body:" + node.body.source + ":" + (node.body.head || "") + ":" + (node.color || "");
      if (!checked.has(key)) { try { await deps.validate(brep, limit); } catch (error) { throw new Error(node.name + ": " + error.message); } checked.add(key); }
      bodies++;
      return { ...node, key, brep };
    };
    const root = await resolve(request.root);
    if (!bodies) throw new Error("STEP export needs at least one exact body");
    progress({ stage: "export", name: "STEP" });
    return { bytes: await deps.write(root, {}), bodies };
  });
}

/* The face whose surface passes under a clicked point, in the body's own space.
   Half a millimetre of slack covers a display mesh of a curved face. */
async function faceNear(shape, { point, normal }, deps) {
  const mesh = await deps.mesh(shape, { manufacturing: true, deflection: 0.01, angle: 0.15 }), bvh = buildBvh(mesh.positions);
  const hit = closestPoint(bvh, point, { within: 0.05, accept: (t) => { const n = triangleFrame(mesh.positions, t * 9).normal; return n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2] > 0.9; } });
  return hit && mesh.faceRanges.find((range) => hit.triangle >= range.triangleStart && hit.triangle < range.triangleStart + range.triangleCount)?.persistentId;
}

/* The named face of a rebuilt body, matched the way a finish command matches
   its targets: by persistent id, then by descriptor. A display part that was
   never rebuilt exactly names its faces differently: there the click decides. */
async function faceOf(shape, reference, label, deps) {
  const { semantic, ...descriptor } = reference.descriptor || {};
  const found = resolveTopologyReference({ persistentId: reference.persistentId, kind: "face", descriptor }, createTopologyRegistry(shape.topology || []), { threshold: 0.05 });
  let id = ["missing", "ambiguous"].includes(found.status) ? null : found.topology?.persistentId;
  if (!shape.subshapes?.get(id)?.shape && reference.near) id = await faceNear(shape, reference.near, { mesh: shapeToMeshData, ...deps });
  const face = shape.subshapes?.get(id);
  if (!face?.shape) throw new Error((label || "Body") + ": the picked face could not be matched to the exact body");
  return { id, brep: { oc: shape.oc, shape: face.shape, kind: "face" } };
}

/* World triangles of one request body: an exact body (tessellated finely for
   the analysis, not the display mesh), a mesh given as positions, or a
   reference mesh decoded here. `face` keeps only the picked face. */
export async function bodyMesh(body, shapeOf, { deflection = 0.01, ...deps } = {}) {
  // `open`: the triangles are one picked face of a body, with no inside.
  if (body.positions) return { positions: Float64Array.from(body.positions), ranges: null, closed: !body.open };
  if (body.payload) {
    const mesh = await decodeMeshPayload(body.payload), features = meshFeatures(mesh.vertices, mesh.indices), world = transformVertices(mesh.vertices, referenceMatrix(body.transform));
    let list = Array.from({ length: mesh.indices.length / 3 }, (_, t) => t);
    if (body.triangle != null) list = list.filter((t) => features.groups[t] === features.groups[body.triangle]);
    const positions = new Float64Array(list.length * 9);
    list.forEach((t, i) => { for (let k = 0; k < 3; k++) { const v = mesh.indices[t * 3 + k] * 3; positions.set(world.subarray(v, v + 3), i * 9 + k * 3); } });
    return { positions, ranges: null, closed: features.closed && body.triangle == null };
  }
  const shape = await shapeOf(body), face = body.face && (await faceOf(shape, body.face, body.label, deps)).id;
  const mesh = await (deps.mesh || shapeToMeshData)(shape, { manufacturing: true, deflection, angle: 0.15 });
  const m = body.placement?.matrix || [1, 0, 0, 0, 1, 0, 0, 0, 1], t = body.placement?.translation || { x: 0, y: 0, z: 0 }, p = mesh.positions;
  let positions = new Float64Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    positions[i] = m[0] * p[i] + m[1] * p[i + 1] + m[2] * p[i + 2] + t.x;
    positions[i + 1] = m[3] * p[i] + m[4] * p[i + 1] + m[5] * p[i + 2] + t.y;
    positions[i + 2] = m[6] * p[i] + m[7] * p[i + 1] + m[8] * p[i + 2] + t.z;
  }
  if (face) {
    const own = mesh.faceRanges.filter((range) => range.persistentId === face);
    positions = Float64Array.from(own.flatMap((range) => Array.from(positions.subarray(range.triangleStart * 9, (range.triangleStart + range.triangleCount) * 9))));
  }
  return { positions, ranges: face ? null : mesh.faceRanges, closed: !face };
}

async function placedBodies(list, shapeOf, deps, use) {
  const placed = [];
  try {
    for (const body of list) {
      const shape = await shapeOf(body);
      placed.push(await deps.place(body.face ? (await faceOf(shape, body.face, body.label, deps)).brep : shape, body.placement || {}));
    }
    return await use(placed);
  } finally { placed.forEach((body) => deps.dispose(body)); }
}

const isExact = (body) => !body.positions && !body.payload;

/* Smallest distance between two sets of bodies or faces. Exact when both sides
   are exact; a mesh on either side makes it a triangle distance. */
export async function workerBodyDistance(request, rebuild, progress = () => {}, overrides = {}) {
  const deps = { ...DEFAULTS, ...overrides }, closest = (results) => results.reduce((best, result) => !best || result.distance < best.distance || result.overlap && !best.overlap ? result : best, null);
  return withSources(request, rebuild, progress, deps, async (shapeOf) => {
    if ([...request.a, ...request.b].every(isExact)) return placedBodies(request.a, shapeOf, deps, (a) => placedBodies(request.b, shapeOf, deps, async (b) => {
      progress({ stage: "intersection", name: "Distance" });
      const results = [];
      for (const one of a) for (const two of b) results.push(await deps.distance(one, two));
      return closest(results);
    }));
    const trees = async (list) => { const out = []; for (const body of list) { const mesh = await bodyMesh(body, shapeOf, request); out.push({ bvh: buildBvh(mesh.positions), closed: mesh.closed, face: !!(body.open || body.face || body.triangle != null) }); } return out; };
    const a = await trees(request.a), b = await trees(request.b), point = (p) => ({ x: p[0], y: p[1], z: p[2] });
    progress({ stage: "intersection", name: "Distance" });
    // A picked face has no volume: at zero it touches, it does not overlap.
    const between = (one, two) => { const result = meshDistance(one.bvh, two.bvh, { solidA: one.closed, solidB: two.closed }); return result && { ...result, overlap: result.overlap && !one.face && !two.face }; };
    const best = closest(a.flatMap((one) => b.map((two) => between(one, two)).filter(Boolean)));
    if (!best) throw new Error("There are no surfaces to measure");
    return { distance: best.distance, overlap: best.overlap, pointA: point(best.pointA), pointB: point(best.pointB), exact: false };
  });
}

/* Properties of everything one plane cuts, about the common centroid. */
export async function workerPlaneSection(request, rebuild, progress = () => {}, overrides = {}) {
  const deps = { ...DEFAULTS, ...overrides };
  return withSources(request, rebuild, progress, deps, async (shapeOf) => {
    const regions = [], integrals = []; let exact = true, open = 0;
    for (const body of request.bodies) {
      progress({ stage: "intersection", name: body.label });
      if (isExact(body)) {
        const cut = await placedBodies([body], shapeOf, deps, ([placed]) => deps.section(placed, request.frame));
        if (cut.integrals) { regions.push(...nestLoops(cut.loops)); integrals.push(cut.integrals); }
        continue;
      }
      const cut = sliceMesh((await bodyMesh(body, shapeOf, request)).positions, request.frame), p = sectionProperties(cut.regions, { torsion: false });
      open += cut.open;
      if (p) { exact = false; regions.push(...cut.regions); integrals.push({ area: p.area, length: p.perimeter, u: p.centroid.u, v: p.centroid.v, uu: p.iy, vv: p.ix, uv: p.ixy }); }
    }
    if (!regions.length) return { section: null, open };
    progress({ stage: "analysis", name: "Torsion" });
    const section = sectionProperties(regions, { integrals: combineIntegrals(integrals), torsion: request.torsion !== false });
    return { section: { ...section, exact }, bodies: integrals.length, open };
  });
}
