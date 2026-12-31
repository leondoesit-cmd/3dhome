/* The "Mirror & rotate the plan" dialog and the edit it makes
   (js/commands/plan_transform.js does the work). One press is one undo step. */
import { canEditPlan, S } from "./state.js";
import { currentHistoryId, onAfterRestore, undo } from "./history.js";
import { ensureFloors } from "./floors.js";
import { fitView, render2D } from "./plan2d.js";
import { renderPanel as refreshMEPPanel } from "./ui_mep.js";
import { syncBlueprintTraceControls } from "./blueprint_trace.js";
import { applyEnv } from "./view3d.js";
import { UI_COMMAND_HISTORY, flash, openModal, refreshTree, select, syncEnvUI } from "./ui.js";
import { executeCommand } from "./commands/index.js";
import { noteCompass, planTransformCommand } from "./commands/plan_transform.js";
import { toolText } from "./model_tools_strings.js";

/* The compass and the site picture are settings of the drawing, outside the
   undo snapshots. A transform turns them, so it notes them in the workspace
   (which is in every snapshot) on both sides of the step; crossing the step
   puts the noted values back. */
let noted = null;
onAfterRestore(() => {
  const c = S.workspace?.compass, now = c ? JSON.stringify(c) : null;
  if (!noted || !now || now === noted) return;
  noted = now;
  S.northAngle = c.north;
  if (S.site) Object.assign(S.site, { groundRot: c.groundRot, offX: c.offX, offZ: c.offZ });
  syncEnvUI();
  applyEnv();
});

export function transformPlan(op, { allStoreys = true, north = true } = {}) {
  noted = noteCompass();
  const result = executeCommand(planTransformCommand, { op, allStoreys, north },
    { domain: "planner", state: S, history: UI_COMMAND_HISTORY, version: { current: currentHistoryId } }, { label: toolText("pt_" + op) });
  if (!result.ok) return result;
  noted = JSON.stringify(S.workspace.compass);
  select(null);
  S.dirty3D = true;
  syncBlueprintTraceControls();
  syncEnvUI();
  applyEnv();
  refreshTree();
  refreshMEPPanel();
  fitView();
  render2D();
  return result;
}

function check(label, checked) {
  const row = document.createElement("label"), box = document.createElement("input"), text = document.createElement("span");
  row.className = "check-row mt-check";
  box.type = "checkbox"; box.checked = checked;
  text.textContent = label;
  row.append(box, text);
  return { row, box };
}

export function openPlanTransform() {
  const dlg = openModal(toolText("pt_title"));
  const intro = document.createElement("p");
  intro.className = "t";
  intro.textContent = toolText("pt_intro");
  const grid = document.createElement("div");
  grid.className = "mt-ops";
  const several = ensureFloors().length > 1;
  const all = check(toolText("pt_all"), true), north = check(toolText("pt_north"), true);
  if (!several) all.row.style.display = "none";
  // the compass belongs to the whole building, so it turns with all of it
  all.box.onchange = () => { north.box.disabled = !all.box.checked; };
  const icons = { flipH: "ph-flip-horizontal", flipV: "ph-flip-vertical", ccw: "ph-arrow-counter-clockwise", cw: "ph-arrow-clockwise" };
  for (const [op, icon] of Object.entries(icons)) {
    const b = document.createElement("button");
    b.type = "button"; b.dataset.planOp = op;
    b.innerHTML = '<i class="ph ' + icon + '" aria-hidden="true"></i><span></span>';
    b.lastChild.textContent = toolText("pt_" + op);
    b.onclick = () => {
      if (!canEditPlan()) return;
      if (S.lockStruct) { flash(toolText("pt_locked"), "error"); return; }
      const result = transformPlan(op, { allStoreys: all.box.checked, north: north.box.checked && all.box.checked });
      if (result.ok) flash(toolText("pt_done", { op: toolText("pt_" + op) }), "success", { label: toolText("undo"), run: undo });
      else flash(result.reason === "EMPTY_PLAN" ? toolText("pt_empty") : result.message || result.reason, "error");
    };
    grid.appendChild(b);
  }
  dlg.body.append(intro, grid, all.row, north.row);
  if (S.blueprintTrace) {
    const note = document.createElement("p");
    note.className = "t"; note.textContent = toolText("pt_trace");
    dlg.body.appendChild(note);
  }
  const close = document.createElement("button");
  close.type = "button"; close.textContent = toolText("close"); close.onclick = dlg.close;
  dlg.actions.appendChild(close);
  grid.firstChild.focus();
}
