import { partDependencyGraph } from "./dependency_visualization.js";
import { stableStringify } from "./dependency_graph.js";
import { effectiveViewSource } from "./drawing_view_source.js";
import { rebuildParametricDocument } from "./parametric_rebuild.js";
import { resolveParameters } from "./rebuild.js";
import { cloneDomain } from "./schema.js";
import { dimensionUnit } from "../sketch_equations.js";
import { authoringFeatureId } from "./tree_issue_marks.js";

export function modelEditTarget(document, source, overrides = {}) {
  const sketch = (document.sketches || []).find(item => item.id === source.sketchId);
  const constraint = sketch?.constraints?.find(item => item.id === source.constraintId);
  if (source.sketchId && (sketch?.suppressed || !constraint || constraint.driven || constraint.suppressed)) return null;
  const parameter = source.parameter || constraint?.parameter;
  if (parameter) {
    const record = document.parameters?.[parameter];
    if (record == null || record.expression || record.fixed || record.adjustable === false || Object.hasOwn(overrides, parameter)) return null;
    const value = resolveParameters(document, { ...document.parameterOverrides, ...overrides }).values[parameter];
    return Number.isFinite(value) ? { parameter, value, label: record.label || constraint?.name || parameter,
      unit: constraint ? dimensionUnit(constraint) : ['length','cm','mm','m','in','ft'].includes(record.unit) ? 'length' :
        ['angle','deg','°'].includes(record.unit) ? 'angle' : 'number' } : null;
  }
  return constraint && Number.isFinite(constraint.value) && !constraint.expr
    ? { sketchId: sketch.id, constraintId: constraint.id, value: constraint.value, label: constraint.name || constraint.id, unit: dimensionUnit(constraint) }
    : null;
}

export function drawingDimensionEditSource(document, dimension, overrides = {}) {
  if (dimension?.reference || !dimension?.modelItem || document.metadata?.import) return null;
  for (const sketch of document.sketches || []) {
    const prefix = `sketch:${sketch.id}:constraint:`;
    if (!dimension.modelItem.startsWith(prefix)) continue;
    const source = { sketchId: sketch.id, constraintId: (sketch.constraints || []).find(item =>
      dimension.modelItem === prefix + item.id)?.id };
    if (modelEditTarget(document, source, overrides)) return source;
  }
  return null;
}

function writeModelEdit(document, target, value) {
  if (target.parameter) {
    const key = target.parameter;
    if (Object.hasOwn(document.parameterOverrides || {}, key)) {
      document.parameterOverrides[key] = value;
      const active = document.configurations?.find(config => config.id === document.activeConfiguration);
      if (active?.parameterOverrides) active.parameterOverrides[key] = value;
    } else if (typeof document.parameters[key] === 'object') document.parameters[key].value = value;
    else document.parameters[key] = value;
  } else {
    const findConstraint = sketches => sketches?.find(item => item.id === target.sketchId)?.constraints?.find(item => item.id === target.constraintId);
    findConstraint(document.sketches).value = value;
    const active = document.configurations?.find(config => config.id === document.activeConfiguration);
    const saved = findConstraint(active?.modelValues?.sketches);
    if (saved) saved.value = value;
  }
}

function usesParameter(value, names) {
  if (typeof value === 'string') return value.startsWith('$') && names.has(value.slice(1));
  return !!value && typeof value === 'object' && Object.values(value).some(item => usesParameter(item, names));
}

function changedRecordIds(before, after, record) {
  const previous = new Map(before.map(item => [item.id ?? item.featureId, stableStringify(record(item))]));
  return after.filter(item => previous.get(item.id ?? item.featureId) !== stableStringify(record(item))).map(item => item.id ?? item.featureId);
}

function previewAffected(document, before, after, target) {
  const graph = partDependencyGraph(document), impacted = new Set();
  const changedParameters = new Set(Object.keys(after.core.parameters).filter(key => before.core.parameters[key] !== after.core.parameters[key]));
  for (const sketch of document.sketches || []) if (sketch.id === target.sketchId || sketch.constraints?.some(item => changedParameters.has(item.parameter))) impacted.add(sketch.id);
  for (const id of changedRecordIds(before.core.solvedSketches, after.core.solvedSketches, sketch => [sketch.points, sketch.entities])) impacted.add(id);
  const featureIds = new Set();
  for (const feature of document.features || []) {
    featureIds.add(feature.id);
    if (usesParameter(feature.params, changedParameters)) impacted.add(feature.id);
  }
  for (const id of changedRecordIds(before.core.resultList, after.core.resultList, result => [result.params, result.topology])) {
    const owner = authoringFeatureId(id, featureIds);
    if (featureIds.has(owner)) impacted.add(owner);
  }
  const children = new Map();
  for (const {from, to} of graph.edges) {
    if (!children.has(from)) children.set(from, []);
    children.get(from).push(to);
  }
  for (const item of impacted) {
    for (const child of children.get(String(item)) || []) impacted.add(child);
  }
  return impacted;
}

function previewDrawingViews(document, affected, source, before, after) {
  const drawing = document.drawing;
  const linked = new Set((drawing?.dims || []).filter(dim => {
    const binding = drawingDimensionEditSource(document, dim);
    return binding && affected.has(binding.sketchId) || dim.refs?.some(ref =>
      [ref.pid, ref.pid2].some(id => typeof id === 'string' && [...affected].some(owner => id.startsWith(owner + ':'))));
  }).map(dim => dim.viewId));
  const affectedBody=before.bodies.concat(after.bodies).some(body=>affected.has(body.featureId));
  return (drawing?.views || []).filter(view => linked.has(view.id) || view.id === source.viewId ||
    (affectedBody && !view.configurationId && !effectiveViewSource(drawing,view)));
}

export function previewModelEdit(document, source, overrides = {}) {
  const target = modelEditTarget(document, source, overrides);
  if (!target || !Number.isFinite(source.value)) return null;
  const original = cloneDomain(document), draft = cloneDomain(document);
  const run = def => rebuildParametricDocument(def, { ...def.parameterOverrides, ...overrides });
  const before = run(original);
  writeModelEdit(draft, target, source.value);
  const after = run(draft);
  const affected = previewAffected(document, before, after, target);
  return { target, value: source.value, after, issues: after.issues.filter(issue => issue.severity === 'error'),
    sketches: (document.sketches || []).filter(sketch => affected.has(sketch.id)),
    features: (document.features || []).filter(feature => affected.has(feature.id)),
    views: previewDrawingViews(document, affected, source, before, after) };
}

export function commitPreviewedModelEdit(document, preview, overrides = {}) {
  const target = modelEditTarget(document, preview.target, overrides);
  if (!target || target.value !== preview.target.value || preview.issues.length) return false;
  writeModelEdit(document, target, preview.value);
  return true;
}
