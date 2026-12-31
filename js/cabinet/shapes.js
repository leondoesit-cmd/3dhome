/* Boards that are not rectangles. A shaped part is a prism:
     { k:"poly", axis:"x"|"z", pts:[{u,v}], x0..z1 (its bounds), board, edge }
   `axis` is the direction it is extruded in, from its lo to its hi bound; on
   axis z the outline is (x, y), on axis x it is (z, y) — the same convention as
   the model editor's extrusions. (Corner units keep axis "y" with {x,z} points.)
   `board` is the finished blank {l,w,t,gl,gw} in cm; `outline` marks a cut the
   saw list has to draw, `bevel` an angled end in degrees. Pure geometry. */
export const isPrism = (p) => p.k === "poly" && (p.axis === "x" || p.axis === "z");

/* Keep the part of a convex polygon where a*u + b*v <= c. */
export function clipHalf(pts, a, b, c) {
  const out = [], side = (p) => a * p.u + b * p.v - c;
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length], sp = side(p), sq = side(q);
    if (sp <= 1e-9) out.push(p);
    if ((sp < -1e-9 && sq > 1e-9) || (sp > 1e-9 && sq < -1e-9)) {
      const f = sp / (sp - sq);
      out.push({ u: p.u + (q.u - p.u) * f, v: p.v + (q.v - p.v) * f });
    }
  });
  return out.filter((p, i) => {
    const q = out[(i + 1) % out.length];
    return Math.hypot(p.u - q.u, p.v - q.v) > 1e-6;
  });
}
export function polyArea(pts) {
  let s = 0;
  pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; s += p.u * q.v - q.u * p.v; });
  return Math.abs(s) / 2;
}
export function perimeter(pts) {
  return pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + Math.hypot(p.u - q.u, p.v - q.v); }, 0);
}
export function boundsUV(pts) {
  const u = pts.map((p) => p.u), v = pts.map((p) => p.v);
  return { u0: Math.min(...u), u1: Math.max(...u), v0: Math.min(...v), v1: Math.max(...v) };
}

/* A prism that replaces box part `p`, with the outline `pts`. */
export function prism(p, axis, pts, extra) {
  const b = boundsUV(pts),
    out = { ...p, k: "poly", axis, pts: pts.map((q) => ({ u: q.u, v: q.v })), y0: b.v0, y1: b.v1, cut: 0, ...extra };
  if (axis === "z") { out.x0 = b.u0; out.x1 = b.u1; } else { out.z0 = b.u0; out.z1 = b.u1; }
  if (!out.board) {
    const t = axis === "z" ? p.z1 - p.z0 : p.x1 - p.x0, gl = b.v1 - b.v0, gw = b.u1 - b.u0;
    out.board = { l: Math.max(gl, gw), w: Math.min(gl, gw), t, gl, gw };
    out.outline = true;
  }
  out.bw = out.board.gw;
  out.bd = out.board.gl;
  return out;
}

/* How high a prism reaches at a point along its outline's u axis. */
export function topAt(p, u) {
  if (!isPrism(p)) return p.y1;
  let top = -Infinity;
  p.pts.forEach((a, i) => {
    const b = p.pts[(i + 1) % p.pts.length], lo = Math.min(a.u, b.u), hi = Math.max(a.u, b.u);
    if (u < lo - 1e-6 || u > hi + 1e-6) return;
    top = Math.max(top, hi - lo < 1e-6 ? Math.max(a.v, b.v) : a.v + ((b.v - a.v) * (u - a.u)) / (b.u - a.u));
  });
  return top;
}

/* Is a point of the outline's plane inside, `margin` clear of every edge? */
export function insideUV(pts, u, v, margin = 0) {
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], len = Math.hypot(b.u - a.u, b.v - a.v);
    if (len < 1e-9) continue;
    const d = ((b.u - a.u) * (v - a.v) - (b.v - a.v) * (u - a.u)) / len, s = Math.sign(d);
    if (Math.abs(d) < margin - 1e-9) return false;
    if (s && sign && s !== sign) return false;
    sign = sign || s;
  }
  return true;
}

/* The outline on the blank itself, in mm from its lower-left corner: `along`
   runs up the grain. What the DXF contour and the cut list print. */
export function outlineMm(p) {
  if (!isPrism(p) || !p.outline) return null;
  const b = boundsUV(p.pts), r = (v) => Math.round(v * 1000) / 100;
  return p.pts.map((q) => ({ along: r(q.v - b.v0), across: r(q.u - b.u0) }));
}

/* A point of a board's blank on the sheet it was placed on (mm; `place` in cm).
   A turned board is rotated, never flipped over: its contour keeps its hand. */
export function onSheet(place, q) {
  const x = place.x * 10, y = place.y * 10;
  return place.rot ? { x: x + q.along, y: y + place.h * 10 - q.across } : { x: x + q.across, y: y + q.along };
}

/* Convex quads that make up a prism's outline, for a drawing that only knows
   eight-cornered bodies: vertical strips between the outline's own corners. */
export function prismStrips(p) {
  const us = [...new Set(p.pts.map((q) => Math.round(q.u * 1e4) / 1e4))].sort((a, b) => a - b), out = [];
  const span = (u) => {
    let lo = Infinity, hi = -Infinity;
    p.pts.forEach((a, i) => {
      const b = p.pts[(i + 1) % p.pts.length], l = Math.min(a.u, b.u), h = Math.max(a.u, b.u);
      if (u < l - 1e-4 || u > h + 1e-4) return;
      if (h - l < 1e-6) { lo = Math.min(lo, a.v, b.v); hi = Math.max(hi, a.v, b.v); return; }
      const v = a.v + ((b.v - a.v) * (u - a.u)) / (b.u - a.u);
      lo = Math.min(lo, v); hi = Math.max(hi, v);
    });
    return [lo, hi];
  };
  for (let i = 1; i < us.length; i++) {
    if (us[i] - us[i - 1] < 1e-3) continue;
    const e = Math.min(1e-3, (us[i] - us[i - 1]) / 100), [a0, a1] = span(us[i - 1] + e), [b0, b1] = span(us[i] - e);
    out.push({ u0: us[i - 1], u1: us[i], lo0: a0, hi0: a1, lo1: b0, hi1: b1 });
  }
  return out;
}
/* The eight corners of one strip, in the order a box's corners are listed
   (bit 0 = x, bit 1 = y, bit 2 = z). */
export function stripCorners(p, s) {
  const out = [];
  for (let i = 0; i < 8; i++) {
    const hiY = !!(i & 2), second = p.axis === "z" ? !!(i & 1) : !!(i & 4),
      u = second ? s.u1 : s.u0, y = second ? (hiY ? s.hi1 : s.lo1) : hiY ? s.hi0 : s.lo0;
    out.push(p.axis === "z" ? [u, y, i & 4 ? p.z1 : p.z0] : [i & 1 ? p.x1 : p.x0, y, u]);
  }
  return out;
}
