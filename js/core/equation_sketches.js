/* A variable can drive dimensions of sketches that are not open. The editor
   solves only the open one, so the others are solved here after the equations,
   or their bodies keep the old shape until the next full rebuild. */
import { collapsedEntityIds, sketchEntitySizes, solveSketch } from "../sketch_solver.js";
import { isHoleWizardSketch } from "./hole_wizard_sketches.js";

export function solveEquationSketches(def, open) {
  for (const sketch of def.sketches || []) {
    if (sketch === open || sketch.suppressed || isHoleWizardSketch(sketch)) continue;
    if (!(sketch.constraints || []).some(item => !item.driven && String(item.expr ?? "").trim())) continue;
    const points = (sketch.points || []).map(point => [point, point.x, point.y]);
    const radii = (sketch.entities || []).filter(entity => entity.type === "circle").map(entity => [entity, entity.r]);
    const sizes = sketchEntitySizes(sketch);
    if (solveSketch(sketch).status !== "conflicting" && !collapsedEntityIds(sketch, sizes).length) continue;
    for (const [point, x, y] of points) { point.x = x; point.y = y; }
    for (const [circle, r] of radii) circle.r = r;
  }
}
