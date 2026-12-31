/* Project report dialog: cost estimate, finish quantities, room schedule, and
   acoustics and daylight, with the editable rates and assumptions. */
import { canEditPlan, S } from "../state.js";
import { uiDir } from "../text_dir.js";
import { onAfterRestore, pushHistory } from "../history.js";
import { getLang } from "../i18n.js";
import { fmtAreaM2, fmtLen } from "../display_units.js";
import { markEstimate, quantText as q } from "../quant_strings.js";
import { finishText } from "../room_finishes_strings.js";
import { estimateSettings, withCurrency, CURRENCIES } from "./settings.js";
import { roomQuantities } from "./finishes.js";
import { estimateCSV } from "./estimate.js";
import { roomAcoustics } from "./acoustics.js";
import { roomDaylight } from "./daylight.js";
import { reportStoreys, finishRows, currentEstimate, roomScheduleCSV, quantitiesCSV, downloadCSV } from "./report.js";
import { roomTitle, finishLabel, wallFinishLabel, storeyLabel } from "./labels.js";
import { toggleDaylightMap, daylightMapShown } from "./plan_daylight.js";

const TABS = ["Cost", "Qty", "Rooms", "Comfort"];
const view = { tab: "Cost", scope: "all", open: false };

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function table(head, rows, foot) {
  const node = el("table"), thead = node.createTHead().insertRow();
  head.forEach((h) => thead.appendChild(el("th", h)));
  const body = node.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const cell of row) {
      const td = tr.insertCell();
      if (cell instanceof Node) td.appendChild(cell);
      else td.appendChild(el("bdi", cell));
      if (typeof cell === "number" || /^[-\d.,₪$€£ ]+$/.test(String(cell))) td.className = "qt-num";
    }
  }
  if (foot) {
    const tr = node.createTFoot().insertRow();
    foot.forEach((cell) => { tr.insertCell().textContent = cell; });
  }
  const wrap = el("div", null, "qt-table");
  wrap.appendChild(node);
  return wrap;
}

const money = (value, currency) => CURRENCIES[currency] + " " + Math.round(value).toLocaleString("en-US");
const num = (value, digits = 2) => value == null ? q("unresolved") : Number(value).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const area = (m2) => m2 == null ? q("unresolved") : fmtAreaM2(m2, { suffix: true });
const len = (cm) => fmtLen(cm, { domain: "rooms", suffix: true });

/* Settings are part of the project: one undo step per change. */
function saveSettings(next) {
  if (!canEditPlan()) return;
  pushHistory();
  S.workspace = { ...S.workspace, estimate: next };
  render();
}

function field(label, value, onChange, { type = "number", step = "any", min = "0" } = {}) {
  const row = el("label", null, "qt-field"), input = el("input");
  input.type = type;
  if (type === "checkbox") input.checked = !!value;
  else Object.assign(input, { step, min, value: String(value) });
  input.onchange = () => onChange(type === "checkbox" ? input.checked : Number(input.value));
  row.append(el("span", label), input);
  return row;
}

function ratesPanel(settings) {
  const panel = el("details", null, "qt-settings");
  panel.open = view.open;
  panel.ontoggle = () => { view.open = panel.open; };
  panel.append(el("summary", q("settings")), el("p", q("indicative"), "qt-note"));
  const grid = el("div", null, "qt-grid");
  const currencyRow = el("label", null, "qt-field"), select = el("select");
  Object.keys(CURRENCIES).forEach((c) => select.add(new Option(c + " " + CURRENCIES[c], c)));
  select.value = settings.currency;
  select.onchange = () => saveSettings(withCurrency(settings, select.value));
  currencyRow.append(el("span", q("currency")), select);
  grid.append(currencyRow, field(q("fx"), settings.fx, (v) => saveSettings({ ...settings, fx: v })));
  for (const [key, value] of Object.entries(settings.rates))
    grid.append(field(q("rate_" + key), value, (v) => saveSettings({ ...settings, rates: { ...settings.rates, [key]: v } })));
  for (const [key, value] of Object.entries(settings.waste))
    grid.append(field(q("waste_" + key), value, (v) => saveSettings({ ...settings, waste: { ...settings.waste, [key]: v } })));
  for (const key of ["coats", "coverage", "tileW", "tileD"])
    grid.append(field(q(key), settings[key], (v) => saveSettings({ ...settings, [key]: v })));
  grid.append(field(q("paintCeiling"), settings.paintCeiling, (v) => saveSettings({ ...settings, paintCeiling: v }), { type: "checkbox" }));
  panel.append(grid);
  return panel;
}

function roomRows(storeys, make) {
  const many = storeys.length > 1;
  const rows = [];
  for (const storey of storeys) for (const room of storey.rooms) {
    const name = roomTitle(room) + (room.reference ? " *" : "");
    rows.push([many ? storeyLabel(storey) + " · " + name : name, ...make(room, storey)]);
  }
  return rows;
}

function costTab(body, storeys, settings) {
  const estimate = currentEstimate(view.scope, storeys);
  body.append(table([q("colCategory"), q("colItem"), q("colQty"), q("colUnit"), q("colRate"), q("colTotal")],
    estimate.lines.map((l) => [q("cat_" + l.category), l.label, num(l.qty), q("unit_" + l.unit), num(l.rate), money(l.cost, estimate.currency)]),
    ["", q("total"), "", "", "", money(estimate.total, estimate.currency)]));
  const totals = el("ul", null, "qt-totals");
  for (const [category, value] of Object.entries(estimate.totals)) {
    const li = el("li");
    li.append(el("span", q("cat_" + category)), el("b", money(value, estimate.currency)));
    totals.append(li);
  }
  body.prepend(totals);
  if ((S.workspace?.floors?.length || 0) > 1) body.append(el("p", q("infraActiveOnly"), "qt-note"));
  body.append(ratesPanel(settings));
  return () => downloadCSV("estimate.csv", estimateCSV(currentEstimate(view.scope)));
}

function wallFinishSelect(room, storey) {
  if (!storey.active || room.outdoor) return wallFinishLabel(room.outdoor ? "none" : room.wallFinish);
  const select = el("select");
  for (const id of ["paint", "tile", "none"]) select.add(new Option(wallFinishLabel(id), id));
  select.value = room.wallFinish;
  select.setAttribute("aria-label", q("colWallFinish"));
  select.onchange = () => {
    if (!canEditPlan()) return;
    pushHistory();
    S.roomMeta[room.key] = { ...S.roomMeta[room.key], cx: room.center.x, cz: room.center.z, wallFinish: select.value };
    render();
  };
  return select;
}

function quantityTab(body, storeys, settings) {
  body.append(table([q("colRoom"), q("colWallFinish"), q("colNet"), q("colWithWaste"), q("colTiles"), q("colWallNet"), q("colLitres"), q("colWallTile"), q("colSkirting")],
    roomRows(storeys, (room, storey) => {
      const n = roomQuantities(room, settings);
      const floor = value => markEstimate(num(value), n.estimated);
      const tiles = n.tiles == null ? q("unresolved") : ["tile", "stone"].includes(n.family) ? markEstimate(String(n.tiles), n.estimated) : "—";
      return [wallFinishSelect(room, storey), floor(n.floorNet), floor(n.floorWithWaste), tiles,
        num(n.wallNet), markEstimate(num(n.paintLitres, 1), n.paintEstimated), num(n.wallTileWithWaste), num(n.skirtingM)];
    })), el("p", q("qtyNote"), "qt-note"));
  const extras = finishRows(storeys);
  if (extras.length) body.append(el("h3", q("extrasHead")), table([q("colRoom"), q("colItem"), q("colQty"), q("colUnit")],
    extras.map(([storey, room, what, qty, unit]) => [(storeys.length > 1 ? storeyLabel(storey) + " · " : "") + (room ? roomTitle(room) : finishText("faceOut")), what, num(qty), q("unit_" + unit)])));
  body.append(ratesPanel(settings));
  return () => downloadCSV("finish-quantities.csv", quantitiesCSV(storeys, settings));
}

function roomsTab(body, storeys) {
  body.append(table([q("colRoom"), q("colArea"), q("colPerimeter"), q("colHeight"), q("colFloorFinish"), q("colWallFinish")],
    roomRows(storeys, (room) => [markEstimate(area(room.areaM2), room.estimated), len(room.perimeterCm), len(room.heightCm), finishLabel(room.floor),
      wallFinishLabel(room.outdoor ? "none" : room.wallFinish)])));
  const sheet = field(q("sheetOption"), S.workspace?.sheetInfo?.roomSchedule === true, (on) => {
    if (!canEditPlan()) return;
    pushHistory();
    S.workspace = { ...S.workspace, sheetInfo: { ...(S.workspace.sheetInfo || {}), roomSchedule: on } };
    render();
  }, { type: "checkbox" });
  body.append(sheet);
  return () => downloadCSV("room-schedule.csv", roomScheduleCSV(storeys));
}

function comfortTab(body, storeys, settings) {
  const indoor = storeys.map((s) => ({ ...s, rooms: s.rooms.filter((r) => !r.outdoor) }));
  const sound = roomRows(indoor, (room) => {
    const a = roomAcoustics(room);
    const advice = a.extraNeeded > 0.1 ? " — " + q("ac_add", { a: num(a.extraNeeded, 1) }) : "";
    return [num(a.volume, 1), num(a.rt60), num(a.target, 1), q("ac_" + a.verdict) + advice];
  });
  const light = roomRows(indoor, (room, storey) => {
    const d = roomDaylight(storey.scene, room, settings, { cell: 35, patches: 5 });
    return [num(d.wfr * 100, 1) + "% · " + q("wfr_" + d.wfrVerdict), num(d.average, 1) + "%", q("dl_" + d.verdict)];
  });
  const csvRows = () => [[q("colRoom"), q("colVolume"), q("colRt"), q("colTarget"), q("colVerdict"), q("colWfr"), q("colDf"), q("colVerdict")],
    ...sound.map((row, i) => [...row, ...light[i].slice(1)])].map((row) => row.map((c) => `"${String(c).replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`).join(",")).join("\r\n");
  body.append(el("h3", q("acousticsHead")), table([q("colRoom"), q("colVolume"), q("colRt"), q("colTarget"), q("colVerdict")], sound), el("p", q("acNote"), "qt-note"),
    el("h3", q("daylightHead")), table([q("colRoom"), q("colWfr"), q("colDf"), q("colVerdict")], light), el("p", q("dlNote"), "qt-note"));
  const day = settings.daylight;
  const grid = el("div", null, "qt-grid");
  grid.append(field(q("outsideAngle"), day.outsideAngle, (v) => saveSettings({ ...settings, daylight: { ...day, outsideAngle: v } })),
    field(q("glazedDoors"), day.glazedDoors, (v) => saveSettings({ ...settings, daylight: { ...day, glazedDoors: v } }), { type: "checkbox" }),
    field(q("showMap"), daylightMapShown(), (v) => { toggleDaylightMap(v); if (v) document.getElementById("quantDialog")?.close(); }, { type: "checkbox" }));
  body.append(grid);
  return () => downloadCSV("acoustics-daylight.csv", csvRows());
}

function render() {
  const dialog = document.getElementById("quantDialog");
  if (!dialog) return;
  const scroll = dialog.scrollTop;
  dialog.textContent = "";
  dialog.dir = uiDir(getLang());
  dialog.appendChild(el("h2", q("title")));
  const bar = el("div", null, "qt-tabs");
  bar.setAttribute("role", "tablist");
  for (const tab of TABS) {
    const button = el("button", q("tab" + tab));
    button.type = "button";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(view.tab === tab));
    button.onclick = () => { view.tab = tab; render(); };
    bar.appendChild(button);
  }
  dialog.appendChild(bar);
  if ((S.workspace?.floors?.length || 0) > 1) {
    const row = el("label", q("scope") + " "), select = el("select");
    select.add(new Option(q("scopeAll"), "all"));
    select.add(new Option(q("scopeOne"), "one"));
    select.value = view.scope;
    select.onchange = () => { view.scope = select.value; render(); };
    row.appendChild(select);
    dialog.appendChild(row);
  }
  const settings = estimateSettings(S), storeys = reportStoreys(view.scope);
  const body = el("div");
  dialog.appendChild(body);
  let download = null;
  if (!storeys.some((s) => s.rooms.length) && view.tab !== "Cost") body.appendChild(el("p", q("noRooms")));
  else download = ({ Cost: costTab, Qty: quantityTab, Rooms: roomsTab, Comfort: comfortTab })[view.tab](body, storeys, settings);
  for (const [note, applies] of [["refArea", r => r.reference && r.areaM2 != null], ["unresolvedArea", r => r.areaM2 == null]])
    if (storeys.some((s) => s.rooms.some(applies))) body.appendChild(el("p", q(note), "qt-note"));
  const actions = el("div", null, "qt-actions");
  if (download) {
    const button = el("button", q("downloadCsv"));
    button.type = "button";
    button.id = "quantCsv";
    button.onclick = download;
    actions.appendChild(button);
  }
  const close = el("button", q("close"));
  close.type = "button";
  close.onclick = () => dialog.close();
  actions.appendChild(close);
  dialog.appendChild(actions);
  dialog.scrollTop = scroll;
}

// an undo behind the open dialog changes the rates and the plan it prints
onAfterRestore(render);

export function openProjectReport(tab) {
  if (tab) view.tab = tab;
  document.getElementById("quantDialog")?.remove();
  const dialog = document.createElement("dialog");
  dialog.id = "quantDialog";
  dialog.className = "pro-dialog";
  document.body.appendChild(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  render();
  dialog.showModal();
}
