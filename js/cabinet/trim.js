/* Cornice, light rail (pelmet) and end panels. They belong to a RUN: the first
   unit carries one continuous length with mitred corners, exactly as it carries
   the worktop, and the end panels stand at the two exposed ends.
     sp.trim = { cornice, out, pelmet, endL, endR, returns }
   cornice / pelmet are heights in cm (0 = none), `out` how far the cornice
   stands proud of the doors, `returns` which ends turn back to the wall:
   "both" | "left" | "right" | "none". Pure geometry. */
export const TRIM_MAX = 270; // longest strip cut in one piece from a 280 cm sheet

export function cleanTrim(tr) {
  const n = (v, hi) => (Number(v) > 0 ? Math.min(hi, Number(v)) : 0);
  return {
    cornice: n(tr?.cornice, 30), out: tr?.out == null ? 2 : n(tr.out, 10), pelmet: n(tr?.pelmet, 20),
    endL: !!tr?.endL, endR: !!tr?.endR,
    returns: ["both", "left", "right", "none"].includes(tr?.returns) ? tr.returns : "both",
  };
}
export const trimIsEmpty = (tr) => { const c = cleanTrim(tr); return !c.cornice && !c.pelmet && !c.endL && !c.endR; };

export const trimOf = (L) => L.run.trim || L.sp.trim;

/* How much the run grows at each end for its end panels. Read off the run, so
   the first unit knows about the last unit's panel. */
export function endPanelWidth(L, t = 1.8) {
  const tr = trimOf(L);
  return { left: tr?.endL ? t : 0, right: tr?.endR ? t : 0 };
}

/* One strip of a mitred frame seen from above. `a`/`b` are its outer ends, the
   strip is `t` thick towards the inside and a mitred end loses `t` there. */
function strip(p, dir, a, b, face, t, mitreA, mitreB, y0, y1) {
  const inner = face - t, ia = a + (mitreA ? t : 0), ib = b - (mitreB ? t : 0);
  const pts = dir === "x"
    ? [{ x: a, z: face }, { x: b, z: face }, { x: ib, z: inner }, { x: ia, z: inner }]
    : p.left // a return: runs along z, outer face towards the run's end
      ? [{ x: p.face, z: a }, { x: p.face, z: b }, { x: p.face + t, z: b - (mitreB ? t : 0) }, { x: p.face + t, z: a }]
      : [{ x: p.face, z: a }, { x: p.face, z: b }, { x: p.face - t, z: b - (mitreB ? t : 0) }, { x: p.face - t, z: a }];
  const len = b - a, h = y1 - y0;
  return {
    k: "poly", role: p.role, pts, y0, y1, mat: "front", cut: 0, run: 1,
    x0: Math.min(...pts.map((q) => q.x)), x1: Math.max(...pts.map((q) => q.x)), z0: Math.min(...pts.map((q) => q.z)), z1: Math.max(...pts.map((q) => q.z)),
    board: { l: Math.max(len, h), w: Math.min(len, h), t, gl: len, gw: h }, bw: h, bd: len,
    mitre: (mitreA ? 1 : 0) + (mitreB ? 1 : 0),
  };
}

function frame(L, role, tr, t, x0, x1, zFront, zBack, y0, y1) {
  const left = tr.returns === "both" || tr.returns === "left", right = tr.returns === "both" || tr.returns === "right",
    len = x1 - x0, n = Math.max(1, Math.ceil(len / TRIM_MAX)), each = len / n;
  for (let i = 0; i < n; i++)
    L.part(strip({ role }, "x", x0 + i * each, x0 + (i + 1) * each, zFront, t, left && i === 0, right && i === n - 1, y0, y1));
  if (left) L.part(strip({ role, left: true, face: x0 }, "z", zBack, zFront, 0, t, false, true, y0, y1));
  if (right) L.part(strip({ role, left: false, face: x1 }, "z", zBack, zFront, 0, t, false, true, y0, y1));
}

export function addTrim(L, t) {
  const R = L.run, tr = cleanTrim(trimOf(L)), hw = L.w / 2, hd = L.d / 2,
    top = L.h - (L.sp.top || 0), ends = endPanelWidth(L, t);
  if (R.first && tr.endL) L.part({ k: "box", role: "endPanel", x0: -hw - t, x1: -hw, y0: 0, y1: top, z0: -hd, z1: hd, mat: "front" });
  if (R.last && tr.endR) L.part({ k: "box", role: "endPanel", x0: hw, x1: hw + t, y0: 0, y1: top, z0: -hd, z1: hd, mat: "front" });
  if (!R.first) return;
  const x0 = -hw - ends.left, x1 = -hw + R.span + ends.right;
  if (tr.cornice && !L.slope && !L.sp.top) {
    const l = tr.returns === "both" || tr.returns === "left" ? tr.out : 0, r = tr.returns === "both" || tr.returns === "right" ? tr.out : 0;
    frame(L, "cornice", tr, t, x0 - l, x1 + r, hd + tr.out, -hd, L.h, L.h + tr.cornice);
  }
  if (tr.pelmet && L.sp.elev > 0) frame(L, "pelmet", tr, t, x0, x1, L.zc, -hd, -tr.pelmet, 0);
}

/* The strips and panels as an order: [{role, len, h, mitres, qty}] in cm. */
export function trimSchedule(L) {
  const rows = new Map();
  for (const p of L.parts) {
    if (!["cornice", "pelmet", "endPanel"].includes(p.role)) continue;
    const len = p.board ? p.board.gl : p.y1 - p.y0, h = p.board ? p.board.gw : p.z1 - p.z0,
      key = [p.role, len.toFixed(2), h.toFixed(2), p.mitre || 0].join("|"), row = rows.get(key);
    if (row) row.qty++;
    else rows.set(key, { role: p.role, len, h, mitres: p.mitre || 0, qty: 1 });
  }
  return [...rows.values()];
}
