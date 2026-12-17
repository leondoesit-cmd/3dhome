// Windows of a recognized vector plan, decided by the wall-gap classifier
// (js/ml/gap_classifier.js) instead of the glazing-line rule alone.
//
// windowCandidates() lists what to classify: every opening the recognizer
// found that is not a door (as the wall band of its gap), plus the window
// detector's boxes (js/ml/window_pipeline.js) that no opening already covers.
// applyWindowVotes() then turns gaps into windows or passages by their
// classifier score and adds the accepted detector windows to the wall they
// lie on, as new openings. Pure geometry, sheet units (y down) as
// recognizeVectorPlan returns them; thickness and width in cm.

/**
 * Box (sheet units) of a recognized opening: along its wall ±width/2; a
 * door reaches its leaf length (= width) out to the side it swings to, a
 * window covers the wall band. k = cm per unit.
 */
export function openingBox(op, walls, k) {
  const w = walls[op.wall];
  if (!w) return null;
  let th = Math.atan2(w.b.y - w.a.y, w.b.x - w.a.x);
  if (th < 0) th += Math.PI;
  if (th >= Math.PI - 0.5 * (Math.PI / 180)) th -= Math.PI;
  const u = { x: Math.cos(th), y: Math.sin(th) }, n = { x: -u.y, y: u.x };
  const half = op.width / k / 2, T = Math.max(w.thickness / k, 6 / k);
  let lo = -T / 2, hi = T / 2;
  if (op.type === "door") {
    const leaf = op.double ? op.width / k / 2 : op.width / k;
    if (op.swing > 0) hi = leaf;
    else if (op.swing < 0) lo = -leaf;
    else { lo = -leaf; hi = leaf; }
  }
  const pts = [];
  for (const a of [-half, half]) for (const b of [lo, hi]) pts.push({ x: op.center.x + u.x * a + n.x * b, y: op.center.y + u.y * a + n.y * b });
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return { cls: op.type === "door" ? "door" : "window", x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

export function boxIou(a, b) {
  const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)), iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const inter = ix * iy, ua = (a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - inter;
  return ua > 0 ? inter / ua : 0;
}

/**
 * [{ x0, y0, x1, y1, opening?: index, detection?: true }] to classify.
 * detections: window boxes in sheet units ({ x0, y0, x1, y1, score }).
 */
export function windowCandidates(plan, detections = []) {
  const k = plan.cmPerUnit, out = [];
  plan.openings.forEach((op, i) => {
    if (op.type === "door") return;
    const b = openingBox({ ...op, type: "window" }, plan.walls, k);
    if (b) out.push({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, opening: i });
  });
  const gaps = out.slice();
  for (const d of detections) {
    if (gaps.some((g) => boxIou(g, d) > 0.3)) continue;
    if (out.some((c) => c.detection && boxIou(c, d) > 0.5)) continue;
    out.push({ x0: d.x0, y0: d.y0, x1: d.x1, y1: d.y1, detection: true });
  }
  return out;
}

/** The wall a box lies along: parallel, centre within the band (+25 cm). */
function wallUnder(box, walls, k) {
  const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
  const horizontal = box.x1 - box.x0 >= box.y1 - box.y0;
  let best = null;
  walls.forEach((w, i) => {
    const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y, L = Math.hypot(dx, dy);
    if (!L || (Math.abs(dx) >= Math.abs(dy)) !== horizontal) return;
    const t = ((cx - w.a.x) * dx + (cy - w.a.y) * dy) / (L * L);
    if (t < 0 || t > 1) return;
    const off = Math.abs((cx - w.a.x) * dy - (cy - w.a.y) * dx) / L;
    if (off > (w.thickness / 2 + 25) / k) return;
    if (!best || off < best.off) best = { i, t, off, L, dx, dy };
  });
  return best;
}

/**
 * The plan with windows decided by the classifier: scores[i] is the window
 * probability of candidates[i]. A gap at or above `threshold` becomes a
 * window, one below it a passage; a detector box at or above it becomes a
 * new window on the wall under it, unless an opening there already overlaps
 * it along the wall. Returns a new plan (walls shared) and counts.
 */
export function applyWindowVotes(plan, candidates, scores, { threshold = 0.5 } = {}) {
  const k = plan.cmPerUnit;
  const openings = plan.openings.map((o) => ({ ...o }));
  let windows = 0, passages = 0, added = 0;
  candidates.forEach((c, i) => {
    if (c.opening == null) return;
    const window = scores[i] >= threshold;
    openings[c.opening].type = window ? "window" : "passage";
    if (window) windows++; else passages++;
  });
  candidates.forEach((c, i) => {
    if (!c.detection || scores[i] < threshold) return;
    const hit = wallUnder(c, plan.walls, k);
    if (!hit) return;
    const w = plan.walls[hit.i];
    const ux = hit.dx / hit.L, uy = hit.dy / hit.L;
    // extent along the wall, from the box corners
    const along = [[c.x0, c.y0], [c.x1, c.y1]].map(([x, y]) => (x - w.a.x) * ux + (y - w.a.y) * uy);
    const s0 = Math.max(0, Math.min(...along)), s1 = Math.min(hit.L, Math.max(...along));
    const widthCm = (s1 - s0) * k;
    if (widthCm < 40) return;
    const overlaps = openings.some((o) => {
      if (o.wall !== hit.i) return false;
      const s = (o.center.x - w.a.x) * ux + (o.center.y - w.a.y) * uy, half = o.width / k / 2;
      return Math.min(s + half, s1) - Math.max(s - half, s0) > 0;
    });
    if (overlaps) return;
    const mid = (s0 + s1) / 2;
    openings.push({ type: "window", center: { x: w.a.x + ux * mid, y: w.a.y + uy * mid }, width: widthCm, wall: hit.i, fromDetector: true });
    added++;
  });
  return { plan: { ...plan, openings }, windows: windows + added, passages, added };
}
