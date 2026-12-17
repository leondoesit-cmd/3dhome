/* Walls in section for the regional working drawing: each layer band of a
   wall (js/wall_types.js wallLayerBands) filled to its material the way the
   standard draws it, the cut outline heavy round the whole wall (heavier for
   an exterior wall), the layer joints fine.

   Patterns (ISO 128-50 general hatching at 45°; the national habits on top,
   unverified against the standards' own text):
     concrete   solid poché (IL, US, UK, ISO); DE cross-hatched (DIN 1356-1
                "Stahlbeton" is drawn hatched in two directions in practice)
     masonry    45° single hatch (block, brick, generic core)
     partition  a light grey fill: an interior non-structural wall (IL
                practice: thin partitions are toned, not hatched)
     insulation the soft zigzag of a batt, along the wall
     finish     plaster, render, boards, glass: left white, outlined fine
   Model centimetres in, sizes on paper via `mm()` as in the rest of the sheet. */
import { PEN_INK, PENS } from "./pens.js";
import { layerMaterialKind } from "../wall_junctions.js";

const hr2 = (n) => Math.round(n * 100) / 100;

/* What a layer band is, for drawing: one of the HATCH_KINDS keys. The
   material class is the one the wall junction rule ranks walls by
   (layerMaterialKind, js/wall_junctions.js); masonry is split here into an
   interior non-structural partition and masonry proper. */
export function bandKind(band, wall) {
  const kind = layerMaterialKind(band && band.material, band && band.role);
  if (kind !== "masonry") return kind;
  const partition = wall && !wall.exterior && !(band && band.structural);
  return partition ? "partition" : "masonry";
}

export const HATCH_KINDS = ["concrete", "masonry", "partition", "insulation", "membrane", "finish"];
export const DEMOLITION_DASH_MM = [2, 1];

export function wallOutlineRing(wall) {
  const ring = wall.outline?.length > 2 ? wall.outline : wall.bands?.length === 1 ? wall.bands[0].poly : null;
  return ring?.length > 2 ? ring : null;
}

/* The dashed ring of a wall to demolish must sit on its MATERIAL, not on the
   centred `outline`: a wall drawn from one face (datum side-a/side-b) has its
   layers offset from the centreline. A straight wall's layer strips are convex
   and side by side, so their hull is the wall's footprint, ends included; a
   one-strip wall (a curved one among them) uses that strip as it is. */
function hull(points) {
  const p = points.slice().sort((a, b) => a.x - b.x || a.z - b.z);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (const q of p.slice().reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}
export function demolitionRing(wall) {
  const polys = (wall.bands || []).map((b) => b.poly).filter((poly) => poly?.length > 2);
  if (polys.length === 1) return polys[0];
  if (polys.length > 1) { const ring = hull(polys.flat()); if (ring.length > 2) return ring; }
  return wallOutlineRing(wall);
}

/* The fill a kind gets in a standard: "solid" | "diag" | "cross" | "grey" |
   "batt" | "none". */
export function hatchFor(kind, std) {
  const id = std && std.id;
  switch (kind) {
    case "concrete": return id === "de" ? "cross" : "solid";
    case "masonry": return "diag";
    case "partition": return id === "us" ? "none" : "grey";
    case "insulation": return "batt";
    case "membrane": return "solid";
    default: return "none";
  }
}

/* <pattern> definitions for the fills in `fills`, sized in paper mm. The batt
   pattern is made per wall angle (`angles`) so the zigzag runs along it. */
export function hatchDefsSVG(fills, mm, angles) {
  const out = [], sw = mm(PENS.fine), gap = mm(1.4);
  if (fills.has("diag")) out.push(`<pattern id="h-diag" patternUnits="userSpaceOnUse" width="${gap}" height="${gap}" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="${gap}" stroke="${PEN_INK}" stroke-width="${sw}"/></pattern>`);
  if (fills.has("cross")) out.push(`<pattern id="h-cross" patternUnits="userSpaceOnUse" width="${gap}" height="${gap}" patternTransform="rotate(45)"><path d="M0 0V${gap}M0 0H${gap}" stroke="${PEN_INK}" stroke-width="${sw}" fill="none"/></pattern>`);
  // angle 0 too: the legend swatch uses it
  if (fills.has("batt")) [...new Set([0, ...(angles || [])])].forEach((a) => {
    const w = mm(2), h = mm(4);
    out.push(`<pattern id="h-batt-${a}" patternUnits="userSpaceOnUse" width="${w}" height="${h}" patternTransform="rotate(${a})"><path d="M0 0L${w / 2} ${h}L${w} 0" stroke="${PEN_INK}" stroke-width="${sw}" fill="none"/></pattern>`);
  });
  return out.join("");
}

function fillAttr(fill, angle) {
  if (fill === "solid") return `fill="${PEN_INK}"`;
  if (fill === "grey") return `fill="#c8c8c8"`;
  if (fill === "diag") return `fill="url(#h-diag)"`;
  if (fill === "cross") return `fill="url(#h-cross)"`;
  if (fill === "batt") return `fill="url(#h-batt-${angle})"`;
  return `fill="#fff"`;
}

// direction of a band polygon's long side, whole degrees mod 180
function bandAngle(poly) {
  let best = 0, ang = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], l = Math.hypot(b.x - a.x, b.z - a.z);
    if (l > best) { best = l; ang = Math.atan2(b.z - a.z, b.x - a.x) * 180 / Math.PI; }
  }
  return ((Math.round(ang / 5) * 5) % 180 + 180) % 180;
}

// polylines [{pts, closed}] or segments [[p, q]] as one SVG path
function linesPath(lines, pts) {
  return lines.map((l) => {
    const p = Array.isArray(l) ? l : l.pts;
    return "M" + p.map((q) => pts([q])).join("L") + (l.closed ? "Z" : "");
  }).join("");
}

/* walls: [{outline, exterior, bands:[{poly, material, role, structural}],
   ink?, layerLines?}]. With `ink` (js/wall_ink.js polylines) the cut line is
   those pieces only, so walls of one material read as one area, and
   `layerLines` are the joints between layers; without them each closed
   outline and band is drawn.
   Returns {defs, svg, kinds} — the legend kinds drawn. The caller wraps
   `svg` in the openings mask. */
export function wallsSVG(walls, std, ctx) {
  const { mm, pts } = ctx;
  const fills = new Set(), angles = new Set(), kinds = new Set();
  const body = [], joints = [], outlines = [];
  (walls || []).forEach((w) => {
    const pen = `stroke-width="${mm(w.exterior ? PENS.cutOuter : PENS.cutInner)}"`;
    if (w.demolish) {
      const ring = demolitionRing(w);
      if (ring) {
        outlines.push(`<polygon points="${pts(ring)}" ${pen} fill="none" stroke-dasharray="${DEMOLITION_DASH_MM.map(mm).join(" ")}"/>`);
        kinds.add("wall_demolition");
      }
      return;
    }
    (w.bands || []).forEach((b) => {
      if (!b.poly || b.poly.length < 3) return;
      const kind = bandKind(b, w), fill = hatchFor(kind, std), angle = fill === "batt" ? bandAngle(b.poly) : 0;
      kinds.add(kind); fills.add(fill); if (fill === "batt") angles.add(angle);
      // two flat fills meeting on a joint that is not inked (a wrap corner's
      // diagonal, a split wall) would show an antialiased hairline: close it
      // with a fine stroke in the fill's own colour
      const seam = fill === "solid" ? ` stroke="${PEN_INK}"` : fill === "grey" ? ` stroke="#c8c8c8"` : "";
      body.push(`<polygon points="${pts(b.poly)}" ${fillAttr(fill, angle)}${seam && seam + ` stroke-width="${mm(PENS.fine)}"`}/>`);
      if (w.bands.length > 1 && !w.layerLines) joints.push(`<polygon points="${pts(b.poly)}"/>`);
    });
    if (w.layerLines && w.layerLines.length) joints.push(`<path d="${linesPath(w.layerLines, pts)}"/>`);
    if (w.ink) {
      if (w.ink.length) outlines.push(`<path d="${linesPath(w.ink, pts)}" ${pen}/>`);
      return;
    }
    const ring = wallOutlineRing(w);
    if (ring) outlines.push(`<polygon points="${pts(ring)}" ${pen}/>`);
  });
  const svg = `<g class="wall-fill" stroke="none">${body.join("")}</g>` +
    (joints.length ? `<g class="wall-joints" fill="none" stroke="${PEN_INK}" stroke-width="${mm(PENS.fine)}">${joints.join("")}</g>` : "") +
    `<g class="wall-cut" fill="none" stroke="${PEN_INK}" stroke-linejoin="miter" stroke-linecap="square">${outlines.join("")}</g>`;
  return { defs: hatchDefsSVG(fills, mm, angles), svg, kinds };
}

/* One legend swatch: a small rectangle in the kind's fill. */
export function hatchSwatchSVG(kind, std, x, y, w, h, mm) {
  const fill = hatchFor(kind, std);
  return `<rect x="${hr2(x)}" y="${hr2(y)}" width="${hr2(w)}" height="${hr2(h)}" ${fillAttr(fill, 0)} stroke="${PEN_INK}" stroke-width="${mm(PENS.medium)}"/>`;
}
