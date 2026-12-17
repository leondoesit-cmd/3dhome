/* Layer controls for the shared desktop and compact item Inspector. */
import { pushHistory } from "../history.js";
import { getLang, t } from "../i18n.js";
import { S } from "../state.js";
import { assignable, newUserLayer, selectedItems, userChanged } from "../ui_layers/user_rows.js";
import { assignUserLayer, layerChoiceOf, userLayerById, userLayerOf, userLayers } from "../user_layers.js";

function layerDirection() {
  return getLang() === "he" ? "rtl" : "ltr";
}

function layerOption(value, text, disabled = false) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = text;
  option.disabled = disabled;
  return option;
}

function layerSelectModel(items, layers, translate) {
  const choice = layerChoiceOf(items, layers);
  const options = [["none", translate("ul_none")]];
  for (const layer of layers) options.push(["layer:" + layer.id, layer.name]);
  options.push(["new", translate("ul_new_selection")]);
  if (choice.kind === "mixed") options.unshift(["mixed", translate("ul_mixed"), true]);
  return { options, value: choice.kind === "one" ? "layer:" + choice.id : choice.kind };
}

function fillLayerSelect(input, items) {
  const { options, value } = layerSelectModel(items, userLayers(), t);
  input.replaceChildren(...options.map(([value, text, disabled]) => layerOption(value, text, disabled)));
  input.value = value;
}

function applyLayerSelection(items, value) {
  if (!items.length || S.workspace?.role === "viewer" || !items.every(it => S.items.includes(it))) return false;
  // pieces locked by their current layer stay on it (moving them would unlock them)
  items = assignable(items);
  if (!items.length) return false;
  const layer = value.startsWith("layer:") ? userLayerById(value.slice("layer:".length)) : null;
  if (!layer && value !== "none" && value !== "new") return false;
  if (value === "new") {
    newUserLayer(items);
    return true;
  }
  if (items.every(it => it.ulayer === layer?.id)) return false;
  const refresh3D = layer?.vis === "hide" || items.some(it => userLayerOf(it)?.vis === "hide");
  pushHistory();
  assignUserLayer(items, layer?.id);
  if (refresh3D) S.dirty3D = true;
  userChanged();
  return true;
}

function fillItemLayer() {
  const items = selectedItems();
  if (!items.length) return;
  const anchor = S.sel.kind === "item"
    ? document.querySelector("#itemProps .face-toggle")?.closest("label")
    : document.getElementById("selname_items");
  if (!anchor) return;
  let row = anchor.parentElement.querySelector(".item-layer-row");
  if (!row) {
    row = document.createElement("label");
    row.className = "item-layer-row";
    const input = document.createElement("select");
    input.addEventListener("change", () => {
      if (!applyLayerSelection(selectedItems(), input.value)) fillItemLayer();
    });
    row.append(document.createElement("span"), input);
    anchor.after(row);
  }
  row.dir = layerDirection();
  row.firstElementChild.textContent = t("ul_base");
  const input = row.lastElementChild;
  input.disabled = S.workspace?.role === "viewer";
  fillLayerSelect(input, items);
}

export function openLayerChooser() {
  const items = selectedItems();
  if (!items.length || S.workspace?.role === "viewer" || document.querySelector(".item-layer-chooser[open]")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "pro-dialog item-layer-chooser";
  dialog.style.maxWidth = "20rem";
  dialog.style.marginInline = "auto";
  dialog.dir = layerDirection();
  dialog.setAttribute("aria-label", t("ul_assign"));
  const form = document.createElement("form");
  const title = document.createElement("h2");
  title.textContent = t("ul_assign");
  const input = document.createElement("select");
  input.setAttribute("aria-label", t("ul_base"));
  input.style.width = "100%";
  input.autofocus = true;
  fillLayerSelect(input, items);

  const actions = document.createElement("div");
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = t("cancel");
  cancel.onclick = () => dialog.close();
  const apply = document.createElement("button");
  apply.type = "submit";
  apply.textContent = t("ul_apply");
  const syncApply = () => { apply.disabled = input.value === "mixed"; };
  syncApply();
  input.addEventListener("change", syncApply);
  actions.append(cancel, apply);
  form.append(title, input, actions);
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (apply.disabled) return;
    dialog.close();
    applyLayerSelection(items, input.value);
  });
  dialog.append(form);
  dialog.addEventListener("keydown", event => event.stopPropagation());
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

if (typeof window !== "undefined") {
  window.addEventListener("planner-props", fillItemLayer);
  window.addEventListener("layers:changed", fillItemLayer);
}
