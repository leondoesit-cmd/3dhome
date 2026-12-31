/* The vector recognizer's drawing scale from door swings, split out of
   js/plan_recog/vector_plan.js (its constants come from there). */
import { DEG, DOOR_PRIOR_CM } from "./vector_plan.js";

// Door leaves are the largest quarter arcs a plan repeats; fixtures and
// furniture (basins, cushions, rounded counter corners) add many more small
// ones, often 5–20 times smaller, which outnumber the doors on sales sheets.
// So: the largest radius that occurs at least twice (within 12%), then the
// median of the arcs at least 0.55 of it.
export function arcScale(arcs) {
  const radii = arcs.filter((a) => a.sweep > 70 * DEG && a.sweep < 110 * DEG).map((a) => a.r).sort((p, q) => p - q);
  if (radii.length < 2) return null;
  let top = radii[radii.length - 1];
  for (let i = radii.length - 1; i > 0; i--) {
    if (radii[i - 1] >= radii[i] / 1.12) { top = radii[i]; break; }
  }
  const doors = radii.filter((r) => r >= 0.55 * top);
  return { cmPerUnit: DOOR_PRIOR_CM / doors[Math.floor(doors.length / 2)], support: doors.length, source: "door-swings", confidence: 0.4 };
}

// Plotters can outline a pen stroke as a thin filled ribbon. Its two
// circular edges run in opposite directions. Count one swing per hinge,
// only with a straight leaf running from the hinge to a tip. This excludes
// rounded fixtures, text outlines and duplicated paint passes.
export function outlinedDoorScale(paths, lines, fitArc) {
  const swings = [];
  const near = (a, b, tol) => Math.hypot(a.x - b.x, a.y - b.y) <= tol;
  for (const path of paths) {
    if (!path.fill || path.stroke || path.fill === "pattern" || Math.min(...path.fill) >= 235) continue;
    for (const sp of path.subpaths) {
      if (!sp.curvedSeg) continue;
      const runs = [];
      for (let i = 1; i < sp.points.length; i++) {
        if (!sp.curvedSeg[i]) continue;
        const start = i - 1;
        while (sp.curvedSeg[i + 1]) i++;
        runs.push([start, i + 1]);
      }
      if (runs.length !== 2 || runs.some(([a, b]) => b - a < 5)) continue;
      const [a, b] = runs.map(range => fitArc(sp.points.slice(...range)));
      if (!a || !b || a.sweep < 70 * DEG || a.sweep > 110 * DEG) continue;
      if (!near(a.start, b.end, a.r * 0.03) || !near(a.end, b.start, a.r * 0.03) ||
          !near(a.center, b.center, a.r * 0.05)) continue;
      if (swings.some(s => near(s.center, a.center, a.r * 0.1))) continue;
      const leaf = (p, q) => near(p, a.center, a.r * 0.12) &&
        (near(q, a.start, a.r * 0.12) || near(q, a.end, a.r * 0.12));
      if (lines.some(l => l.L >= a.r * 0.8 && l.L <= a.r * 1.2 && (leaf(l.a, l.b) || leaf(l.b, l.a)))) swings.push(a);
    }
  }
  const scale = arcScale(swings);
  if (!scale || scale.support < 3) return null;
  const widths = swings.map(s => s.r * scale.cmPerUnit).filter(cm => cm >= 55 && cm <= 110);
  return widths.length >= 3 ? { ...scale, support: widths.length, leafWidthsCm: widths } : null;
}
