/* Break wall at a size: the two pieces as the plan will show them, each typed
   or read. A wall that cannot be cut this way keeps the plain click. */
import { S, canEditPlan } from "../state.js";
import { t } from "../i18n.js";
import { fmtLen, fmtLenText, parseLen, unitLabel } from "../display_units.js";
import { wallById, wallClearLength, wallCuts, wallGeom } from "../geometry.js";
import { rotatePx, sx, sz } from "../plan_view.js";
import { commitWallEdit, planWallBreak, wallEditCurrent } from "../wall_solve_plan.js";
import { flash, openModal } from "../ui.js";
import { protectedBoundary } from "../wall_protection.js";
import { conLabelText } from "../wall_constraints.js";
import { afterPress } from "../interaction/after_press.js";
import { focusPlanAfterApply, refreshWallEdit, wallHoldControls, wallEditTable } from "./wall_edit_actions.js";

const REASONS = { tooClose: "wb_tooClose", insideOpening: "wb_opening", invalidDistance: "wb_tooClose" };

/** The wall's ends in reading order on screen, and what to call the pieces. */
export function readingEnds(a, b) {
  const across = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y), swap = across ? b.x < a.x : b.y < a.y;
  return { ends: swap ? ["b", "a"] : ["a", "b"], names: across ? ["wb_left", "wb_right"] : ["wb_top", "wb_bottom"] };
}

/** Whether this wall can be cut at a typed size; opens nothing yet. */
function canBreakAtSize(wall, station) {
  if (!wall || !canEditPlan() || wallGeom(wall).curve || protectedBoundary(S,wall)) return false;
  const trial = planWallBreak(S, { wall: wall.id, end: "a", distance: firstPiece(wall, station) });
  return trial.ok || !!trial.relation || !!trial.broken?.length || !!REASONS[trial.reason];
}

const firstPiece = (wall, station) =>
  Math.round(Math.max(1, Math.min(wallClearLength(wall) - 1, station - wallCuts(wall).a)));

/** From a press on the wall: the window comes once the press is over. */
export function breakAtSize(wall, station) {
  if (!canBreakAtSize(wall, station)) return false;
  afterPress(() => offerWallBreak(wallById(wall.id), station));
  return true;
}

function offerWallBreak(wall, station) {
  if (!canBreakAtSize(wall, station)) return;
  const id = wall.id;
  const px = i => rotatePx(sx(S.nodes[i].x), sz(S.nodes[i].z));
  let held = { end: "a", distance: firstPiece(wall, station) }, plan;

  const dlg = openModal(t("tool_wallbreak"));
  dlg.modal.classList.add("wb-break");
  const row = document.createElement("div"), note = document.createElement("p"), sum = document.createElement("p");
  row.className = "wb-pieces";
  note.className = "wb-stop";
  note.setAttribute("role", "alert");
  sum.className = "wb-count";
  const show = v => fmtLen(v, { domain: "rooms", suffix: false });
  const inputs = ["a","b"].map(end => {
    const label = document.createElement("label"), caption = document.createElement("span"), input = document.createElement("input");
    Object.assign(input, { type: "text", inputMode: "decimal", autocomplete: "off" });
    input.addEventListener("input", () => { holds.reset(); held = { end, distance: parseLen(input.value, "rooms") }; update(input); });
    input.addEventListener("keydown", e => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      if (!wallById(id)) return missing();
      if (!apply.disabled) apply.click();
    });
    label.append(caption, input);
    return { end, input, caption, label };
  });
  const cancel = document.createElement("button"), apply = document.createElement("button");
  cancel.textContent = t("cancel");
  apply.textContent = t("tool_wallbreak");
  apply.className = "btn-accent";
  cancel.onclick = dlg.close;
  apply.onclick = () => {
    if (!wallById(id)) return missing();
    if (!wallEditCurrent(plan) || !commitWallEdit(plan)) {
      update();
      flash(t("cw_stale"), "error");
      return;
    }
    dlg.close();
    refreshWallEdit();
    focusPlanAfterApply();
  };
  function missing() {
    dlg.close();
    flash(t("cw_stale"), "error");
  }
  function update(typing) {
    const current = wallById(id);
    if (!current) return missing();
    const total = wallClearLength(current);
    sum.textContent = t("wb_total", { n: fmtLenText(total) });
    const order = readingEnds(px(current.a), px(current.b));
    const ordered = order.ends.map(end=>inputs.find(field=>field.end === end));
    ordered.forEach((field,i)=>{
      field.caption.textContent = t(order.names[i]) + " (" + unitLabel("rooms") + ")";
    });
    if (row.firstChild !== ordered[0].label) row.replaceChildren(...ordered.map(field=>field.label));
    for (const { end, input } of inputs) if (input !== typing)
      input.value = Number.isFinite(held.distance) ? show(end === held.end ? held.distance : total - held.distance) : "";
    plan = planWallBreak(S, { wall: id, ...held }, {releases: holds.releases()});
    holds.show(plan);
    changes.replaceChildren(...(plan.ok ? [wallEditTable(plan)] : []));
    note.textContent = plan.ok ? "" : plan.relation
      ? t("split_relation",{relation:conLabelText(plan.relation,t)})
      : t(REASONS[plan.reason] || "wall_edit_blocked");
    apply.disabled = !plan.ok;
  }
  const changes = document.createElement("div");
  dlg.body.append(row, sum, note, changes);
  const holds = wallHoldControls(dlg.body, () => update());
  dlg.actions.append(cancel, apply);
  update();
  // the press that opened this still has its own focus change to make
  setTimeout(() => {
    const first = inputs.find(field=>field.label === row.firstChild)?.input;
    first?.focus();
    first?.select();
  });
}
