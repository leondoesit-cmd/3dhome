/* Wall finish zones: a tile, panel, paper or paint laid on part of one wall
   face, over the wall's own finish. Stored on the wall as w.finishZones:
   {id, side: 1|-1, kind: "band"|"full"|"rect", y0, y1, s0, s1, tex, color,
   scale}. Stations s run along the wall line from its `a` end, heights from
   the floor, both in cm; scale is the width of one pattern repeat in cm.

   A later zone lies over an earlier one, and both are cut by the wall's
   openings, so every point of the face shows exactly one finish and the areas
   add up. Plain data here; js/view3d/room_finishes3d.js draws it in 3D and
   js/wall_zones_elevation.js in the elevation. */
import { S, uid } from "./state.js";
import { isDockPaper, isJoinTexture } from "./zone_spans.js";
import { wallBandOutline, wallGeom, wallPointAt, wallTangentAt } from "./geometry.js";
import { halfWallTop, normalizeWallKind, normalizeWallProfile, sampledWallBreaks, wallProfileHeight } from "./wall_curves.js";
import { materialFromRef } from "./material_library.js";
import { frameSpec } from "./view3d/backdrop.js";
import { faceOffset, newBuffer } from "./room_finishes.js";

export const ZONE_KINDS = Object.freeze(["band", "full", "rect"]);
export const MIN_ZONE = 5; // cm: smaller than this is a slip of the hand
const PROUD = 0.25; // cm the finish stands off the face it covers

export const takesZones = w => ["normal", "half"].includes(normalizeWallKind(w));

/* The stations between which a face is really seen: corner to corner. */
export function faceSpan(w, side) {
  const g = wallGeom(w);
  if (g.kind === "arc") return [0, g.L];
  const off = faceOffset(w, side), band = wallBandOutline(w, off, off);
  if (!band) return [0, g.L];
  const at = p => (p.x - g.a.x) * g.ux + (p.z - g.a.z) * g.uz;
  const s0 = at(band.a0), s1 = at(band.b0);
  return s1 > s0 ? [s0, s1] : [0, g.L];
}

export function wallZones(w) {
  return (Array.isArray(w?.finishZones) ? w.finishZones : []).filter(z => z && ZONE_KINDS.includes(z.kind));
}

export const zoneScale = z => Number(z.scale) > 0 ? Number(z.scale) : materialFromRef(z.tex)?.sizeCm || 200;

export function zoneTop(w) {
  if (normalizeWallKind(w) === "half") return Math.min(w.height,halfWallTop(w));
  const profile = normalizeWallProfile({ ...w, length: wallGeom(w).L });
  return Math.max(Number(w.height) || 0, ...profile.map(p => p.height));
}

/* Its rectangle on the face, clipped to the face. */
export function zoneRect(w, z, span = faceSpan(w, z.side)) {
  const top = zoneTop(w), num = (v, d) => v != null && Number.isFinite(Number(v)) ? Number(v) : d;
  const full = z.kind === "full", rect = z.kind === "rect";
  const y0 = full ? 0 : num(z.y0, 0), y1 = full ? top : num(z.y1, 100);
  const s0 = rect ? num(z.s0, span[0]) : span[0], s1 = rect ? num(z.s1, span[1]) : span[1];
  return { s0: Math.max(span[0], Math.min(s0, s1)), s1: Math.min(span[1], Math.max(s0, s1)),
    y0: Math.max(0, Math.min(y0, y1)), y1: Math.min(top, Math.max(y0, y1)) };
}

function openingRects(w, openings) {
  const L = wallGeom(w).L;
  return openings.filter(o => o.wall === w.id).map(o => {
    const s = Math.max(o.width / 2, Math.min(L - o.width / 2, o.s)), half = o.width / 2 + frameSpec(o).jamb;
    const y0 = o.type === "window" ? o.sill || 0 : 0;
    return { s0: s - half, s1: s + half, y0: y0 > 0 ? y0 : -1, y1: y0 + o.height };
  });
}

/* rect minus holes, as few upright rectangles as the cuts allow. */
export function subtractRects(rect, holes) {
  const hits = holes.filter(h => h.s0 < rect.s1 && h.s1 > rect.s0 && h.y0 < rect.y1 && h.y1 > rect.y0);
  const ss = [...new Set([rect.s0, rect.s1, ...hits.flatMap(h => [h.s0, h.s1])])].filter(s => s >= rect.s0 && s <= rect.s1).sort((a, b) => a - b);
  let open = [];
  const out = [];
  for (let i = 0; i + 1 < ss.length; i++) {
    const mid = (ss[i] + ss[i + 1]) / 2, cover = hits.filter(h => h.s0 < mid && h.s1 > mid).sort((a, b) => a.y0 - b.y0), column = [];
    let y = rect.y0;
    cover.forEach(h => { if (h.y0 > y) column.push([y, Math.min(h.y0, rect.y1)]); y = Math.max(y, h.y1); });
    if (y < rect.y1) column.push([y, rect.y1]);
    // a column with the same free heights as the last one just widens it
    const next = column.map(([y0, y1]) => {
      const same = open.find(r => r.y0 === y0 && r.y1 === y1);
      if (same) { same.s1 = ss[i + 1]; return same; }
      const r = { s0: ss[i], s1: ss[i + 1], y0, y1 };
      out.push(r);
      return r;
    });
    open = next;
  }
  return out.filter(r => r.s1 - r.s0 > 0.05 && r.y1 - r.y0 > 0.05);
}

/* Every zone of a wall with the part of the face it really covers. under:
   coats that lie below the wall's own zones (a face's room paint). */
export function resolvedZones(w, openings = S.openings, under = []) {
  if (!takesZones(w)) return [];
  const zones = under.length ? [...under, ...wallZones(w)] : wallZones(w), cuts = openingRects(w, openings), spans = {};
  const rects = zones.map(z => zoneRect(w, z, spans[z.side] ||= faceSpan(w, z.side)));
  return zones.map((zone, i) => ({ zone, rect: rects[i],
    pieces: subtractRects(rects[i], [...cuts, ...rects.filter((_, j) => j > i && zones[j].side === zone.side)]) }));
}

/* Where a curved wall's straight pieces meet; none on a straight wall. */
const chords = (w, g) => g.kind === "arc" ? sampledWallBreaks(w, g, S.openings) : [];

/* facePoint on the wall as it is built: along the chord, not the true arc. */
function builtPoint(w, side, s, out, breaks) {
  const i = breaks.findIndex((b, k) => k && s <= b + 1e-9);
  if (i < 1) return facePoint(w, side, s, out);
  const a = facePoint(w, side, breaks[i - 1], out), b = facePoint(w, side, breaks[i], out), t = (s - breaks[i - 1]) / (breaks[i] - breaks[i - 1]);
  const mix = key => a[key] + (b[key] - a[key]) * t, l = Math.hypot(mix("nx"), mix("nz")) || 1;
  return { x: mix("x"), z: mix("z"), nx: mix("nx") / l, nz: mix("nz") / l };
}

/* Break a piece along s where the wall bends or its top line does. */
function stations(w, piece, g, profile, breaks) {
  const out = [piece.s0, piece.s1], push = s => { if (s > piece.s0 + 0.01 && s < piece.s1 - 0.01) out.push(s); };
  breaks.forEach(push);
  profile.forEach((p, i) => {
    push(p.s);
    const q = profile[i + 1];
    if (q) for (const y of [piece.y0, piece.y1]) if ((p.height - y) * (q.height - y) < 0) push(p.s + (q.s - p.s) * (y - p.height) / (q.height - p.height));
  });
  return out.sort((a, b) => a - b);
}

/* Quads of a resolved zone, on the face: [{s0, s1, y0, a, b}] with the top
   heights a (at s0) and b (at s1). */
export function zoneQuads(w, resolved, maxHeight = Infinity) {
  const g = wallGeom(w), shaped = { ...w, length: g.L }, profile = normalizeWallProfile(shaped), breaks = chords(w, g);
  const top = s => Math.min(maxHeight, profile.length ? wallProfileHeight(shaped, Math.max(0, Math.min(g.L, s)), w.height) : w.height);
  return resolved.pieces.flatMap(piece => {
    const ss = stations(w, piece, g, profile, breaks), out = [];
    for (let i = 0; i + 1 < ss.length; i++) {
      const a = Math.min(piece.y1, top(ss[i])), b = Math.min(piece.y1, top(ss[i + 1]));
      if (a - piece.y0 < 0.02 && b - piece.y0 < 0.02) continue;
      out.push({ s0: ss[i], s1: ss[i + 1], y0: piece.y0, a: Math.max(piece.y0, a), b: Math.max(piece.y0, b) });
    }
    return out;
  });
}

/* The point of a face at a station, `out` cm off it, and its outward normal. */
export function facePoint(w, side, s, out = 0) {
  const g = wallGeom(w), arc = g.kind === "arc";
  const p = arc ? wallPointAt(w, s) : { x: g.a.x + g.ux * s, z: g.a.z + g.uz * s }, t = arc ? wallTangentAt(w, s) : { x: g.ux, z: g.uz };
  const off = faceOffset(w, side) + side * out;
  return { x: p.x - t.z * off, z: p.z + t.x * off, nx: -t.z * side, nz: t.x * side };
}

/* World-space mesh of a zone. uv is in cm from the zone's lower corner on the
   left as you face it, so a pattern starts whole at the edge it was laid from. */
export function zoneBuffer(w, resolved, maxHeight) {
  const buf = newBuffer(), { side } = resolved.zone, r = resolved.rect, breaks = chords(w, wallGeom(w));
  // facing the +1 side, the wall line runs left to right
  const u = s => side > 0 ? s - r.s0 : r.s1 - s;
  zoneQuads(w, resolved, maxHeight).forEach(q => {
    const p = builtPoint(w, side, q.s0, PROUD, breaks), e = builtPoint(w, side, q.s1, PROUD, breaks);
    const c = [[p.x, q.y0, p.z], [e.x, q.y0, e.z], [e.x, q.b, e.z], [p.x, q.a, p.z]];
    const n = [[p.nx, 0, p.nz], [e.nx, 0, e.nz], [e.nx, 0, e.nz], [p.nx, 0, p.nz]];
    const uv = [[u(q.s0), q.y0 - r.y0], [u(q.s1), q.y0 - r.y0], [u(q.s1), q.b - r.y0], [u(q.s0), q.a - r.y0]];
    for (const i of side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) { buf.pos.push(...c[i]); buf.nrm.push(...n[i]); buf.uv.push(...uv[i]); }
  });
  return buf;
}

export function zoneArea(w, resolved, maxHeight) {
  const g = wallGeom(w), arc = g.kind === "arc", breaks = chords(w, g);
  return zoneQuads(w, resolved, maxHeight).reduce((sum, q) => {
    let len = q.s1 - q.s0;
    if (arc) { const p = builtPoint(w, resolved.zone.side, q.s0, 0, breaks), e = builtPoint(w, resolved.zone.side, q.s1, 0, breaks); len = Math.hypot(e.x - p.x, e.z - p.z); }
    return sum + len * ((q.a + q.b) / 2 - q.y0);
  }, 0);
}

/* What a face still shows of the wall's own finish, up to a height: the face
   net of the openings and their frames, less the zones on it. cm². */
export function bareArea(w, side, maxHeight = Infinity, openings = S.openings) {
  const span = faceSpan(w, side), rect = { s0: span[0], s1: span[1], y0: 0, y1: zoneTop(w) };
  const face = zoneArea(w, { zone: { side }, rect, pieces: subtractRects(rect, openingRects(w, openings)) }, maxHeight);
  return Math.max(0, face - resolvedZones(w, openings).reduce((sum, r) => sum + (r.zone.side === side ? zoneArea(w, r, maxHeight) : 0), 0));
}

/* What to buy: [{wallId, zoneId, side, kind, tex, color, scale, width, height,
   area}] — cm and cm², openings and overlaps already taken out. */
export function zoneQuantities(walls = S.walls) {
  return walls.flatMap(w => resolvedZones(w).map(r => ({ wallId: w.id, zoneId: r.zone.id, side: r.zone.side, kind: r.zone.kind,
    tex: r.zone.tex || null, color: r.zone.color ?? null, scale: r.zone.tex ? zoneScale(r.zone) : null,
    width: r.rect.s1 - r.rect.s0, height: r.rect.y1 - r.rect.y0, area: zoneArea(w, r) })));
}

/* ---- edits (the caller records history first) ---- */
// A hand-edited base coat belongs to the user from now on.
export function claimZone(w, zone) {
  if (isDockPaper(zone) || isJoinTexture(zone)) {
    do { zone.id = uid(); } while (wallZones(w).some(z => z !== zone && z.id === zone.id));
  }
  return zone.id;
}

export function addZone(w, zone) {
  const z = { id: uid(), side: 1, kind: "band", ...zone };
  w.finishZones = [...wallZones(w), z];
  return z;
}
export function removeZone(w, id) {
  const left = wallZones(w).filter(z => z.id !== id);
  if (left.length) w.finishZones = left; else delete w.finishZones;
}
/* Move or stretch a zone by one of its handles: "move", or any of the letters
   l r t b (left/right by station, top, bottom). */
export function dragZone(w, z, start, handle, ds, dy) {
  const span = faceSpan(w, z.side), top = zoneTop(w), r = { ...start };
  if (handle === "move") {
    ds = Math.max(span[0] - start.s0, Math.min(span[1] - start.s1, ds));
    dy = Math.max(-start.y0, Math.min(top - start.y1, dy));
    r.s0 += ds; r.s1 += ds; r.y0 += dy; r.y1 += dy;
  } else {
    if (handle.includes("l")) r.s0 = Math.max(span[0], Math.min(start.s1 - MIN_ZONE, start.s0 + ds));
    if (handle.includes("r")) r.s1 = Math.min(span[1], Math.max(start.s0 + MIN_ZONE, start.s1 + ds));
    if (handle.includes("b")) r.y0 = Math.max(0, Math.min(start.y1 - MIN_ZONE, start.y0 + dy));
    if (handle.includes("t")) r.y1 = Math.min(top, Math.max(start.y0 + MIN_ZONE, start.y1 + dy));
  }
  if (z.kind === "full") return;
  const half = v => Math.round(v * 2) / 2; // to the half centimetre
  z.y0 = half(r.y0); z.y1 = half(r.y1);
  if (z.kind === "rect") { z.s0 = half(r.s0); z.s1 = half(r.s1); }
}
