/* The wall types dialog: what a wall is made of, layer by layer, with a cut
   through it. Built-ins are installed as editable copies in the project, so
   changes and new types travel with the file and its floors. */
import { S, canEditPlan } from "./state.js";
import { ensureWallTypes } from "./wall_types.js";
import { pushHistory } from "./history.js";
import { fillProps, openModal, updateCost } from "./ui.js";
import { render2D } from "./plan2d.js";
import { WALL_CATEGORIES, WALL_MATERIALS, categoryLabel, materialLabel, wallTypeName, wallTypeText as T } from "./wall_type_strings.js";

const HEX = /^#[0-9a-f]{6}$/i;
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const field = (text, control) => { const l = el("label", "wt-field"); l.append(el("span", null, text), control); return l; };
/* Known values by name; one written in an older file stays as an option of its own. */
function choice(ids, labelOf, value, change) {
  const s = el("select");
  for (const id of ids.includes(value) ? ids : [value, ...ids]) { const o = el("option", null, labelOf(id)); o.value = id; s.append(o); }
  s.value = value;
  s.addEventListener("change", () => change(s.value));
  return s;
}
const button = (text, icon, run, cls) => { const b = el("button", cls); b.type = "button"; if (icon) b.append(el("i", "ph " + icon)); b.append(text); b.addEventListener("click", run); return b; };

import { guardedWallTool } from "./interaction/wall_edit.js";

export function openWallTypeEditorDialog() {
  ensureWallTypes(S);
  const dialog = openModal(T("title")), draft = JSON.parse(JSON.stringify(S.wallTypes));
  dialog.modal.classList.add("wt-modal");
  const selected = S.sel?.kind === "wall" ? S.sel.ref.wallTypeId : null;
  let type = draft.find((x) => x.id === selected) || draft.find((x) => x.id === "generic") || draft[0];
  const picker = el("select"), name = el("input"), category = el("div"), cut = el("div", "wt-cut"), about = el("p", "wt-about"), rows = el("div", "wt-layers");
  const validThickness = layer => Number.isFinite(layer.thickness) && layer.thickness >= 0.1;
  let thicknessInputs = [];
  name.maxLength = 80;

  const drawPicker = () => { picker.replaceChildren(...draft.map((x) => { const o = el("option", null, wallTypeName(x)); o.value = x.id; return o; })); picker.value = type.id; };
  function drawCut() {
    const bar = el("div", "wt-bar");
    for (const layer of type.layers) { const part = el("i"); part.style.flexGrow = layer.thickness; part.style.background = HEX.test(layer.color || "") ? layer.color : "#d8d3c8"; part.title = materialLabel(layer.material); part.classList.toggle("main", !!layer.main); bar.append(part); }
    cut.replaceChildren(el("span", null, T("outside")), bar, el("span", null, T("inside")));
    if (!type.layers.every(validThickness)) {
      about.textContent = T("invalidThickness");
      return;
    }
    const total = Math.round(type.layers.reduce((n, l) => n + l.thickness, 0) * 100) / 100, used = S.walls.filter((w) => (w.wallTypeId || "generic") === type.id).length;
    about.textContent = T("total", { v: total }) + " · " + T("used", { n: used });
  }
  function layerRow(layer, index) {
    const row = el("div", "wt-layer"), thickness = el("input"), color = el("input"), main = el("input");
    thickness.type = "number"; thickness.min = ".1"; thickness.step = "any"; thickness.value = layer.thickness;
    thicknessInputs.push(thickness);
    thickness.addEventListener("input", () => {
      layer.thickness = thickness.value === "" ? "" : Number(thickness.value);
      drawCut();
    });
    color.type = "color"; color.value = HEX.test(layer.color || "") ? layer.color : "#d8d3c8";
    color.addEventListener("input", () => { layer.color = color.value; drawCut(); });
    main.type = "radio"; main.name = "wall-main-layer"; main.checked = !!layer.main;
    main.addEventListener("change", () => { type.layers.forEach((l, i) => { l.main = i === index; }); drawCut(); });
    const remove = button("", "ph-x", () => {
      type.layers.splice(index, 1);
      if (!type.layers.some((l) => l.main)) type.layers[0].main = true;
      draw();
    }, "wt-remove");
    remove.title = T("remove"); remove.setAttribute("aria-label", T("remove")); remove.disabled = type.layers.length <= 1;
    const mainField = field(T("main"), main); mainField.title = T("mainHint");
    row.append(field(T("material"), choice(WALL_MATERIALS, materialLabel, layer.material || layer.role || "generic-masonry", (v) => { layer.material = v; drawCut(); })),
      field(T("thickness"), thickness), field(T("color"), color), mainField, remove);
    return row;
  }
  function draw() {
    name.value = wallTypeName(type);
    category.replaceChildren(field(T("category"), choice(WALL_CATEGORIES, categoryLabel, type.category || "custom", (v) => { type.category = v; })));
    thicknessInputs = [];
    rows.replaceChildren(...type.layers.map(layerRow));
    drawCut();
  }
  picker.addEventListener("change", () => { type = draft.find((x) => x.id === picker.value) || type; draw(); });
  name.addEventListener("input", () => { if (name.value.trim()) { type.name = name.value.trim(); drawPicker(); } });

  const add = button(T("add"), "ph-plus", () => {
    type.layers.push({ id: "layer-" + Date.now().toString(36), thickness: 2, material: "finish", color: "#ded9cc", role: "finish", main: false });
    draw();
  });
  const duplicate = button(T("duplicate"), "ph-copy", () => {
    const copy = JSON.parse(JSON.stringify(type)), base = "custom-" + Date.now().toString(36);
    copy.id = base;
    for (let n = 2; draft.some((x) => x.id === copy.id); n++) copy.id = base + "-" + n;
    copy.name = T("copy", { name: wallTypeName(type) }); copy.category = "custom";
    draft.push(copy); type = copy; drawPicker(); draw();
  });
  const save = button(T("save"), null, () => {
    thicknessInputs.forEach((input, index) => {
      type.layers[index].thickness = input.value === "" ? "" : Number(input.value);
    });
    const invalid = draft.find(x => !x.layers.every(validThickness));
    if (invalid) {
      if (invalid !== type) {
        type = invalid;
        picker.value = type.id;
        draw();
      } else drawCut();
      thicknessInputs[type.layers.findIndex(layer => !validThickness(layer))].focus();
      return;
    }
    if (JSON.stringify(draft) !== JSON.stringify(S.wallTypes)) {
      if (!canEditPlan()) return;
      const saved = guardedWallTool(()=>{
        pushHistory();
        S.wallTypes = draft;
        ensureWallTypes(S);
        S.dirty3D = true;
        fillProps();
        render2D();
        updateCost();
        return true;
      });
      if (!saved) return;
    }
    dialog.close();
  }, "btn-accent");
  const top = el("div", "wt-top"), about2 = el("div", "wt-names");
  top.append(field(T("type"), picker), duplicate);
  about2.append(field(T("name"), name), category);
  dialog.body.append(top, about2, cut, about, el("h4", "wt-heading", T("layers")), rows, add);
  dialog.actions.append(button(T("cancel"), null, dialog.close), save);
  drawPicker(); draw();
}
