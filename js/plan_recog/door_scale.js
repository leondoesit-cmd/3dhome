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
