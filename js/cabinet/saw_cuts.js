/* Turns a nesting plan into the order a panel saw cuts it: numbered guillotine
   cuts, each running edge to edge of the piece on the table, with the fence
   setting and the kerf. Pure; works in the nesting's own centimetres. */

const EPS = 1e-6;
const inside = (p, r) => p.x >= r.x - EPS && p.y >= r.y - EPS && p.x + p.w <= r.x + r.w + EPS && p.y + p.h <= r.y + r.h + EPS;

/* A cut at `at` removes [at, at + kerf]. It is usable when no board straddles
   it and it actually takes something off the piece. */
function cutsAlong(region, parts, axis, kerf) {
  const [pos, size] = axis === "x" ? ["x", "w"] : ["y", "h"];
  const lo = region[pos], hi = region[pos] + region[size], seen = new Set(), out = [];
  for (const p of parts) {
    for (const at of [p[pos] + p[size], p[pos] - kerf]) {
      const key = at.toFixed(5);
      if (seen.has(key)) continue;
      seen.add(key);
      // the blade must enter the piece; a sliver beyond its edge is waste
      if (at <= lo - kerf + EPS || at >= hi - EPS) continue;
      if (parts.some(q => q[pos] < at + kerf - EPS && q[pos] + q[size] > at + EPS)) continue;
      const before = parts.filter(q => q[pos] + q[size] <= at + EPS);
      const after = parts.filter(q => q[pos] >= at + kerf - EPS);
      if (before.length + after.length !== parts.length) continue;
      out.push({ axis, at, before, after });
    }
  }
  return out;
}

function exact(region, p) {
  return Math.abs(p.x - region.x) < EPS && Math.abs(p.y - region.y) < EPS && Math.abs(p.w - region.w) < EPS && Math.abs(p.h - region.h) < EPS;
}

/* Full-width rips first (they keep pieces long and manageable), then the cut
   that separates the most boards from the rest. */
function bestCut(region, parts, kerf) {
  const list = [...cutsAlong(region, parts, "y", kerf), ...cutsAlong(region, parts, "x", kerf)];
  const balance = c => Math.min(c.before.length, c.after.length);
  list.sort((a, b) => balance(b) - balance(a) || (a.axis === region.first ? -1 : 0) - (b.axis === region.first ? -1 : 0) || a.at - b.at);
  return list[0] || null;
}

/* One sheet → {ok, cuts, pieces, blocked}. `sheet` is a nesting result sheet
   ({sheet:{w,l}, place:[{p,x,y,w,h}], stock}), `opt` the nesting options. */
export function sheetCuts(sh, opt) {
  const kerf = opt.kerf, trim = sh.stock ? 0 : opt.trim;
  const full = { x: 0, y: 0, w: sh.sheet.w, h: sh.sheet.l };
  const cuts = [], offcuts = [];
  let region = full, pieces = 1;
  const boards = sh.place.map((q, i) => ({ x: q.x, y: q.y, w: q.w, h: q.h, p: q.p, i }));
  const record = c => { c.n = cuts.length + 1; cuts.push(c); return c; };
  // square the four factory edges before anything is measured from them
  if (trim > 0) {
    for (const [axis, side] of [["y", "start"], ["y", "end"], ["x", "start"], ["x", "end"]]) {
      const size = axis === "x" ? "w" : "h";
      const at = side === "start" ? region[axis] + trim - kerf : region[axis] + region[size] - trim;
      const next = { ...region };
      if (side === "start") { next[axis] += trim; next[size] -= trim; } else next[size] -= trim;
      record({ kind: "trim", axis, at, fence: next[size], length: axis === "x" ? region.h : region.w, piece: "S", from: region, kerf, makes: ["S"] });
      region = next;
    }
  }
  let blocked = null;
  const walk = (rect, parts, id) => {
    if (blocked) return;
    if (!parts.length) { offcuts.push({ id, ...rect }); return; }
    if (parts.length === 1 && exact(rect, parts[0])) { parts[0].piece = id; return; }
    const cut = bestCut(rect, parts, kerf);
    if (!cut) { blocked = { piece: id, rect, parts: parts.map(b => b.p) }; return; }
    const pos = cut.axis, size = pos === "x" ? "w" : "h";
    const a = { ...rect, [size]: Math.max(0, cut.at - rect[pos]), first: pos === "x" ? "y" : "x" };
    const bStart = cut.at + kerf;
    const b = { ...rect, [pos]: bStart, [size]: Math.max(0, rect[pos] + rect[size] - bStart), first: a.first };
    const ida = "P" + ++pieces, idb = "P" + ++pieces;
    /* The fence holds the side that keeps boards; measure from the edge that
       side already has. */
    const keepBefore = cut.before.length > 0;
    record({ kind: "cut", axis: pos, at: cut.at, fence: keepBefore ? a[size] : b[size], against: keepBefore ? "start" : "end",
      length: pos === "x" ? rect.h : rect.w, piece: id, from: rect, kerf,
      makes: [a[size] > EPS ? ida : null, b[size] > EPS ? idb : null].filter(Boolean) });
    if (a[size] > EPS) walk(a, cut.before, ida);
    if (b[size] > EPS) walk(b, cut.after, idb);
  };
  if (boards.every(b => inside(b, region))) walk(region, boards, "S");
  else blocked = { piece: "S", rect: region, parts: boards.filter(b => !inside(b, region)).map(b => b.p) };
  const pieceOf = boards.map(b => ({ p: b.p, piece: b.piece || null, x: b.x, y: b.y, w: b.w, h: b.h }));
  return { ok: !blocked, blocked, cuts: blocked ? [] : cuts, offcuts, boards: pieceOf };
}

/* Every sheet of a nest() result. */
export function cutSequence(nestResult) {
  const sheets = [];
  for (const g of nestResult.groups) for (const sh of g.sheets) {
    sheets.push({ sheetId: g.sheetId, sheet: g.sheet, index: sh.i, stock: !!sh.stock, size: { w: sh.sheet.w, l: sh.sheet.l }, ...sheetCuts(sh, nestResult.opt) });
  }
  return { ok: sheets.every(s => s.ok), sheets };
}

/* Replays a sheet's cuts on the raw board; used to prove a sequence is
   physically possible (each cut crosses the whole piece it names and every
   board ends up as a piece of exactly its size). */
export function replayCuts(result, size, kerf) {
  const live = new Map([["S", { x: 0, y: 0, w: size.w, h: size.l }]]), problems = [];
  for (const c of result.cuts) {
    const r = live.get(c.piece);
    if (!r) { problems.push("cut " + c.n + ": no piece " + c.piece); continue; }
    const pos = c.axis, dim = pos === "x" ? "w" : "h";
    if (Math.abs(c.length - (pos === "x" ? r.h : r.w)) > 1e-4) problems.push("cut " + c.n + ": not edge to edge");
    const before = Math.max(0, c.at - r[pos]), bStart = c.at + kerf, after = Math.max(0, r[pos] + r[dim] - bStart);
    live.delete(c.piece);
    if (c.kind === "trim") { live.set("S", before > after ? { ...r, [dim]: before } : { ...r, [pos]: bStart, [dim]: after }); continue; }
    const parts = [before > 1e-6 ? { ...r, [dim]: before } : null, after > 1e-6 ? { ...r, [pos]: bStart, [dim]: after } : null].filter(Boolean);
    parts.forEach((p, i) => live.set(c.makes[i], p));
  }
  for (const b of result.boards) {
    const r = live.get(b.piece);
    if (!r || ["x", "y", "w", "h"].some(k => Math.abs(r[k] - b[k]) > 1e-4)) problems.push("board " + b.p?.id + " is not freed");
  }
  return problems;
}
