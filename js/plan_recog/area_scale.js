// The drawing scale from the apartment area printed on the sheet: the
// recognized walls' footprint (sheet units², closed over door and window
// gaps) against the stated m² gives cm per unit = sqrt(stated / footprint).
// Sales sheets often carry no usable dimension line but nearly always print
// "שטח דירה N מ"ר"; the vector recognizer uses this to check its readings and,
// when none fits, to find the scale by a short fixed-point iteration.
//
// Pure geometry on sheet units; walls are { a:{x,y}, b:{x,y}, thickness (cm) }.
import { fillFootprint } from "./fill_walls.js";

const CELL_CM = 5;

/**
 * The walls as a filled mask in the fill reader's shape ({ mask, w, h, cell
 * (cm), x0, y0 (sheet units), cmPerUnit }), so fillFootprint can close it.
 * Null when there are no walls or the grid would be absurdly large.
 */
export function wallMask(walls, k, cellCm = CELL_CM) {
  if (!walls.length || !(k > 0)) return null;
  const pad = 2;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const w of walls) {
    for (const p of [w.a, w.b]) {
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
  }
  const u = cellCm / k; // sheet units per cell
  x0 -= pad * u + 60 / k; y0 -= pad * u + 60 / k; x1 += pad * u + 60 / k; y1 += pad * u + 60 / k;
  const w = Math.ceil((x1 - x0) / u), h = Math.ceil((y1 - y0) / u);
  if (w * h > 4e6) return null;
  const mask = new Uint8Array(w * h);
  for (const wall of walls) {
    const dx = wall.b.x - wall.a.x, dy = wall.b.y - wall.a.y, L = Math.hypot(dx, dy);
    if (!(L > 0)) continue;
    const half = Math.max(wall.thickness / k, u) / 2;
    const ux = dx / L, uy = dy / L;
    // cells whose centre lies within the wall's band
    const bx0 = Math.max(0, Math.floor((Math.min(wall.a.x, wall.b.x) - half - x0) / u)), bx1 = Math.min(w - 1, Math.ceil((Math.max(wall.a.x, wall.b.x) + half - x0) / u));
    const by0 = Math.max(0, Math.floor((Math.min(wall.a.y, wall.b.y) - half - y0) / u)), by1 = Math.min(h - 1, Math.ceil((Math.max(wall.a.y, wall.b.y) + half - y0) / u));
    for (let cy = by0; cy <= by1; cy++) {
      for (let cx = bx0; cx <= bx1; cx++) {
        const px = x0 + (cx + 0.5) * u - wall.a.x, py = y0 + (cy + 0.5) * u - wall.a.y;
        const t = px * ux + py * uy, off = Math.abs(px * -uy + py * ux);
        if (t >= -half && t <= L + half && off <= half) mask[cy * w + cx] = 1;
      }
    }
  }
  return { mask, w, h, cell: cellCm, x0, y0, cmPerUnit: k };
}

/** Footprint of the walls at scale k, m² (0 when nothing closes). */
export function wallFootprint(walls, k) {
  const m = wallMask(walls, k);
  return m ? fillFootprint(m).footprint : 0;
}

/**
 * How well a recognition at scale k matches the stated apartment area:
 * { footprint (m²), ratio, fit (1 inside 0.85–1.2, else 0), suggest } where
 * suggest is the scale that would make the footprint equal the stated area
 * (the footprint in sheet units is scale-free once the walls are found).
 */
export function areaCheck(walls, k, statedM2) {
  if (!(statedM2 > 0)) return null;
  const footprint = wallFootprint(walls, k);
  if (!(footprint > 0)) return { footprint: 0, ratio: 0, fit: 0, suggest: null };
  const ratio = footprint / statedM2;
  return { footprint, ratio: +ratio.toFixed(3), fit: ratio >= 0.85 && ratio <= 1.2 ? 1 : 0, suggest: k * Math.sqrt(1 / ratio) };
}

/**
 * Bounding box { x0, y0, x1, y1 } of the largest cluster of line work — the
 * plan itself, not the title block, legend or key plan beside it. Lines are
 * stamped on a 64-cell grid over their bounds (the sheet frame, long lines
 * hugging the bounds, left out), occupied cells joined 8-way.
 */
export function mainDrawingBox(lines) {
  if (!lines.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of lines) for (const p of [l.a, l.b]) {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  const ext = Math.max(x1 - x0, y1 - y0) || 1, N = 64, cell = ext / N;
  const edge = (v, lo, hi) => v - lo < 0.03 * ext || hi - v < 0.03 * ext;
  const grid = new Uint8Array(N * N);
  for (const l of lines) {
    const L = Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y);
    const hugs = (edge(l.a.x, x0, x1) && edge(l.b.x, x0, x1)) || (edge(l.a.y, y0, y1) && edge(l.b.y, y0, y1));
    if (L > 0.3 * ext && hugs) continue;
    const steps = Math.max(1, Math.ceil(L / (cell / 2)));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const cx = Math.min(N - 1, Math.floor((l.a.x + (l.b.x - l.a.x) * t - x0) / cell));
      const cy = Math.min(N - 1, Math.floor((l.a.y + (l.b.y - l.a.y) * t - y0) / cell));
      grid[cy * N + cx] = 1;
    }
  }
  const seen = new Uint8Array(N * N);
  let best = null;
  for (let s = 0; s < N * N; s++) {
    if (!grid[s] || seen[s]) continue;
    const stack = [s], box = { n: 0, cx0: N, cy0: N, cx1: -1, cy1: -1 };
    seen[s] = 1;
    while (stack.length) {
      const i = stack.pop(), x = i % N, y = (i / N) | 0;
      box.n++;
      box.cx0 = Math.min(box.cx0, x); box.cy0 = Math.min(box.cy0, y); box.cx1 = Math.max(box.cx1, x); box.cy1 = Math.max(box.cy1, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, j = ny * N + nx;
        if (nx >= 0 && ny >= 0 && nx < N && ny < N && grid[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    if (!best || box.n > best.n) best = box;
  }
  if (!best) return null;
  return { x0: x0 + best.cx0 * cell, y0: y0 + best.cy0 * cell, x1: x0 + (best.cx1 + 1) * cell, y1: y0 + (best.cy1 + 1) * cell };
}

/**
 * The scale at which a stated apartment area fills `share` of the drawing
 * box (flats fill 60–85% of their bounding box; balconies and notches the
 * rest): a starting reading for sheets whose other cues all mislead.
 */
export function seedScale(box, statedM2, share = 0.7) {
  const area = box ? (box.x1 - box.x0) * (box.y1 - box.y0) : 0;
  return area > 0 && statedM2 > 0 ? Math.sqrt((statedM2 * 1e4) / (share * area)) : null;
}

/** Share of `box` (sheet units) a footprint of `m2` at scale k fills. */
export function footprintShare(m2, k, box) {
  const area = box ? (box.x1 - box.x0) * (box.y1 - box.y0) : 0;
  return area > 0 && k > 0 ? (m2 * 1e4) / (k * k) / area : 0;
}
