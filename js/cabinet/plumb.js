/* Fitting between walls that are not plumb. The opening is measured at several
   heights; from that come the widest plumb box that fits, the filler at each
   end with the shape its wall edge is scribed to, and how much the back leans.
     sp.wallFit = { left, right, min, spare, rows:[{y, w, left, back}] }
   y     height above the floor
   w     opening width at that height
   left  how far the left wall falls AWAY from a plumb line there (- = leans in)
   back  gap between a plumb line and the back wall there
   min   narrowest filler allowed, `spare` extra width left on the board to
   scribe. All in cm. Pure. */
import { prism, clipHalf } from "./shapes.js";
import { endPanelWidth } from "./trim.js";

export const PLUMB_DEFAULTS = { min: 2, spare: 1 };

export function cleanRows(rows) {
  return (rows || [])
    .map((r) => ({ y: Number(r.y), w: Number(r.w), left: Number(r.left) || 0, back: Number(r.back) || 0 }))
    .filter((r) => Number.isFinite(r.y) && r.y >= 0 && r.w > 0)
    .sort((a, b) => a.y - b.y);
}
function at(rows, y, key) {
  if (y <= rows[0].y) return rows[0][key];
  for (let i = 1; i < rows.length; i++)
    if (y <= rows[i].y) {
      const a = rows[i - 1], b = rows[i];
      return b.y - a.y < 1e-9 ? b[key] : a[key] + ((b[key] - a[key]) * (y - a.y)) / (b.y - a.y);
    }
  return rows[rows.length - 1][key];
}

/* `from`..`to` is the height range the cabinet covers, above the floor. */
export function scribePlan(fit, from, to) {
  const rows = cleanRows(fit?.rows);
  if (rows.length < 2) return null;
  const min = fit.min == null ? PLUMB_DEFAULTS.min : Math.max(0, Number(fit.min) || 0),
    spare = fit.spare == null ? PLUMB_DEFAULTS.spare : Math.max(0, Number(fit.spare) || 0),
    ys = [...new Set([from, ...rows.map((r) => r.y).filter((y) => y > from && y < to), to])],
    xl = ys.map((y) => -at(rows, y, "left")), xr = ys.map((y, i) => xl[i] + at(rows, y, "w")),
    left = fit.left !== false, right = fit.right !== false,
    inL = Math.max(...xl), inR = Math.min(...xr), clear = inR - inL,
    gl = left ? min : 0, gr = right ? min : 0;
  const side = (on, gap) => {
    if (!on) return null;
    const profile = ys.map((y, i) => ({ y, w: gap(i) })), w = profile.map((p) => p.w), max = Math.max(...w);
    return { min: Math.min(...w), max, board: max + spare, scribe: max - Math.min(...w), profile };
  };
  const back = ys.map((y) => at(rows, y, "back")), bMin = Math.min(...back);
  return {
    clear, narrowest: Math.min(...ys.map((y) => at(rows, y, "w"))), widest: Math.max(...ys.map((y) => at(rows, y, "w"))),
    body: clear - gl - gr, // the widest run of cabinets that leaves both fillers
    left: side(left, (i) => inL + gl - xl[i]), right: side(right, (i) => xr[i] - (inR - gr)),
    back: { max: Math.max(...back) - bMin, profile: ys.map((y, i) => ({ y, w: back[i] - bMin })) },
    spare,
  };
}

/* The fillers as they are fitted, for a cabinet (or run) `have` cm wide: the
   plan's own when it has the recommended width, wider on both sides when it is
   narrower. A run that is too wide gets none — the checks say so. */
export function fittedSides(plan, have) {
  const extra = plan.body - have;
  if (extra < -0.05) return { extra, left: null, right: null };
  const n = (plan.left ? 1 : 0) + (plan.right ? 1 : 0), add = n ? extra / n : 0;
  const grow = (s) => s && { ...s, min: s.min + add, max: s.max + add, board: s.board + add, profile: s.profile.map((p) => ({ y: p.y, w: p.w + add })) };
  return { extra, left: grow(plan.left), right: grow(plan.right) };
}

export function wallFitOf(L) {
  const fit = L.run.fit || L.sp.wallFit;
  if (!fit?.rows) return null;
  const elev = L.sp.elev || 0, plan = scribePlan(fit, elev, elev + L.h);
  if (!plan) return null;
  const ends = endPanelWidth(L);
  return { plan, sides: fittedSides(plan, L.run.span + ends.left + ends.right) };
}

export function addScribes(L, t) {
  const f = wallFitOf(L);
  if (!f) return;
  const elev = L.sp.elev || 0, ends = endPanelWidth(L), hw = L.w / 2, base = L.sp.plinthType === "none" ? 0 : L.sp.plinth, top = L.h - (L.sp.top || 0);
  const make = (s, edge, dir) => {
    if (!s || s.max < 0.3) return;
    const wall = s.profile.map((p) => ({ u: edge + dir * p.w, v: p.y - elev })),
      box = { k: "box", role: "filler", x0: Math.min(edge, edge + dir * s.max), x1: Math.max(edge, edge + dir * s.max), y0: 0, y1: L.h, z0: L.zc, z1: L.zc + t, mat: "front", scribe: 1 };
    let pts = [{ u: edge, v: 0 }, ...wall, { u: edge, v: L.h }];
    if (dir > 0) pts = pts.slice().reverse();
    pts = clipHalf(clipHalf(pts, 0, -1, -base), 0, 1, top);
    if (pts.length < 3) return;
    const h = top - base;
    L.part(prism(box, "z", pts, { outline: true, board: { l: h, w: s.board, t, gl: h, gw: s.board } }));
  };
  if (L.run.first) make(f.sides.left, -hw - ends.left, -1);
  if (L.run.last) make(f.sides.right, hw + ends.right, 1);
}
