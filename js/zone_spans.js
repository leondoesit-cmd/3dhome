/* Finish zones (js/wall_finish_zones.js) when their wall is loaded, split,
   joined, copied or mirrored. Pure data, so the wall tools can use it without
   the geometry behind the zones. */
const KINDS = ["band", "full", "rect"];
const TEXTURE = /^[^\s"'()\\<>]+$/;

// uniqueZones adds apostrophes when two pieces bring the same generated ID.
export const isDockPaper = z => !!z.tex && /^paint:paper(:relief)?'*$/.test(z.id);
export const isJoinTexture = z => !!z.tex && /^texture:-?1'*$/.test(z.id);

/* What a whole wall wears; a wall cut in two or copied takes all of it along. */
export const WALL_LOOK_FIELDS = Object.freeze(["tex", "texScale", "texBump", "texSide", "sheen", "faceSheen", "faceSheenSide"]);

/* What a file or another person's plan may put on a wall; anything else in the
   list is dropped. undefined when nothing is left. */
export function savedZones(list) {
  const num = v => typeof v === "number" && Number.isFinite(v) ? v : undefined, seen = new Set();
  const out = (Array.isArray(list) ? list : []).filter(z => z && KINDS.includes(z.kind) && z.id != null && !seen.has(z.id) && seen.add(z.id)).map(z => {
    const zone = { id: z.id, side: z.side === -1 ? -1 : 1, kind: z.kind };
    for (const key of ["y0", "y1", "s0", "s1"]) if (num(z[key]) !== undefined) zone[key] = z[key];
    zone.tex = typeof z.tex === "string" && TEXTURE.test(z.tex) ? z.tex : null;
    zone.color = Number.isInteger(z.color) && z.color >= 0 && z.color <= 0xffffff ? z.color : null;
    zone.scale = num(z.scale) > 0 ? z.scale : null;
    return zone;
  });
  return out.length ? out : undefined;
}

/* The zones of the piece [lo, hi] of a wall that is being split: bands and
   full faces go with both halves, a rectangle to the half (or halves) it is on. */
export function zonesOfSpan(zones, lo, hi) {
  return (zones || []).flatMap(z => {
    if (z.kind !== "rect") return [{ ...z }];
    const s0 = Math.max(z.s0, lo), s1 = Math.min(z.s1, hi);
    return s1 - s0 < 1 ? [] : [{ ...z, s0: s0 - lo, s1: s1 - lo }];
  });
}

/* Zones of a wall seen from another wall on the same line, whose stations run
   from `from` (this wall's a end) to `to` (its b end). A wall that runs the
   other way has its faces the other way round too. */
export function zonesOnto(zones, length, from, to) {
  const at = s => from + (to - from) * s / (length || 1), turned = to < from;
  return (zones || []).map(z => {
    const out = { ...z, side: turned ? -z.side : z.side };
    if (z.kind === "rect") [out.s0, out.s1] = [at(z.s0), at(z.s1)].sort((p, q) => p - q);
    return out;
  });
}

const sameFinish = (p,q) => (p.tex ?? null) === (q.tex ?? null) &&
  (p.color ?? null) === (q.color ?? null) && (p.scale ?? null) === (q.scale ?? null);
// Joining like spans must not turn a drawn zone into a replaceable base texture.
const look = z => JSON.stringify([z.side, z.kind, z.y0, z.y1, z.tex, z.color, z.scale, isJoinTexture(z), isDockPaper(z)]);
/* Two walls become one. Each part: {zones, length, from, to} as in zonesOnto.
   A band both had carries on as one band; one that only a part had stays on
   that part, as a rectangle. */
export function joinedZones(first, second) {
  const [a, b] = [first, second].map(p => ({ list: zonesOnto(p.zones, p.length, p.from, p.to), lo: Math.min(p.from, p.to), hi: Math.max(p.from, p.to) }));
  const both = new Set(a.list.filter(z => z.kind !== "rect" && b.list.some(o => look(o) === look(z))).map(look));
  const own = part => part.list.map(z => z.kind === "rect" || both.has(look(z)) ? z
    : { ...z, kind: "rect", s0: part.lo, s1: part.hi, y0: z.kind === "full" ? 0 : z.y0 ?? 0, y1: z.kind === "full" ? 1e4 : z.y1 ?? 100 });
  const out = [];
  for (const z of [...own(a), ...own(b).filter(z => !both.has(look(z)))]) {
    // the two pieces a split left of one rectangle are one again
    const rest = z.kind === "rect" && out.find(o => o.kind === "rect" && look(o) === look(z) && (Math.abs(o.s1 - z.s0) < 0.5 || Math.abs(z.s1 - o.s0) < 0.5));
    if (rest) { rest.s0 = Math.min(rest.s0, z.s0); rest.s1 = Math.max(rest.s1, z.s1); continue; }
    out.push(z);
  }
  return uniqueZones(out);
}

function uniqueZones(zones) {
  const ids = new Set();
  return zones.map(z => {
    let id = z.id;
    while (ids.has(id)) id = id + "'";
    ids.add(id);
    return { ...z, id };
  });
}

function zoneBounds(z) {
  return {
    lo: z.kind === "rect" ? z.s0 ?? -Infinity : -Infinity,
    hi: z.kind === "rect" ? z.s1 ?? Infinity : Infinity,
    bottom: z.kind === "full" ? 0 : z.y0 ?? 0,
    top: z.kind === "full" ? Infinity : z.y1 ?? 100,
  };
}

// Coincident walls share stations. An overlap of different finishes has
// no defined stacking order, so it cannot be fused without hiding one.
export function coincidentZones(first, second, length, reverse, { dock = false } = {}) {
  const a = first || [], b = zonesOnto(second, length, reverse ? length : 0, reverse ? 0 : length);
  const same = (p,q) => look(p) === look(q) && p.s0 === q.s0 && p.s1 === q.s1;
  if (!dock && a.length === b.length && a.every((z,i) => same(z,b[i]))) return a;
  for (const p of a) for (const q of b) {
    if (p.side !== q.side) continue;
    if (dock ? isDockPaper(p) || isDockPaper(q) || sameFinish(p,q) : same(p,q)) continue;
    const x = zoneBounds(p), y = zoneBounds(q);
    if (x.lo < y.hi && y.lo < x.hi && x.bottom < y.top && y.bottom < x.top) return null;
  }
  // Paper is an undercoat. Keep even identical drawn zones independently editable.
  if (dock) return uniqueZones([...a,...b].sort((p,q)=>isDockPaper(q)-isDockPaper(p)));
  return uniqueZones([...a, ...b.filter(z => !a.some(p => same(p,z)))]);
}
