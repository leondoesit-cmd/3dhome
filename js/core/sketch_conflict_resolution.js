import { expressionInputs, resolveEquations } from "../sketch_equations.js";
import { collapsedEntityIds, sketchEntitySizes, solveSketch } from "../sketch_solver.js";

export function eligibleConflictDimensions(document, sketch, constraintIds) {
  const referenced = new Set((document.variables || [])
    .flatMap((node) => expressionInputs(node, document, "variable").map((input) => input.name)));
  for (const other of document.sketches || []) {
    for (const constraint of other.constraints || []) {
      expressionInputs(constraint, document).forEach((input) => referenced.add(input.name));
    }
  }
  const ids = new Set(constraintIds);
  return (sketch.constraints || []).filter((c) => ids.has(c.id) && !c.driven && !c.suppressed
    && Number.isFinite(c.value) && !c.patternTranslation && !referenced.has(c.name));
}

export function sketchConflictTrial(document, sketch, proposed, ids, measure) {
  const trial = structuredClone(sketch);
  const replacements = new Map(proposed.map((constraint) => [constraint.id, structuredClone(constraint)]));
  trial.constraints = trial.constraints.map((constraint) => {
    const replacement = replacements.get(constraint.id);
    replacements.delete(constraint.id);
    return replacement || constraint;
  });
  trial.constraints.push(...replacements.values());
  const selected = new Set(ids);
  for (const constraint of trial.constraints) {
    if (!selected.has(constraint.id)) continue;
    constraint.driven = true;
    delete constraint.expr;
    delete constraint.exprError;
  }
  const sketches = (document.sketches || []).filter((entry) => entry.id !== sketch.id);
  const equations = resolveEquations({
    variables: structuredClone(document.variables || []),
    sketches: [...structuredClone(sketches), trial],
  });
  const report = solveSketch(trial);
  const legal = report.converged && report.status !== "over-constrained"
    && !equations.errors.some((issue) => issue.sketchId === sketch.id)
    && !collapsedEntityIds(trial, sketchEntitySizes(sketch)).length;
  const before = new Map(sketch.points.map((point) => [point.id, point]));
  const maxMovement = trial.points.reduce((max, point) => {
    const old = before.get(point.id);
    return old ? Math.max(max, Math.hypot(old.x - point.x, old.y - point.y)) : max;
  }, 0);
  const measured = trial.constraints.filter((constraint) => selected.has(constraint.id));
  measured.forEach((constraint) => { constraint.value = measure(trial, constraint); });
  return {legal, report, trial, measured, maxMovement};
}
