// Outlined type can arrive as a single compound fill or one path per
// letter. Remove only the small contours in a run, before either their
// edges or their interiors can become evidence (including for scale).
export function withoutGlyphs(prims, boundsOf) {
  const limit = 0.025 * (Math.max(prims.width || 0, prims.height || 0) || 1000);
  const inks = new Map(), drop = new Set();
  for (const path of prims.paths) {
    if (!Array.isArray(path.fill)) continue;
    let boxes;
    for (const sp of path.subpaths) {
      if (sp.points.length < 3) continue;
      const b = boundsOf(sp.points), h = b.y1 - b.y0, w = b.x1 - b.x0;
      if (!(h > 0 && w > 0 && h <= limit * Math.SQRT2 && w <= limit * Math.SQRT2)) continue;
      if (!boxes) {
        const ink = path.fill.join();
        if (!inks.has(ink)) inks.set(ink, []);
        boxes = inks.get(ink);
      }
      boxes.push({ ...b, sp, h, complex: sp.curved || sp.points.length > 5 });
    }
  }
  for (const boxes of inks.values()) if (boxes.length >= 5) markLettering(boxes, drop, limit, boundsOf);
  if (!drop.size) return prims;
  const paths = [];
  for (const path of prims.paths) {
    if (!path.subpaths.some(sp => drop.has(sp))) paths.push(path);
    else {
      const subpaths = path.subpaths.filter(sp => !drop.has(sp));
      if (subpaths.length) paths.push({ ...path, subpaths });
    }
  }
  return { ...prims, paths };
}

// Work in the printed text's frame. Straight stems and bars give the
// same two axes modulo a quarter turn, regardless of the page rotation.
function markLettering(boxes, drop, limit, boundsOf) {
  const groups = new Map();
  const scan = row => {
    const fits = b => b.h <= limit && b.x1 - b.x0 <= Math.min(limit, 2 * b.h);
    markRows(row.filter(fits), drop);
    const upright = row.map(b => ({
      ...b, x0: b.y0, x1: b.y1, y0: b.x0, y1: b.x1, h: b.x1 - b.x0,
    }));
    markRows(upright.filter(fits), drop);
  };
  scan(boxes);
  for (const b of boxes) {
    if (drop.has(b.sp)) continue;
    const pts = b.sp.points;
    let longest = 0, angle = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const dx = pts[i].x - pts[j].x, dy = pts[i].y - pts[j].y;
      const length = dx * dx + dy * dy;
      if (length <= longest || b.sp.curvedSeg?.[i]) continue;
      longest = length;
      angle = Math.atan2(dy, dx);
    }
    const quarter = Math.PI / 2;
    angle -= Math.round(angle / quarter) * quarter;
    const key = Math.round(angle * 1000);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, { angle, items: [] });
    groups.get(key).items.push(b);
  }
  for (const { angle, items } of groups.values()) {
    if (items.length < 5) continue;
    const c = Math.cos(angle), s = Math.sin(angle);
    scan(items.map(b => {
      const p = boundsOf(b.sp.points.map(({ x, y }) => ({ x: c * x + s * y, y: c * y - s * x })));
      return { ...b, ...p, h: p.y1 - p.y0 };
    }));
  }
}

function markRows(boxes, drop) {
  if (boxes.length < 5) return;
  const runs = [];
  // Use both cap line and baseline so descenders and ascenders can vote.
  for (const edge of ["y1", "y0"]) {
    boxes.sort((a, b) => a[edge] - b[edge]);
    for (let i = 0, j; i < boxes.length; i = j) {
      const first = boxes[i];
      j = i + 1;
      while (j < boxes.length && boxes[j][edge] - first[edge] <= 0.08 * first.h) j++;
      if (j - i < 5) continue;
      const row = boxes.slice(i, j).sort((a, b) => a.x0 - b.x0);
      for (let a = 0, b; a < row.length; a = b) {
        let h = row[a].h, right = row[a].x1;
        b = a + 1;
        while (b < row.length && row[b].x0 - right < 1.6 * Math.max(h, row[b].h)) {
          h = Math.max(h, row[b].h);
          right = Math.max(right, row[b++].x1);
        }
        if (b - a < 5 || right - row[a].x0 < 3 * h) continue;
        // A row of rectangular piers or hatch marks lacks letter shapes.
        let letters = 0, last = -Infinity;
        for (let n = a; n < b; n++) {
          const box = row[n];
          if (box.x0 < last || box.h < h / 2) continue;
          last = box.x1;
          if (box.complex) letters++;
        }
        if (letters < 3 || letters < (b - a) / 4) continue;
        const y = first[edge];
        runs.push({ left: row[a].x0 - h, right: right + h, top: edge === "y1" ? y - h : y, h });
      }
    }
  }
  // The inner loops of letters and detached marks do not sit on the
  // baseline. Keep them with their glyph, even in a compound PDF path.
  // Index the runs in two dimensions at roughly their font height.
  // A long line of separated words shares a baseline but not a cell.
  const grids = new Map();
  for (const run of runs) {
    const { left, right, top, h } = run;
    const step = 2 ** Math.ceil(Math.log2(h));
    if (!grids.has(step)) grids.set(step, new Map());
    const cells = grids.get(step);
    for (let i = Math.floor(left / step); i <= Math.floor(right / step); i++) {
      for (let j = Math.floor(top / step - 0.4 * h / step); j <= Math.floor((top + 1.4 * h) / step); j++) {
        const key = i + "," + j;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(run);
      }
    }
  }
  for (const [step, cells] of grids) {
    for (const box of boxes) {
      if (drop.has(box.sp)) continue;
      const key = Math.floor(box.x0 / step) + "," + Math.floor(box.y0 / step);
      const near = cells.get(key);
      if (near?.some(({ left, right, top, h }) => box.x0 >= left && box.x1 <= right &&
          box.y0 >= top - 0.4 * h && box.y1 <= top + 1.4 * h)) drop.add(box.sp);
    }
  }
}

// A table heading fills a stripe about one font high. Measure the text
// inside it along the stripe, so a crossing dimension won't erase a wall.
export function textBand(line, texts) {
  if (!texts?.length) return false;
  const { u, n, c, thickness, t0, t1 } = line;
  let covered = 0;
  for (const t of texts) {
    if (!(t.width > 0 && t.size >= thickness * 0.45 && t.size <= thickness * 1.5 && /\p{L}/u.test(t.str || ""))) continue;
    const x = Math.cos(t.angle || 0), y = Math.sin(t.angle || 0);
    if (Math.abs(x * n.x + y * n.y) > 0.05) continue;
    const cx = t.x + x * t.width / 2 + y * t.size * 0.35;
    const cy = t.y + y * t.width / 2 - x * t.size * 0.35;
    if (Math.abs(cx * n.x + cy * n.y - c) > thickness / 2) continue;
    const mid = cx * u.x + cy * u.y;
    covered += Math.max(0, Math.min(t1, mid + t.width / 2) - Math.max(t0, mid - t.width / 2));
    if (covered >= Math.max(2 * thickness, 0.3 * (t1 - t0))) return true;
  }
  return false;
}
