/* How long each feature took to build, remembered from the rebuilds that
   normal editing causes anyway. The CAD worker times every step (trace_spans.js
   featureBuildClock) and says which steps came from its cache; a cached step
   says nothing about the feature's cost, so the last real time is kept. */
import { authoringFeatureId } from "./tree_issue_marks.js";

const DOCUMENTS = 8;
const records = new Map();        // document key -> Map(feature id -> {ms, longest, builds, reused})

const usable = value => Number.isFinite(value) && value >= 0;

/** Remembers one finished worker run. A few map writes, nothing else. */
export function noteRebuildTimes(document, run) {
  const steps = Object.entries(run?.buildMs || {});
  if (!document?.key || !steps.length) return false;
  const featureIds = new Set((document.features || []).map(feature => feature.id)), reused = new Set(run.reused || []), sums = new Map();
  for (const [step, ms] of steps) {
    const id = usable(ms) ? authoringFeatureId(step, featureIds) : null;
    if (id && featureIds.has(id)) sums.set(id, (sums.get(id) || 0) + ms);
  }
  if (!sums.size) return false;
  const record = records.get(document.key) || new Map();
  records.delete(document.key);
  records.set(document.key, record);          // most recent last
  if (records.size > DOCUMENTS) records.delete(records.keys().next().value);
  for (const [id, ms] of sums) {
    const known = record.get(id);
    // The step named like the feature is its finished body.
    if (reused.has(id)) { if (known) known.reused = true; continue; }
    record.set(id, { ms, longest: Math.max(ms, known?.longest || 0), builds: (known?.builds || 0) + 1, reused: false });
  }
  return true;
}

/** Rows for the panel, slowest first, and what has no time yet. */
export function rebuildTimeReport(document) {
  const record = records.get(document?.key), rows = [], unknown = [];
  for (const feature of document?.features || []) {
    if (feature.suppressed) continue;
    const entry = record?.get(feature.id);
    if (entry) rows.push({ id: feature.id, name: feature.name || feature.type, type: feature.type, ...entry });
    else unknown.push(feature.id);
  }
  rows.sort((a, b) => b.ms - a.ms);           // stable: equal times keep the tree's order
  const total = rows.reduce((sum, row) => sum + row.ms, 0);
  for (const row of rows) row.share = total ? row.ms / total : 0;
  return { rows, total, unknown };
}
