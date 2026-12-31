import { t } from "../modeler_strings.js";
import { rememberSketchTangency } from "../sketch_solver/numeric.js";
import { E, H, refreshAll } from "../modeler.js";
import { pushUndo } from "./document_history.js";
import { flash } from "./drawing_sheet_touch.js";
import { btn } from "./editor_dom.js";
import { resolveSketch } from "./sketch_entities.js";

export function dragSketchPointOnTangentBranch(sketch, point, target) {
  const tangent = (sketch.constraints || []).some((rule) => rule.type === "tangent" && !rule.suppressed);
  const saved = tangent ? [
    ...sketch.points.map((item) => [item, {x: item.x, y: item.y}]),
    ...sketch.entities.filter((item) => item.type === "circle" || item.type === "ellipse")
      .map((item) => [item, item.type === "circle" ? {r: item.r} : {rx: item.rx, ry: item.ry, rot: item.rot}]),
  ] : null;
  point.x = target.u;
  point.y = target.v;
  resolveSketch(false, true);
  if (!saved || E.solveInfo?.converged) return true;
  saved.forEach(([item, values]) => Object.assign(item, values));
  resolveSketch(false, true);
  return false;
}

export function appendTangentSideControl(row, sketch, constraint) {
  if (constraint.type !== "tangent" || constraint.suppressed || constraint.splineEnd) return;
  const a = sketch.entities.find((entity) => entity.id === constraint.a);
  const b = sketch.entities.find((entity) => entity.id === constraint.b);
  const circles = [a, b].filter((entity) => entity?.type === "arc" || entity?.type === "circle");
  if (!circles.length || !a || !b || circles.length === 1 && a.type !== "line" && b.type !== "line") return;
  const flip = btn('<i class="ph ph-arrows-left-right"></i>', () => {
    rememberSketchTangency(sketch);
    const before = {...constraint};
    pushUndo(t("sketchTangentFlip"));
    if (circles.length === 2) {
      constraint.tangency = before.tangency === "internal" ? "external" : "internal";
      delete constraint.tangentSide;
    } else constraint.tangentSide = -before.tangentSide;
    if (!resolveSketch(true)) {
      delete constraint.tangency;
      delete constraint.tangentSide;
      Object.assign(constraint, before);
      resolveSketch(false);
      H.discard();
      flash(t("sketchTangentFlipFailed"));
    } else E.relationRefusal = null;
    refreshAll();
  }, "md-mini");
  flip.dataset.tangentFlip = constraint.id;
  const mode = constraint.tangency === "internal" ? "sketchTangentInternal"
    : circles.length === 2 ? "sketchTangentExternal"
    : constraint.tangentSide === -1 ? "sketchTangentLeft" : "sketchTangentRight";
  flip.dataset.tangentSide = constraint.tangency || String(constraint.tangentSide);
  flip.title = t(mode) + " · " + t("sketchTangentFlip");
  flip.setAttribute("aria-label", flip.title);
  row.appendChild(flip);
}
