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
  const outlined = outlinedWhiteBands(paths, extent, minT, maxT);
  const keep = new Set();
  for (const [key, e] of tones) if (e.band >= 0.6 * e.total && e.band >= 0.005 * extent * extent) keep.add(key);
  return (p) => outlined.has(p) || (!!p.fill && p.fill !== "pattern" && keep.has(toneKey(p.fill)) && band(p, bandThickness(p)));
}

// A white knockout can be a wall on a drawing with an image underneath.
// Require a matching stroked contour and a repeated family of long, narrow,
// turning bands. Plain rectangles, curved furniture and paper stay empty.
function outlinedWhiteBands(paths, extent, minT, maxT) {
  const bands = new Set();
  if (!(extent > 0)) return bands;
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i];
    if (!Array.isArray(p.fill) || Math.min(...p.fill) < 245 || p.subpaths.length !== 1) continue;
    const { points, curved } = p.subpaths[0];
    if (curved || points.length < 8) continue;
    const outline = p.stroke ? p : paths[i + 1];
    if (!outline?.stroke || outline.dashed || outline.subpaths.length !== 1) continue;
    const edge = outline.subpaths[0].points;
    if (edge.length < points.length || edge.length > points.length + 1 ||
        !points.every((a, j) => Math.hypot(a.x - edge[j].x, a.y - edge[j].y) < 0.01)) continue;
    const t = bandThickness(p), length = ringLength(points) / 2;
    if (t >= minT && t <= maxT && length > Math.max(9 * t, 0.08 * extent)) bands.add(p);
  }
  if (bands.size < 3) bands.clear();
  return bands;
}

// Outlined pens make a pair of furniture strokes look like filled faces.
// Sample across the surviving span, after intervening lines have split it.
// The original overlap midpoint can lie in a window between two solid piers.
export function spanHasInk(face, opposite, start, end, inFill) {
  const mid = (face.c + opposite.c) / 2, tMid = (start + end) / 2;
  const ink = (t, h) => inFill({ x: face.u.x * t + face.n.x * h, y: face.u.y * t + face.n.y * h });
  const across = t => ink(t, (mid + face.c) / 2) && ink(t, (mid + opposite.c) / 2);
  return across(tMid) && (across((start + tMid) / 2) || across((end + tMid) / 2));
}

// A wall beside a tinted floor (a balcony, a shared hall) has fill on both
// sides of its face, like a seam inside the poché. There the tone changes and
// one side runs on, `reach` or more, past the breadth of any wall.
export function floorEdge(line, tone, reach) {
  let edges = 0;
  for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    const t = line.t0 + (line.t1 - line.t0) * f;
    const at = (h) => tone({ x: line.u.x * t + line.n.x * (line.c + h), y: line.u.y * t + line.n.y * (line.c + h) });
    const p = at(0.6), q = at(-0.6);
    if (p == null || q == null || Math.abs(p - q) < 8) continue;
    const runs = (side, own) => [0.25, 0.5, 0.75, 1].every((s) => {
      const v = at(side * s * reach);
      return v != null && Math.abs(v - own) < 8;
    });
    if (runs(1, p) !== runs(-1, q)) edges++;
  }
  return edges >= 3;
}

// The strip between two lines on a floor: one tone runs on across the lines,
// everywhere along them, for longer than a wall is thick.
export function onFloor(line, mid, start, end, tone, reach) {
  return [0.2, 0.5, 0.8].every((f) => {
    const t = start + (end - start) * f;
    const at = (h) => tone({ x: line.u.x * t + line.n.x * (mid + h), y: line.u.y * t + line.n.y * (mid + h) });
    const own = at(0);
    if (own == null) return false;
    let run = 0;
    for (const side of [-1, 1]) for (let i = 1; i <= 12; i++) {
      const v = at((side * i * reach) / 12);
      if (v == null || Math.abs(v - own) >= 8) break;
      run++;
    }
    return run >= 12;
  });
}
