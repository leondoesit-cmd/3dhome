import { eligibleConflictDimensions, sketchConflictTrial } from "../core/sketch_conflict_resolution.js";
import { t } from "../modeler_strings.js";
import { relationTargets } from "../sketch_names.js";
import { ensureSketch } from "../sketch_solver.js";
import { E, refreshAll, root } from "../modeler.js";
import { pushUndo } from "./document_history.js";
import { drawSketch, sketchUvPolylines } from "./drawing_sheet_render.js";
import { flash } from "./drawing_sheet_touch.js";
import { btn, el } from "./editor_dom.js";
import { constraintCaption, hideDimensionEditor } from "./sketch_dimension_editor.js";
import { constraintMeasure, resolveSketch, selectSketch } from "./sketch_entities.js";
import { equationInputValue } from "./sketch_formula_details.js";
import { modelLengthText, modelLengthUnit, setTab } from "./sketch_workflow.js";

let refusal, overlay;

function conflictSignature(sketch) {
  return JSON.stringify([sketch.constraints, sketch.points, sketch.entities]);
}

export function rememberSketchRefusal(sketch, ids, replacements = []) {
  overlay = null;
  refusal = {sketch, ids, replacements, signature: conflictSignature(sketch)};
}

function selectConflictGeometry(sketch, constraints) {
  const targets = constraints.flatMap((constraint) => relationTargets(sketch, constraint));
  const points = new Set(targets.filter((target) => target.kind === "point").map((target) => target.id));
  const entities = new Set(targets.filter((target) => target.kind === "entity").map((target) => target.id));
  selectSketch(null, false);
  for (const entity of sketch.entities) {
    if (entities.has(entity.id)) selectSketch(entity, true);
  }
  for (const point of sketch.points) {
    if (points.has(point.id)) selectSketch(point, true);
  }
  drawSketch();
}

export function revealSketchConflict() {
  setTab("sketch");
  root.querySelector("[data-conflict-select]")?.click();
}

function commitConflictReference(sketch, signature, result) {
  if (!result.legal || ensureSketch(E.def) !== sketch || conflictSignature(sketch) !== signature) {
    overlay = null;
    refreshAll();
    return;
  }
  const dimensionEditor = E.dimEditor;
  if (!dimensionEditor?.historyAlreadyOpen) pushUndo(t("sketchConflictConvert"));
  if (dimensionEditor) hideDimensionEditor();
  sketch.constraints = result.trial.constraints;
  const pts = new Map(result.trial.points.map((point) => [point.id, point]));
  sketch.points.forEach((point) => Object.assign(point, pts.get(point.id)));
  const entities = new Map(result.trial.entities.map((entity) => [entity.id, entity]));
  sketch.entities.forEach((entity) => Object.assign(entity, entities.get(entity.id)));
  E.relationRefusal = null;
  clearTimeout(E._relationRefusalT);
  refusal = null;
  overlay = null;
  resolveSketch(false);
  refreshAll();
  flash(t("sketchConflictConverted"));
}

export function appendConflictReview(host, sketch, report) {
  if (refusal?.sketch !== sketch && !report.conflicts?.length) return;
  const signature = conflictSignature(sketch);
  const active = refusal?.sketch === sketch && refusal.signature === signature ? refusal : null;
  const ids = active?.ids?.length ? active.ids : report.conflicts;
  if (!ids?.length) return;
  const proposed = active?.replacements || [];
  const combined = (sketch.constraints || []).filter((constraint) => !proposed.some((next) => next.id === constraint.id)).concat(proposed);
  const candidates = combined.filter((constraint) => ids.includes(constraint.id));
  if (!candidates.length) return;
  const eligible = eligibleConflictDimensions(E.def, {...sketch, constraints: combined}, ids);
  const panel = el("section", "md-note md-sketch-conflict");
  panel.dataset.sketchConflictReview = "";
  const select = btn(t("sketchConflictSelect"), () => selectConflictGeometry(sketch, candidates));
  select.dataset.conflictSelect = "";
  panel.appendChild(select);
  const outcome = el("div", "md-note");
  outcome.hidden = true;
  for (const candidate of candidates) {
    const line = el("label", "md-conflict-dimension");
    if (eligible.includes(candidate)) {
      const check = el("input");
      check.type = "checkbox";
      check.dataset.conflictRefId = candidate.id;
      line.appendChild(check);
      check.addEventListener("change", () => { overlay = null; outcome.hidden = true; drawSketch(); });
    }
    const label = el("span");
    label.textContent = constraintCaption(candidate, sketch);
    line.appendChild(label);
    panel.appendChild(line);
  }
  if (eligible.length) {
    const preview = btn(t("sketchConflictPreview"), () => {
      const selected = Array.from(panel.querySelectorAll("[data-conflict-ref-id]:checked")).map((check) => check.dataset.conflictRefId);
      if (!selected.length) { flash(t("sketchConflictChoose")); return; }
      const result = sketchConflictTrial(E.def, sketch, proposed, selected, constraintMeasure);
      overlay = {sketch, signature, trial: result.trial};
      outcome.hidden = false;
      outcome.replaceChildren();
      const summary = el("div");
      summary.textContent = result.legal
        ? t("sketchConflictPrediction").replace("{dof}", result.report.degreesOfFreedom)
          .replace("{movement}", modelLengthText(result.maxMovement, 6) + " " + modelLengthUnit())
        : t("sketchConflictStill");
      outcome.appendChild(summary);
      for (const constraint of result.measured) {
        const measurement = el("div");
        const before = candidates.find((item) => item.id === constraint.id);
        measurement.textContent = constraintCaption(before, sketch) + " → " + equationInputValue(constraint);
        outcome.appendChild(measurement);
      }
      const apply = btn(t("sketchConflictConvert"), () => commitConflictReference(sketch, signature, result), "btn-accent");
      apply.dataset.conflictApply = "";
      apply.disabled = !result.legal;
      outcome.appendChild(apply);
      const cancel = btn(t("m_cancel"), () => { overlay = null; outcome.hidden = true; drawSketch(); });
      outcome.appendChild(cancel);
      drawSketch();
    });
    preview.dataset.conflictPreview = "";
    panel.appendChild(preview);
    panel.appendChild(outcome);
  }
  host.appendChild(panel);
}

export function drawSketchConflictPreview(c, sketch, toPx, isDark) {
  if (overlay?.sketch !== sketch || conflictSignature(sketch) !== overlay.signature) return;
  c.save();
  c.strokeStyle = isDark ? "#fcd34d" : "#b45309";
  c.lineWidth = 2;
  c.setLineDash([5, 4]);
  sketchUvPolylines(overlay.trial).forEach((line) => {
    c.beginPath();
    line.forEach((point, index) => {
      const p = toPx(point.u, point.v);
      if (index) c.lineTo(p.x, p.y); else c.moveTo(p.x, p.y);
    });
    c.stroke();
  });
  c.restore();
}
