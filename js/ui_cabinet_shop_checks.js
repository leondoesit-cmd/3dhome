/* The workshop dialog's price list and per-cabinet checks: shelf sag, drawer
   boxes, wall hanging and delivery. Settings that belong to the design are kept
   on the cabinet spec, so they save with the project and undo. */
import { S } from "./state.js";
import { ceilingHeight } from "./elevation.js";
import { toDisp, fromDisp, unitLabel } from "./display_units.js";
import { HW, cabRun, layoutCab } from "./cabinet.js";
import { shopT } from "./cabinet_shop_strings.js";
// lengths read in the cabinet unit, like the fields beside them
import { desLen } from "./cabinet_design_strings.js";
import { node, button, field, selectBox, tableEl, download } from "./ui_cabinet_shop.js";
import { LOAD_CLASSES, SUPPORTS, sagSettings } from "./cabinet/shelf_sag.js";
import { cabinetSag, hangingInputs, deliveryUnit, sagFixText, mm1 } from "./cabinet/shop_checks.js";
import { RUNNER_FAMILIES, drawerParams } from "./cabinet/drawer_box.js";
import { WALL_TYPES, hangingLoad } from "./cabinet/wall_hanging.js";
import { checkDelivery } from "./cabinet/delivery.js";
import { parsePriceCSV, importPrices, clearPrices, priceInfo, priceList, setRate } from "./cabinet/hardware_prices.js";
import { hardwareList } from "./cabinet/pricing.js";

const layoutOf = (item, list) => layoutCab(item, cabRun(item, list));

function numberInput(value, onChange, step = "any") {
  const i = node("input");
  i.type = "number";
  i.step = step;
  i.min = "0";
  i.value = String(value);
  i.addEventListener("change", () => { const v = Number(i.value); if (i.value.trim() && Number.isFinite(v)) onChange(v); });
  return i;
}
// a length shown in the user's cabinet unit, stored in cm
function lengthField(host, label, cm, onChange) {
  const input = numberInput(Number(toDisp(cm, "cabinet").toFixed(3)), v => onChange(fromDisp(v, "cabinet")));
  input.step = "any";
  field(host, label + " (" + unitLabel("cabinet") + ")", input);
  return input;
}

/* ---- hardware prices ---- */
const HW_GROUP = { hinge: "hinge", slide: "slide", rail: "rail", handle: "handle" };
function articleCodes() {
  const codes = [];
  for (const group of Object.values(HW_GROUP)) for (const key of Object.keys(HW[group])) codes.push(group + "." + key);
  return codes.concat(["leg", "pin", "bracket", "pushLatch", "slidingKit", "basket", "hamper", "trouser", "safe", "tvBracket", "grommet", "led", "mirrorInside", "lock", "ventGrille"]);
}

export function fillPrices(host, { q, render }) {
  host.appendChild(node("p", "cs-note", shopT("pricesHelp")));
  const bar = node("div", "cs-actions"), file = node("input"), status = node("p", "cs-strong");
  file.type = "file";
  file.accept = ".csv,text/csv";
  file.hidden = true;
  file.addEventListener("change", async () => {
    if (!file.files[0]) return;
    const { prices, errors } = parsePriceCSV(await file.files[0].text());
    importPrices(prices);
    const errorText = errors.map(e => e.line + " (" + shopT({ article: "errArticle", price: "errPrice", date: "errDate" }[e.code]) + ")").join(", ");
    render();
    const after = document.querySelector("#cabShop .cs-status");
    if (after) after.textContent = shopT("imported", { n: Object.keys(prices).length }) + (errors.length ? " " + shopT("importErrors", { list: errorText }) : "");
  });
  button(bar, shopT("importCsv"), () => file.click(), "cs-btn btn-accent");
  button(bar, shopT("template"), () => {
    const rows = (q?.hardware || []).map(r => r.key).filter(Boolean);
    const all = [...new Set([...rows, ...articleCodes()])];
    download("hardware-prices.csv", "article,price,currency,date,supplier\r\n" + all.map(c => c + ",,ILS,,").join("\r\n"), "text/csv;charset=utf-8");
  });
  button(bar, shopT("clearPrices"), () => { clearPrices(); render(); });
  bar.appendChild(file);
  status.classList.add("cs-status");
  status.setAttribute("role", "status");
  host.append(bar, status);
  const list = priceList();
  const foreign = [...new Set(Object.values(list.prices).map(p => p.currency).filter(c => c && !["ILS", "NIS", "₪"].includes(c)))];
  for (const c of foreign) field(host, shopT("rateFor", { c }), numberInput(list.rates[c] || "", v => { setRate(c, v); render(); }));
  const used = new Map((q?.hardware || []).map(r => [r.key, r]));
  const rows = [...used.values()].map(r => {
    const info = priceInfo(r.key, r.unit);
    return [r.key, r.label, String(r.qty), "₪" + info.unit.toFixed(2), info.row?.date || "", shopT("st_" + info.status)];
  });
  host.appendChild(tableEl(["article", "item", "qty", "unitPrice", "", "priceSource"].map(k => (k ? shopT(k) : "")), rows));
}

/* ---- shelf sag ---- */
export function fillSag(host, { item, list, edit }) {
  const set = sagSettings(item.cab);
  host.appendChild(node("p", "cs-note", shopT("sagHelp")));
  const change = patch => edit(() => { item.cab.sag = { ...sagSettings(item.cab), ...patch }; });
  field(host, shopT("loadClass"), selectBox(Object.keys(LOAD_CLASSES).map(k => [k, shopT("load_" + k)]), set.load, v => change({ load: v })));
  field(host, shopT("support"), selectBox(Object.keys(SUPPORTS).map(k => [k, shopT("support_" + k)]), set.support, v => change({ support: v })));
  field(host, shopT("limit"), selectBox([150, 200, 250, 300].map(n => [String(n), "L/" + n]), String(set.limit), v => change({ limit: +v })));
  const report = cabinetSag(layoutOf(item, list));
  if (!report.length) return host.appendChild(node("p", "cs-note", shopT("noShelves")));
  host.appendChild(tableEl([shopT("column"), shopT("span"), shopT("thickness"), shopT("deflection"), shopT("allowed"), shopT("fix")],
    report.map(r => [String(r.col + 1), desLen(r.span), String(Math.round(r.t * 100) / 10), mm1(r.final), mm1(r.limit),
      r.ok ? "✓ " + shopT("ok") : r.fixes.map(sagFixText).join("; ") || shopT("fixNone")])));
}

/* ---- drawer boxes ---- */
export function fillDrawers(host, { item, list, edit }) {
  host.appendChild(node("p", "cs-note", shopT("drawersHelp")));
  const spec = item.cab.drawerBox;
  field(host, shopT("family"), selectBox([["", shopT("fam_none")], ["side", shopT("fam_side")], ["under", shopT("fam_under")]], spec?.family || "", v => edit(() => {
    if (!v) { delete item.cab.drawerBox; return; }
    item.cab.drawerBox = { family: v, params: {} };
    item.cab.hw = { ...item.cab.hw, slide: RUNNER_FAMILIES[v].slide };
  })));
  const layout = layoutOf(item, list);
  const rows = [], count = layout.cols.reduce((n, c) => n + c.secs.reduce((m, s) => m + (s.drawers?.length || 0), 0), 0);
  if (!count) return host.appendChild(node("p", "cs-note", shopT("noDrawers")));
  if (!spec) return;
  const params = drawerParams(spec.family, spec.params), grid = node("div", "cs-grid");
  for (const [key, value] of Object.entries(params)) {
    const input = lengthField(grid, shopT("p_" + key), value / 10, cm => edit(() => {
      item.cab.drawerBox.params = { ...item.cab.drawerBox.params, [key]: Math.round(cm * 100) / 10 };
    }));
    input.dataset.param = key;
  }
  host.appendChild(grid);
  const r = v => String(Math.round(v * 10) / 10);
  layout.cols.forEach((col, ci) => col.secs.forEach(cell => (cell.drawers || []).forEach(dr => {
    const box = dr.runner;
    if (!box) return;
    const open = r((col.x1 - col.x0) * 10) + "×" + r((dr.y1 - dr.y0 + item.cab.gap) * 10);
    const front = r((col.x1 - col.x0 - item.cab.gap) * 10) + "×" + r((dr.y1 - dr.y0) * 10);
    if (!box.ok) return rows.push([String(ci + 1), open, box.issues.map(i => shopT("d_" + i)).join("; "), "", "", "", ""]);
    rows.push([String(ci + 1), open, String(box.nominal), r(box.outer) + "×" + r(box.height) + "×" + r(box.length),
      r(box.bottom.width) + "×" + r(box.bottom.length) + "×" + box.bottom.t, front, r(box.drilling.y) + " · " + box.drilling.x.join(", ")]);
  })));
  host.appendChild(tableEl(["column", "opening", "runnerLen", "boxSize", "bottomSize", "frontSize", "drillAt"].map(k => shopT(k) + (k === "column" ? "" : " (" + shopT("mm") + ")")), rows));
}

/* ---- wall hanging ---- */
export function fillWall(host, { item, list, edit }) {
  host.appendChild(node("p", "cs-warn", shopT("wallHelp")));
  if (!(item.cab.elev > 0)) host.appendChild(node("p", "cs-note", shopT("wallNotHung")));
  const set = item.cab.wallHang || {};
  const change = patch => edit(() => { item.cab.wallHang = { ...item.cab.wallHang, ...patch }; });
  const wall = WALL_TYPES[set.wall] ? set.wall : "block";
  field(host, shopT("wallType"), selectBox(Object.keys(WALL_TYPES).map(k => [k, shopT("w_" + k)]), wall, v => change({ wall: v, rating: null })));
  const layout = layoutOf(item, list);
  const result = hangingLoad({ ...hangingInputs(item, layout, hardwareList(item, layout)), ...set, wall });
  field(host, shopT("rating"), numberInput(result.rating, v => change({ rating: v })));
  field(host, shopT("safety"), numberInput(result.safety, v => change({ safety: v })));
  const kg = v => v.toFixed(1);
  host.appendChild(tableEl([shopT("emptyKg"), shopT("contentsKg"), shopT("totalKg"), shopT("tensionKg")], [[kg(result.empty), kg(result.contents), kg(result.total), kg(result.tension)]]));
  // a unit on the floor gets no fixing count: it is not carried by the wall
  if (!(item.cab.elev > 0)) return;
  host.appendChild(node("p", "cs-strong", shopT("fixCount") + ": " + shopT("fixResult", { n: result.count, f: shopT("f_" + result.fixing) })));
  if (result.heavy) host.appendChild(node("p", "cs-warn", shopT("wallHeavy")));
}

/* ---- delivery ---- */
const DELIVERY_STORE = "modelforge.cabinet.delivery";
function planLimits() {
  const doors = (S.openings || []).filter(o => (o.type === "door" || o.type === "passage") && !(o.sill > 0) && o.width > 0);
  const stairs = (S.items || []).filter(i => i.type === "stairs").map(i => Math.min(i.w, i.d));
  return {
    ceiling: ceilingHeight() || 250,
    doorW: doors.length ? Math.min(...doors.map(o => o.width)) : 80,
    doorH: 200, stairW: stairs.length ? Math.min(...stairs) : 0, turn: stairs.length > 0,
  };
}
function savedLimits() {
  try { return JSON.parse(localStorage.getItem(DELIVERY_STORE) || "{}"); } catch { return {}; }
}

export function fillDelivery(host, { item, list, render }) {
  host.appendChild(node("p", "cs-note", shopT("deliveryHelp")));
  const limits = { ...planLimits(), ...savedLimits() };
  const store = patch => {
    try { localStorage.setItem(DELIVERY_STORE, JSON.stringify({ ...savedLimits(), ...patch })); } catch { /* not remembered */ }
    render();
  };
  for (const key of ["ceiling", "doorW", "doorH", "stairW"]) lengthField(host, shopT(key), limits[key], v => store({ [key]: v })).dataset.limit = key;
  const turn = node("input");
  turn.type = "checkbox";
  turn.checked = !!limits.turn;
  turn.addEventListener("change", () => store({ turn: turn.checked }));
  field(host, shopT("turn"), turn);
  const unit = deliveryUnit(item, layoutOf(item, list)), result = checkDelivery(unit, limits);
  host.appendChild(node("p", null, shopT("unitSize", { w: desLen(unit.w), h: desLen(unit.h), d: desLen(unit.d), g: desLen(result.diagonal) })));
  if (result.ok) return host.appendChild(node("p", "cs-strong", "✓ " + shopT("deliveryOk")));
  for (const issue of result.issues) host.appendChild(node("p", "cs-warn", shopT("dl_" + issue.code, { n: desLen(issue.need), h: desLen(issue.have) })));
  host.appendChild(node("h4", null, shopT("suggest")));
  const ul = node("ul");
  for (const option of result.options) {
    const key = option.kind === "columns" ? "w" : "h";
    ul.appendChild(node("li", null, shopT("sp_" + option.kind, { n: option.boxes.length, list: option.boxes.map(b => desLen(b[key])).join(", ") })));
  }
  host.appendChild(ul);
}
