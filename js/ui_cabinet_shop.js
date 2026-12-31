/* The workshop tools dialog: saw cuts, assembly sheets, part labels, order
   workbook, hardware prices and the per-cabinet checks (js/ui_cabinet_shop_checks.js).
   Opened from the cut plan and from the cabinet designer. */
import { canEditPlan, S } from "./state.js";
import { pushHistory } from "./history.js";
import { specOf } from "./cabinet.js";
import { quote, cabinetOrderName } from "./nest.js";
import { shopT, shopRTL } from "./cabinet_shop_strings.js";
import { sheetCuts, cutSequence } from "./cabinet/saw_cuts.js";
import { cabinetPanelLayoutIds } from "./cabinet_production_parts.js";
import { esc, mmOf, cutDiagramSVG, cutHead, cutRows, cutSequenceHTML, sheetTitle } from "./cabinet/shop_doc.js";
import { bandingText, panelSize, partLabelsHTML, labelPayload } from "./cabinet/part_labels.js";
import { assemblyModel, assemblyHTML, assemblySectionHTML } from "./cabinet/assembly_sheet.js";
import { orderSheets, xlsxBytes } from "./cabinet/order_workbook.js";
import { hangingLoad } from "./cabinet/wall_hanging.js";
import { hangingInputs } from "./cabinet/shop_checks.js";
import { layoutCab } from "./cabinet.js";
import { hardwareList } from "./cabinet/pricing.js";
import { qrSVG } from "./qr_code.js";
import { fillClient, fillInstall } from "./ui_cabinet_shop_docs.js";
import { fillPrices, fillSag, fillDrawers, fillWall, fillDelivery } from "./ui_cabinet_shop_checks.js";

const TABS = [["cuts", "tabCuts"], ["assembly", "tabAssembly"], ["labels", "tabLabels"], ["order", "tabOrder"], ["prices", "tabPrices"],
  ["sag", "tabSag"], ["drawers", "tabDrawers"], ["wall", "tabWall"], ["delivery", "tabDelivery"], ["install", "tabInstall"], ["client", "tabClient"]];
const PER_CABINET = ["assembly", "sag", "drawers", "wall", "delivery", "install", "client"];
let state = null;

export const node = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};
export function button(host, label, action, cls) {
  const b = node("button", cls || "cs-btn", label);
  b.type = "button";
  b.addEventListener("click", action);
  host.appendChild(b);
  return b;
}
export function field(host, label, control) {
  const row = node("label", "cs-field");
  row.append(node("span", null, label), control);
  host.appendChild(row);
  return control;
}
export function selectBox(options, value, onChange) {
  const s = node("select");
  for (const [v, text] of options) {
    const o = node("option", null, text);
    o.value = v;
    s.appendChild(o);
  }
  s.value = value;
  s.addEventListener("change", () => onChange(s.value));
  return s;
}
export function tableEl(head, rows) {
  const wrap = node("div", "cs-scroll"), t = node("table", "cs-table");
  const tr = node("tr");
  head.forEach(h => tr.appendChild(node("th", null, h)));
  t.appendChild(tr);
  rows.forEach(r => {
    const line = node("tr");
    r.forEach(c => line.appendChild(node("td", null, c)));
    t.appendChild(line);
  });
  wrap.appendChild(t);
  return wrap;
}
export function download(name, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = node("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function printHTML(html) {
  document.getElementById("csPrintFrame")?.remove();
  const frame = node("iframe", "cs-print-frame");
  frame.id = "csPrintFrame";
  frame.addEventListener("load", () => { frame.contentWindow.focus(); frame.contentWindow.print(); });
  frame.srcdoc = html;
  document.body.appendChild(frame);
}
export function printButtons(host, name, make) {
  const bar = node("div", "cs-actions");
  button(bar, shopT("print"), () => printHTML(make()), "cs-btn btn-accent");
  button(bar, shopT("download"), () => download(name + ".html", make(), "text/html;charset=utf-8"));
  host.appendChild(bar);
}

/* One undoable edit of the design; the cabinet designer records its own step
   when it hears cabStockChanged. */
function edit(change) {
  if (!canEditPlan()) return;
  if (!state.fromDesigner) pushHistory();
  change();
  S.dirty3D = true;
  window.dispatchEvent(new Event("cabStockChanged"));
  state.onEdit?.();
  render();
}

function cabinets() {
  const list = state.items().filter(it => it && (it.cab || it.type === "cabsys"));
  list.forEach(specOf);
  return list;
}
const nameOf = cabinetOrderName;

function compute() {
  const list = cabinets();
  state.list = list;
  if (!list.includes(state.current)) state.current = list[0] || null;
  state.q = list.length ? quote(list, state.opt) : null;
}

/* ---- tabs that work on the whole job ---- */
function fillCuts(host) {
  const sequence = cutSequence(state.q.nest), opt = state.q.nest.opt;
  host.appendChild(node("p", "cs-note", shopT("kerfTrim", { k: mmOf(opt.kerf), t: mmOf(opt.trim) }) + ". " + shopT("fenceHelp")));
  if (!sequence.ok) {
    const warn = node("div", "cs-warn");
    warn.appendChild(node("p", null, shopT("notGuillotine", { n: sequence.sheets.filter(s => !s.ok).length })));
    button(warn, shopT("useGuillotine"), () => {
      state.opt.algorithm = "guillotine";
      state.onOption?.("algorithm", "guillotine");
      render();
    }, "cs-btn btn-accent");
    host.appendChild(warn);
  }
  const cuts = sequence.sheets.reduce((n, s) => n + s.cuts.length, 0);
  const metres = sequence.sheets.reduce((n, s) => n + s.cuts.reduce((m, c) => m + c.length, 0), 0) / 100;
  host.appendChild(node("p", "cs-strong", shopT("totalCuts", { n: cuts, m: metres.toFixed(1) })));
  printButtons(host, "saw-cuts", () => cutSequenceHTML(sequence, opt));
  for (const entry of sequence.sheets) {
    const box = node("section", "cs-card");
    box.appendChild(node("h4", null, sheetTitle(entry)));
    const art = node("div", "cs-drawing");
    art.innerHTML = cutDiagramSVG(entry); // built from numbers and escaped labels
    box.appendChild(art);
    if (entry.ok) box.appendChild(tableEl(cutHead(), cutRows(entry).map(r => r.map(String))));
    else box.appendChild(node("p", "cs-warn", shopT("notGuillotine", { n: 1 })));
    host.appendChild(box);
  }
}

function fillLabels(host) {
  const panels = state.q.nest.panels;
  host.appendChild(node("p", "cs-note", shopT("labelCount", { n: panels.length })));
  printButtons(host, "part-labels", () => partLabelsHTML(panels));
  const grid = node("div", "cs-labels");
  // a preview only; printing and download include every label
  for (const p of panels.slice(0, 12)) {
    const card = node("div", "cs-label"), art = node("div");
    art.innerHTML = qrSVG(labelPayload(p), 22);
    const text = node("div");
    text.append(node("b", null, "#" + p.no), node("div", null, p.item), node("div", null, panelSize(p) + " mm"), node("div", null, shopT("banding") + ": " + bandingText(p)));
    card.append(art, text);
    grid.appendChild(card);
  }
  host.appendChild(grid);
}

function fillOrder(host) {
  host.appendChild(node("p", "cs-note", shopT("orderHelp")));
  const sheets = orderSheets(state.q);
  const bar = node("div", "cs-actions");
  button(bar, shopT("orderDownload"), () => download("cabinet-order.xlsx", xlsxBytes(orderSheets(state.q)), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"), "cs-btn btn-accent");
  host.appendChild(bar);
  for (const sheet of sheets) {
    host.appendChild(node("h4", null, sheet.name + " (" + (sheet.rows.length - 1) + ")"));
    host.appendChild(tableEl(sheet.rows[0], sheet.rows.slice(1, 9).map(r => r.map(v => String(v ?? "")))));
  }
}

function numbersFor(item) {
  const index = state.q.items.indexOf(item), numbers = new Map();
  for (const p of state.q.nest.panels) if (p.itemIx === index) numbers.set(p.partId, p.no);
  return numbers;
}
function fixingsFor(item) {
  const layout = layoutCab(item);
  return hangingLoad({ ...hangingInputs(item, layout, hardwareList(item, layout)), ...item.cab.wallHang }).count;
}
function modelFor(item) {
  return assemblyModel(item, state.list, numbersFor(item), item.cab.elev > 0 ? fixingsFor(item) : 0);
}

function fillAssembly(host) {
  const model = modelFor(state.current);
  printButtons(host, "assembly-sheet", () => assemblyHTML([modelFor(state.current)], nameOf));
  const art = node("div", "cs-sheet-preview");
  art.innerHTML = assemblySectionHTML(model, nameOf(model.item)); // escaped in assembly_sheet.js
  host.appendChild(art);
}

const FILL = { cuts: fillCuts, assembly: fillAssembly, labels: fillLabels, order: fillOrder, prices: fillPrices, sag: fillSag, drawers: fillDrawers, wall: fillWall, delivery: fillDelivery, install: fillInstall, client: fillClient };

function render() {
  const root = state.root, body = root.querySelector(".cs-body"), top = body.scrollTop;
  compute();
  root.dir = shopRTL() ? "rtl" : "ltr";
  root.querySelector(".cs-title").textContent = shopT("workshop");
  const tabs = root.querySelector(".cs-tabs");
  tabs.replaceChildren();
  for (const [id, key] of TABS) {
    const b = button(tabs, shopT(key), () => { state.tab = id; body.scrollTop = 0; render(); }, "cs-tab" + (state.tab === id ? " on" : ""));
    b.dataset.tab = id;
    b.setAttribute("aria-pressed", String(state.tab === id));
  }
  body.replaceChildren();
  if (!state.current && state.tab !== "prices") {
    body.appendChild(node("p", "cs-note", shopT("noCabinet")));
    return;
  }
  if (PER_CABINET.includes(state.tab) && state.list.length > 1) {
    const pick = selectBox(state.list.map((it, i) => [String(i), i + 1 + " · " + nameOf(it)]), String(state.list.indexOf(state.current)), v => {
      state.current = state.list[+v];
      render();
    });
    field(body, shopT("cabinet"), pick);
  }
  try {
    FILL[state.tab](body, { q: state.q, item: state.current, list: state.list, opt: state.opt, edit, render });
  } catch (error) {
    console.error(error);
    body.appendChild(node("p", "cs-warn", String(error.message || error)));
  }
  body.scrollTop = top;
}

function onKey(e) {
  if (e.key !== "Escape" || !state) return;
  // this sits on top of the cut plan and the designer, which also use Escape
  e.stopImmediatePropagation();
  e.preventDefault();
  closeCabinetShop();
}

export function closeCabinetShop() {
  if (!state) return;
  window.removeEventListener("keydown", onKey, true);
  state.root.remove();
  document.getElementById("csPrintFrame")?.remove();
  state = null;
}

/* {items: () => cabinet items, current, opt: nesting options, tab,
    fromDesigner, onEdit, onOption} */
export function openCabinetShop(options) {
  closeCabinetShop();
  const root = node("div");
  root.id = "cabShop";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  const card = node("div", "cs-card-main"), head = node("div", "cs-head");
  head.appendChild(node("h3", "cs-title"));
  button(head, shopT("close"), closeCabinetShop, "cs-btn cs-close");
  card.append(head, node("div", "cs-tabs"), node("div", "cs-body"));
  root.appendChild(card);
  document.body.appendChild(root);
  state = { ...options, opt: { ...options.opt }, root, tab: options.tab || "cuts", current: options.current || null };
  window.addEventListener("keydown", onKey, true);
  render();
  root.querySelector(".cs-close").focus();
}
