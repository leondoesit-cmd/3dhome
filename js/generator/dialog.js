/* "Generate an apartment": a brief on one side, plans to choose from on the
   other. The thumbnails come from the same planApartment() call the command
   makes, so what is picked is what is built. */
import { canEditPlan, S } from "../state.js";
import { uiDir } from "../text_dir.js";
import { localRoomNames, roomLabel } from "./room_names.js";
import { getLang, t } from "../i18n.js";
import { genText } from "../apartment_gen_strings.js";
import { areaUnitLabel, fmtAreaM2, parseAreaM2 } from "../display_units.js";
import { executeCommand } from "../commands/index.js";
import { currentHistoryId } from "../history.js";
import { UI_COMMAND_HISTORY, flash, openModal, select as selectPlannerObject } from "../ui.js";
import { fitView, render2D } from "../plan2d.js";
import { refreshTree, withoutRoomPrompts } from "../ui_tree.js";
import { renderPanel as refreshMEPPanel } from "../ui_mep.js";
import { saveLayers } from "../layers.js";
import { apartmentGenerateCommand } from "../generator.js";
import { auditApartment } from "../apartment_rules.js";
import { AREA_RANGE, planApartment } from "./plans.js";
import { planThumb } from "./thumb.js";

const PER_PAGE = 6, EXTRAS = ["balcony", "guestWc", "laundry", "storage", "office"];
/* The last brief stays for the session: "another variation" is a reopen away. */
const memory = { bedrooms: "2", bathrooms: "any", area: "", kitchen: "any", style: "any", extras: {}, place: "replace", furnish: true, services: false, first: 1, picked: 0 };

export const layoutArea = layout => layout.rooms.filter(r => r.roomType !== "balcony" && r.roomType !== "terrace").reduce((n, r) => n + (r.x1 - r.x0 - 10) * (r.z1 - r.z0 - 10), 0) / 10000;
/* Isolated, so "73 m²" keeps its order inside a Hebrew line. */
const areaLabel = m2 => "\u2068" + fmtAreaM2(m2, { digits: 0 }) + "\u2069";
export function briefFrom(m, areaM2) {
  const brief = { bedrooms: m.bedrooms === "any" ? null : Number(m.bedrooms), bathrooms: m.bathrooms === "any" ? null : Number(m.bathrooms), kitchen: m.kitchen, style: m.style };
  if (areaM2) brief.area = areaM2;
  for (const key of EXTRAS) if (m.extras[key]) brief[key] = true;
  return brief;
}
const h = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; };

export function openGenerateDialog({ startDocument, prepareDocument } = {}) {
  const dlg = openModal(t("auto_gen")), m = memory;
  dlg.body.parentNode.classList.add("gen-modal");
  dlg.body.classList.add("gen-body");
  dlg.body.dir = uiDir(getLang());
  const form = h("div", "gen-form"), side = h("div", "gen-choices");
  dlg.body.append(form, side);
  let layouts = [], timer = 0;

  const refresh = (reset = true) => { if (reset) { m.first = 1; m.picked = 0; } clearTimeout(timer); timer = setTimeout(draw, 60); };
  function select(key, options) {
    const label = h("label", "gen-field"), el = h("select");
    label.append(h("span", null, genText(key === "place" ? "place" : key)), el);
    for (const [value, text] of options) { const o = h("option", null, text); o.value = value; el.append(o); }
    el.value = m[key];
    el.onchange = () => { m[key] = el.value; if (key !== "place") refresh(); };
    form.append(label);
  }
  const any = ["any", genText("any")];
  select("bedrooms", [any, ["0", genText("studio")], ...["1", "2", "3", "4"].map(n => [n, n])]);
  select("bathrooms", [any, ...["1", "2", "3"].map(n => [n, n])]);
  const areaField = h("label", "gen-field"), area = h("input");
  area.type = "text"; area.inputMode = "decimal"; area.value = m.area; area.placeholder = areaUnitLabel(); area.title = genText("areaHint");
  areaField.append(h("span", null, genText("area")), area);
  area.oninput = () => { m.area = area.value.trim(); refresh(); };
  form.append(areaField);
  select("kitchen", [any, ["open", genText("kitchen_open")], ["closed", genText("kitchen_closed")]]);
  select("style", [any, ...["scandi", "modern", "warm", "classic"].map(s => [s, genText("style_" + s)])]);
  const check = (parent, text, get, set) => {
    const label = h("label", "gen-check"), box = h("input"); box.type = "checkbox"; box.checked = get();
    box.onchange = () => set(box.checked);
    label.append(box, h("span", null, text)); parent.append(label);
  };
  const extras = h("fieldset", "gen-extras"); extras.append(h("legend", null, genText("include")));
  for (const key of EXTRAS) check(extras, genText(key), () => !!m.extras[key], v => { m.extras[key] = v; refresh(); });
  form.append(extras);
  select("place", [["replace", genText("replace")], ["append", genText("append")]]);
  check(form, genText("furnish"), () => m.furnish, v => { m.furnish = v; });
  check(form, genText("services"), () => m.services, v => { m.services = v; });

  const head = h("div", "gen-head"), title = h("strong", null, genText("choose")), nav = h("div", "gen-nav");
  const prev = h("button", null, genText("back")), more = h("button", null, genText("more"));
  prev.type = more.type = "button";
  prev.onclick = () => { m.first = Math.max(1, m.first - PER_PAGE); m.picked = 0; refresh(false); };
  more.onclick = () => { m.first += PER_PAGE; m.picked = 0; refresh(false); };
  nav.append(prev, more); head.append(title, nav);
  const grid = h("div", "gen-grid"), detail = h("div", "gen-detail"), note = h("p", "gen-note");
  grid.setAttribute("role", "radiogroup"); grid.setAttribute("aria-label", genText("choose"));
  note.setAttribute("role", "status");
  side.append(head, grid, detail, note);

  const cancel = h("button", null, t("cancel")), create = h("button", "btn-accent", genText("create"));
  cancel.type = create.type = "button";
  cancel.onclick = dlg.close;
  dlg.actions.append(cancel, create);

  const readArea = () => {
    if (!m.area) return { ok: true, value: null };
    const value = parseAreaM2(m.area), [a, b] = m.bedrooms === "any" ? [AREA_RANGE[0][0], AREA_RANGE.at(-1)[1]] : AREA_RANGE[Number(m.bedrooms)];
    return { ok: Number.isFinite(value) && value >= a && value <= b * 1.1, value, a, b };
  };
  function draw() {
    const size = readArea();
    area.setAttribute("aria-invalid", String(!size.ok));
    grid.replaceChildren(); detail.replaceChildren(); layouts = [];
    prev.disabled = m.first <= 1; more.disabled = !size.ok; create.disabled = true;
    if (!size.ok) { note.textContent = genText("areaBad", { a: areaLabel(size.a), b: areaLabel(size.b) }); return; }
    const brief = briefFrom(m, size.value), seen = new Set();
    for (let seed = m.first; seed < m.first + PER_PAGE; seed++) {
      const layout = planApartment(brief, seed);
      if (layout) layouts.push({ seed, layout, brief });
      seen.add(seed);
    }
    if (!layouts.length) { note.textContent = genText("none"); return; }
    m.picked = Math.min(m.picked, layouts.length - 1);
    layouts.forEach((entry, i) => {
      const card = h("button", "gen-card"), info = { area: areaLabel(layoutArea(entry.layout)), rooms: entry.layout.rooms.filter(r => !["corridor", "entry"].includes(r.roomType)).length };
      card.type = "button"; card.setAttribute("role", "radio"); card.dataset.seed = entry.seed;
      card.append(planThumb(entry.layout), h("span", null, info.area));
      card.setAttribute("aria-label", genText("cardAria", { n: entry.seed, area: info.area, list: entry.layout.rooms.map(r => roomLabel(r.roomType)).join(", ") }));
      card.onclick = () => { m.picked = i; mark(); };
      card.ondblclick = () => { m.picked = i; build(); };
      card.onkeydown = e => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const dir = uiDir(getLang()) === "rtl" && (e.key === "ArrowRight" || e.key === "ArrowLeft") ? -step : step;
        m.picked = (i + dir + layouts.length) % layouts.length; mark(); grid.children[m.picked].focus();
      };
      grid.append(card);
    });
    create.disabled = false;
    mark();
  }
  function mark() {
    [...grid.children].forEach((card, i) => { const on = i === m.picked; card.setAttribute("aria-checked", String(on)); card.tabIndex = on ? 0 : -1; });
    const entry = layouts[m.picked], { layout } = entry;
    detail.replaceChildren(planThumb(layout, { label: r => roomLabel(r.roomType) }));
    detail.title = genText("seedHint");
    note.textContent = genText("seed") + " " + entry.seed + " · " + genText("card", { area: areaLabel(layoutArea(layout)), rooms: layout.rooms.filter(r => !["corridor", "entry"].includes(r.roomType)).length }) + " · " + genText("style_" + layout.style) +
      (layout.missing.length ? " · " + genText("missing", { list: layout.missing.map(roomLabel).join(", ") }) : "");
  }
  async function build() {
    const entry = layouts[m.picked];
    if (!entry) return;
    const replace = m.place === "replace";
    if (startDocument && !canEditPlan()) return;
    if (replace && prepareDocument && !await prepareDocument()) return;
    dlg.close();
    const result = executeCommand(apartmentGenerateCommand, { size: "random", seed: entry.seed, brief: entry.brief, roomNames: localRoomNames(entry.layout), replace, replaceInfrastructure: replace, infrastructure: m.services, furnish: m.furnish },
      { domain: "planner", state: S, history: UI_COMMAND_HISTORY, version: { current: currentHistoryId },
        services: { beforeCommandBatchApply: replace ? startDocument : undefined } }, { label: t("ag_generated") });
    if (!result.ok) { flash(result.reason === "PROTECTED_STRUCTURE" ? t("redesign_protected") : genText("failed"), "error"); return; }
    refreshMEPPanel();
    if (m.services) showServices();
    if (S.viewAxis !== "top") S.viewAxis = "top";
    if (m.services && typeof window.__setViewMode === "function") window.__setViewMode("plan");
    selectPlannerObject(null); S.dirty3D = true;
    render2D();
    withoutRoomPrompts(refreshTree); // the generator names its own rooms
    fitView();
    const warnings = result.results[0].warnings;
    const audit = auditApartment(S);
    const messages = warnings.map(w=>t(w.reason,{room:w.room}));
    messages.push(audit.errors ? genText("issues", { n: audit.errors }) : genText("done", { n: audit.warnings }));
    flash(messages.join(" "), warnings.length || audit.errors ? "error" : "success");
  }
  create.onclick = build;
  draw();
  grid.querySelector('[aria-checked="true"]')?.focus();
}
/* A generated service drawing should be legible at once: it becomes the work
   set over a ghosted plan, seen from above. */
function showServices() {
  S.workSet = "mep"; S.workSetPinned = true;
  for (const id of ["structure", "furniture", "annotations", "underlay"]) if (S.layers[id]) S.layers[id].vis = "ghost";
  if (S.layers.mep) { S.layers.mep.vis = "show"; S.layers.mep.locked = false; }
  if (S.mep) {
    S.mep.show = true; S.mep.show3D = true;
    S.mep.vis = { power: true, water: true, drain: true, comms: true, hvac: true, gas: true };
    S.mep.layerVis = { wall: true, ceiling: true, floor: true };
    if (S.mep.runs.some(r => r.layer === "floor")) S.mep.xray.floor = true;
  }
  saveLayers();
  window.dispatchEvent(new CustomEvent("layers:changed"));
  if (window.__plannerChrome) window.__plannerChrome.setLeftTab("structure");
  document.querySelector(".mep-section")?.classList.remove("collapsed");
}
