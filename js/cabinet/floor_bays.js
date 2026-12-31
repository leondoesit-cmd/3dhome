/* The base of a cabinet with machines standing on the floor: no bottom board,
   no plinth rail and no legs inside their bays. The upright on each side of a
   bay is carried by a support board down to the floor instead. */
import { STD } from "../cabinet.js";
import { floorColumn } from "./appliances.js";

/* The clear bays [x0, x1] of floor-standing machines, in the unit's frame. */
export function floorBays(L) {
  const bays = [];
  let x = -L.w / 2 + L.t;
  L.sp.cols.forEach((c, i) => {
    if (i) x += L.t;
    if (floorColumn(c, L.sp)) bays.push([x, x + c.w]);
    x += c.w;
  });
  return bays;
}
/* The bottom board: a list of [x0, x1] between the sides. */
export function bottomRuns(L) {
  const x1 = L.w / 2 - L.t, out = [];
  let at = -L.w / 2 + L.t;
  for (const [a, b] of floorBays(L)) { if (a - at > 1) out.push([at, a]); at = b; }
  if (x1 - at > 1) out.push([at, x1]);
  return out;
}

/* The plinth: a front rail with return pieces, not a solid block — which is also
   what has to appear on the cutting list. Across a run the rail is continuous,
   so the returns exist only at the two ends that are actually visible. */
export function addPlinth(L) {
  const sp = L.sp, ph = sp.plinth, t = L.t, hw = L.w / 2, bays = floorBays(L), R = L.run,
    flush = sp.plinthType === "flush", pz = flush ? L.zc + STD.doorT : L.zc - STD.toeInset, rails = [];
  let at = -hw;
  for (const [a, b] of bays) { rails.push([at, a]); at = b; }
  rails.push([at, hw]);
  // what is left beside a bay is only the upright: its support closes that
  const kept = bays.length ? rails.filter(([a, b]) => b - a > t + 1) : rails;
  for (const [x0, x1] of kept) L.part({ k: "box", role: "plinth", x0, x1, y0: 0, y1: ph, z0: pz - t, z1: pz, mat: "carcass" });
  const at0 = [];
  const support = (x0) => { if (!at0.some((x) => Math.abs(x - x0) < 0.1)) at0.push(x0); };
  if (R.first) support(-hw);
  if (R.last) support(hw - t);
  for (const [a, b] of bays) { support(a - t); support(b); }
  for (const x0 of at0) {
    const behind = kept.some(([a, b]) => x0 > a - 0.1 && x0 + t < b + 0.1);
    L.part({ k: "box", role: "plinth", x0, x1: x0 + t, y0: 0, y1: ph, z0: L.zb, z1: behind ? pz - t : pz, mat: "carcass" });
  }
}

export function addLegs(L) {
  const sp = L.sp, ph = sp.plinth, t = L.t, w = L.w, d = L.d, hw = w / 2, hd = d / 2, bays = floorBays(L), r = 1.8;
  const legXs = [-hw + Math.min(6, w / 4), hw - Math.min(6, w / 4)];
  let dividerX = -hw + t;
  sp.cols.slice(0, -1).forEach((c) => { dividerX += c.w; legXs.push(dividerX + t / 2); dividerX += t; });
  legXs.sort((a, b) => a - b);
  // intermediate supports across a very wide single bay too
  const supports = [];
  legXs.forEach((x, i) => {
    if (i) { const prev = legXs[i - 1], n = Math.ceil((x - prev) / STD.maxSpan); for (let j = 1; j < n; j++) supports.push(prev + ((x - prev) * j) / n); }
    supports.push(x);
  });
  supports.forEach((x, i) => {
    if (i && Math.abs(x - supports[i - 1]) < 0.1) return;
    if (bays.some(([a, b]) => x > a - r && x < b + r)) return;
    for (const sz of [-1, 1]) L.part({ k: "cyl", role: "leg", x, y: ph / 2, z: sz * (hd - Math.min(8, d / 4)), r, hgt: ph, mat: "metal" });
  });
  const at0 = [];
  for (const [a, b] of bays) for (const x0 of [a - t, b]) if (!at0.some((x) => Math.abs(x - x0) < 0.1)) at0.push(x0);
  for (const x0 of at0) L.part({ k: "box", role: "plinth", x0, x1: x0 + t, y0: 0, y1: ph, z0: L.zb, z1: L.zc - STD.toeInset, mat: "carcass" });
}
