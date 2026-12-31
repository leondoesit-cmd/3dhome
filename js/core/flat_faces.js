// Which triangles of a smooth patch belong to the face under a click. Boxes are
// drawn with rounded edges, so a patch grown between creases can run round a
// whole box; its flat sides are still faces of their own.
import { triangleFrame } from "./mesh_analysis.js";

/* `patch` lists triangles of the soup `positions`; `triangle` is one of them.
   Coplanar neighbours form clusters. A cluster well larger than every cluster
   beside it is a flat face; on a curved wall neighbouring facets are alike.
   Returns the flat face, the whole patch when it has no flat face, or null for
   a click on the rounding between flat faces. */
export function faceInPatch(positions, patch, triangle) {
  const frames = new Map(), parent = new Map(), edges = new Map();
  const find = (t) => { while (parent.get(t) !== t) t = parent.get(t); return t; };
  let size = 0; for (let i = 0; i < positions.length; i++) size = Math.max(size, Math.abs(positions[i]));
  const step = size * 1e-5 || 1, corner = (t, k) => [0, 1, 2].map((i) => Math.round(positions[t * 9 + k * 3 + i] / step)).join(",");
  for (const t of patch) {
    const { normal, area, center } = triangleFrame(positions, t * 9);
    if (!area) continue;
    frames.set(t, { normal, area, offset: normal[0] * center[0] + normal[1] * center[1] + normal[2] * center[2] }); parent.set(t, t);
    const keys = [0, 1, 2].map((k) => corner(t, k));
    keys.forEach((a, k) => { const b = keys[(k + 1) % 3], key = a < b ? a + "|" + b : b + "|" + a; if (edges.has(key)) edges.get(key).push(t); else edges.set(key, [t]); });
  }
  if (!frames.has(triangle)) return null;
  const pairs = [...edges.values()].flatMap((list) => list.slice(1).map((t, i) => [list[i], t]));
  for (const [a, b] of pairs) {
    const p = frames.get(a), q = frames.get(b);
    if (p.normal[0] * q.normal[0] + p.normal[1] * q.normal[1] + p.normal[2] * q.normal[2] > 0.99999 && Math.abs(p.offset - q.offset) < size * 1e-4) parent.set(find(a), find(b));
  }
  const area = new Map(), beside = new Map();
  for (const [t, frame] of frames) { const root = find(t); area.set(root, (area.get(root) || 0) + frame.area); }
  for (const pair of pairs) {
    const [a, b] = pair.map(find); if (a === b) continue;
    beside.set(a, Math.max(beside.get(a) || 0, area.get(b))); beside.set(b, Math.max(beside.get(b) || 0, area.get(a)));
  }
  const flat = (root) => area.get(root) > 3 * (beside.get(root) || 0), own = find(triangle);
  if (flat(own)) return patch.filter((t) => frames.has(t) && find(t) === own);
  return [...area.keys()].some(flat) ? null : patch;
}

/* The triangles of a convex body that face the way a click did, or null when
   the click fell on a drawn rounding between two sides. */
export function facingTriangles(positions, normal) {
  const out = [];
  for (let t = 0; t < positions.length / 9; t++) { const n = triangleFrame(positions, t * 9).normal; if (n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2] > 0.98) out.push(t); }
  return out.length ? out : null;
}
