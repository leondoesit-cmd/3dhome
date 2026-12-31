/* Distance between two parallel walls: type it and see what moves before
   anything does. It starts at the gap between the faces that look at each
   other, which is what a printed plan and a tape measure give. */
import { S, canEditPlan } from "../state.js";
import { t } from "../i18n.js";
import { fmtLen, fmtLenText, parseLen, unitLabel } from "../display_units.js";
import { wallById, wallGeom } from "../geometry.js";
import { pushHistory } from "../history.js";
import { conLabelText } from "../wall_constraints.js";
import { movedWallsMap } from "../wall_map.js";
import { whatMoves } from "./what_moves.js";
import { planWallEdit } from "../wall_solve_plan.js";
import { offerWallEdit } from "../wall_edit_proposal.js";
import { flash, openModal } from "../ui.js";
import { focusPlanAfterApply, holdInfo, refreshWallEdit, wallEditKey, wallHoldControls, wallEditTable } from "./wall_edit_actions.js";

const BLOCKED = { notParallel: "wdg_notParallel", sharedCorner: "wdg_corner", readOnly: "fl_viewer_ro" };

/** The faces of two walls that look at each other, as the offset rule counts
    them: along the left normal of the reference wall. */
export function facingFaces(wall, ref) {
  const side = (wall.a.x + wall.b.x - 2 * ref.a.x) * -ref.uz + (wall.a.z + wall.b.z - 2 * ref.a.z) * ref.ux;
  return side < 0 ? { wallFace: 1, refFace: -1 } : { wallFace: -1, refFace: 1 };
}

const heldName = hold => {
  if (hold.kind === "roomLocked") return S.roomMeta[hold.id]?.name || t("cw_room");
  const con = S.wallCons.find(c => c.id === hold.id && (hold.kind === "wall" || c.type === hold.kind));
  return con ? conLabelText(con, t) : hold.wall != null ? "W" + hold.wall : "";
};

export const heldWallNames = plan =>
  [...new Set((plan.broken || []).map(heldName).filter(Boolean))].map(name => "\u2068" + name + "\u2069").join(", ");

export function offerWallDistance(wallId, refId) {
  if (!canEditPlan() || !wallById(wallId) || !wallById(refId)) return false;
  let pair = [wallId, refId], faces = true, typed = null, plan, proposal;
  const spec = () => {
    const [w, r] = pair.map(id => wallGeom(wallById(id)));
    return { wall: pair[0], ref: pair[1], ...(faces ? facingFaces(w, r) : { wallFace: 0, refFace: 0 }), ...(typed == null ? {} : { value: typed }) };
  };
  const first = planWallEdit(S, { offset: spec() });
  if (!first.ok) return t(BLOCKED[first.reason] || "wall_edit_blocked");

  const dlg = openModal(t("wdg_title"));
  dlg.modal.classList.add("wb-square", "wb-distance");
  const add = (tag, cls, parent = dlg.body) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    parent.append(node);
    return node;
  };
  const row = add("div", "wb-pieces");
  const field = (caption, control) => {
    const label = add("label", "", row);
    add("span", "", label).textContent = caption;
    label.append(control);
    return control;
  };
  const choice = (options, onchange) => {
    const select = document.createElement("select");
    select.append(...options.map(([value, text]) => new Option(text, value)));
    select.onchange = () => onchange(select.value);
    return select;
  };
  const size = field(t("wdg_size") + " (" + unitLabel("rooms") + ")", Object.assign(document.createElement("input"), { type: "text", inputMode: "decimal", autocomplete: "off" }));
  field(t("wdg_between"), choice([["faces", t("wdg_faces")], ["axes", t("wdg_axes")]], v => { faces = v === "faces"; restart(); }));
  field(t("wdg_moves"), choice(pair.map(id => [id, "W" + id]), v => { if (String(pair[0]) !== v) pair = [pair[1], pair[0]]; holds.reset(); update(); }));
  const picture = add("div"), key = wallEditKey(), says = add("p"), table = add("div"), carried = add("p"), stop = add("p", "wb-stop");
  const holds = wallHoldControls(dlg.body, update);
  picture.after(key);
  stop.setAttribute("role", "alert");
  const cancel = add("button", "", dlg.actions), apply = add("button", "btn-accent", dlg.actions);
  cancel.textContent = t("cancel");
  apply.textContent = t("wdg_hold");
  cancel.onclick = dlg.close;
  apply.onclick = () => {
    if (!present() || !proposal) return;
    if (proposal.accept() !== false) { dlg.close(); focusPlanAfterApply(); return; }
    holds.reset();
    update();
    flash(t("cw_stale"), "error");
  };
  size.addEventListener("input", () => { typed = parseLen(size.value, "rooms"); holds.reset(); update(); });
  size.addEventListener("keydown", e => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (present() && !apply.disabled) apply.click();
  });
  dlg.onClose(() => proposal?.cancel());

  function present() {
    if (pair.every(id => wallById(id))) return true;
    dlg.close();
    flash(t("cw_stale"), "error");
    return false;
  }
  function restart() {
    holds.reset();
    typed = null;
    update();
  }
  function update() {
    if (!present()) return;
    proposal?.cancel();
    const valid = typed == null || (Number.isFinite(typed) && typed > 0);
    plan = valid ? planWallEdit(S, { offset: spec() }, { releases: holds.releases() }) : { ok: false, reason: "size", broken: [] };
    if (typed == null) size.value = plan.ok
      ? fmtLen(plan.offsetValue, { domain: "rooms", suffix: false }) : "";
    proposal = plan.ok ? offerWallEdit(S, plan, { beforeCommit: pushHistory, refresh: refreshWallEdit }) : null;
    const shown = plan.ok || plan.broken?.length ? plan : { nodes: [], walls: [] };
    const moved = shown.walls.filter(w => w.moved > 1e-9).map(w => "W" + w.id);
    picture.replaceChildren(movedWallsMap(S, shown, pair, t("cw_squareMap")));
    if (plan.ok ? plan.openings.length || holds.releases().length || plan.walls.some(w=>w.follows) : plan.broken?.length && shown.walls.length) table.replaceChildren(wallEditTable(plan)); else table.replaceChildren();
    key.hidden = !moved.length;
    says.textContent = !plan.ok ? "" : moved.length ? whatMoves(plan) : t("wdg_still");
    const doors = plan.ok ? plan.openings.filter(o => o.turned || o.moved > 1e-9).length : 0;
    carried.textContent = plan.ok && (doors || plan.items.length) ? t("cw_carried", { o: doors, i: plan.items.length }) : "";
    carried.hidden = !carried.textContent;
    const held = heldWallNames(plan), only = plan.broken?.length === 1 && holdInfo(plan.broken[0]);
    stop.textContent = plan.ok ? "" : plan.reason === "size" ? t("wdg_type") : only?.value && !only.protected && plan.offsetValue != null
      ? t("wdg_heldOne", { name: "\u2068" + only.name + "\u2069", size: only.value, to: fmtLenText(plan.offsetValue) }) : held
      ? t("wdg_held", { names: held }) : t(BLOCKED[plan.reason] || "wall_edit_blocked");
    holds.show(plan);
    apply.disabled = !plan.ok;
    const released = holds.releases().length, one = released === 1 && plan.ok && holdInfo(holds.releases()[0]);
    apply.textContent = one ? t("wdg_releaseOne", { name: "\u2068" + one.name + "\u2069", size: "\u2068" + fmtLenText(plan.offsetValue) + "\u2069" }) : released ? t("wdg_release", { n: released }) : t("wdg_hold");
  }
  restart();
  // the press that opened this still has its own focus change to make
  setTimeout(() => { size.focus(); size.select(); });
  return true;
}
