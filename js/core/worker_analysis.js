// The Evaluate requests of the CAD worker: mesh files, colour-map analyses,
// distances, sections and structured STEP. js/core/cad_worker_runtime.js sends
// every kind listed here to runEvaluateRequest().
import { bodyMesh, withSources, workerBodyDistance, workerPlaneSection, workerStructuredStep } from "./worker_bodies.js";
import { draftSteps, meshExtents, orientationSteps, overhangSteps, thicknessSteps } from "./mesh_analysis.js";
import { parseMeshFile } from "./mesh_formats.js";
import { decodeMeshPayload, encodeMeshPayload, meshFeatures, toEditorPositions, verticesBounds } from "./reference_mesh.js";
import { compileKernelFeatureTree } from "./kernel_feature_adapter.js";
import { releaseRegeneration } from "../cad_feature_tree.js";

export const EVALUATE_KINDS = new Set(["mesh-read", "mesh-encode", "mesh-display", "analyze", "body-distance", "plane-section", "structured-step"]);
// Requests that may hold whole meshes stay out of the failure recorder; a STEP
// export is worth replaying.
export const carriesMeshes = (kind) => EVALUATE_KINDS.has(kind) && kind !== "structured-step";

/* Step an analysis to its end, letting the worker hear a cancel between steps. */
export async function runSteps(steps, { signal, cancellationCheckpoint } = {}, progress = () => {}) {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    progress(step.value);
    const pause = cancellationCheckpoint?.();
    if (pause) await pause;
    signal?.throwIfAborted();
  }
}

export async function analysisMesh(request, shapeOf, progress = () => {}, deps = {}) {
  const meshes = [];
  for (const body of request.bodies) { progress({ stage: "mesh", name: body.label }); meshes.push(await bodyMesh(body, shapeOf, { deflection: request.deflection, ...deps })); }
  const count = meshes.reduce((sum, mesh) => sum + mesh.positions.length / 9, 0);
  const positions = new Float64Array(count * 9), faces = new Int32Array(count), bodies = new Int32Array(count), names = [];
  let at = 0;
  meshes.forEach((mesh, body) => {
    positions.set(mesh.positions, at * 9);
    const total = mesh.positions.length / 9;
    bodies.fill(body, at, at + total);
    // A mesh without CAD faces counts as one face.
    for (const [index, range] of (mesh.ranges || [{ triangleStart: 0, triangleCount: total }]).entries()) {
      faces.fill(names.length, at + range.triangleStart, at + range.triangleStart + range.triangleCount);
      names.push({ body, face: mesh.ranges ? index + 1 : 0 });
    }
    at += total;
  });
  if (!count) throw new Error("There are no surfaces to analyze");
  return { positions, faces, bodies, names };
}

const STEPS = {
  draft: (mesh, s) => draftSteps(mesh, s.direction, s),
  thickness: (mesh, s) => thicknessSteps(mesh, s),
  overhang: (mesh, s) => overhangSteps(mesh, s.up, s),
  orient: (mesh, s) => orientationSteps(mesh, s),
};

export async function workerAnalyze(request, rebuild, progress = () => {}, control = {}, deps = {}) {
  const steps = STEPS[request.analysis];
  if (!steps) throw new Error("Unknown analysis: " + request.analysis);
  return withSources(request, rebuild, progress, { compile: compileKernelFeatureTree, release: releaseRegeneration, ...deps }, async (shapeOf) => {
    const mesh = await analysisMesh(request, shapeOf, progress, deps);
    let shown = -1;
    const result = await runSteps(steps(mesh, request.settings || {}), control, (fraction) => {
      const percent = Math.floor(fraction * 100);
      if (percent > shown) { shown = percent; progress({ stage: "analysis", name: request.analysis, percent }); }
    });
    // Drawing needs single precision only, and the lists name faces, not ids.
    if (result.positions) result.positions = Float32Array.from(result.positions);
    return { ...result, names: mesh.names, size: meshExtents(mesh.positions).size };
  });
}

/* Between two long stages: hear a cancel, then go on or stop. */
async function pauseFor({ signal, cancellationCheckpoint } = {}) { await cancellationCheckpoint?.(); signal?.throwIfAborted(); }

async function readMesh({ name, bytes }, control) {
  const { positions, ...file } = await parseMeshFile(name, bytes, (steps) => runSteps(steps, control));
  return { ...file, triangleCount: positions.length / 9, ...meshExtents(positions) };
}

async function encodeMesh({ name, bytes, unitCm, upAxis }, control) {
  const file = await parseMeshFile(name, bytes, (steps) => runSteps(steps, control));
  await pauseFor(control);
  const payload = await encodeMeshPayload(toEditorPositions(file.positions, { unitCm, upAxis }));
  await pauseFor(control);
  const mesh = await decodeMeshPayload(payload);
  return { payload, format: file.format, bounds: verticesBounds(mesh.vertices), closed: meshFeatures(mesh.vertices, mesh.indices).closed };
}

async function displayMesh({ payload }) {
  const mesh = await decodeMeshPayload(payload), features = meshFeatures(mesh.vertices, mesh.indices);
  return { vertices: Float32Array.from(mesh.vertices), indices: mesh.indices, lines: features.lines, groups: features.groups, closed: features.closed, bounds: verticesBounds(mesh.vertices) };
}

/* `deps.release` gives a rebuilt run back to the executor that owns its cached
   shapes. The first progress comes before any work: the page only watches a
   cancelled request that it knows has started. */
export function runEvaluateRequest(request, rebuild, progress, control, deps = {}) {
  progress({ stage: "start", name: request.kind });
  switch (request.kind) {
    case "mesh-read": return readMesh(request, control);
    case "mesh-encode": return encodeMesh(request, control);
    case "mesh-display": return displayMesh(request);
    case "analyze": return workerAnalyze(request, rebuild, progress, control, deps);
    case "body-distance": return workerBodyDistance(request, rebuild, progress, deps);
    case "plane-section": return workerPlaneSection(request, rebuild, progress, deps);
    default: return workerStructuredStep(request, rebuild, progress, deps);
  }
}
