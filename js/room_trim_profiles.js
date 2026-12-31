/* Skirting and cornice cross-sections, in centimetres. A profile is a path of
   {d, y} points: d is how far it stands off the wall, y its height. The path
   runs bottom to top with the outside of the moulding on its right, and y
   never goes back down, which is what lets js/room_finishes.js cap an end. The
   mouldings keep their real size when the height changes: only the plain part
   of the board grows, as with boards of one range. */

const arc = (cd, cy, r, from, to, steps = 5) => Array.from({ length: steps + 1 }, (_, i) => {
  const a = (from + (to - from) * i / steps) * Math.PI / 180;
  return { d: cd + r * Math.cos(a), y: cy + r * Math.sin(a) };
});
const p = (d, y) => ({ d, y });

// skirting(h): from the floor at full depth up to the wall at h
export const SKIRTING_PROFILES = Object.freeze({
  square: { depth: 1.3, height: 7, path: h => [p(1.3, 0), p(1.3, h), p(0, h)] },
  round: { depth: 1.5, height: 10, path: h => {
    const r = Math.min(1.1, h / 2);
    return [p(1.5, 0), p(1.5, h - r), ...arc(1.5 - r, h - r, r, 0, 90).slice(1), p(0, h)];
  } },
  chamfer: { depth: 1.8, height: 12, path: h => {
    const c = Math.min(1.2, h / 2);
    return [p(1.8, 0), p(1.8, h - c), p(1.8 - c, h), p(0, h)];
  } },
  torus: { depth: 2, height: 14, path: h => {
    const r = Math.min(0.95, h / 5), foot = h - 2 * r - 0.6;
    return [p(1.4, 0), p(1.4, foot), p(1, foot + 0.6), ...arc(1.05, h - r, r, -90, 90, 8), p(0, h)];
  } },
  ogee: { depth: 2.2, height: 15, path: h => {
    const m = Math.min(3.2, h * 0.5), b = h - m, r = m * 0.44;
    // convex shoulder, then a concave sweep to a thin top edge
    return [p(2.2, 0), p(2.2, b), p(1.9, b), ...arc(1.9 - r * 0.7, b + 0.02, r * 0.7, 0, 90).map((q, i) => p(q.d, b + 0.02 + (r - 0.02) * Math.sin(i * Math.PI / 10))).slice(1),
      ...Array.from({ length: 5 }, (_, i) => { const t = (i + 1) / 5; return p(0.6 + (1.3 - r * 0.7) * (1 - t) ** 2, b + r + (m - r) * t); }), p(0, h)];
  } },
  victorian: { depth: 2.8, height: 20, path: h => {
    const k = Math.min(1, h / 16), y = h - 6.2 * k;
    return [p(2.8, 0), p(2.8, y), p(2.3, y), p(2.3, y + 0.8 * k), ...arc(1.4, y + 0.8 * k, 0.9, 0, 90).map(q => p(q.d, y + 0.8 * k + (q.y - y - 0.8 * k) * 1.6 * k)).slice(1),
      p(1.4, y + 3 * k), ...arc(0.9, y + 4.2 * k, 0.8, -90, 90, 7).map(q => p(q.d, y + 4.2 * k + (q.y - y - 4.2 * k) * k)), p(0.6, y + 5.2 * k), p(0.6, h), p(0, h)];
  } },
});

// cornice(h): from the wall h below the ceiling out to full depth at it (y ≤ 0)
export const CORNICE_PROFILES = Object.freeze({
  square: { ratio: 0.35, height: 6, path: h => [p(0, -h), p(h * 0.35, -h), p(h * 0.35, 0)] },
  cove: { ratio: 1, height: 10, path: h => {
    const l = h * 0.12, r = h - l;
    return [p(0, -h), p(l, -h), ...arc(h, -h, r, 180, 90, 8).slice(0, -1), p(h, -l), p(h, 0)];
  } },
  ogee: { ratio: 0.9, height: 9, path: h => {
    const D = h * 0.9, l = h * 0.1, r = (h - 2 * l) / 2, s = (D - 2 * l) / 2;
    const q = i => i * Math.PI / 12;
    return [p(0, -h), p(l, -h), p(l, -h + l),
      ...Array.from({ length: 6 }, (_, i) => p(l + s * Math.sin(q(i + 1)), -h + l + r * (1 - Math.cos(q(i + 1))))),
      ...Array.from({ length: 6 }, (_, i) => p(l + s + s * (1 - Math.cos(q(i + 1))), -h + l + r + r * Math.sin(q(i + 1)))),
      p(D, -l), p(D, 0)];
  } },
  stepped: { ratio: 0.9, height: 12, path: h => [p(0, -h), p(h * 0.22, -h), p(h * 0.22, -h * 0.66), p(h * 0.52, -h * 0.66), p(h * 0.52, -h * 0.33), p(h * 0.9, -h * 0.33), p(h * 0.9, 0)] },
  classic: { ratio: 0.85, height: 14, path: h => {
    const u = h / 14;
    return [p(0, -h), p(1 * u, -h), ...arc(1 * u, -12.8 * u, 1.2 * u, -90, 90, 6).slice(1), p(1.6 * u, -11.6 * u), p(1.6 * u, -10.6 * u),
      ...arc(8.6 * u, -10.6 * u, 7 * u, 180, 90, 8).slice(1), p(9.6 * u, -3.6 * u), p(9.6 * u, -2.6 * u),
      ...arc(9.6 * u, -0.7 * u, 1.9 * u, -90, 0, 5).slice(1), p(11.5 * u, 0)];
  } },
});

export function skirtingPath(id, height) {
  return (SKIRTING_PROFILES[id] || SKIRTING_PROFILES.square).path(height);
}
export function cornicePath(id, height) {
  return (CORNICE_PROFILES[id] || CORNICE_PROFILES.cove).path(height);
}
export const profileDepth = path => path.reduce((m, q) => Math.max(m, q.d), 0);
