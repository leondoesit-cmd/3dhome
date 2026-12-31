import { analyzeSketchProfiles } from "../sketch_profiles.js";

// Work in the directed sketch wire. Tessellated arcs would acquire false sharp
// corners at every chord. A sharp corner of the removed region limits the
// cutter radius to zero, whereas a tangential join is smooth in either winding.
function edgeGeometry({ entity, forward }, points) {
  if (entity.projectedCurve) return null;
  const a = points.get(forward ? entity.a : entity.b);
  const b = points.get(forward ? entity.b : entity.a);
  if (!a || !b) return null;
  const vector = (x, y) => {
    const length = Math.hypot(x, y);
    return length > 1e-9 ? { x: x / length, y: y / length } : null;
  };
  if (entity.type === "line") {
    const tangent = vector(b.x - a.x, b.y - a.y);
    return tangent && { start: tangent, end: tangent };
  }
  const center = points.get(entity.c ?? entity.center);
  if (entity.type !== "arc" || !center) return null;
  const sense = forward ? 1 : -1;
  const tangent = p => vector(-(p.y - center.y) * sense, (p.x - center.x) * sense);
  const radius = p => Math.hypot(p.x - center.x, p.y - center.y);
  if (Math.abs(radius(a) - radius(b)) > 1e-6) return null;
  const start = tangent(a), end = tangent(b);
  return start && end ? { start, end, radius: radius(a), sense } : null;
}

function cornerRadius(sketch, profile) {
  const single = sketch.entities.find(entity => entity.id === profile.entityIds[0]);
  if (profile.kind === "circle") return Math.abs(single.r);
  if (profile.kind === "ellipse") {
    const minor = Math.min(Math.abs(single.rx), Math.abs(single.ry));
    return minor ** 2 / Math.max(Math.abs(single.rx), Math.abs(single.ry));
  }
  const points = new Map(sketch.points.map(point => [point.id, point]));
  const edges = profile.ordered.map(step => edgeGeometry(step, points));
  if (edges.some(edge => !edge) || Math.abs(profile.area) < 1e-9) return null;
  const winding = Math.sign(profile.area);
  let smallest = Infinity, concave = false;
  for (const [i, edge] of edges.entries()) {
    const next = edges[(i + 1) % edges.length].start;
    const turn = winding * (edge.end.x * next.y - edge.end.y * next.x);
    if (turn > 1e-6) return 0;
    if (turn < -1e-6 || edge.sense === -winding) concave = true;
    if (edge.sense === winding) smallest = Math.min(smallest, edge.radius);
  }
  // Local curvature cannot establish passage through a narrow concave neck.
  return concave || !Number.isFinite(smallest) ? null : smallest;
}

export function pocketRadiusMm(document, feature) {
  const params = feature.params || {};
  if (params.holeProfileEntityIds?.length || params.holes?.length || params.regions?.length ||
      params.thinFeature || Number(params.draftAngle)) return null;
  const ref = feature.references?.sketches?.[0];
  const sketch = document.sketches?.find(s => s.id === (params.sketchId ?? ref?.id ?? ref));
  if (!Array.isArray(sketch?.entities) || !Array.isArray(sketch.points) || sketch.suppressed) return null;
  const ids = params.profileEntityIds ?? feature.references?.profileEntityIds;
  const entities = sketch.entities.filter(entity => !entity.construction && (!ids || ids.includes(entity.id)));
  if (ids && ids.length !== entities.length || !entities.length) return null;
  const selected = { ...sketch, entities };
  const { profiles, status } = analyzeSketchProfiles(selected, { tolerance: 1e-6 });
  if (status !== "ready" || profiles[0].entityIds.length !== entities.length) return null;
  const radius = cornerRadius(selected, profiles[0]);
  return Number.isFinite(radius) ? radius * 10 : null;
}
