// Window labels for detector training, from the vector recognizer's openings.
//
// The recognizer calls any wall gap with one glazing line across it a window,
// which also catches interior doorways drawn with a header line. A training
// label needs more: two or more glazing lines, a window-sized width, and an
// outside wall (nothing but open sheet on one side). Recognizer windows that
// fail this are unsure and get painted out of the image instead.
import { openingBox } from "./ml_dataset.mjs";

/** Does a ray from p along d (sheet units) cross any wall segment? */
function rayHitsWall(p, d, walls) {
  for (const w of walls) {
    const ex = w.b.x - w.a.x, ey = w.b.y - w.a.y;
    const den = d.x * ey - d.y * ex;
    if (Math.abs(den) < 1e-9) continue;
    const ax = w.a.x - p.x, ay = w.a.y - p.y;
    const t = (ax * ey - ay * ex) / den, s = (ax * d.y - ay * d.x) / den;
    if (t > 0 && s >= 0 && s <= 1) return true;
  }
  return false;
}

/** True when one side of the opening's wall is open sheet (an outside wall). */
export function onOutsideWall(op, walls, k) {
  const w = walls[op.wall];
  if (!w) return false;
  const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
  const n = { x: -(w.b.y - w.a.y) / L, y: (w.b.x - w.a.x) / L };
  const off = (w.thickness / 2 + 30) / k;
  // three rays per side (centre and quarter points of the opening) so one
  // stray wall end does not decide it
  const u = { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L }, q = op.width / k / 4;
  return [1, -1].some((sgn) => [-q, 0, q].every((t) => {
    const p = { x: op.center.x + u.x * t + n.x * off * sgn, y: op.center.y + u.y * t + n.y * off * sgn };
    return !rayHitsWall(p, { x: n.x * sgn, y: n.y * sgn }, walls);
  }));
}

/** { boxes, erase } in sheet units for one recognized plan. */
export function windowBoxes(plan, { minGlazing = 2, minCm = 40, maxCm = 400 } = {}) {
  const k = plan.cmPerUnit, boxes = [], erase = [];
  for (const op of plan.openings) {
    if (op.type !== "window") continue;
    const b = openingBox(op, plan.walls, k);
    if (!b) continue;
    const sure = (op.glazing || 0) >= minGlazing && op.width >= minCm && op.width <= maxCm && onOutsideWall(op, plan.walls, k);
    if (sure) boxes.push(b);
    else { const { cls, ...e } = b; erase.push(e); }
  }
  return { boxes, erase };
}
