/* Which bodies of a parametric part an opposite-hand copy has to mirror.
 *
 * Several projections (def.parts) can show one kernel body: the two inputs of
 * a Boolean, or every instance of a body pattern, whose kernel result already
 * holds the seed and all copies. Each kernel body is mirrored once. */
import { bodyStep } from "./layout_copies.js";
import { createFeatureDefinition } from "./parametric_document.js";

const PLACEMENT = ["patternRotation", "patternRotations", "patternIndex", "patternGridIndex"];

/* The inputs whose material is still in place in the feature's result. */
function carriedInputs(feature) {
  const params = feature.params || {}, inputs = feature.inputs || [];
  if (feature.type === "moveBody") return [];
  if (feature.type === "mirror" && params.scope !== "feature" && params.keepOriginal === false) return [];
  if (["extrude", "revolve", "sweep", "loft"].includes(feature.type) && (params.mergeResult === false || params.operation === "new-body")) return [];
  return feature.type === "boolean" && (params.operation || "union") === "union" ? inputs : inputs.slice(0, 1);
}

/** Adds one Mirror feature per body to `document` (a private copy) and points
 *  the projections at them. `active(document)` lists the shown projections and
 *  `headOf(part, document)` their kernel body, both before anything changes.
 *  Returns the ids of the Mirror features. */
export function mirrorPartBodies(document, active, headOf, plane = "plane:right") {
  // Copies merged onto a body are drawn from the body's own record; in the
  // history they are part of the pattern or mirror step, which is mirrored whole.
  const fused = part => (part.merges3d || []).filter(entry => entry.patternFeatureId && !entry.suppressed);
  const byId = new Map((document.features || []).map(feature => [feature.id, feature]));
  const headFor = new Map((document.parts || []).map(part => [part, fused(part).length ? bodyStep(part, document, headOf) : headOf(part, document)]));
  const shown = new Set(active(document).map(part => headFor.get(part)).filter(Boolean));
  // A pattern (or a mirror that keeps its original) contains its input body.
  const contains = new Map();
  for (const head of shown) {
    const inside = new Set(), seen = new Set([head]), queue = [byId.get(head)];
    while (queue.length) {
      const feature = queue.pop();
      const layout = ["pattern", "mirror"].includes(feature?.type) && feature.params?.scope !== "feature" && !feature.params?.seedOnly;
      for (const input of feature ? carriedInputs(feature) : []) {
        if (layout) inside.add(input);
        if (!seen.has(input)) { seen.add(input); queue.push(byId.get(input)); }
      }
    }
    contains.set(head, inside);
  }
  const ownerOf = head => {
    for (let guard = 0; guard < shown.size; guard++) {
      const outer = [...shown].find(other => other !== head && contains.get(other).has(head));
      if (!outer) break;
      head = outer;
    }
    return head;
  };
  const mirrors = new Map(), layouts = new Map(), removed = new Set();
  for (const [part, head] of headFor) {
    if (!shown.has(head)) continue;
    const owner = ownerOf(head);
    let mirror = mirrors.get(owner);
    if (!mirror) {
      mirror = createFeatureDefinition(document, "mirror", {
        inputs: [owner], references: { sketches: [], features: [owner], topology: [], references: [plane] },
        params: { keepOriginal: false, merge: false, scope: "body" },
      });
      mirrors.set(owner, mirror);
    }
    if (contains.get(owner).size) {
      // The seed's projection, which comes first, stands for the whole layout.
      if (layouts.has(owner)) { removed.add(part); continue; }
      layouts.set(owner, part);
    }
    part.sourceFeatureId = part.featureId;
    part.derivedFeatureId = mirror.id;
    for (const key of PLACEMENT) delete part[key];   // the kernel body is already in place
    if (fused(part).length) part.merges3d = part.merges3d.filter(entry => !entry.patternFeatureId);
    delete part.meshData;
  }
  document.parts = document.parts.filter(part => !removed.has(part));
  return [...mirrors.values()].map(mirror => mirror.id);
}
