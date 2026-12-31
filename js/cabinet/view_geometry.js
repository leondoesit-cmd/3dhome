/* The solid each cabinet part occupies, as the drawings need it: eight corners
   per body, through the part's pivot (an open door, a pulled-out drawer) with
   the same transform the 3D model uses. A board cut to a slope is several
   bodies side by side; a rail, a handle or a corner board is its bounds. */
import { isPrism, prismStrips, stripCorners } from "./shapes.js";

function partBox(p) {
  if (p.k === "box") return [p.x0, p.y0, p.z0, p.x1, p.y1, p.z1];
  if (p.k === "poly") {
    const xs = p.pts.map((q) => q.x), zs = p.pts.map((q) => q.z);
    return [Math.min(...xs), p.y0, Math.min(...zs), Math.max(...xs), p.y1, Math.max(...zs)];
  }
  const r = p.r || 1, hgt = p.k === "sph" ? 2 * r : p.hgt || 2 * r,
    // a cylinder stands on Y unless it was laid over onto another axis
    ex = p.rz ? hgt / 2 : r, ey = p.rx || p.rz ? r : hgt / 2, ez = p.rx ? hgt / 2 : r;
  return [p.x - ex, p.y - ey, p.z - ez, p.x + ex, p.y + ey, p.z + ez];
}
function placed([x, y, z], u) {
  if (!u) return [x, y, z];
  const lx = x - (u.px || 0), ly = y - (u.py || 0), lz = z - (u.pz || 0), a = u.ang || 0, c = Math.cos(a), s = Math.sin(a);
  let rx = lx, ry = ly, rz = lz;
  if (u.rot === "y") { rx = lx * c + lz * s; rz = -lx * s + lz * c; }
  else if (u.rot === "x") { ry = ly * c - lz * s; rz = ly * s + lz * c; }
  else if (u.rot === "z") { rx = lx * c - ly * s; ry = lx * s + ly * c; }
  return [rx + (u.px || 0) + (u.tx || 0), ry + (u.py || 0) + (u.ty || 0), rz + (u.pz || 0) + (u.tz || 0)];
}

/* Corner i has bit 0 = x, bit 1 = y, bit 2 = z. */
export function partBodies(p, L) {
  const u = p.unit != null ? L.units[p.unit] : null;
  const bodies = isPrism(p) ? prismStrips(p).map((s) => stripCorners(p, s))
    : [((b) => Array.from({ length: 8 }, (_, i) => [i & 1 ? b[3] : b[0], i & 2 ? b[4] : b[1], i & 4 ? b[5] : b[2]]))(partBox(p))];
  return bodies.map((b) => b.map((q) => placed(q, u)));
}
export const partCorners = (p, L) => partBodies(p, L).flat();
