/* Design options dialog: every alternative side by side with a small plan, its
   area, rooms, items and cost, and what it takes to switch, rename, copy,
   promote or delete one. The model is js/design_options.js. */
import { canEditPlan, S } from "./state.js";
import { pushHistory, undo } from "./history.js";
import { captureFloor } from "./floors.js";
import { fmtAreaM2 } from "./display_units.js";
import { flash, openModal } from "./ui.js";
import {
  MAX_OPTIONS, createOption, deleteOption, designOptions, optionStats, renameOption, setMainOption, switchOption,
} from "./design_options.js";
import { toolText } from "./model_tools_strings.js";

const NS = "http://www.w3.org/2000/svg";
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const optionName = (n) => toolText("do_letter", { n: LETTERS[n - 1] || n });
const money = (n) => "₪" + Math.round(n).toLocaleString("en-US");

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
function button(label, run, cls) {
  const b = el("button", cls, label);
  b.type = "button";
  b.onclick = run;
  return b;
}

/* The option's walls and furniture outlines, to scale. */
function planPicture(plan, label) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "do-plan");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  if (!plan) return svg;
  svg.setAttribute("viewBox", plan.box.map((v) => Math.round(v)).join(" "));
  const add = (tag, attrs) => {
    const node = document.createElementNS(NS, tag);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    svg.appendChild(node);
  };
  plan.items.forEach((i) => add("rect", { class: "do-item", x: -i.w / 2, y: -i.d / 2, width: i.w, height: i.d, transform: `translate(${i.x} ${i.z}) rotate(${i.rot})` }));
  plan.walls.forEach((w) => {
    const chord = Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z), r = w.bulge ? chord * (1 + w.bulge ** 2) / (4 * Math.abs(w.bulge)) : 0;
    const to = r ? `A ${r} ${r} 0 ${Math.abs(w.bulge) > 1 ? 1 : 0} ${w.bulge > 0 ? 1 : 0}` : "L";
    add("path", { class: "do-wall", d: `M ${w.a.x} ${w.a.z} ${to} ${w.b.x} ${w.b.z}`, "stroke-width": w.t });
  });
  return svg;
}

const ROWS = [
  ["area", (v) => fmtAreaM2(v), 0.05], ["rooms", String, 0.5], ["items", String, 0.5], ["cost", money, 0.5], ["floors", String, 0.5],
];
function statList(stats, base) {
  const list = el("dl", "do-stats");
  for (const [key, show, step] of ROWS) {
    const value = el("dd", null, show(stats[key]));
    if (base) {
      const d = stats[key] - base[key], same = Math.abs(d) < step;
      const diff = el("small", null, same ? toolText("do_same") : (d > 0 ? "+" : "−") + show(Math.abs(d)));
      diff.title = toolText("do_vsMain");
      value.append(" ", diff);
    }
    list.append(el("dt", null, toolText("do_" + key)), value);
  }
  return list;
}

export function openDesignOptions() {
  const dlg = openModal(toolText("do_title"));
  dlg.modal.classList.add("do-modal");
  const editable = canEditPlan();
  let busy = false;

  async function open(id, name) {
    if (busy) return;
    busy = true;
    dlg.modal.setAttribute("aria-busy", "true");
    pushHistory();
    const ok = await switchOption(id);
    busy = false;
    dlg.modal.removeAttribute("aria-busy");
    if (ok) flash(toolText("do_now", { name }), "success");
    else flash(toolText("do_failed"), "error");
    draw();
  }

  function card(option, stats, base) {
    const box = el("section", "do-card" + (option.active ? " active" : ""));
    box.dataset.option = option.id;
    const head = el("div", "do-head");
    if (option.id) {
      const name = el("input");
      name.type = "text"; name.value = option.name; name.maxLength = 60; name.disabled = !editable;
      name.setAttribute("aria-label", toolText("do_name"));
      name.onchange = () => { pushHistory(); if (!renameOption(option.id, name.value)) name.value = option.name; draw(); };
      head.append(name);
    } else head.append(el("strong", null, option.name));
    if (option.active && option.id) head.append(el("span", "do-badge on", toolText("do_active")));
    if (option.main) head.append(el("span", "do-badge", toolText("do_main")));
    box.append(head, planPicture(stats.plan, option.name), statList(stats, base));
    if (option.id && editable) {
      const row = el("div", "ws-row");
      if (!option.active) row.append(button(toolText("do_open"), () => open(option.id, option.name), "btn-accent"));
      if (!option.main) row.append(button(toolText("do_setMain"), () => { pushHistory(); setMainOption(option.id); draw(); }));
      if (!option.active) row.append(button(toolText("do_delete"), () => {
        if (!window.confirm(toolText("do_confirmDelete", { name: option.name }))) return;
        pushHistory();
        deleteOption(option.id);
        draw();
        flash(toolText("do_delete") + ": " + option.name, "success", { label: toolText("undo"), run: () => { undo(); if (dlg.overlay.isConnected) draw(); } });
      }, "danger"));
      box.append(row);
    }
    return box;
  }

  function draw() {
    captureFloor();
    const known = designOptions();
    const options = known.length ? known : [{ id: "", name: toolText("do_only"), active: true, main: false }];
    const stats = options.map((o) => optionStats(o.id || undefined));
    const mainAt = options.findIndex((o) => o.main);
    const grid = el("div", "do-grid");
    options.forEach((o, i) => { if (stats[i]) grid.append(card(o, stats[i], i !== mainAt ? stats[mainAt] : null)); });
    const add = el("div", "ws-row"), name = el("input");
    name.type = "text"; name.maxLength = 60; name.placeholder = toolText("do_newName");
    name.setAttribute("aria-label", toolText("do_newName"));
    const full = known.length >= MAX_OPTIONS;
    const create = button(toolText("do_new"), () => {
      if (busy) return;
      pushHistory();
      window.dispatchEvent(new Event("design-option-new"));
      if (createOption(name.value, optionName)) flash(toolText("do_now", { name: designOptions().find((o) => o.active).name }), "success");
      draw();
    }, "btn-accent");
    create.id = "do_new";
    name.disabled = create.disabled = full || !editable;
    add.append(name, create);
    if (full) add.append(el("small", null, toolText("do_full", { n: MAX_OPTIONS })));
    dlg.body.replaceChildren(el("p", "t", toolText("do_intro")), grid, add);
  }
  dlg.actions.appendChild(button(toolText("close"), dlg.close));
  draw();
}
