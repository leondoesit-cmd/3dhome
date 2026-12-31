/* Appliance classes a joiner builds niches for. These are generic sizes, not
   products: the figures are the common installation dimensions of each class,
   and the installation sheet of the real machine always has the last word.
     body  — the machine itself, w × h × d (cm)
     front — what is seen when it overlaps the carcass edges
     niche — clear opening: w and h as [least, most], d the least depth
             INCLUDING the ventilation space behind the machine
     vent  — air the class needs: rear / top / side gaps (cm), grille area (cm²)
     floor — stands on the floor: the cabinet has no bottom board under it
     cover — hidden behind an ordinary furniture door
     flap  — carries its own furniture front, which drops down
     cut   — a worktop appliance: the cut-out, w × d */
import { frontLeaf } from "./layout.js";
import { addHandle } from "./hardware.js";

export const APPLIANCES = {
  oven60: { kind: "oven", he: "תנור בנוי 60", en: "Built-in oven, 60 class", body: { w: 55.5, h: 58, d: 53 }, front: { w: 59.4, h: 59.5 }, niche: { w: [56, 56.8], h: [59, 60], d: 55 }, vent: { rear: 2, area: 200 }, lift: [30, 110] },
  oven45: { kind: "oven", he: "תנור קומפקטי 45", en: "Compact oven, 45 class", body: { w: 55.5, h: 44, d: 53 }, front: { w: 59.4, h: 45.5 }, niche: { w: [56, 56.8], h: [45, 45.5], d: 55 }, vent: { rear: 2, area: 200 }, lift: [60, 140] },
  warmer14: { kind: "warmer", he: "מגירת חימום 14", en: "Warming drawer, 14 class", body: { w: 55.5, h: 13.5, d: 53 }, front: { w: 59.4, h: 14 }, niche: { w: [56, 56.8], h: [14, 14.5], d: 55 }, vent: { rear: 2 }, lift: [30, 110] },
  micro38: { kind: "micro", he: "מיקרוגל בנוי 38", en: "Built-in microwave, 38 class", body: { w: 55, h: 37.2, d: 31 }, front: { w: 59.4, h: 38.8 }, niche: { w: [56, 56.8], h: [38, 38.5], d: 32 }, vent: { rear: 1, area: 100 }, lift: [80, 150] },
  microFree: { kind: "micro", he: "מיקרוגל עומד", en: "Freestanding microwave", body: { w: 49, h: 29, d: 38 }, niche: { w: [59, 120], h: [45, 90], d: 43 }, vent: { rear: 5, top: 15, side: 5 }, lift: [80, 150] },
  fridgeInt178: { kind: "fridge", cover: 1, he: "מקרר אינטגרלי 178", en: "Integrated fridge, 178 class", body: { w: 54, h: 177, d: 51 }, niche: { w: [56, 57], h: [177.5, 179], d: 55 }, vent: { rear: 4, area: 200 } },
  fridgeInt88: { kind: "fridge", cover: 1, he: "מקרר אינטגרלי 88", en: "Integrated fridge, 88 class", body: { w: 54, h: 87, d: 51 }, niche: { w: [56, 57], h: [87.5, 89], d: 55 }, vent: { rear: 4, area: 200 } },
  fridge60: { kind: "fridge", floor: 1, he: "מקרר עומד 60", en: "Freestanding fridge, 60 class", body: { w: 60, h: 185, d: 65 }, niche: { w: [62, 72], h: [190, 240], d: 69 }, vent: { rear: 4, top: 5, side: 1 } },
  fridge70: { kind: "fridge", floor: 1, he: "מקרר עומד 70", en: "Freestanding fridge, 70 class", body: { w: 70, h: 185, d: 70 }, niche: { w: [73, 83], h: [190, 240], d: 75 }, vent: { rear: 5, top: 5, side: 1.5 } },
  fridge91: { kind: "fridge", floor: 1, he: "מקרר דלת ליד דלת 91", en: "Side-by-side fridge, 91 class", body: { w: 91, h: 179, d: 70 }, niche: { w: [94, 104], h: [184, 240], d: 75 }, vent: { rear: 5, top: 5, side: 1.5 } },
  dish60: { kind: "dish", floor: 1, flap: 1, he: "מדיח אינטגרלי 60", en: "Integrated dishwasher, 60 class", body: { w: 59.8, h: 81.5, d: 55 }, niche: { w: [60, 61], h: [82, 87], d: 55 }, vent: {} },
  dish45: { kind: "dish", floor: 1, flap: 1, he: "מדיח צר 45", en: "Slim dishwasher, 45 class", body: { w: 44.8, h: 81.5, d: 55 }, niche: { w: [45, 46], h: [82, 87], d: 55 }, vent: {} },
  washer60: { kind: "washer", floor: 1, he: "מכונת כביסה 60", en: "Washing machine, 60 deep", body: { w: 60, h: 85, d: 60 }, niche: { w: [61, 72], h: [86, 120], d: 65 }, vent: { rear: 5, top: 1, side: 0.5 } },
  washer45: { kind: "washer", floor: 1, he: "מכונת כביסה צרה 45", en: "Slim washing machine, 45 deep", body: { w: 60, h: 85, d: 45 }, niche: { w: [61, 72], h: [86, 120], d: 50 }, vent: { rear: 5, top: 1, side: 0.5 } },
  dryer60: { kind: "washer", floor: 1, he: "מייבש כביסה 60", en: "Tumble dryer, 60 class", body: { w: 60, h: 85, d: 63 }, niche: { w: [62, 72], h: [87, 120], d: 68 }, vent: { rear: 5, top: 2, side: 1, area: 300 } },
  hood60: { kind: "hood", he: "קולט אדים בארון 60", en: "Built-in hood, 60 class", body: { w: 52, h: 25, d: 26 }, niche: { w: [53, 60], h: [28, 45], d: 27 }, vent: { rear: 1 } },
  hood90: { kind: "hood", he: "קולט אדים בארון 90", en: "Built-in hood, 90 class", body: { w: 82, h: 25, d: 26 }, niche: { w: [83, 90], h: [28, 45], d: 27 }, vent: { rear: 1 } },
  hob30: { kind: "hob", he: "כיריים דומינו 30", en: "Domino hob, 30 class", body: { w: 29, h: 5.5, d: 52 }, cut: { w: 27, d: 49 }, vent: { below: 2.5 } },
  hob60: { kind: "hob", he: "כיריים 60", en: "Hob, 60 class", body: { w: 59, h: 5.5, d: 52 }, cut: { w: 56, d: 49 }, vent: { below: 2.5 } },
  hob80: { kind: "hob", he: "כיריים 80", en: "Hob, 80 class", body: { w: 80, h: 5.5, d: 52 }, cut: { w: 75, d: 49 }, vent: { below: 2.5 } },
};
export const applById = (id) => APPLIANCES[id] || null;
export const applLabel = (a, en) => (a ? (en ? a.en : a.he) : "");
// niche classes for a compartment, worktop classes for the hob picker
export const nicheClasses = () => Object.keys(APPLIANCES).filter((k) => APPLIANCES[k].niche);
export const hobClasses = () => Object.keys(APPLIANCES).filter((k) => APPLIANCES[k].cut);

/* A compartment behind an ordinary door, although its type is "appliance". */
export const applCovered = (s) => !!(s && s.t === "appl" && applById(s.appl)?.cover);
const onFloor = (s, sp) => !!(s && s.t === "appl" && applById(s.appl)?.floor && !(sp.elev > 0));
export const floorColumn = (c, sp) => (!c.kind || c.kind === "normal") && onFloor(c.secs?.[0], sp);

/* Air behind a built-in machine rises through the unit: the fixed shelves above
   and below its bay stop this far short of the back panel. */
export function ventBehind(secs, si) {
  const gap = (s) => (s?.t === "appl" && applById(s.appl)?.niche && applById(s.appl).vent.rear) || 0;
  return Math.max(gap(secs[si]), gap(secs[si - 1]));
}

/* The clear opening a section offers. A floor machine also has the plinth
   height and the missing bottom board to stand in. */
export function nicheOf(L, col, cell) {
  const floor = onFloor(cell.ref, L.sp) && cell.i === 0;
  return { w: col.w, h: cell.y1 - (floor ? 0 : cell.y0), d: L.zc - L.zb, floor, y0: floor ? 0 : cell.y0 };
}

/* What is wrong with a machine in an opening: [{code, need, have, level}]. */
export function nicheIssues(a, n) {
  const out = [], tol = 0.05;
  if (!a?.niche) return out;
  const [w0, w1] = a.niche.w, [h0, h1] = a.niche.h;
  if (n.w < w0 - tol) out.push({ code: "narrow", need: w0, have: n.w, level: "err" });
  else if (n.w > w1 + tol) out.push({ code: "wide", need: w1, have: n.w, level: "warn" });
  if (n.h < h0 - tol) out.push({ code: "low", need: h0, have: n.h, level: "err" });
  else if (n.h > h1 + tol) out.push({ code: "tall", need: h1, have: n.h, level: a.front ? "warn" : "info" });
  if (n.d < a.niche.d - tol) out.push({ code: "shallow", need: a.niche.d, have: n.d, level: "err" });
  if (a.floor && !n.floor) out.push({ code: "notFloor", level: "warn" });
  if (a.lift && n.floorY != null && (n.floorY < a.lift[0] || n.floorY > a.lift[1])) out.push({ code: "reach", need: a.lift[0], most: a.lift[1], have: n.floorY, level: "info" });
  return out;
}

/* Size a compartment (and its column) for a machine. Changes only `sp`:
   the caller re-fits and draws. Returns { ok, needW, needD } — when the
   cabinet itself is too small nothing is changed and the sizes it would have
   to be come back instead. */
export function autoFitNiche(L, ci, si, id) {
  const sp = L.sp, a = applById(id), c = sp.cols[ci], s = c?.secs[si];
  if (!a?.niche || !s) return { ok: false };
  const floor = a.floor && si === 0 && !(sp.elev > 0),
    t = L.t, st = L.st, innerW = L.w - 2 * t - (sp.cols.length - 1) * t,
    wantW = Math.min(a.niche.w[1], Math.max(a.niche.w[0], c.w)),
    others = sp.cols.reduce((sum, x, i) => sum + (i === ci ? 0 : x.fixed ? x.w : 12), 0),
    needD = Math.max(0, a.niche.d - (L.zc - L.zb)),
    lost = floor ? L.yb : 0,
    wantH = Math.min(a.niche.h[1], Math.max(a.niche.h[0], 0)) - lost,
    rest = c.secs.reduce((sum, x, i) => sum + (i === si ? 0 : x.fixed ? x.h : 12), 0) + (c.secs.length - 1) * st,
    clearH = L.yt - L.yb,
    only = sp.cols.length === 1;
  if (only && innerW < a.niche.w[0] - 0.05) return { ok: false, needW: Math.ceil((L.w + a.niche.w[0] - innerW) * 10) / 10, needD };
  if (!only && innerW - others < a.niche.w[0]) return { ok: false, needW: Math.ceil((L.w + a.niche.w[0] - (innerW - others)) * 10) / 10, needD };
  if (clearH - rest < wantH - 0.05) return { ok: false, needH: Math.ceil((L.h + wantH - (clearH - rest)) * 10) / 10, needD };
  s.t = "appl"; s.appl = id; s.h = Math.round(wantH * 10) / 10; s.fixed = true;
  delete s.n; delete s.heights; delete s.nodoor;
  if (!only && !sp.cols.some((x, i) => i !== ci && !x.fixed)) sp.cols.forEach((x, i) => { if (i !== ci) delete x.fixed; });
  if (!only && Math.abs(c.w - wantW) > 0.05) { c.w = wantW; c.fixed = true; }
  // something else in the column has to take up the height that is left
  const left = clearH - s.h - (c.secs.length - 1) * st;
  if (c.secs.length === 1 && left > 12 + st) c.secs.push({ t: "shelves", h: left - st });
  else if (c.secs.length > 1 && !c.secs.some((x, i) => i !== si && !x.fixed)) c.secs.forEach((x, i) => { if (i !== si) delete x.fixed; });
  /* The others share exactly what is left, so the re-fit has nothing to spread
     and the opening keeps its figure whatever kinds of compartment they are. */
  const flex = c.secs.filter((x) => x !== s && !x.fixed), held = c.secs.reduce((sum, x) => sum + (x !== s && x.fixed ? x.h : 0), 0),
    room = clearH - (c.secs.length - 1) * st - s.h - held, have = flex.reduce((sum, x) => sum + x.h, 0);
  if (flex.length && room > 12 * flex.length && have > 0) flex.forEach((x) => { x.h = 12 + ((room - 12 * flex.length) * x.h) / have; });
  if (a.cover && (!c.door || c.door.t === "none" || c.door.t === "drawer")) c.door = { t: "hinged", leaves: null, hinge: c.door?.hinge || "R" };
  return { ok: true, needD };
}

/* The machine in its niche. Returns false when no class was chosen, so the
   layout pass draws the plain placeholder it always drew. */
export function addNicheAppliance(L, col, cell, s) {
  const a = applById(s.appl);
  if (!a?.niche) return false;
  const n = nicheOf(L, col, cell), cx = (col.x0 + col.x1) / 2, B = a.body,
    w = Math.min(B.w, n.w - 0.2), h = Math.min(B.h, n.h - 0.2), y0 = n.y0,
    zf = a.front || a.flap || a.cover ? L.zc : L.zc + (B.d + (a.vent.rear || 0) > n.d ? 0 : -1),
    zb = Math.max(L.zb, zf - B.d), x0 = cx - w / 2, x1 = cx + w / 2;
  const box = (role, a0, a1, b0, b1, c0, c1, mat, unit) => L.part({ k: "box", role, x0: a0, x1: a1, y0: b0, y1: b1, z0: c0, z1: c1, mat, unit });
  const bar = (y, len, z, mat = "metal") => L.part({ k: "cyl", role: "applHandle", x: cx, y, z, r: 0.8, hgt: len, rz: Math.PI / 2, mat });
  cell.appl = 1;
  cell.applId = s.appl;
  cell.ventGrille = a.vent.area ? 1 : 0;
  box("appliance", x0, x1, y0, y0 + h, zb, zf - 0.1, "appliance");
  if (a.cover) return true;
  if (a.front) {
    // the front overlaps the carcass edges, centred on the opening
    const fw = a.front.w, fh = a.front.h, f0 = cell.y0 + (cell.y1 - cell.y0 - fh) / 2, fx = cx - fw / 2, z = L.zc, z1 = z + 2;
    box("appliance", fx, fx + fw, f0, f0 + fh, z, z1, "dark");
    if (a.kind === "micro") {
      box("applGlass", fx + 2, fx + fw * 0.74, f0 + 3, f0 + fh - 3, z1, z1 + 0.4, "glass");
      box("applPanel", fx + fw * 0.78, fx + fw - 2, f0 + 3, f0 + fh - 3, z1, z1 + 0.4, "screen");
    } else if (a.kind === "oven") {
      box("applGlass", fx + 4, fx + fw - 4, f0 + 4, f0 + fh * 0.7, z1, z1 + 0.4, "glass");
      box("applPanel", fx + 1.5, fx + fw - 1.5, f0 + fh - 9, f0 + fh - 1.5, z1, z1 + 0.4, "screen");
      bar(f0 + fh - 13, fw - 10, z1 + 3);
    } else bar(f0 + fh - 4, fw - 10, z1 + 2);
    return true;
  }
  if (a.flap) {
    // the dishwasher door carries a furniture front of its own, hinged at the foot
    const u = L.unit({ type: "flap", px: 0, py: L.sp.plinth, pz: L.zc, rot: "x", ang: Math.min(1, (L.sp.open || 0) / 0.4) * 1.5 }),
      gap = L.sp.gap, fy0 = L.sp.plinth + gap, fy1 = cell.y1 + L.t - gap;
    frontLeaf(L, u, col.x0, col.x1, fy0, fy1, L.zc, L.zc + 1.8, "front", "door", { key: "d:" + (s.hid || cell.i) + ":flap", openSide: "none" });
    addHandle(L, cx, fy1 - 6, L.zc + 1.8, col.w, 6, "h", u);
    return true;
  }
  if (a.kind === "washer") {
    const r = Math.min(w, h) * 0.3;
    L.part({ k: "cyl", role: "applDoor", x: cx, y: y0 + h * 0.46, z: zf + 0.2, r, hgt: 1.6, rx: Math.PI / 2, mat: "metal" });
    L.part({ k: "cyl", role: "applGlass", x: cx, y: y0 + h * 0.46, z: zf + 0.9, r: r * 0.78, hgt: 0.8, rx: Math.PI / 2, mat: "glass" });
    box("applPanel", x0 + 2, x1 - 2, y0 + h - 11, y0 + h - 3, zf - 0.1, zf + 0.4, "dark");
  } else if (a.kind === "fridge") {
    const pair = w > 80, split = y0 + h * 0.36;
    if (pair) box("applPanel", cx - 0.3, cx + 0.3, y0 + 1, y0 + h - 1, zf - 0.1, zf + 0.2, "dark");
    else box("applPanel", x0, x1, split, split + 0.6, zf - 0.1, zf + 0.2, "dark");
    for (const [hx, lo, hi] of pair ? [[cx - 3, 0.4, 0.75], [cx + 3, 0.4, 0.75]] : [[x1 - 4, 0.42, 0.72], [x1 - 4, 0.1, 0.3]])
      L.part({ k: "cyl", role: "applHandle", x: hx, y: y0 + (h * (lo + hi)) / 2, z: zf + 2.4, r: 0.8, hgt: h * (hi - lo), mat: "metal" });
  } else if (a.kind === "hood") {
    box("applPanel", col.x0 + 0.3, col.x1 - 0.3, cell.y0 + 0.2, cell.y0 + 3.2, L.zc - 1, L.zc + 1.4, "metal");
  } else if (a.kind === "micro") {
    box("applGlass", x0 + 2, x0 + w * 0.72, y0 + 4, y0 + h - 4, zf - 0.1, zf + 0.4, "glass");
    box("applPanel", x0 + w * 0.77, x1 - 2, y0 + 3, y0 + h - 3, zf - 0.1, zf + 0.4, "screen");
  }
  return true;
}

/* ---- worktop equipment ---- */

export const SINK_DEPTH = 18;

// Draw the bowl and its clearance in the same local frame, including when
// the opening belongs to a later unit of the run.
export function sinkBounds(L, hole) {
  const shift = -L.w / 2 - L.run.before;
  return { x0: hole.x0 + shift, x1: hole.x1 + shift, z0: hole.z0, z1: hole.z1,
    y0: L.h - SINK_DEPTH, y1: L.h };
}

export function addSinks(L) {
  for (const hole of L.sp.worktopCutouts || []) {
    if (hole.kind !== "sink") continue;
    const { x0, x1, z0, z1, y0, y1 } = sinkBounds(L, hole);
    const x = (x0 + x1) / 2, z = (z0 + z1) / 2;
    const wall = Math.min(0.5, (x1 - x0) / 4, (z1 - z0) / 4);
    if (!(wall > 0)) continue;
    const box = (role, x0, x1, y0, y1, z0, z1) => L.part({ k: "box", role, x0, x1, y0, y1, z0, z1, mat: "metal" });
    box("applBasin", x0, x1, y0, y0 + wall, z0, z1);
    box("applBasin", x0, x0 + wall, y0, y1, z0, z1);
    box("applBasin", x1 - wall, x1, y0, y1, z0, z1);
    box("applBasin", x0 + wall, x1 - wall, y0, y1, z0, z0 + wall);
    box("applBasin", x0 + wall, x1 - wall, y0, y1, z1 - wall, z1);
    L.part({ k: "cyl", role: "applDrain", x, y: y0 + wall + 0.05, z, r: Math.min(2.5, 3 * wall), hgt: 0.1, mat: "dark" });

    // Four strips leave the centre open. The tap stands on the rear deck.
    const rim = 1.2;
    box("applSink", x0 - rim, x1 + rim, y1, y1 + 0.3, z0 - rim, z0 + wall);
    box("applSink", x0 - rim, x1 + rim, y1, y1 + 0.3, z1 - wall, z1 + rim);
    box("applSink", x0 - rim, x0 + wall, y1, y1 + 0.3, z0 + wall, z1 - wall);
    box("applSink", x1 - wall, x1 + rim, y1, y1 + 0.3, z0 + wall, z1 - wall);
    const back = z0 - 3.5, outlet = Math.min(z, z0 + 14);
    const tap = (y, z, r, hgt, rx = 0) => L.part({ k: "cyl", role: "applTap", x, y, z, r, hgt, rx, mat: "metal" });
    tap(y1 + 0.5, back, 2.2, 1);
    tap(y1 + 10, back, 1.2, 20);
    tap(y1 + 20, (back + outlet) / 2, 1, outlet - back, Math.PI / 2);
    tap(y1 + 18.5, outlet, 1, 3);
  }
}

/* The cut-out for a hob centred over one unit. Worktop cut-outs are measured
   from the left end of the RUN, because the slab belongs to the run. */
export function hobCutout(id, L) {
  const a = applById(id), mid = L.run.before + L.w / 2, front = L.d / 2 - 5.5;
  return { kind: "hob", appl: id, x0: mid - a.cut.w / 2, x1: mid + a.cut.w / 2, z0: front - a.cut.d, z1: front };
}
export function hobIssues(hole, L) {
  const a = applById(hole.appl), out = [], span = L.run.span;
  if (hole.x0 < 5 || hole.x1 > span - 5) out.push({ code: "hobEdge", need: 5, have: Math.min(hole.x0, span - hole.x1), level: "err" });
  if (hole.z0 < -L.d / 2 + 4) out.push({ code: "hobBack", need: Math.ceil(a.cut.d + 9.5), have: L.d, level: "err" });
  if (hole.x0 < L.run.before + L.t || hole.x1 > L.run.before + L.w - L.t) out.push({ code: "hobWide", need: a.cut.w + 2 * L.t, have: L.w, level: a.body.h > (L.sp.top || 0) ? "err" : "warn" }); // it would sit in the sides
  return out;
}
export function addHobs(L) {
  for (const hole of L.sp.worktopCutouts || []) {
    const a = hole.kind === "hob" && applById(hole.appl);
    if (!a) continue;
    const cx = -L.w / 2 + (hole.x0 + hole.x1) / 2, cz = (hole.z0 + hole.z1) / 2, w = a.body.w / 2, d = a.body.d / 2, y = L.h;
    L.part({ k: "box", role: "applHob", x0: cx - w, x1: cx + w, y0: y, y1: y + 0.6, z0: cz - d, z1: cz + d, mat: "screen" });
    // the body that hangs through the cut-out, under the plate
    L.part({ k: "box", role: "applBody", x0: cx - a.cut.w / 2 + 0.5, x1: cx + a.cut.w / 2 - 0.5, y0: y - a.body.h, y1: y, z0: hole.z0 + 0.5, z1: hole.z1 - 0.5, mat: "dark" });
    const zones = a.cut.w < 40 ? [[0, -12, 8], [0, 12, 7]] : [[-w / 2, -12, 9], [w / 2, -12, 7.5], [-w / 2, 12, 7.5], [w / 2, 12, 10]];
    for (const [zx, zz, r] of zones) L.part({ k: "cyl", role: "applHob", x: cx + zx, y: y + 0.62, z: cz + zz, r, hgt: 0.1, mat: "dark" });
  }
}
