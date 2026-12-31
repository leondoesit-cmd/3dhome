import { isHoleWizardSketch, solveHoleWizardSketch } from "./hole_wizard_sketch_solver.js";
import { authoringBuildTimes, authoringFeatureId } from "./tree_issue_marks.js";
import { materializeCabinetDefinition } from "./cabinet_definition.js";
import { stableStringify } from "./dependency_graph.js";
import { bodiesFromResults, rebuildDefinition, resolveParameters } from "./rebuild.js";
import { cloneDomain } from "./schema.js";
import { analyzeParametricHistory, ensureParametricDocument } from "./parametric_document.js";
import { compileKernelFeatureTree } from "./kernel_feature_adapter.js";
import { verifiedExactTopology } from './exact_topology_cache.js';

function issueTargets(issue) {
  return [issue.featureId, issue.sketchId, issue.reference].filter(Boolean);
}

export function rebuildParametricDocument(source, overrides = {}, options = {}) {
  // Rebuild a snapshot.  A failed feature is never allowed to half-mutate the
  // user's authoring document; callers explicitly publish the returned status.
  overrides = { ...source.parameterOverrides, ...overrides };
  const parameters = resolveParameters(source, overrides);
  const prepared = parameters.issues.some((issue) => issue.severity === "error") ? source : materializeCabinetDefinition(source, parameters.values);
  const snapshot = ensureParametricDocument(cloneDomain(prepared));
  const historyRun = analyzeParametricHistory(snapshot);
  const compiled = compileKernelFeatureTree(snapshot);
  const issues = [...historyRun.issues, ...compiled.issues.filter((issue) => !historyRun.issues.some((known) => stableStringify(known) === stableStringify(issue)))];
  /* A step that cannot build fails alone.
     Gating the kernel run on the history analysis meant one suppressed parent,
     or one sketch deleted out from under a feature, blanked the entire model —
     including bodies on branches that never touched the broken step. Every CAD
     system reports the failure on its own row and regenerates the rest, so the
     failed steps are dropped from the executable tree and the run goes ahead.
     Whatever consumed them reports its own unavailable input in turn. */
  const dropped = new Set(issues.filter((issue) => issue.severity === "error").flatMap(issueTargets));
  const executable = { ...compiled.document, sketches: (compiled.document.sketches || []).map((s) => ({ ...s })) };
  executable.features = compiled.features.filter((feature) =>
    ![...dropped].some((id) => feature.id === id || feature.id.startsWith(id + ":")));
  const exactTopology=Object.keys(overrides).length ? new Map() : verifiedExactTopology(source,compiled.features);
  const core = rebuildDefinition(executable, overrides, {...options,exactTopology});
  issues.push(...core.issues);
  // Bodies are reported against the *authoring* features, not the lowered ones:
  // a hole compiles into a tool plus a subtract, and only the subtract keeps the
  // authoring id. Reading the compiled tree here would list the tool as a body
  // and name it after an id the tree cannot select.
  const bodies = bodiesFromResults(snapshot, core.results);
  const failed = new Set(issues.filter((issue) => issue.severity === "error").flatMap(issueTargets));
  const warnings = new Set(issues.filter((issue) => issue.severity === "warning").flatMap(issueTargets));
  const status = (snapshot.history || []).map((entry) => ({
    historyId: entry.id,
    targetId: entry.targetId,
    kind: entry.kind,
    state: entry.suppressed ? "suppressed" : failed.has(entry.targetId) ? "failed" : warnings.has(entry.targetId) ? "warning" : "rebuilt",
  }));
  const ok = !issues.some((issue) => issue.severity === "error") && core.ok;
  return {
    ok,
    definitionId: snapshot.id,
    revision: snapshot.revision,
    signature: stableStringify({
      definitionId: snapshot.id,
      revision: snapshot.revision,
      history: snapshot.history.map((entry) => ({ id:entry.id, kind:entry.kind, targetId:entry.targetId, suppressed:entry.suppressed })),
      sketches: snapshot.sketches.map((sketch) => { const { status: _s, diagnostics: _d, ...rest } = sketch; return rest; }),
      features: snapshot.features.map((feature) => { const { state: _st, diagnostics: _diag, ...rest } = feature; return rest; }),
      overrides,
    }),
    document: snapshot,
    compiledFeatures: compiled.features,
    bodies,
    status,
    issues,
    core,
    lastGood: ok ? { signature: core?.signature, resultList: core?.resultList || [], topology: core?.topology || [], bounds: core?.bounds } : options.lastGood || null,
  };
}

// Background replies can update the same core run repeatedly. Keep its base
// so a retry can replace kernel warnings, failures and timings.
const coreRuns=new WeakMap();

export function withKernelFailures(run, kernelRun) {
  if (!run) return run;
  run = coreRuns.get(run) || run;
  const featureIds = new Set(run.document?.features?.map(feature => feature.id));
  const buildMs = authoringBuildTimes(kernelRun?.buildMs, featureIds);
  const exactIssues = [], failed = new Set(), warned = new Set();
  for (const issue of kernelRun?.issues || []) {
    const step = issue.feature || issue.featureId;
    const failure = issue.code === "regeneration-failed" || issue.severity === "error";
    if (!step || (!failure && issue.severity !== "warning")) continue;
    const featureId = authoringFeatureId(String(step),featureIds);
    if(!featureId || exactIssues.some(other=>other.featureId===featureId && other.code===issue.code && other.reference===issue.reference && other.message===issue.message))continue;
    (failure ? failed : warned).add(featureId);
    exactIssues.push({ ...issue, featureId, severity: failure ? "error" : "warning", code: issue.code, message: issue.message, source: "kernel" });
  }
  if (!buildMs && !exactIssues.length) return run;
  const issues = [...(run.issues || [])];
  for (const issue of exactIssues) {
    const identical=issues.findIndex(other=>other.featureId===issue.featureId && other.code===issue.code && other.reference===issue.reference && other.message===issue.message);
    if(identical>=0)issues[identical]={...issues[identical],...issue};
    else if(issue.code!=='regeneration-failed' || !issues.some(other=>other.featureId===issue.featureId && other.message===issue.message))issues.push(issue);
  }
  const decorated = {
    ...run,
    ...(buildMs ? { buildMs } : {}),
    ok: failed.size ? false : run.ok,
    issues,
    status: (run.status || []).map((entry) => {
      if (entry.state === "suppressed" || entry.state === "failed") return entry;
      if (failed.has(entry.targetId)) return { ...entry, state: "failed" };
      return warned.has(entry.targetId) ? { ...entry, state: "warning" } : entry;
    }),
  };
  coreRuns.set(decorated,run);
  return decorated;
}

export function publishRebuildStatus(document, run) {
  if (!document || !run) return document;
  if (run.ok && document.metadata?.adapter === "cabinet" && run.document?.metadata?.generatedParameters && JSON.stringify(document.metadata.generatedParameters) !== JSON.stringify(run.document.metadata.generatedParameters)) {
    for (const key of ["parts", "features", "sketches", "history", "metadata", "w", "d", "h"]) document[key] = cloneDomain(run.document[key]);
  }
  const issuesByTarget = publishFeatureRebuildStatus(document, run);
  (document.sketches || []).forEach((sketch) => {
    const sketchIssues = issuesByTarget.get(sketch.id) || [];
    sketch.diagnostics = sketchIssues;
    if(isHoleWizardSketch(sketch)){
      if(sketch.suppressed){sketch.status='suppressed';return;}
      try{const result=solveHoleWizardSketch(sketch,document);sketch.status=sketchIssues.some(issue=>issue.severity==='error')?'conflicting':result.status;sketch.solveResult={status:sketch.status,degreesOfFreedom:result.degreesOfFreedom,maxResidual:result.maxResidual};sketch.diagnostics=sketchIssues;}
      catch(error){sketch.status='conflicting';sketch.solveResult={status:'conflicting',message:String(error.message || error)};}
      return;
    }
    const free = sketchIssues.find((issue) => issue.code === "under-constrained-sketch");
    const redundant = sketchIssues.some((issue) => issue.code === "over-constrained-sketch" && issue.severity === "warning");
    sketch.status = sketchIssues.some((issue) => issue.severity === "error") ? "conflicting" : redundant ? "over-defined" : !sketch.entities?.length && !sketch.points?.length ? "empty" : free
      ? (sketch.constraints || []).some((constraint) => !constraint.suppressed ? true : false) ? "partially-defined" : "under-defined"
      : "fully-defined";
  });
  return document;
}

export function publishFeatureRebuildStatus(document, run) {
  const byId = new Map((run.status || []).map((entry) => [entry.historyId, entry]));
  (document.history || []).forEach((entry) => {
    entry.status = byId.get(entry.id)?.state || "pending";
  });
  const issuesByTarget = new Map();
  (run.issues || []).forEach((issue) => issueTargets(issue).forEach((targetId) => {
    if (!issuesByTarget.has(targetId)) issuesByTarget.set(targetId, []);
    issuesByTarget.get(targetId).push(cloneDomain(issue));
  }));
  (document.features || []).forEach((feature) => {
    feature.diagnostics = issuesByTarget.get(feature.id) || [];
    feature.state = feature.suppressed ? "suppressed" : feature.diagnostics.some((issue) => issue.severity === "error") ? "failed" : feature.diagnostics.length ? "warning" : "rebuilt";
  });
  // Build times change on every rebuild, so they live here: lastRebuild is left
  // out of every signature and stamp (stableStringify) and of worker documents.
  document.lastRebuild = { ok: run.ok, signature: run.signature, issues: cloneDomain(run.issues), rebuiltAt: Date.now(), ...(run.buildMs ? { buildMs: { ...run.buildMs } } : {}) };
  return issuesByTarget;
}
