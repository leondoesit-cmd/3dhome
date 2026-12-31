// Ink nobody sees. A sheet is painted in layers: a balcony's floor boards run
// on under the wall's fill. A stretch of a pen stroke with a wall's opaque fill
// painted over it later, on both of its sides, is not on the drawing. An
// outline is covered on one side only, and stays. White masks do not count:
// sheets lay them over walls drawn below, and leave the outline to say so.

const CELL = 32, STEP = 1.5, SIDE = 0.35;

function inside(p, f) {
  if (p.x < f.x0 || p.x > f.x1 || p.y < f.y0 || p.y > f.y1) return false;
  let winding = 0, crossings = 0;
  for (const pts of f.rings) {
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[j], b = pts[i];
      if ((a.y > p.y) === (b.y > p.y)) continue;
      if (a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y) <= p.x) continue;
      crossings++;
      winding += b.y > a.y ? 1 : -1;
    }
  }
  return f.evenOdd ? crossings % 2 === 1 : winding !== 0;
}

/**
 * paths in paint order; those with `covers` set are opaque fills
 * (pdf_primitives.js), and isInk(path) says which are wall-toned. Returns (a, b, order) → the visible pieces of the line
 * a–b painted by paths[order], as [[a, b], …].
 */
export function visibleInk(paths, isInk, boundsOf) {
  const grid = new Map(), wide = [];
  let last = -1;
  paths.forEach((path, order) => {
    if (!path.covers || !isInk(path)) return;
    const rings = path.subpaths.map((sp) => sp.points).filter((pts) => pts.length >= 3);
    if (!rings.length) return;
    const f = { rings, evenOdd: !!path.evenOdd, order, ...boundsOf(rings.flat()) };
    // slivers hide nothing worth cutting a line for
    if (Math.min(f.x1 - f.x0, f.y1 - f.y0) < 2 * SIDE) return;
    last = order;
    const cx0 = Math.floor(f.x0 / CELL), cx1 = Math.floor(f.x1 / CELL), cy0 = Math.floor(f.y0 / CELL), cy1 = Math.floor(f.y1 / CELL);
    if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 256) { wide.push(f); return; }
    for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
      const key = cx + "," + cy;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(f);
    }
  });
  // later fills stand at the end of each list
  const over = (list, p, order) => {
    for (let i = list.length - 1; i >= 0 && list[i].order > order; i--) if (inside(p, list[i])) return true;
    return false;
  };
  const covered = (p, order) => over(wide, p, order) ||
    over(grid.get(Math.floor(p.x / CELL) + "," + Math.floor(p.y / CELL)) || [], p, order);
  return (a, b, order) => {
    const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
    if (order >= last || L < 2 * STEP) return [[a, b]];
    const nx = (-dy / L) * SIDE, ny = (dx / L) * SIDE, n = Math.min(400, Math.ceil(L / STEP));
    const at = (t) => ({ x: a.x + dx * t, y: a.y + dy * t });
    const hidden = [];
    let any = false;
    for (let i = 0; i < n; i++) {
      const p = at((i + 0.5) / n);
      hidden.push(covered({ x: p.x + nx, y: p.y + ny }, order) && covered({ x: p.x - nx, y: p.y - ny }, order));
      any ||= hidden[i];
    }
    if (!any) return [[a, b]];
    const pieces = [];
    for (let i = 0; i < n;) {
      let j = i;
      while (j < n && hidden[j] === hidden[i]) j++;
      if (!hidden[i]) pieces.push([i ? at(i / n) : a, j < n ? at(j / n) : b]);
      i = j;
    }
    return pieces;
  };
}
