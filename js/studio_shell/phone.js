/* The new layout on a phone or fold: the tasks along the foot, a half-height
 * sheet with a task's tools, a sheet for the selected object (its actions and
 * its main sizes) and the search over the header. The drawing, the older
 * drawers and the contextual row stay js/pro_compact.js's; this fills its dock
 * and its header. */
import { lookList } from "./look_menu.js";
import { uiDir } from "../text_dir.js";
import { S } from "../state.js";
import { getLang } from "../i18n.js";
import { select, fillProps } from "../ui_props.js";
import { roomByKey } from "../geometry.js";
import { unitFor } from "../ui_dim_knob.js";
import { selectionKey, commitSheetSize, phoneState, sheetLift, besideShift, hideUndo } from "./place_bar.js";
import { openToolsSheet } from "../pro_compact.js";
import { activeEditor } from "../pro_shell.js";
import { requestRender2D } from "../plan2d.js";
import { planRotRad } from "../plan_view.js";
import { selectionActions, selectionKind, studioTasks } from "../studio_tasks.js";
import { el, icon, markActive, taskBody, toolLabel, toolName } from "./panel.js";
import { iconButton } from "./task_rail.js";
import { openFindOn } from "./find.js";
import { selectionOnScreen } from "./selection_bar.js";
import { msg } from "./strings.js";

/* Four tasks fit beside More; an unfolded phone or a tablet has room for all. `extra` opens one of the editor's own drawers. */
const TABS = {
  plan: { root: () => document.body, tabs: ["draw", "furnish", "finish", "check"], extra: { furnish: ["partsList", "ph-armchair", '#mobile-nav [data-mnav="add"]'] }, more: '#mobile-nav [data-mnav="more"]', redo: '#psPhoneHead [data-ph="redo"]' },
  model: { root: () => document.getElementById("modeler"), tabs: ["sketch", "features", "assembly", "reference"], extra: { more: ["tree", "ph-tree-structure", '#md-nav [data-mdnav="tree"]'] }, more: '#md-nav [data-mdnav="more"]', undo: "#mdUndo", redo: "#mdRedo" },
  cab: { root: () => document.getElementById("cabdes"), tabs: ["layout", "fronts", "fitout", "check"], extra: { layout: ["presets", "ph-cards", '#cabdes .cb-m-nav [data-cbnav="design"]'] }, more: '#cabdes .cb-m-nav [data-cbnav="more"]', undo: "#cbUndo", redo: "#cbRedo" },
};
/* The inspector's own size fields, by kind: this sheet writes through them, so
   snapping, units and undo stay as they are there. */
const SIZES = {
  item: [["i_w", "width"], ["i_d", "depth"], ["i_h", "height"]],
  wall: [["w_len", "length"], ["w_th", "thickness"], ["w_h", "height"]],
  opening: [["o_w", "width"], ["o_h", "height"], ["o_sill", "sill"], ["o_gap1"], ["o_gap2"]],
  room: [["r_w", "width"], ["r_d", "depth"]],
};
// only a window has a sill
function sizesOf(kind) {
  const list = (SIZES[kind] || []).filter(([id]) => id !== "o_sill" || S.sel?.ref.type === "window");
  // the wall runs left to right: its left gap stands on the left, and is reached in reading order
  return kind === "opening" && rtl() === "rtl" ? [...list.slice(0, -2), list.at(-1), list.at(-2)] : list;
}
let phone = null, sheet = null, sheetAt = "", pick = null, pickFor = "", sheetOpener = null;
const wide = () => document.body.classList.contains("dock-rail");
// a phone on its side is short, but as wide as a tablet: all its tasks fit (the same query is in studio_phone.css)
const onSide = () => matchMedia("(orientation: landscape) and (min-width: 640px) and (max-height: 500px)").matches;
export const onPhone = () => document.body.classList.contains("st-phone");
const rtl = () => uiDir(getLang());
const taskName = task => task.name[getLang() === "he" ? "he" : "en"];

/* ---- the task sheet ---- */
export function closeSheet(restore = true) {
  if (!sheet) return;
  sheet.remove();
  sheet = null;
  sheetAt = "";
  syncTabs();
  if (restore) sheetOpener?.focus({ preventScroll: true });
  sheetOpener = null;
}
function rowButton(label, glyph, go) {
  const b = el("button", "st-tool");
  b.type = "button";
  b.append(icon(glyph), toolLabel(label));
  b.addEventListener("click", go);
  return b;
}
/* A drawer opens after this tap is over, or "tap outside" would shut it again. */
function press(selector) { closeSheet(); setTimeout(() => document.querySelector(selector)?.click(), 0); }

function showSheet(editor, id, fromMore = false) {
  if (layout().overlay) return;
  const spec = TABS[editor], tasks = studioTasks(editor), task = tasks.find(t => t.id === id);
  const button = document.querySelector(`.st-tabs[data-editor="${editor}"] > [data-task="${fromMore ? "more" : id}"]`);
  const origin = sheetOpener || button;
  closeSheet(false);
  sheetOpener = origin;
  sheet = el("section", "st-sheet");
  sheet.id = "st-phone-sheet";
  sheet.tabIndex = -1;
  sheet.setAttribute("role", "dialog");
  sheet.dir = rtl();
  sheetAt = id;
  const head = el("header"), title = task ? taskName(task) : msg("more"), body = el("div", "st-sheet-body");
  sheet.setAttribute("aria-label", title);
  if (fromMore) head.append(iconButton("ph-arrow-left", msg("more"), () => showSheet(editor, "more")));
  head.append(el("h3", "", title), iconButton("ph-x", msg("close"), () => closeSheet()));
  const extra = spec.extra[id];
  if (extra) body.append(rowButton(msg(extra[0]), extra[1], () => press(extra[2])));
  if (task) {
    const list = taskBody(task, tool => { closeSheet(); phone.run(editor, tool); });
    markActive(list, S.tool && S.tool !== "select" ? "tool:" + S.tool : "");
    body.append(list);
  } else {
    if (editor === "cab") {
      const production = tasks.find(t => t.id === "make").main[0];
      body.append(rowButton(toolName(production), production.icon, () => { closeSheet(); phone.run(editor, production); }));
    }
    for (const other of tasks) {
      if (visibleTab(other, spec)) continue;
      const row = rowButton(taskName(other), other.icon, () => showSheet(editor, other.id, true));
      row.dataset.task = other.id;
      body.append(row);
    }
    body.append(rowButton(msg("tools"), "ph-squares-four", () => {
      closeSheet();
      openToolsSheet(editor);
    }));
    if (spec.undo) body.append(rowButton(msg("undo"), "ph-arrow-u-up-left", () => document.querySelector(spec.undo)?.click()));
    body.append(rowButton(msg("redo"), "ph-arrow-u-up-right", () => document.querySelector(spec.redo)?.click()));
    body.append(rowButton(msg("designColours"), "ph-palette", () => {
      head.querySelector("h3").textContent = msg("designColours");
      head.prepend(iconButton("ph-arrow-left", msg("more"), () => showSheet(editor, "more")));
      body.replaceChildren(lookList());
      body.querySelector('[aria-checked="true"]').focus();
    }));
    body.append(rowButton(msg("appMenu"), "ph-dots-three", () => press(spec.more)));
  }
  sheet.append(head, body);
  spec.root().append(sheet);
  syncTabs();
  sheet.focus({ preventScroll: true });
}

export const showPhoneTask = id => showSheet("plan", id);

/* ---- the tabs ---- */
function visibleTab(task, spec) {
  return !task.header && (wide() || onSide() || spec.tabs.includes(task.id));
}

function syncTabs() {
  for (const b of document.querySelectorAll(".st-tabs > button")) {
    const editor = b.parentNode.dataset.editor;
    const task = studioTasks(editor).find(t => t.id === sheetAt);
    const on = b.dataset.task === sheetAt || (b.dataset.task === "more" && task && !visibleTab(task, TABS[editor]));
    b.setAttribute("aria-expanded", String(!!on));
  }
}
function buildTabs(editor) {
  const nav = el("nav", "st-tabs"), tasks = studioTasks(editor);
  nav.dataset.editor = editor;
  nav.dataset.lang = getLang();
  nav.dir = rtl();
  nav.setAttribute("aria-label", msg("tasks"));
  const tab = (id, name, glyph) => {
    const b = el("button");
    b.type = "button";
    b.dataset.task = id;
    b.setAttribute("aria-expanded", "false");
    b.setAttribute("aria-controls", "st-phone-sheet");
    b.append(icon(glyph), el("span", "", name));
    b.addEventListener("click", event => { event.stopPropagation(); if (sheetAt === id) closeSheet(); else showSheet(editor, id); });
    nav.append(b);
    return b;
  };
  for (const task of tasks) if (!task.header) tab(task.id, taskName(task), task.icon).classList.toggle("st-wide-tab", !TABS[editor].tabs.includes(task.id));
  tab("more", msg("more"), "ph-dots-three");
  return nav;
}
/* pro_compact builds a dock and a header per editor, and again when one opens. */
let titleObserver;
function watchTitle(head) {
  const title = head.querySelector(".ps-title");
  if (!title || !head.querySelector("#mdUndo, #cbUndo")) return;
  titleObserver ||= new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      const header = target.closest(".ps-head");
      if (!header || !onPhone() || !contentRect.width) continue;
      const narrow = header.classList.contains("st-hide-undo");
      header.classList.toggle("st-hide-undo", hideUndo(contentRect.width, narrow, 42));
    }
  });
  titleObserver.observe(title);
}

function fillDocks() {
  for (const dock of document.querySelectorAll(".ps-dock[data-editor]")) {
    const old = dock.querySelector(".st-tabs");
    if (old?.dataset.lang === getLang()) continue;
    old?.remove();
    dock.append(buildTabs(dock.dataset.editor));
  }
  for (const head of document.querySelectorAll(".ps-head")) {
    let b = head.querySelector(".st-find-open");
    if (!b) { b = iconButton("ph-magnifying-glass", "", () => openFindOn(activeEditor())); b.classList.add("ps-hbtn", "st-find-open"); head.append(b); }
    watchTitle(head);
    b.title = msg("find");
    b.setAttribute("aria-label", msg("find"));
  }
}

/* ---- the selected object ---- */
function closePick() {
  if (!pick) return;
  if (pick.contains(document.activeElement)) document.activeElement.blur();
  pick.remove();
  pick = null;
  pickFor = "";
  document.body.style.removeProperty("--st-pick");
}
export function drawingHeld() { closePick(); }
function sizeField([id, name]) {
  const source = document.getElementById(id);
  if (!source || source.disabled) return null;
  const target = S.sel, label = el("label"), input = el("input");
  const unit = el("small", "", unitFor(source));
  input.value = source.value;
  input.inputMode = "decimal";
  input.dir = "ltr";
  input.dataset.source = id;
  input.addEventListener("focus", () => input.select());
  input.addEventListener("keydown", event => { event.stopPropagation(); if (event.key === "Enter") input.blur(); });
  input.addEventListener("change", () => {
    const now = document.getElementById(id);
    const accepted = commitSheetSize(S, target, now, input.value, roomByKey);
    if (accepted == null) return;
    input.value = accepted;
    if (S.sel?.ref !== target.ref) fillProps();
    queuePick();
  });
  label.append(el("span", "", name ? msg(name) : source.previousElementSibling.textContent), input, unit);
  return label;
}
function buildPick(kind) {
  pick = el("section", "st-pick");
  pick.dir = rtl();
  const head = el("header"), names = el("div"), row = el("div", "st-pick-actions"), sizes = el("div", "st-pick-sizes");
  names.append(el("h3"), el("small"));
  head.append(names, iconButton("ph-x", msg("close"), () => select(null)));
  for (const { tool, name, danger } of selectionActions(selectionKind(S.sel))) {
    const b = el("button", danger ? "danger" : ""), text = name ? name[getLang() === "he" ? "he" : "en"] : toolName(tool);
    b.type = "button";
    b.append(icon(tool.icon), toolLabel(text));
    b.addEventListener("click", () => phone.run("plan", tool));
    row.append(b);
  }
  sizes.append(...sizesOf(kind).map(sizeField).filter(Boolean));
  pick.append(head);
  if (row.childElementCount) pick.append(row);
  if (sizes.childElementCount) pick.append(sizes);
  const all = rowButton(msg("allSettings"), "ph-sliders-horizontal", () => setTimeout(phone.details, 0));
  all.classList.add("st-pick-all");
  pick.append(all);
  document.body.append(pick);
}
function syncPick() {
  const kind = S.sel?.kind, busy = !!S.placeType || !!(S.tool && S.tool !== "select");
  const state = phoneState({ ...layout(), busy, held: phone.held(), selected: !!kind });
  document.body.classList.toggle("st-armed", state.armed);
  if (!state.pick) return closePick();
  const available = sizesOf(kind).filter(([id]) => document.getElementById(id)?.disabled === false);
  const key = selectionKey(S.sel) + "|" + getLang() + "|" + available.map(([id]) => id).join(",");
  if (key !== pickFor || pick?.selectionRef !== S.sel.ref) {
    closePick();
    closeSheet();
    buildPick(kind);
    pick.selectionRef = S.sel.ref;
    pickFor = key;
  }
  const title = window.__plannerHeadTitle?.() || {};
  pick.querySelector("h3").textContent = title.main || "";
  const sub = pick.querySelector("small");
  const caption = [title.code, title.sub].filter(Boolean).join(" · ");
  if (sub.textContent !== caption) sub.replaceChildren(...caption.split(" · ").flatMap((text, i) => {
    const part = el("bdi", "", text);
    return i ? [" · ", part] : [part];
  }));
  for (const input of pick.querySelectorAll("[data-source]")) {
    const source = document.getElementById(input.dataset.source);
    if (source && input !== document.activeElement) {
      if (input.value !== source.value) input.value = source.value;
      input.nextElementSibling.textContent = unitFor(source);
    }
  }
  const height = pick.offsetHeight + "px";
  if (document.body.style.getPropertyValue("--st-pick") !== height) document.body.style.setProperty("--st-pick", height);
  if (pick.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: "nearest" });
}
/* Lift the drawing when the sheet has come up over what was picked. */
function clearOfSheet() {
  if (!document.getElementById("view-2d").offsetWidth) return;
  const box = pick && selectionOnScreen();
  if (!box) return;
  const plan = document.getElementById("view-2d").getBoundingClientRect(), at = pick.getBoundingClientRect();
  if (onSide() && !wide()) {
    const across = besideShift(box, { left: at.left - plan.left, right: at.right - plan.left }, plan.width), a = planRotRad();
    if (across) { S.OX -= across * Math.cos(a); S.OY += across * Math.sin(a); requestRender2D(); }
    return;
  }
  const foot = at.top - plan.top - 12;
  const by = sheetLift(box, foot);
  if (by > 0) { S.OY -= by; requestRender2D(); }
}
let pickQueued = false;
function queuePick() {
  if (pickQueued || !onPhone()) return;
  pickQueued = true;
  // the inspector writes its fields in the frame after the selection changes
  requestAnimationFrame(() => requestAnimationFrame(() => {
    pickQueued = false;
    if (!onPhone()) return;
    syncPick();
    if (pick) clearOfSheet();
  }));
}

/* ---- on and off ---- */
function layout() {
  const editor = activeEditor(), body = document.body;
  const root = TABS[editor].root();
  const canvas = document.getElementById("center-canvas");
  const planView = canvas.matches(".max-view-3d") ? "3d" : canvas.matches(".sheet-view") ? "sheet" :
    canvas.matches(".max-view-2d") ? "plan" : "split";
  const view = editor === "plan" ? planView : root?.querySelector("[data-mode].on")?.dataset.mode;
  const overlay = body.matches(".show-left, .show-right, .m-sheet-open, .ps-layers-open, .rc-playing, .zombies-on, .lava-on, .ps-ask-open") ||
    root?.matches(".cb-show-left, .cb-show-right, .cb-fold-open, .md-fold-open") ||
    !!root?.querySelector(".cb-m-sheet.on") || editor === "plan" && !document.getElementById("start-screen").hidden;
  return { editor, view, overlay, wide: wide() };
}

function putAway() {
  closeSheet(false);
  closePick();
  document.body.classList.remove("st-armed");
}

let lastLayout = "";
function syncLayout() {
  if (!onPhone()) return;
  const state = JSON.stringify(layout());
  if (lastLayout === state) return;
  lastLayout = state;
  putAway();
  queuePick();
}

export function placePhone() {
  const on = document.body.classList.contains("pro-compact");
  if (on) fillDocks();
  if (on === onPhone()) return;
  document.body.classList.toggle("st-phone", on);
  lastLayout = "";
  if (!on) {
    titleObserver?.disconnect();
    putAway();
  } else syncLayout();
  window.dispatchEvent(new Event("resize"));
}
export function relabelPhone() {
  if (!onPhone()) return;
  putAway();
  fillDocks();
  queuePick();
}
/* `given`: run(editor, tool), details(), held() while a finger is on the drawing. */
export function initPhone(given) {
  phone = given;
  for (const type of ["planner-selection", "planner-props", "planner-tool", "planner-place", "planner-units", "resize"]) window.addEventListener(type, queuePick);
  window.visualViewport?.addEventListener("resize", queuePick);
  window.visualViewport?.addEventListener("scroll", queuePick);
  window.addEventListener("studio-look", relabelPhone);
  const observer = new MutationObserver(syncLayout);
  const watch = node => node && observer.observe(node, { attributes: true, attributeFilter: ["class", "hidden"] });
  for (const node of [document.body, document.getElementById("center-canvas"), document.getElementById("start-screen")]) watch(node);
  const watchEditors = () => {
    for (const node of document.querySelectorAll("#modeler, #cabdes, #cabdes .cb-m-sheet, #cabdes [data-mode], #mdModes [data-mode]")) watch(node);
    syncLayout();
  };
  window.addEventListener("editor-ready", watchEditors);
  watchEditors();
  document.addEventListener("pointerdown", event => {
    if (sheet && !event.target.closest(".st-sheet, .st-tabs")) closeSheet(false);
  }, true);
  for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, () => { if (onPhone() && S.sel) queuePick(); });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    // the cabinet designer reads Escape as "leave": what is open over it goes first
    const cab = !sheet && onPhone() && document.querySelector("#cabdes:is(.cb-show-left, .cb-show-right, :has(.cb-m-sheet.on)) .cb-m-backdrop");
    if (!sheet && !cab || cab && event.target.matches('input[type="search"]') && event.target.value) return;
    if (sheet) closeSheet(); else cab.click();
    event.stopPropagation();
  }, true);
}
