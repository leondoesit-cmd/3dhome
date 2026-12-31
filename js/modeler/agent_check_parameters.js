// The model editor AI's dry-run tool (plan item A6): check_parameters tries
// new values on one feature in a COPY of the document, rebuilds it with the
// exact kernel and measures it the way the Mass properties panel does, so the
// model can test a change (and its own expectations) before proposing it.
// The open document, its history and its display are never touched.
import { E } from "../modeler.js";
import { evaluateMassProperties } from "../cad_mass_properties.js";
import { cadWorkerAvailable, measureHeadsInCadWorker } from "../core/cad_worker_client.js";
import { FEATURE_CATALOG } from "../core/feature_catalog.js";
import { checkExpectations, expectationIssues, parameterIssues, summarizeBodies } from "../core/param_check.js";
import { cloneData } from "../modeler_part_geometry.js";
import { bodyStep } from "../core/layout_copies.js";
import { cutTargetFeatureId } from "./feature_create.js";
import { activeParts } from "./library_store.js";
import { exactDisplayBody } from "./prefs_snap.js";

export const CHECK_PARAMETERS_TOOL = { type: "function", function: {
  name: "check_parameters",
  description: "Try new parameter values on one feature WITHOUT changing the document: a copy is rebuilt with the exact kernel and measured. Returns volume (cm³), overall size (cm), body and solid counts before and after, the feature's current values, and whether each `expect` holds. Read only; use it to test a change before proposing it.",
  parameters: { type: "object", required: ["feature", "params"], additionalProperties: false, properties: {
    feature: { type: "string", description: "Feature name from get_editor_state, or its id" },
    params: { type: "object", description: "New values keyed like the feature's parameters; lengths in cm, angles in degrees" },
    expect: { type: "object", description: "Optional {volume, bodies, solids, size:{x,y,z}}; each a number or {min, max}" },
  } },
} };

function findFeature(doc, key) {
  const wanted = String(key || "").trim().toLowerCase();
  return (doc.features || []).find(function (f) { return String(f.id).toLowerCase() === wanted; })
    || (doc.features || []).find(function (f) { return String(f.name || "").toLowerCase() === wanted; }) || null;
}

let parameterCheckRun = 0;

async function measure(doc, signal, scope) {
  signal?.throwIfAborted();
  const releases = [];
  try {
    const result = await evaluateMassProperties(doc, {
      bodyKey: function (part) { return (doc.features || []).some(function (f) { return f.id === part.featureId || f.id === part.derivedFeatureId; }) ? bodyStep(part, doc, cutTargetFeatureId) : part; },
      measureHeads: cadWorkerAvailable() ? measureHeadsInCadWorker : undefined,
      signal, scope,
      buildSolid: async function (part) {
        signal?.throwIfAborted();
        const display = await exactDisplayBody(part, doc, null, { massProperties: true, restoreMode: "mesh", signal, scope });
        releases.push(display.release);
        return display.brep;
      },
      releaseSolid: function () {},
    });
    signal?.throwIfAborted();
    const failed = result.bodies.find(row => row.accuracy !== "exact");
    if (failed) throw new Error(failed.error || "Exact mass properties are unavailable");
    return summarizeBodies(result.bodies);
  } finally { releases.forEach(function (release) { release(); }); }
}

export async function checkFeatureParameters(args, { signal } = {}) {
  signal?.throwIfAborted();
  args = args || {};
  if (!E.open || !E.def || E.docType !== "part") return { ok: false, reason: "NO_PART_OPEN" };
  if (E.def.metadata?.authoringSystem !== "parametric-v1") return { ok: false, reason: "NOT_PARAMETRIC" };
  const before = cloneData({ ...E.def, parts: activeParts(E.def) });
  const feature = findFeature(before, args.feature);
  if (!feature) return { ok: false, reason: "FEATURE_NOT_FOUND",
    features: (before.features || []).slice(0, 60).map(function (f) { return { id: f.id, name: f.name || f.type, type: f.type }; }) };
  const spec = FEATURE_CATALOG[feature.type];
  const issues = parameterIssues(spec, args.params);
  if (issues.length) return { ok: false, reason: "INVALID_PARAMS", issues: issues, current: feature.params || {} };
  const invalidExpectations = expectationIssues(args.expect);
  if (invalidExpectations.length) return { ok: false, reason: "INVALID_EXPECTATIONS", issues: invalidExpectations };
  const after = cloneData(before);
  const changed = findFeature(after, feature.id);
  changed.params = { ...(changed.params || {}), ...args.params };
  let measuredBefore, measuredAfter;
  const scope = "check-parameters:" + ++parameterCheckRun;
  try { measuredBefore = await measure(before, signal, scope); } catch (error) {
    signal?.throwIfAborted();
    return { ok: false, reason: "BEFORE_FAILED", detail: String(error && error.message || error) };
  }
  try { measuredAfter = await measure(after, signal, scope); } catch (error) {
    signal?.throwIfAborted();
    return { ok: false, reason: "REBUILD_FAILED", detail: String(error && error.message || error), before: measuredBefore };
  }
  const checks = checkExpectations(measuredAfter, args.expect);
  return { ok: true, feature: feature.name || feature.type, current: feature.params || {}, tried: args.params,
    before: measuredBefore, after: measuredAfter, checks: checks, allExpectationsHold: checks.every(function (c) { return c.ok; }),
    lines: [(feature.name || feature.type) + ": " + JSON.stringify(args.params) + " → volume " + measuredBefore.volume + " → " + measuredAfter.volume + " cm³"] };
}
