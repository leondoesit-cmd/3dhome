import { t } from "../modeler_strings.js";
import { dimensionUnit, expressionInputs } from "../sketch_equations.js";
import { ensureSketch } from "../sketch_solver.js";
import { E, refreshAll, root } from "../modeler.js";
import { btn, el } from "./editor_dom.js";
import { hideDimensionEditor } from "./sketch_dimension_editor.js";
import { modelLengthText, modelLengthUnit, setTab } from "./sketch_workflow.js";
import { editSketchFromHistory } from "./tree_assembly.js";

export function equationInputValue(node, dimension = true) {
  if (node?.exprError || !Number.isFinite(node?.value)) return "—";
  if (!dimension && !node.exprUnit) return String(Number(node.value.toPrecision(8)));
  if (!dimension && node.kind === "number") return String(Number(node.value.toPrecision(8)));
  if (node.kind === "angle" || dimensionUnit(node) === "angle") return Number(node.value.toPrecision(8)) + "°";
  return modelLengthText(node.value, 8) + " " + modelLengthUnit();
}

function jumpToEquationSource(input) {
  if (!input.node) return;
  if (E.dimEditor?.created) return;
  if (E.dimEditor) hideDimensionEditor();
  if (input.sketch && ensureSketch(E.def) !== input.sketch) editSketchFromHistory(input.sketch);
  else setTab("sketch");
  if (input.kind === "dimension") E.dimSel = input.node.id;
  refreshAll();
  const selector = input.kind === "dimension" ? "equationDimension" : "equationVariable";
  requestAnimationFrame(() => {
    if (!root || input.sketch && E.def.activeSketch !== input.sketch.id) return;
    const row = Array.from(root.querySelectorAll("#mdSketch [data-equation-dimension], #mdSketch [data-equation-variable]"))
      .find((candidate) => candidate.dataset[selector] === String(input.node.id));
    if (!row) return;
    row.dataset.equationActiveSource = "";
    row.scrollIntoView({block: "center"});
    const field = row.querySelector(".md-dim-value");
    if (field?.disabled) row.tabIndex = -1;
    (field?.disabled ? row : field)?.focus({preventScroll: true});
  });
}

export function appendSketchFormulaDetails(list, row, constraint) {
  if (!constraint.name || !String(constraint.expr || "").trim()) return;
  const panel = el("section", "md-note md-equation-details");
  panel.hidden = true;
  const toggle = btn('<i class="ph ph-function"></i>', () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
  }, "md-mini");
  toggle.dataset.equationInspect = constraint.id;
  toggle.title = t("sketchShowFormula");
  toggle.setAttribute("aria-label", toggle.title);
  toggle.setAttribute("aria-expanded", "false");
  row.appendChild(toggle);
  const formula = el("code");
  formula.dir = "ltr";
  formula.textContent = constraint.name + " = " + constraint.expr;
  panel.appendChild(formula);
  if (constraint.exprError) {
    const notice = el("div", "md-note");
    notice.textContent = constraint.exprError;
    panel.appendChild(notice);
  }
  for (const input of expressionInputs(constraint, E.def)) {
    const item = el("div", "md-equation-input");
    const label = el("span");
    label.textContent = input.name + " = " + equationInputValue(input.node, input.kind === "dimension");
    item.appendChild(label);
    if (input.node) {
      const go = btn(t("sketchJumpToSource"), () => jumpToEquationSource(input));
      go.dataset.equationSource = input.name;
      go.title = input.sketch?.name || t("equations");
      go.setAttribute("aria-label", t("sketchJumpToSource") + " · " + input.name);
      item.appendChild(go);
    }
    panel.appendChild(item);
  }
  list.appendChild(panel);
}
