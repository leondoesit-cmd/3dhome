/* Grain-matched fronts. The fronts of one column — a drawer stack, a door
   pair, doors above drawers — are cut from one blank in the order they hang,
   so the grain runs through them. `sp.grainMatch` turns it on. The nesting
   lays each set out as a single blank and takes it apart again afterwards; the
   3D model shifts each front's texture to its place in the set. Pure. */
import { sheetFor } from "./hardware.js";

/* The sets of one layout: [{id, unit, x0, x1, y0, y1, fronts:[{unit,row,col}]}].
   Only whole slabs match: a frame or a reeded front is made of strips. */
export function grainSets(L) {
  if (!L.sp.grainMatch || !L.fronts?.length) return [];
  const byCol = new Map();
  for (const f of L.fronts) {
    if (f.style !== "flat") continue;
    const face = L.parts.find((p) => p.unit === f.unit && p.role === f.role);
    if (!face || face.mat !== "front") continue;
    const ci = L.cols.findIndex((c) => (f.x0 + f.x1) / 2 >= c.x0 - 0.5 && (f.x0 + f.x1) / 2 <= c.x1 + 0.5);
    if (!byCol.has(ci)) byCol.set(ci, []);
    byCol.get(ci).push(f);
  }
  const out = [];
  for (const [ci, fronts] of byCol) {
    const rows = [];
    for (const f of fronts.slice().sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)) {
      const row = rows.find((r) => Math.abs(r[0].y0 - f.y0) < 0.5);
      if (row) row.push(f); else rows.push([f]);
    }
    const members = rows.flatMap((r, ri) => r.map((f, i) => ({ unit: f.unit, key: f.key, row: ri, col: i })));
    if (!members.length) continue;
    out.push({
      id: "g" + ci, col: ci, fronts: members,
      x0: Math.min(...fronts.map((f) => f.x0)), x1: Math.max(...fronts.map((f) => f.x1)),
      y0: Math.min(...fronts.map((f) => f.y0)), y1: Math.max(...fronts.map((f) => f.y1)),
    });
  }
  return out;
}
/* For production parts and the mesh: unit → its place in a set. */
export function grainPlaces(L) {
  const map = new Map();
  for (const g of grainSets(L)) for (const f of g.fronts) map.set(f.unit, { set: g.id, row: f.row, col: f.col, x0: g.x0, y0: g.y0, count: g.fronts.length });
  return map;
}
export function grainWarnings(L) {
  if (!L.sp.grainMatch) return [];
  const sets = grainSets(L).filter((g) => g.fronts.length > 1), out = [];
  const sheet = sheetFor(L.sp, "front", 1.8);
  if (!sets.length) out.push({ code: "nothing" });
  if (sheet && !sheet.grain) out.push({ code: "plain" });
  if (sheet) for (const g of sets) if (g.y1 - g.y0 > sheet.l - 2 || g.x1 - g.x0 > sheet.w - 2) out.push({ code: "split", col: g.col });
  return out;
}

/* Several panels as one blank for the packer. Panels carry `grainSet`,
   `grainRow` and `grainCol`; a set too long for the sheet is cut into runs of
   whole rows. Grain direction is the panel's `gl`. */
export function mergeGrainSets(panels, sheet, opt) {
  const maxL = sheet.l - 2 * opt.trim, maxW = sheet.w - 2 * opt.trim, sets = new Map(), out = [];
  for (const p of panels) {
    if (!p.grainSet) { out.push(p); continue; }
    if (!sets.has(p.grainSet)) sets.set(p.grainSet, []);
    sets.get(p.grainSet).push(p);
  }
  for (const [id, list] of sets) {
    if (list.length < 2) { out.push(...list); continue; }
    const rows = [];
    for (const p of list.slice().sort((a, b) => a.grainRow - b.grainRow || a.grainCol - b.grainCol)) (rows[p.grainRow] ||= []).push(p);
    let block = [], used = 0, n = 0;
    const width = (row) => row.reduce((s, p) => s + p.gw, 0) + (row.length - 1) * opt.kerf;
    const flush = () => {
      if (!block.length) return;
      const members = [];
      let y = 0;
      for (const row of block) {
        let x = 0;
        for (const p of row) { members.push({ p, x, y }); x += p.gw + opt.kerf; }
        y += Math.max(...row.map((p) => p.gl)) + opt.kerf;
      }
      if (members.length === 1) out.push(members[0].p);
      else {
        const gl = y - opt.kerf, gw = Math.max(...block.map(width));
        out.push({ ...members[0].p, id: "set:" + id + ":" + n++, gl, gw, l: Math.max(gl, gw), w: Math.min(gl, gw), grain: true, members });
      }
      block = []; used = 0;
    };
    for (const row of rows.filter(Boolean)) {
      const tall = Math.max(...row.map((p) => p.gl));
      if (width(row) > maxW) { flush(); out.push(...row); continue; }
      if (block.length && used + tall > maxL) flush();
      block.push(row);
      used += tall + opt.kerf;
    }
    flush();
  }
  return out;
}
/* Put the real panels back where their blank was placed. */
export function splitGrainSets(sheets, unplaced) {
  for (const sh of sheets) {
    sh.place = sh.place.flatMap((q) => !q.p.members ? [q] : q.p.members.map((m) => (q.rot
      ? { ...q, p: m.p, x: q.x + m.y, y: q.y + q.h - m.x - m.p.gw, w: m.p.gl, h: m.p.gw, set: q.p.id }
      : { ...q, p: m.p, x: q.x + m.x, y: q.y + m.y, w: m.p.gw, h: m.p.gl, set: q.p.id })));
  }
  return (unplaced || []).flatMap((p) => (p.members ? p.members.map((m) => m.p) : [p]));
}
