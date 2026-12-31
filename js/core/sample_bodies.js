/* The visible body of a sample part. A sample ships as design intent only
   (js/core/cad_samples.js), but the editor draws, selects and rebuilds through
   the records in document.parts: without one the viewport stays empty and a
   rebuild asks for a part. This writes, from the feature history, the same
   records the feature commands leave behind (js/modeler/drawing_sheet_profiles.js,
   feature_create.js, part_commands.js): one body per feature that starts one,
   carrying the bosses, cuts, holes and finishes that act on it. Pure. */
import { holeCutRecords } from "./hole_geometry.js";
import { KERNEL_BODY_KIND, kernelBodySpec } from "./kernel_body.js";
import { sketchProfileSegments } from "./profile_curves.js";
import { resolveProfilePoints } from "../sketch_solver.js";

const LOOK = { color: "#b89a6e", metal: 0.08, rough: 0.7 };
const FINISH_AMOUNT = { fillet: "radius", chamfer: "distance", shell: "thickness" };
const copy = (value) => value === undefined ? undefined : structuredClone(value);

function extrusion(document, feature) {
  const params = feature.params;
  const sketch = document.sketches.find((item) => item.id === params.sketchId);
  const points = sketch && resolveProfilePoints(sketch, params.profileEntityIds);
  if (!points) throw new Error("Sample feature " + feature.name + " has no closed profile");
  const holeIds = params.holeProfileEntityIds || [];
  return {
    sketch, points, holeIds,
    holes: holeIds.map((ids) => resolveProfilePoints(sketch, ids)),
    span: { axis: params.axis, ...(params.axis === "frame" ? { frame: copy(sketch.frame) } : {}), from: params.from, to: params.to },
    draft: { draftAngle: Number(params.draftAngle) || 0, draftOutward: !!params.draftOutward },
  };
}

/* A boss or a cut recorded on the body it changes. */
function toolRecord(document, feature) {
  const { sketch, points, holes, holeIds, span, draft } = extrusion(document, feature);
  return { ...span, loop: points, segments: sketchProfileSegments(sketch, feature.params.profileEntityIds),
    holes: holes.map((loop, index) => ({ points: loop, segments: sketchProfileSegments(sketch, holeIds[index]) })),
    ...draft, draftBase: feature.params.from, featureId: feature.id };
}

function startBody(document, feature) {
  const base = { id: "p_" + feature.id, featureId: feature.id, name: feature.name, ...LOOK };
  if (feature.type === "sweep" || feature.type === "loft") return { ...base, kind: KERNEL_BODY_KIND, origin: { x: 0, y: 0, z: 0 },
    kernel: kernelBodySpec(feature.type, feature.params),
    ...(feature.params.sketchSources ? { sketchSources: copy(feature.params.sketchSources) } : {}) };
  if (feature.type !== "extrude") return null;
  const params = feature.params, { sketch, points, holes, holeIds, span, draft } = extrusion(document, feature);
  return { ...base, ...span, ...draft, kind: "ext", pts: points, holes, sketchId: sketch.id, sketchDriven: true,
    profileEntityIds: copy(params.profileEntityIds), holeProfileEntityIds: copy(holeIds), support: copy(sketch.support),
    supportBaseOffset: (Number(sketch.supportOffset) || 0) + (Number(params.offset) || 0), supportDepth: params.depth,
    direction: params.direction, symmetric: !!params.symmetric };
}

function applyFeature(document, body, feature) {
  if (feature.type === "extrude") (body.merges3d ||= []).push(toolRecord(document, feature));
  else if (feature.type === "extrudeCut") (body.cuts3d ||= []).push(toolRecord(document, feature));
  else if (feature.type === "hole") {
    const sketch = document.sketches.find((item) => item.id === feature.params.sketchId);
    const records = holeCutRecords(feature.params, sketch, feature.params.profileEntityIds, document);
    (body.cuts3d ||= []).push(...records.map((record) => ({ ...record, featureId: feature.id })));
  } else if (FINISH_AMOUNT[feature.type]) (body.exactOperations ||= []).push({ id: feature.id, type: feature.type,
    amount: Number(feature.params[FINISH_AMOUNT[feature.type]]), targets: copy(feature.references?.topology || []), params: copy(feature.params) });
  else throw new Error("Sample feature type " + feature.type + " has no body record");
}

/* Every body the history makes, in order. `document` is not changed. */
export function sampleBodies(document) {
  const bodies = [], owner = new Map();
  for (const feature of document.features) {
    const host = (feature.inputs || []).map((id) => owner.get(id)).find(Boolean);
    if (host) { applyFeature(document, host, feature); owner.set(feature.id, host); continue; }
    const body = startBody(document, feature);
    if (body) { bodies.push(body); owner.set(feature.id, body); }
  }
  return bodies;
}
