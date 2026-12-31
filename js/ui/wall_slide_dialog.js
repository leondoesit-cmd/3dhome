/* A typed wall length where the wall is joined at both ends: the wall at the
   moved end slides across without turning, and what stretches is shown before
   anything moves. */
import { S, canEditPlan } from "../state.js";
import { t } from "../i18n.js";
import { nodeDegree, wallById, wallGeom } from "../geometry.js";
import { pushHistory } from "../history.js";
import { rotatePx, sx, sz } from "../plan_view.js";
import { fillProps } from "../ui_props.js";
import { flash, openModal } from "../ui.js";
import { movedWallsMap } from "../wall_map.js";
import { offerWallEdit } from "../wall_edit_proposal.js";
import { planWallEdit } from "../wall_solve_plan.js";
import { readingEnds } from "./wall_break_dialog.js";
import { heldWallNames } from "./wall_distance_dialog.js";
import { whatMoves } from "./what_moves.js";
import { focusPlanAfterApply, refreshWallEdit, wallEditKey, wallEditTable, wallHoldControls } from "./wall_edit_actions.js";

const SIDES = { wb_left: "wsl_left", wb_right: "wsl_right", wb_top: "wsl_top", wb_bottom: "wsl_bottom" };

/** True when it took the edit over; false leaves it to the plain resize. */
export function offerWallSlide(id, length) {
  const wall = wallById(id), asked = ["a", "b"].includes(S.wallEditEnd) ? S.wallEditEnd : null;
  if (!wall || !canEditPlan() || S.wallEditEnd === "mid" || wallGeom(wall).curve) return false;
  // a loose end moves by itself
  if ((asked ? [asked] : ["a", "b"]).some(end => nodeDegree(wall[end]) < 2)) return false;
  const slide = (end, releases) => planWallEdit(S, { slide: { id, length, ...(end ? { end } : {}) } }, { releases });
  let plan = slide(asked);
  if (!plan.ok && asked) plan = slide();
  if (!plan.ok && !plan.broken?.length) {
    const names = heldWallNames(plan);
    if (!names) return false;
    flash(plan.reason === "roomLocked" ? t("guide_resize_ROOM_LOCKED") : t("wdg_held", { names }), "error");
    fillProps();
    return true;
  }
  if (plan.ok && !plan.moved.length) return false;
  // the field drops its unused Undo step when it ends, and an open preview with it
  queueMicrotask(() => {
    const current = wallById(id);
    if (!current) return flash(t("cw_stale"), "error");
    showWallSlide(current, slide(plan.end), slide);
  });
  return true;
}

function showWallSlide(wall, plan, slide) {
  const id = wall.id, dlg = openModal(t("wsl_title", { n: "W" + id }));
  dlg.modal.classList.add("wb-square", "wb-slide");
  const add = (tag, cls, parent = dlg.body) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    parent.append(node);
    return node;
  };
  const px = i => rotatePx(sx(S.nodes[i].x), sz(S.nodes[i].z));
  const pick = add("label", "wb-end");
  add("span", "", pick).textContent = t("wsl_end");
  const select = add("select", "", pick);
  const view = add("div"), stop = add("p", "wb-stop");
  const holds = wallHoldControls(dlg.body, () => {
    plan = slide(select.value, holds.releases());
    show();
  });
  stop.setAttribute("role", "alert");
  const cancel = add("button", "", dlg.actions), apply = add("button", "btn-accent", dlg.actions);
  let proposal;
  cancel.textContent = t("cancel");
  apply.textContent = t("wall_edit_apply");
  cancel.onclick = dlg.close;
  apply.onclick = () => {
    if (!present() || !proposal) return;
    if (proposal.accept() !== false) { dlg.close(); focusPlanAfterApply(); return; }
    holds.reset();
    plan = slide(select.value);
    show();
    flash(t("cw_stale"), "error");
  };
  function present() {
    if (wallById(id)) return true;
    dlg.close();
    flash(t("cw_stale"), "error");
    return false;
  }
  function show() {
    if (!present()) return;
    const current = wallById(id);
    const { ends, names } = readingEnds(px(current.a), px(current.b));
    select.replaceChildren(...ends.map((end, i) => new Option(t(SIDES[names[i]]), end)));
    select.value = plan.end;
    proposal?.cancel();
    proposal = plan.ok ? offerWallEdit(S, plan, { beforeCommit: pushHistory, refresh: refreshWallEdit }) : null;
    const shown = plan.ok || plan.broken?.length ? plan : { nodes: [], walls: [] };
    view.replaceChildren(movedWallsMap(S, shown, [id], t("cw_squareMap")));
    if (plan.ok) {
      const says = add("p", "", view);
      view.insertBefore(wallEditKey(), says);
      says.textContent = whatMoves(plan);
      view.append(wallEditTable(plan));
      const doors = plan.openings.filter(o => o.turned || o.moved > 1e-9).length;
      if (doors || plan.items.length) add("p", "", view).textContent = t("cw_carried", { o: doors, i: plan.items.length });
    }
    stop.textContent = plan.ok ? "" : t("wdg_held", { names: heldWallNames(plan) || "–" });
    if (plan.reason === "roomLocked") stop.textContent = t("guide_resize_ROOM_LOCKED");
    holds.show(plan);
    apply.disabled = !plan.ok;
  }
  select.onchange = () => { if (present()) { holds.reset(); plan = slide(select.value); show(); } };
  dlg.onClose(() => { proposal?.cancel(); fillProps(); }); // the field shows the wall as it is
  show();
  setTimeout(() => apply.focus()); // Enter applies, Escape leaves it
}
