// Quick measure (after SolidCraft's quick_measure): what the current topology
// selection measures, read from the exact descriptors the kernel already put
// on every picked face and edge (descriptor.measure is a face's area or an
// edge's length; circles and cylinders carry a radius). No kernel call.
//
//   one edge      length (and radius when it is round)
//   one face      area (and radius when it is a cylinder, cone or sphere)
//   many edges    total length;  many faces  total area
//   two planar faces, parallel   the distance between them
//   two straight edges           the angle between them
// Values are model centimetres (cm, cm²) and degrees.

import { descriptorToParent } from "./assembly_structure.js";

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const unit = v => { const n = Math.hypot(v.x, v.y, v.z); return n > 1e-12 ? { x: v.x / n, y: v.y / n, z: v.z / n } : null; };
const finite = v => Number.isFinite(v);

function lineDirection(descriptor) {
  const ends = descriptor && descriptor.endpoints;
  if (!Array.isArray(ends) || ends.length < 2) return null;
  return unit(sub(ends[1], ends[0]));
}

export function quickMeasure(references, componentById) {
  const picked = (references || []).filter(item => item && (item.kind === "edge" || item.kind === "face") && item.descriptor);
  if (!picked.length) return null;
  const edges = picked.filter(item => item.kind === "edge"), faces = picked.filter(item => item.kind === "face");
  const comparable = items => items.every(item => item.componentId === items[0].componentId)
    || items.every(item => item.componentId == null || componentById?.(item.componentId));
  const inAssembly = item => {
    const component = item.componentId == null ? null : componentById?.(item.componentId);
    return component ? descriptorToParent(item.descriptor, component) : item.descriptor;
  };
  const result = { count: picked.length, edges: edges.length, faces: faces.length };
  if (edges.length && edges.every(item => finite(item.descriptor.measure))) result.length = edges.reduce((sum, item) => sum + item.descriptor.measure, 0);
  if (faces.length && faces.every(item => finite(item.descriptor.measure))) result.area = faces.reduce((sum, item) => sum + item.descriptor.measure, 0);
  if (picked.length === 1 && finite(picked[0].descriptor.radius)) result.radius = picked[0].descriptor.radius;
  if (faces.length === 2 && !edges.length && comparable(faces)) {
    const [a, b] = faces.map(inAssembly);
    const na = a.normal && unit(a.normal), nb = b.normal && unit(b.normal);
    if (a.surface === "plane" && b.surface === "plane" && na && nb && Math.abs(dot(na, nb)) > 1 - 1e-6 && a.origin && b.origin)
      result.distance = Math.abs(dot(sub(b.origin, a.origin), na));
  }
  if (edges.length === 2 && !faces.length && comparable(edges)) {
    const [a, b] = edges.map(item => lineDirection(inAssembly(item)));
    if (a && b && edges.every(item => item.descriptor.curve === "line")) {
      const cosine = Math.min(1, Math.abs(dot(a, b)));
      result.angle = Math.acos(cosine) * 180 / Math.PI;
    }
  }
  return result;
}

// The chip text, with the editor's own formatters for lengths and areas.
export function quickMeasureText(measure, { length = v => String(v), area = v => String(v), label = key => key } = {}) {
  if (!measure) return "";
  const parts = [];
  if (measure.distance != null) parts.push(label("qmDistance") + " " + length(measure.distance));
  if (measure.angle != null) parts.push(label("qmAngle") + " " + (Math.round(measure.angle * 100) / 100) + "°");
  if (measure.radius != null) parts.push("R " + length(measure.radius));
  if (measure.length != null) parts.push((measure.edges > 1 ? label("qmTotalLength") : label("qmLength")) + " " + length(measure.length));
  if (measure.area != null) parts.push((measure.faces > 1 ? label("qmTotalArea") : label("qmArea")) + " " + area(measure.area));
  return parts.join(" · ");
}
