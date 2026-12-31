/* Copies laid out by a body pattern, or by a mirror that keeps its original.
   They are drawn parts without a feature of their own: their shape is the
   original's, moved. Pure; the editor passes its own way of placing one. */

import { composeRigidTransforms, invertRigidTransform, partPatternRotations, patternRotationTransform } from "./pattern_geometry.js";

/* The document's step that made this copy, or null for any other part. */
export function copyLayout(part, document) {
  if (!part?.derivedFeatureId) return null;
  const features = document.features || [];
  const layout = features.find((feature) => feature.id === part.derivedFeatureId);
  const params = layout?.params;
  if (!params || params.scope === "feature" || params.seedOnly) return null;
  if (layout.type !== "pattern" && !(layout.type === "mirror" && params.keepOriginal !== false)) return null;
  return features.some((feature) => feature.id === part.featureId) ? null : layout;
}

/** The body list of a document with laid-out copies: one row for each drawn
 *  body. The feature graph says a pattern consumed its input and left one, so
 *  three cubes counted as one. Null when there are no copies. */
export function copyBodies(document, parts, headOf) {
  const layouts = parts.map((part) => copyLayout(part, document));
  if (!layouts.some(Boolean)) return null;
  const names = new Map((document.features || []).map((feature) => [feature.id, feature.name || feature.type]));
  return parts.map((part, index) => {
    const layout = layouts[index], id = part.featureId || part.id;
    return { id: "body:" + id, featureId: id, index,
      name: layout ? names.get(layout.id) + " · " + (part.patternIndex || 1) : part.name || names.get(headOf(part)) || part.kind || "Body" };
  });
}

/** The step that holds a body together with its laid-out copies, for a document
 *  measured straight from its history: the drawn copies may be out of date. */
export function bodyStep(part, document, headOf) {
  let step = headOf(part, document);
  for (const layout of document.features || []) {
    if (!["pattern", "mirror"].includes(layout.type) || layout.suppressed || layout.params?.scope === "feature" || layout.params?.seedOnly) continue;
    if (layout.inputs?.[0] === step) step = headOf({ derivedFeatureId: layout.id }, document);
  }
  return step;
}

/* What a copy takes from its original. Its name, colour and material are its own. */
const SHAPE = ["kind", "axis", "axisBasis", "frame", "from", "to", "pts", "pts0", "pts1", "holes", "revolveProfile", "angle", "direction", "symmetric",
  "x", "y", "z", "r", "r2", "h", "x0", "x1", "y0", "y1", "z0", "z1", "origin", "kernel", "draftAngle", "draftOutward",
  "support", "supportBaseOffset", "supportDepth", "patternRotations"];
const RECORDS = ["cuts3d", "merges3d"];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function takeOperations(copy, seed, inherited) {
  let changed = false;
  for (const operation of seed.exactOperations || []) {
    if (!inherited(operation.id)) continue;
    const own = (copy.exactOperations || []).find((item) => item.id === operation.id);
    if (own) {
      for (const key of ["amount", "params"]) if (!same(own[key], operation[key])) { own[key] = structuredClone(operation[key]); changed = true; }
      continue;
    }
    const added = structuredClone(operation);
    // The picked edges and faces are named after the body they are on.
    for (const target of added.targets || []) {
      if (target.ownerFeatureId === seed.featureId) target.ownerFeatureId = copy.featureId;
      if (String(target.persistentId || "").startsWith(seed.featureId + ":")) target.persistentId = copy.featureId + target.persistentId.slice(seed.featureId.length);
    }
    (copy.exactOperations ||= []).push(added);
    changed = true;
  }
  return changed;
}

/* Gives an existing copy the shape and place of `placed`, keeping the records
   made later on this copy alone. True when something changed. */
function takeShape(copy, placed, seed, inherited) {
  let moved = false;
  for (const key of SHAPE) {
    if (same(copy[key], placed[key]) || (key === "patternRotations" && !copy[key] && !placed[key]?.length)) continue;
    if (placed[key] === undefined) delete copy[key]; else copy[key] = placed[key];
    moved = true;
  }
  for (const key of RECORDS) {
    const next = [...(placed[key] || []).filter((record) => inherited(record.featureId)), ...(copy[key] || []).filter((record) => !inherited(record.featureId))];
    if (same(copy[key] || [], next)) continue;
    copy[key] = next;
    moved = true;
  }
  return takeOperations(copy, seed, inherited) || moved;
}

const before = (document, layout) => {
  const order = new Map((document.features || []).map((feature, index) => [feature.id, index]));
  return (id) => !id || !order.has(id) || order.get(id) < order.get(layout.id);
};

/** A step laid out again keeps the copy it already had: its identity, name,
 *  colour and later cuts, which other steps and records refer to. */
export function adoptCopy(old, fresh, seed, document, layout) {
  for (const key of ["derivedFeatureId", "sourceFeatureId", "patternIndex", "patternGridIndex"]) if (fresh[key] !== undefined) old[key] = fresh[key];
  takeShape(old, fresh, seed, before(document, layout));
  for (const key of ["meshData", "bounds", "exactError"]) delete old[key];
  return old;
}

/** The part a laid-out step copies, read before its copies are replaced. */
export function layoutSource(document, layout, headOf) {
  const parts = document.parts || [];
  const recorded = parts.find((part) => part.derivedFeatureId === layout.id && part.sourceFeatureId)?.sourceFeatureId
    || parts.flatMap((part) => part.merges3d || []).find((entry) => entry.patternFeatureId === layout.id)?.patternSourceId;
  return originalOf(document, layout, headOf, recorded);
}

/** The original as it was when the step copied it: without its drawn mesh and
 *  without what was cut, merged or finished on it later. */
export function sourceAt(document, layout, seed) {
  const { meshData, bounds, ...rest } = seed, inherited = before(document, layout), source = structuredClone(rest);
  for (const [key, id] of [["cuts3d", "featureId"], ["merges3d", "featureId"], ["exactOperations", "id"]])
    if (source[key]) source[key] = source[key].filter((record) => inherited(record[id]));
  return source;
}

/** The record that fuses a mirrored copy onto its original. A copy's own turn
 *  is drawn around the body, so the placement is said in the host's frame. */
export function mirroredMerge(host, mirrored) {
  const part = structuredClone(mirrored);
  for (const key of ["id", "featureId", "meshData", "bounds", "derivedFeatureId", "sourceFeatureId", "patternIndex", "patternGridIndex",
    "patternRotations", "patternRotation", "exactPending", "exactError", "exactBuildToken"]) delete part[key];
  const turn = (item) => patternRotationTransform(partPatternRotations(item));
  return { kind: "placed", part, placements: [composeRigidTransforms(invertRigidTransform(turn(host)), turn(mirrored))] };
}

/* A merged pattern stores the shape it fused on. Renew it from the original. */
function renewFusedSources(document, order, headOf, place) {
  const changed = [];
  for (const host of document.parts || []) {
    for (const entry of host.merges3d || []) {
      const layout = entry.patternFeatureId && entry.part && (document.features || []).find((feature) => feature.id === entry.patternFeatureId);
      if (!layout) continue;
      const seed = originalOf(document, layout, headOf, entry.patternSourceId);
      if (!seed || seed.meshOnly || seed.kind === "mesh") continue;
      const inherited = (id) => !id || !order.has(id) || order.get(id) < order.get(layout.id);
      let renewed = false;
      if (layout.type === "mirror") { // a reflection is another shape, not the original moved
        const placed = place(sourceAt(document, layout, seed), layout, entry.part);
        if (!placed) continue;
        const { part, placements } = mirroredMerge(host, placed);
        for (const key of [...SHAPE, ...RECORDS, "exactOperations"]) {
          if (same(entry.part[key], part[key]) || (!entry.part[key]?.length && Array.isArray(part[key]) && !part[key].length)) continue;
          if (part[key] === undefined) delete entry.part[key]; else entry.part[key] = part[key];
          renewed = true;
        }
        if (!same(entry.placements, placements)) { entry.placements = placements; renewed = true; }
        if (renewed) { delete host.meshData; if (!changed.includes(host)) changed.push(host); }
        continue;
      }
      const set = (key, value) => {
        if (same(entry.part[key], value)) return;
        if (value === undefined) delete entry.part[key]; else entry.part[key] = structuredClone(value);
        renewed = true;
      };
      for (const key of SHAPE) if (key !== "patternRotations") set(key, seed[key]);
      for (const [key, id] of [["cuts3d", "featureId"], ["merges3d", "featureId"], ["exactOperations", "id"]]) {
        const next = (seed[key] || []).filter((record) => inherited(record[id]));
        if (next.length || entry.part[key]?.length) set(key, next);
      }
      if (renewed) { delete host.meshData; if (!changed.includes(host)) changed.push(host); }
    }
  }
  return changed;
}

/* The step's input names a chain, which every copy of an earlier pattern
   shares; the part that was picked is the surer answer when it is recorded. */
function originalOf(document, layout, headOf, sourceFeatureId) {
  const input = layout.inputs?.[0], parts = document.parts || [];
  return parts.find((part) => sourceFeatureId && part.featureId === sourceFeatureId && part.derivedFeatureId !== layout.id)
    || parts.find((part) => part.derivedFeatureId !== layout.id && (part.featureId === input || headOf(part) === input));
}

/** Lays every copy again from its original, after a sketch or a dimension of
 *  the original changed. `headOf(part)` names the step a part shows and
 *  `place(source, layout, copy)` returns the moved source (or null to leave the
 *  copy alone). A cut or finish added later to one copy only stays on it.
 *  A merged pattern's stored shape is renewed too. Returns the parts that
 *  changed, without their old meshes. */
export function relayCopies(document, headOf, place) {
  const order = new Map((document.features || []).map((feature, index) => [feature.id, index]));
  const changed = [], seeds = new Map();
  for (const copy of document.parts || []) {
    const layout = copyLayout(copy, document);
    if (!layout) continue;
    const seed = originalOf(document, layout, headOf, copy.sourceFeatureId);
    if (!seed || seed.meshOnly || seed.kind === "mesh") continue;
    const inherited = (id) => !id || !order.has(id) || order.get(id) < order.get(layout.id);
    if (!seeds.has(seed)) {
      const { meshData, ...rest } = seed;
      seeds.set(seed, JSON.stringify(rest));
    }
    const source = JSON.parse(seeds.get(seed));
    for (const key of RECORDS) if (source[key]) source[key] = source[key].filter((record) => inherited(record.featureId));
    const placed = place(source, layout, copy);
    if (!placed) continue;
    if (takeShape(copy, placed, seed, inherited)) { delete copy.meshData; changed.push(copy); }
  }
  for (const host of renewFusedSources(document, order, headOf, place)) if (!changed.includes(host)) changed.push(host);
  return changed;
}
