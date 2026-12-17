// Light wall fills. Many sales sheets fill walls in a pale grey or beige
// (luminance 200–245) with a dark outline, the same tones they use for rugs,
// floors and furniture. What sets the walls apart is shape: a wall fill is a
// band, about as thick as a wall, while a rug or a room tint is a blob. So a
// pale tone counts as a wall tone when most of its area is drawn in bands,
// and then only its band-shaped fills count as walls (vector_plan.js
// fillIndex treats them like poché).

const lum = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const toneKey = (c) => c.map((v) => Math.round(v / 4)).join(",");

function ringArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  return a / 2;
}

function ringLength(pts) {
  let L = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) L += Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
  return L;
}

/**
 * Mean thickness of a filled path, 2·area / perimeter (sheet units): a band
 * w wide comes out ≈ w, a w × h blob ≈ the smaller side or more. Rings that
 * sit inside an outer ring (room holes in a wall ring) are taken as holes.
 */
export function bandThickness(path) {
  const rings = (path.subpaths || []).map((sp) => sp.points).filter((p) => p.length >= 3);
  if (!rings.length) return Infinity;
  const areas = rings.map((r) => Math.abs(ringArea(r))).sort((p, q) => q - p);
  const signed = Math.abs(rings.reduce((s, r) => s + ringArea(r), 0));
  const holed = areas[0] - areas.slice(1).reduce((s, a) => s + a, 0);
  const area = path.evenOdd && holed > 0 ? holed : Math.min(signed || Infinity, areas.reduce((s, a) => s + a, 0));
  const perimeter = rings.reduce((s, r) => s + ringLength(r), 0);
  return perimeter > 0 ? (2 * area) / perimeter : Infinity;
}

/**
 * A predicate path → true for pale fills that are walls on this sheet.
 * extent: the sheet's larger side (sheet units). A band is at most
 * `maxShare` of it thick (and at least 0.25% of it); a tone counts when bands carry ≥60% of its area
 * and amount to some real wall mass (0.5% of extent²: a flat's walls, not
 * one counter block).
 */
export function lightWallFills(paths, extent, maxShare = 0.022) {
  // bands between a hairline and a thick wall; triangles are the mesh of a
  // shaded area, not a wall outline
  const maxT = maxShare * extent, minT = 0.0025 * extent, tones = new Map();
  const band = (p, t) => t >= minT && t <= maxT && p.subpaths.some((sp) => sp.points.length >= 4);
  for (const p of paths) {
    if (!p.fill || p.fill === "pattern") continue;
    const L = lum(p.fill);
    // walls are near-neutral greys and beiges; blue or green fills are
    // fixtures, water, planting
    if (L < 200 || L >= 245 || Math.max(...p.fill) - Math.min(...p.fill) > 28) continue;
    const t = bandThickness(p);
    if (!isFinite(t)) continue;
    const area = (t * (p.subpaths || []).reduce((s, sp) => s + (sp.points.length >= 3 ? ringLength(sp.points) : 0), 0)) / 2;
    const key = toneKey(p.fill), e = tones.get(key) || { total: 0, band: 0 };
    e.total += area;
    if (band(p, t)) e.band += area;
    tones.set(key, e);
  }
  const keep = new Set();
  for (const [key, e] of tones) if (e.band >= 0.6 * e.total && e.band >= 0.005 * extent * extent) keep.add(key);
  return (p) => !!p.fill && p.fill !== "pattern" && keep.has(toneKey(p.fill)) && band(p, bandThickness(p));
}
