// Sketch document operations and the public numerical solver exports.

import { removeHistoryNode } from "./core/parametric_document.js";
import { featureDependencies, sketchDependencies } from "./core/dependency_graph.js";
import { discardIncidentalToolboxSketches } from "./core/toolbox_idle_sketch.js";
import { entityPoints } from "./sketch_solver/numeric.js";
export {
  centreOf, circleData, collapsedEntityIds, ellipseData, entityPoints,
  explainSketchConflict, lineData, pruneImpliedRelations, rankOf,
  refusesAsRepeat, resolveProfilePoints, sketchEntitySizes, sketchJacobian,
  sketchPoint, solveSketch, translateSketchGeometry,
} from "./sketch_solver/numeric.js";

/* ---- sketch documents ----
   A sketch belongs to a plane, the way it does in any CAD package. Without
   that, the same geometry renders in whichever view you happen to be looking
   through and extrudes along whichever axis that view implies — silently
   producing a different solid depending on where the camera was. */

export const SKETCH_PLANES = ["top", "front", "side"];

let sketchSeq = 0;
function newSketchId() { return "sk_" + (sketchSeq++).toString(36) + Math.random().toString(36).slice(2, 6); }

function planeReferenceId(plane) {
  return plane === "side" ? "plane:right" : "plane:" + (SKETCH_PLANES.includes(plane) ? plane : "top");
}

function blankSketch(plane, offset, name, support) {
  const normalizedPlane = SKETCH_PLANES.includes(plane) ? plane : "top";
  return {
    id: newSketchId(),
    name: name || planeLabel(plane) + " sketch",
    plane: normalizedPlane,
    offset: Number(offset) || 0,
    referenceId: support?.persistentId || planeReferenceId(normalizedPlane),
    support: support ? structuredClone(support) : undefined,
    points: [], entities: [], constraints: [],
  };
}

export function planeLabel(plane) {
  return plane === "front" ? "X·Y" : plane === "side" ? "Z·Y" : "X·Z";
}

/* Normalise the document's sketch list, migrating the single plane-less
   `def.sketch` that older models carry. Those were always drawn on the top
   plane, which is the view the editor opens in. */
const idleToolboxSketches = new WeakMap();

export function ensureSketchDoc(def) {
  if (!def || typeof def !== "object") return [];
  if (!Array.isArray(def.sketches)) def.sketches = [];
  discardIncidentalToolboxSketches(def);
  const existingToolboxBody = (def.features || []).some(feature => feature.type === "toolbox");
  const emptyLegacyAlias = def.sketch && !["points", "entities", "constraints"].some(key => (def.sketch[key] || []).length);
  if (def.sketch && typeof def.sketch === "object" && !def.sketches.length && !(existingToolboxBody && emptyLegacyAlias)) {
    const legacy = blankSketch("top", 0);
    legacy.points = def.sketch.points || [];
    legacy.entities = def.sketch.entities || [];
    legacy.constraints = def.sketch.constraints || [];
    def.sketches.push(legacy);
    def.activeSketch = legacy.id;
  }
  delete def.sketch;
  if (!def.sketches.length && !existingToolboxBody) {
    const first = blankSketch("top", 0);
    def.sketches.push(first);
    def.activeSketch = first.id;
  }
  def.sketches.forEach((s) => {
    s.id ||= newSketchId();
    s.plane = SKETCH_PLANES.includes(s.plane) ? s.plane : "top";
    s.offset = Number(s.offset) || 0;
    s.referenceId ||= s.support?.persistentId || planeReferenceId(s.plane);
    s.name ||= planeLabel(s.plane) + " sketch";
    s.points ||= [];
    s.entities ||= [];
    s.constraints ||= [];
  });
  if (!def.sketches.some((s) => s.id === def.activeSketch)) def.activeSketch = def.sketches[0]?.id || null;
  return def.sketches;
}

// The sketch every edit lands in. Callers that just want "the working sketch"
// keep working unchanged; which one that is now depends on the active plane.
export function ensureSketch(def) {
  if (!def || typeof def !== "object") return blankSketch("top", 0);
  const list = ensureSketchDoc(def);
  if (list.length) return list.find((s) => s.id === def.activeSketch) || list[0];
  // Read-only editor badges and camera controls need a working plane, not a
  // newly authored history step in an existing sketch-free standard part.
  if (!idleToolboxSketches.has(def)) idleToolboxSketches.set(def, blankSketch("top", 0));
  return idleToolboxSketches.get(def);
}

export function sketchById(def, id) {
  return ensureSketchDoc(def).find((s) => s.id === id) || null;
}

export function addSketch(def, plane, offset, name, support) {
  const list = ensureSketchDoc(def);
  const sketch = blankSketch(plane, offset, name, support);
  list.push(sketch);
  def.activeSketch = sketch.id;
  return sketch;
}

export function removeSketch(def, id) {
  const list = ensureSketchDoc(def);
  if (list.length < 2) return false;
  const i = list.findIndex((s) => s.id === id);
  if (i < 0) return false;
  const entry = (def.history || []).find(item => item.kind === "sketch" && item.targetId === id);
  if (entry) {
    if (!removeHistoryNode(def, entry.id).ok) return false;
  } else {
    const refId = ref => typeof ref === "string" ? ref : ref?.id || ref?.persistentId;
    if ((def.features || []).some(feature => featureDependencies(feature).map(refId).includes(id)) ||
        list.some(sketch => sketch.id !== id && sketchDependencies(sketch, def).includes(id))) return false;
    list.splice(i, 1);
  }
  const remaining = def.sketches;
  if (def.activeSketch === id) def.activeSketch = remaining[Math.max(0, i - 1)]?.id || null;
  return true;
}

/* A plane sketch nobody drew in, renamed, recorded in history or referred to.
   Switching to Top while a face sketch is active opens one (a face sketch
   cannot follow the view the way an untouched plane sketch does), and with no
   history row the tree never shows it, so it could not be deleted either:
   LENSCAP carried an invisible empty "X·Z sketch" that way. */
export function sketchIsAbandoned(def, sketch) {
  if (!def || !sketch || sketch.id === def.activeSketch || sketch.support || sketch.frameSpace === "local") return false;
  if ((sketch.points || []).length || (sketch.entities || []).length || (sketch.constraints || []).length) return false;
  if (String(sketch.name || "") !== planeLabel(sketch.plane) + " sketch") return false;
  const rest = { ...def, sketches: (def.sketches || []).filter((s) => s !== sketch), activeSketch: undefined, exactTopologyCache: undefined };
  // any mention keeps it, "history:sketch:<id>" or "<id>:entity:5" included
  return !JSON.stringify(rest).includes(String(sketch.id));
}

export function pruneAbandonedSketches(def) {
  if (!def) return [];
  const dropped = ensureSketchDoc(def).filter((sketch) => sketchIsAbandoned(def, sketch)).map((sketch) => sketch.id);
  return dropped.filter((id) => removeSketch(def, id));
}

export function sketchEntity(sketch, id) { return (sketch.entities || []).find((e) => e.id === id) || null; }

/* Drop an entity and everything that referenced it, including points no other
   entity still uses — a stale point keeps its degrees of freedom in the count
   and makes a finished sketch read as under-constrained forever. */
export function removeSketchEntity(sketch, id) {
  const entity = sketchEntity(sketch, id);
  if (!entity) return false;
  sketch.entities = sketch.entities.filter((e) => e.id !== id);
  pruneOrphanPoints(sketch);
  return true;
}

/* Drop points no entity draws any more, and the constraints that named them.
   Trimming and extending strand endpoints this way, and a stranded point is
   not harmless: it keeps two degrees of freedom in the count, so a sketch that
   looks finished never reports itself as fully defined. */
export function pruneOrphanPoints(sketch) {
  if (!sketch || typeof sketch !== "object") return;
  sketch.points ||= [];
  sketch.entities ||= [];
  sketch.constraints ||= [];
  const used = new Set();
  sketch.entities.forEach((e) => entityPoints(sketch, e).forEach((p) => used.add(p.id)));
  /* A pattern's centre of rotation is in use even when no entity draws it — it
     is the axis the whole array is hung from. Pruning it takes the array's
     angular pitch with it and silently detaches every copy. */
  sketch.constraints.forEach((c) => { if (c.type === "rotation" && c.center) used.add(c.center); });
  /* A fillet's virtual sharp is not drawn either, but it is still held on the
     curves it rounded. Pruning it on the NEXT fillet silently dropped its
     relations: HOUSING's mirrored lower corners lost their Symmetric pair and
     a side line came loose. It goes once no live curve holds it. */
  const sharps = new Set((sketch.points || []).filter((p) => p.virtualSharp).map((p) => p.id));
  if (sharps.size) {
    const curves = new Set(sketch.entities.map((e) => e.id));
    sketch.constraints.forEach((c) => {
      if ((c.type === "pointOnLine" || c.type === "pointOnCircle") && sharps.has(c.point) && curves.has(c.entity)) used.add(c.point);
    });
  }
  const dropped = new Set(sketch.points.filter((p) => !used.has(p.id)).map((p) => p.id));
  sketch.points = sketch.points.filter((p) => used.has(p.id));
  const live = new Set(sketch.entities.map((e) => e.id));
  // membership by set, not by scanning the point array per constraint — a big
  // sketch trims often enough that the quadratic version showed up as a stall
  const alive = new Set(sketch.points.map((p) => p.id));
  const stands = (id) => id === undefined || live.has(id) || alive.has(id);

  /* A pattern rotation names many pairs at once, so losing one copied corner
     should shrink it rather than delete the whole array's angular pitch. */
  sketch.constraints.forEach((c) => {
    if (c.type !== "rotation" && !c.patternTranslation) return;
    if (Array.isArray(c.pairs)) c.pairs = c.pairs.filter((pair) => alive.has(pair[0]) && alive.has(pair[1]));
    if (Array.isArray(c.shapes)) c.shapes=c.shapes.filter(pair=>live.has(pair[0])&&live.has(pair[1]));
    if (Array.isArray(c.spins)) c.spins = c.spins.filter((pair) => live.has(pair[0]) && live.has(pair[1]));
  });

  sketch.constraints = sketch.constraints.filter((c) => {
    if(c.patternTranslation){if(!c.pairs?.length)return false;[c.a,c.b]=c.pairs[0];return true;}
    if (c.type === "rotation") {
      return alive.has(c.center) && ((c.pairs || []).length > 0 || (c.spins || []).length > 0);
    }
    return stands(c.entity) && stands(c.a) && stands(c.b) && !dropped.has(c.point);
  });
  return dropped.size;
}
