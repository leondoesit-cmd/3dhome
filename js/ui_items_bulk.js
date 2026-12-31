/* "Change all selected" in the inspector's several-pieces panel
   (js/items_bulk.js holds the rules). One control, one undo step. */
import { canEditPlan, S } from "./state.js";
import { beginHistory, cancelPending, commitPending } from "./history.js";
import { asLengthInput, parseLen, unitLabel } from "./display_units.js";
import { isLamp, vlabel } from "./furniture.js";
import { ceilingHeight } from "./elevation.js";
import { render2D } from "./plan2d.js";
import { settleGroupKeeps } from "./item_keep_edit.js";
import { flash } from "./ui.js";
import { setTool } from "./interaction.js";
import { pushDevice } from "./smarthome_connect.js";
import { refreshTree } from "./ui_tree.js";
import { applyBulk, bulkFields } from "./items_bulk.js";
import { toolText } from "./model_tools_strings.js";

function set(items, field, value) {
  const live = items.filter((it) => S.items.includes(it));
  if (!live.length || !canEditPlan()) return;
  beginHistory();
  const got = applyBulk(live, field, value, { ceiling: ceilingHeight() });
  if (got.changed && ["w", "d", "h"].includes(field)) settleGroupKeeps(live);
  if (got.changed || field === "elev") commitPending(); else cancelPending();
  // real devices bound to these lamps follow, as they do from the single lamp's controls
  const state = field === "lampOn" ? () => ({ on: value }) : field === "lampLevel" ? (it) => ({ brightness: it.smart.brightness }) : field === "lampColor" ? () => ({ color: value }) : null;
  if (state) live.filter((it) => isLamp(it) && it.smart).forEach((it) => pushDevice(it, state(it)));
  if (!got.changed) flash(toolText("bk_none"), "error");
  else if (got.changed < got.of) flash(toolText("bk_some", { n: got.changed, all: got.of }));
  S.dirty3D = true;
  refreshTree();
  render2D();
  fillItemsBulk(live);
}
function row(label, input, mixed) {
  const r = document.createElement("label"), s = document.createElement("span");
  s.textContent = label + (mixed && input.type !== "text" && input.tagName !== "SELECT" ? " · " + toolText("bk_mixed") : "");
  r.append(s, input);
  return r;
}

/* From the ribbon and command search: go to the block, or say how to pick. */
export function openItemsBulk() {
  const box = document.getElementById("itemsBulk");
  if (S.sel?.kind === "items" && box && !box.hidden) {
    box.scrollIntoView({ block: "nearest" });
    box.querySelector("input, select")?.focus();
    return;
  }
  setTool("select");
  flash(toolText("bk_how"));
}

export function fillItemsBulk(items) {
  const panel = document.getElementById("itemsProps");
  if (!panel) return;
  let host = document.getElementById("itemsBulk");
  if (!host) {
    host = document.createElement("div");
    host.id = "itemsBulk"; host.className = "con-block bulk-edit";
    panel.insertBefore(host, document.getElementById("items_align_tools"));
  }
  const f = bulkFields(items);
  host.hidden = !f;
  if (!f) return;
  const head = document.createElement("div"), title = document.createElement("span");
  head.className = "con-head"; title.className = "t"; title.textContent = toolText("bk_title"); head.append(title);

  const length = (field, key) => {
    const input = document.createElement("input"), v = f[field];
    input.type = "text"; input.inputMode = "decimal"; input.autocomplete = "off"; input.dataset.bulk = field;
    asLengthInput(input, v.mixed ? "" : v.value, "furniture");
    if (v.mixed) { input.value = ""; input.placeholder = toolText("bk_mixed"); }
    input.addEventListener("change", () => {
      const cm = parseLen(input.value, "furniture");
      if (Number.isFinite(cm) && cm >= 0) set(items, field, cm); else fillItemsBulk(items);
    });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); input.blur(); } });
    return row(toolText(key) + (field === "elev" ? " (" + unitLabel("furniture") + ")" : ""), input, v.mixed);
  };
  const colour = (field, v) => {
    const input = document.createElement("input");
    input.type = "color"; input.value = v.value; input.dataset.bulk = field;
    input.classList.toggle("mixed", v.mixed);
    input.addEventListener("change", () => set(items, field, input.value));
    return input;
  };
  const out = [head];
  if (f.w) {
    const dims = document.createElement("div");
    dims.className = "dim-row dim-row-3";
    dims.append(length("w", "mi_w"), length("d", "mi_d"), length("h", "mi_h"));
    out.push(dims);
  }
  out.push(length("elev", "bk_elev"));
  if (f.variant) {
    const pick = document.createElement("select");
    pick.dataset.bulk = "variant";
    if (f.variant.mixed) { const o = new Option(toolText("bk_mixed"), ""); o.disabled = true; pick.add(o); }
    f.variant.options.forEach((v) => pick.add(new Option(vlabel(v), v.id)));
    pick.value = f.variant.mixed ? "" : f.variant.value;
    pick.addEventListener("change", () => set(items, "variant", pick.value));
    out.push(row(toolText("bk_variant"), pick, f.variant.mixed));
  }
  if (f.color) {
    out.push(row(toolText("bk_color"), colour("color", f.color), f.color.mixed));
    if (f.color.own) {
      const reset = document.createElement("button");
      reset.type = "button"; reset.textContent = toolText("bk_colorReset"); reset.onclick = () => set(items, "color", null);
      out.push(reset);
    }
  }
  if (f.lamps) {
    const box = document.createElement("div"), label = document.createElement("span"), on = document.createElement("input"), level = document.createElement("input");
    box.className = "bulk-lamps"; label.className = "t"; label.textContent = toolText("bk_lamps", { n: f.lamps.count });
    on.type = "checkbox"; on.dataset.bulk = "lampOn"; on.checked = f.lamps.on.value; on.indeterminate = f.lamps.on.mixed;
    on.addEventListener("change", () => set(items, "lampOn", on.checked));
    const onRow = document.createElement("label"), onText = document.createElement("span");
    onRow.className = "check-row"; onText.textContent = toolText("bk_on") + (f.lamps.on.mixed ? " · " + toolText("bk_mixed") : ""); onRow.append(on, onText);
    Object.assign(level, { type: "number", min: 0, max: 200, step: 5, placeholder: toolText("bk_mixed"), value: f.lamps.level.mixed ? "" : Math.round(f.lamps.level.value * 100) });
    level.dataset.bulk = "lampLevel";
    level.addEventListener("change", () => { if (Number.isFinite(level.valueAsNumber)) set(items, "lampLevel", level.valueAsNumber / 100); });
    box.append(label, onRow, row(toolText("bk_level"), level, false), row(toolText("bk_lightColor"), colour("lampColor", f.lamps.color), f.lamps.color.mixed));
    out.push(box);
  }
  host.replaceChildren(...out);
}
