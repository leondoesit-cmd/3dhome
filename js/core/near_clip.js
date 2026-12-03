// Clip view-space geometry to a perspective camera's near plane before it is
// projected. A point behind the eye divides by a negative w and lands mirrored
// across the screen, so a sketch-plane grid that reaches past the camera fans
// out into stray lines unless every segment and the plane tint are cut first.
// View space follows three.js: the camera looks down -z, visible points have
// z <= zMax (zMax = -near). Pass zMax = Infinity to keep everything (ortho).

function lerpAt(a, b, zMax) {
  const t = (zMax - a.z) / (b.z - a.z);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: zMax };
}

/* The visible part of segment a-b, or null when all of it is behind the plane. */
export function clipSegmentNear(a, b, zMax) {
  const inA = a.z <= zMax, inB = b.z <= zMax;
  if (inA && inB) return [a, b];
  if (!inA && !inB) return null;
  return inA ? [a, lerpAt(a, b, zMax)] : [lerpAt(a, b, zMax), b];
}

/* Sutherland–Hodgman against the one near plane; [] when nothing is visible. */
export function clipPolygonNear(points, zMax) {
  const out = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const inA = a.z <= zMax, inB = b.z <= zMax;
    if (inA) out.push(a);
    if (inA !== inB) out.push(lerpAt(a, b, zMax));
  }
  return out;
}
