/* The studio layout: the
 * planner's tools as seven tasks on a rail, a short panel per task, the actions
 * of the selected object beside it, and the drawing on the rest of the screen.
 *
 * It is a layer over the desktop layout (body.pro-skin stays on and places the
 * header, the search bar and the editors); body.studio floats the
 * two fixed columns and css/studio_shell.css draws the rest. Every button runs
 * the catalog's own binding, so no command lives here.
 *
 * Pieces: task_rail.js + panel.js (the rail and a task's tools), editor_rails.js
 * (the same rail in the model editor and the cabinet designer), selection_bar.js + place_bar.js (beside the
 * object), look_menu.js (looks and colours), strings.js. */
import { uiDir } from "./text_dir.js";
import { S } from "./state.js";
import { getLang, onLangChange } from "./i18n.js";
import { relocate } from "./pro_compact.js";
import { proTools } from "./pro_catalog.js";
import { studioTasks } from "./studio_tasks.js";
import { el, icon, markActive, taskBody, useKeyLabels } from "./studio_shell/panel.js";
import { pinsFit, selectionKey } from "./studio_shell/place_bar.js";
import { drawingPressed, gameActive, bringSelectionClear, initSelectionBar, queueSelectionBar, relabelSelectionBar } from "./studio_shell/selection_bar.js";
import { lookList, mirrorSwitch, storedLook } from "./studio_shell/look_menu.js";
import { createTaskRail, iconButton } from "./studio_shell/task_rail.js";
import { closeHeaderMenu, headerMenuButton, wireHeaderMenus } from "./studio_shell/header_menu.js";
import { initEditorRails, placeEditorRails, runInEditor } from "./studio_shell/editor_rails.js";
import { initFind, placeFind, rememberTool } from "./studio_shell/find.js";
import { leaveServices } from "./room_pick.js";
import { initShareMenu } from "./studio_shell/share_menu.js";
import { initNextStep } from "./studio_shell/next_step.js";
import { initFitCard } from "./studio_shell/fit_card.js";
import { initUndoNote } from "./studio_shell/undo_note.js";
import { initWallCard } from "./studio_shell/wall_card.js";
import { showPhoneTask, initPhone, onPhone, placePhone, relabelPhone, drawingHeld } from "./studio_shell/phone.js";
import { initStartPage } from "./studio_shell/start_page.js";
import { msg } from "./studio_shell/strings.js";

const $ = id => document.getElementById(id);
let shell = null, tasks = null, inspBar, detailsButton, active = "";
let moreSpace = false, resizeQueued = false, inGame = false;
let inspector = { open: false, pinned: false, shut: null };

const isOn = () => document.body.classList.contains("studio");
/* What the old File, Edit and Export menus hold and the catalog does not: the
   same buttons, pressed from a group of the Project menu. */
function oldMenuGroups() {
  const known = new Set(proTools("plan").filter(t => (t.bind || "").startsWith("act:")).map(t => t.bind.slice(4)));
  const menus = [...document.querySelectorAll("#topbar .tb-start > .dropdown:not(.history-dropdown-wrap)")].map(wrap =>
    [wrap.querySelector(".dropdown-trigger span")?.textContent, wrap.querySelector(".dropdown-menu") || [...document.querySelectorAll("body > .dropdown-menu")].find(m => m._dd === wrap)]);
  return menus.filter(([, list]) => list).map(([name, list]) => ({
    name,
    rows: [...list.querySelectorAll("button[data-act]")].filter(b => !known.has(b.dataset.act) && b.dataset.act !== "undo" && b.dataset.act !== "redo"),
  })).filter(group => group.rows.length);
}
function oldMenuRow(source) {
  const b = el("button", "st-tool");
  b.type = "button";
  b.append(icon((source.querySelector("i.ph")?.className || "").match(/ph-[\w-]+/)?.[0] || "ph-dot"), el("span", "", (source.querySelector("span") || source).textContent.trim()));
  b.disabled = source.disabled || source.getAttribute("aria-disabled") === "true";
  b.addEventListener("click", () => { closeHeaderMenu(); source.click(); });
  return b;
}
const taskById = id => studioTasks("plan").find(task => task.id === id);

/* ---- running a tool ---- */
let lastRun = "";
function run(tool) {
  closeHeaderMenu();
  lastRun = tool.bind || "";
  rememberTool("plan", tool);
  // choosing Electrical held the drawing on Services; a wall is no longer that job
  if (S.workSet === "mep" && lastRun.startsWith("tool:") && lastRun !== "tool:select") S.workSetPinned = false;
  // the sheet is a drawing of the plan: what draws in the plan needs the plan
  if (/^(tool|mep):/.test(lastRun) && lastRun !== "tool:select" && $("center-canvas").classList.contains("sheet-view")) window.__setViewMode?.("plan");
  shell.run(tool.bind, tool.label);
  syncTool();
  if (tasks.dock.contains(document.activeElement)) handOver();
}
/* A tool that works on the drawing gets the drawing: the list steps aside
   (a pinned one stays), and a door's or window's width is ready to be typed. */
function handOver() {
  if (onPhone() || !/^(tool|mep):/.test(lastRun) || S.tool === "select") return;
  tasks.stepAside();
  const width = $("workflow-opening-width");
  if (width?.closest(".workflow-opening:not([hidden])")) { width.focus(); width.select(); }
}
function syncTool() {
  const on = document.querySelector("#plan-toolbar [data-tool].active, #plan-toolbar [data-tool].on");
  active = on ? "tool:" + on.getAttribute("data-tool") : "";
  if (!isOn()) return;
  tasks.sync(active);
  queueSelectionBar();
}

/* ---- the dock ---- */
let lastOpen = null;
function dockChanged(id, pinned) {
  tasks.dock.classList.toggle("pinned", pinned);
  // the column opens on the task's own page, once, not on every repaint
  if (id !== lastOpen && !revealing) {
    if (id === "furnish") shell.leftTab("library");
    if (id === "layers") shell.leftTab("layers");
    if (["draw", "furnish", "finish"].includes(id)) leaveServices(id === "draw" ? "structure" : "furniture");
  }
  lastOpen = id;
  if (id) closeHeaderMenu();
  resized();
}
let revealing = false;
/* The parts list with the search field's words in its own filter. */
function showParts(query) {
  if (onPhone()) window.__mobileShowSheet?.("add");
  else tasks.show("furnish");
  const filter = $("furnSearch");
  filter.dataset.studioQuery = query;
  filter.value = query;
  filter.dispatchEvent(new Event("input"));
}
/* A tool that lives in the parts column (Library, Layers, History) opens it. */
function revealLeft(id) {
  if (!isOn() || gameActive() || revealing) return;
  const side = $("left-sidebar");
  const pane = id || side.dataset.psLeft || side.dataset.left;
  const libraryTask = tasks.open && tasks.open !== "layers" ? tasks.open : "furnish";
  // the pipes and wires live in the Layers page of that column, but they are the Services task
  const task = pane === "library" ? libraryTask : /^(mep:|reveal:#(mep|smartHome))/.test(lastRun) ? "services" : "layers";
  if (tasks.open === task && tasks.dock.classList.contains("with-side")) return;
  revealing = true;
  tasks.show(task, true);
  revealing = false;
}

/* ---- the inspector: with a selection, when asked for, or pinned ---- */
function syncDetailsButton() {
  if (!detailsButton) return;
  detailsButton.hidden = !S.sel || inspector.open || inspector.pinned || !!document.querySelector(".st-selbar:not([hidden])");
}
function showInspector(wanted) {
  inspector.open = wanted;
  const body = document.body.classList;
  const open = wanted || inspector.pinned;
  const changed = body.contains("st-insp-open") !== open || body.contains("st-insp-pinned") !== inspector.pinned;
  body.toggle("st-insp-open", open);
  body.toggle("st-insp-pinned", inspector.pinned);
  syncDetailsButton();
  if (changed) resized();
}
function followSelection() {
  // Details opening under a held pointer would take the drag's moves and its release
  if (!isOn() || gameActive() || drawingPressed()) return;
  // the room templates stand where Details would open, and each placed room is selected
  const key = S.tool === "roomstamp" ? null : selectionKey(S.sel);
  if (key === inspector.key) return;
  inspector.key = key;
  queueSelectionBar();
  if (key !== inspector.shut) inspector.shut = null;
  showInspector(!!key && key !== inspector.shut);
  if (inspector.open) bringSelectionClear();
}
function buildInspectorBar() {
  inspBar.dir = uiDir(getLang());
  detailsButton?.remove();
  detailsButton = iconButton("ph-sliders-horizontal", msg("details"), openDetails);
  detailsButton.classList.add("st-details");
  tasks.rail.append(detailsButton);
  syncDetailsButton();
  inspBar.replaceChildren(el("h3", "", msg("details")));
  const pin = iconButton(inspector.pinned ? "ph-push-pin-slash" : "ph-push-pin", msg(inspector.pinned ? "unpin" : "pin"), () => {
    inspector.pinned = !inspector.pinned;
    buildInspectorBar();
    showInspector(true);
  });
  pin.setAttribute("aria-pressed", String(inspector.pinned));
  inspBar.append(pin, iconButton("ph-x", msg("close"), () => {
    inspector.pinned = false;
    inspector.shut = selectionKey(S.sel);
    buildInspectorBar();
    showInspector(false);
  }));
}
function openDetails() {
  if (!isOn() || gameActive()) return;
  inspector.shut = null;
  showInspector(true);
  bringSelectionClear();
}

/* ---- header menus ---- */
function menuContent(id) {
  const list = taskBody(taskById(id), run);
  if (id === "project") for (const group of oldMenuGroups()) {
    const box = el("div");
    box.append(el("h4", "st-more-head", group.name), ...group.rows.map(oldMenuRow));
    list.append(box);
  }
  if (id === "view") list.append(mirrorSwitch() || "");
  markActive(list, active);
  return list;
}

/* ---- building ---- */
function build() {
  const workspace = $("workspace"), side = $("left-sidebar");
  tasks = createTaskRail({
    editor: "plan", run, opened: dockChanged,
    extra: [{ id: "layers", name: () => msg("layers"), icon: "ph-stack" }],
    withSide: id => id === "furnish" || id === "layers",
  });
  workspace.insertBefore(tasks.rail, side);
  workspace.insertBefore(tasks.dock, side);
  inspBar = el("header", "st-insp-bar");
  $("right-inspector").prepend(inspBar);
  buildInspectorBar();
  $("center-canvas").addEventListener("pointerdown", event => {
    if (isOn() && event.target.closest("#view-2d, #view-3d")) tasks.stepAside();
  }, true);
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !isOn()) return;
    if (tasks.dock.contains(document.activeElement)) { tasks.close(); event.stopPropagation(); }
  }, true);
  window.addEventListener("planner-selection", followSelection);
  window.addEventListener("planner-props", followSelection);
  window.addEventListener("planner-room-stamp", followSelection);
  window.addEventListener("studio-details", openDetails);
  window.addEventListener("studio-left", event => revealLeft(event.detail));
  window.addEventListener("resize", updatePins);
  if (window.ResizeObserver) new ResizeObserver(updatePins).observe(workspace);
  const tools = $("plan-toolbar");
  if (tools) new MutationObserver(syncTool).observe(tools, { subtree: true, attributes: true, attributeFilter: ["class"] });
}
function relabel() {
  syncTheme();
  relabelPhone();
  if (!tasks) return;
  tasks.relabel();
  buildInspectorBar();
  mountHeader();
  relabelSelectionBar();
  placeEditorRails(isOn());
  if (isOn()) placeFind();
}
function mountHeader() {
  closeHeaderMenu();
  document.querySelectorAll(".st-head-menu").forEach(b => b.remove());
  if (!isOn()) return;
  const start = document.querySelector("#topbar .tb-start");
  if (start) start.append(...["project", "view"].map(id => headerMenuButton(id, document.body, () => menuContent(id))));
}
/* The list of looks sits in More, in every layout, so it can be switched on. */
function mountLooks() {
  const more = document.querySelector("#moreMenu .dropdown-menu") ||
    [...document.querySelectorAll("body > .dropdown-menu")].find(node => node._dd && node._dd.id === "moreMenu");
  if (!more) return;
  more.querySelector(".ps-look")?.remove();
  if (isOn() || more.classList.contains("open")) more.prepend(lookList());
}
function updatePins() {
  if (!isOn()) return;
  const workspace = $("workspace"), style = getComputedStyle(workspace);
  const px = name => parseFloat(style.getPropertyValue("--st-" + name)) || 0;
  const gap = px("gap");
  const rail = px("rail") + gap;
  const dock = tasks.open && tasks.dock.classList.contains("pinned") ? px("dock") + gap : 0;
  const right = inspector.pinned ? px("insp") + gap : 0;
  workspace.classList.toggle("st-float", !pinsFit(workspace.clientWidth, rail, dock, right));
}

function resized() {
  updatePins();
  queueSelectionBar();
  if (resizeQueued) return;
  resizeQueued = true;
  requestAnimationFrame(() => {
    resizeQueued = false;
    window.dispatchEvent(new Event("resize"));
  });
}

let look = storedLook();
function place() {
  const on = document.body.classList.contains("pro-skin");
  placePhone();
  if (on || onPhone()) initStartPage();
  if ((on || onPhone()) && document.documentElement.dataset.look !== look) document.documentElement.dataset.look = look;
  if (on === isOn()) return;
  if (on && !tasks) build();
  document.body.classList.toggle("studio", on);
  relocate($("left-sidebar"), on ? tasks.dock : null);
  mountHeader();
  placeEditorRails(on);
  if (on) {
    placeFind();
    moreSpace = document.body.classList.contains("workflow-more-space");
    document.body.classList.remove("workflow-more-space");
    showInspector(inspector.open);
    followSelection();
    if (!tasks.open && !S.walls.length) tasks.show("draw");
    syncTool();
  } else {
    document.body.classList.toggle("workflow-more-space", moreSpace);
    document.body.classList.remove("st-insp-open", "st-insp-pinned");
    $("workspace").classList.remove("st-float");
  }
  resized();
}

function syncTheme() {
  mountLooks();
}

/* `given`: run(bind, label) a catalog tool, keyLabel(key) its shortcut as text, leftTab(id) of the parts column. */
export function initStudioShell(given) {
  shell = given;
  useKeyLabels(given.keyLabel);
  wireHeaderMenus();
  initShareMenu({ on: isOn, run });
  initFind({
    run: (editor, tool) => editor === "plan" ? run(tool) : runInEditor(editor, tool),
    parts: given.parts, showParts,
  });
  window.addEventListener("editor-ready", placeFind);
  initEditorRails({ run: given.run });
  place();
  mountLooks();
  const more = $("moreMenu");
  if (more) new MutationObserver(() => {
    if (!isOn()) mountLooks();
  }).observe(more, { attributes: true, attributeFilter: ["class"] });
  onLangChange(relabel);
  initSelectionBar({ run, details: openDetails, visibility: syncDetailsButton, pressed: drawingHeld,
    released: () => { followSelection(); queueSelectionBar(); } });
  initPhone({ run: (editor, tool) => editor === "plan" ? run(tool) : runInEditor(editor, tool), details: () => window.__mobileShowSheet?.("props"), held: drawingPressed });
  initWallCard();
  initFitCard();
  initUndoNote();
  initNextStep({ run, showTask: id => onPhone() ? showPhoneTask(id) : tasks?.show(id) });
  window.addEventListener("studio-look", () => {
    look = storedLook();
    place();
    mountLooks();
    resized();
  });
  window.addEventListener("themechange", syncTheme);
  new MutationObserver(() => {
    place();
    if (!isOn()) return;
    if (gameActive()) {
      if (!inGame) {
        inGame = true;
        closeHeaderMenu();
        window.__hideCtxMenu?.();
        queueSelectionBar();
      }
      return;
    }
    if (inGame) {
      inGame = false;
      showInspector(inspector.open);
      followSelection();
      queueSelectionBar();
    }
    // a tool asked for a drawer: here that is the dock, and the inspector
    const body = document.body.classList;
    if (body.contains("show-left")) { body.remove("show-left"); revealLeft(); }
    if (body.contains("show-right")) { body.remove("show-right"); openDetails(); }
  }).observe(document.body, { attributes: true, attributeFilter: ["class"] });
}
