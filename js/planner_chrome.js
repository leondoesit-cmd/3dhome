import { roomPickText } from "./room_pick.js";
import { freshWorkspace, prepareReplacement } from "./ui/project_import.js";
import { showcaseHouse, defaultApartment } from "./demo_house.js";
import { initPlannerWorkflow } from "./planner_workflow.js";
import { normalizePlanningGuide } from "./planning_guide.js";
import { setStartWallLocation } from "./wall_draw.js";
import { initPlanningGuide, openPlanningGuide } from "./ui_planning_guide.js";
// Planner main-page chrome: modern layout by default, classic layout from the
// same More menu as games / modeler / textures. Also owns the start screen,
// floor tabs, left-sidebar panes, tool hints, and library drag-to-place.
import { canEditPlan, S, DEFAULT_HOUR, cancelDraftGestures } from "./state.js";
import { planDocumentChanged } from "./plan_sync.js";
import { t, tTouch, onLangChange } from "./i18n.js";
import {
  applyData, BLANK_SITE,
  fillProps,
  flash,
  refreshTree,
  placeFurnAt,
  sceneObject,
  syncPlanStyleUI,
  syncCutawayUI,
} from "./ui.js";
import { FURN } from "./furniture.js";
import { importSpatialProject } from "./core/spatial_project.js";
import { loadSmart } from "./smarthome.js";
import { clearBlueprintReference } from "./blueprint_trace.js";
import { detectRooms } from "./geometry.js";
import { select } from "./ui_props.js";
import { rebuildProject, importParametricProject } from "./core/project.js";
import { setTool } from "./interaction.js";
import { resetLayers, saveLayers, workSetForNewFloor, enterFloorWorkSet } from "./layers.js";
import { render2D, fitView, wx, wz, dropPoint, onAfterRender } from "./plan2d.js";
import { loadMEP } from "./mep.js";
import { renderPanel as refreshMEPPanel } from "./ui_mep.js";
import { withoutRoomPrompts } from "./ui_tree.js";
import { pushHistory, onAfterRestore } from "./history.js";
import {
  configureFloorIO,
  ensureFloors, captureFloor,
  addFloor,
  switchFloor,
  switchFloorAndWait,
  floorBelow,
  floorAbove,
  floorById,
  floorsByElevation,
  setReferenceFloor,
  nextFloorElevation,
  nextFloorName,
  cutStairwellVoids,
  referenceShown,
  referenceTarget,
  toggleReferenceFloor,
} from "./floors.js";
import { floorText, floorDisplayName } from "./floor_strings.js";
import { fmtLenText } from "./display_units.js";
import { viewModeSelect, fillViewModeSelect, labelViewButtons, syncViewModeGroup, syncPageTitle } from "./view_modes.js";
import { slabOpenings, stairVoidFields } from "./slab_openings.js";
import { markDirty } from "./persist.js";
import { toggleWholeHouse, wholeHouseOn } from "./floor_stack.js";
import { syncFloorStack } from "./view3d/floor_stack.js";
import { initCoach, coachEvaluate } from "./coach.js";
import { startScreenClosed, startScreenOpened, wireStartScreen } from "./start_screen.js";
import { initEmptyPlan, syncEmptyPlan } from "./empty_plan.js";

configureFloorIO({ sceneObject: sceneObject, applyData: applyData });

var START_KEY = "home3d_start_done";
var LEFT_KEY = "home3d_left_tab";
var VIEW_KEY = "home3d_viewmode";

function $(id) {
  return document.getElementById(id);
}

function savedPreference(key) {
  try {
    return localStorage.getItem(key);
  } catch (_) {
    return null;
  }
}

export function applyPlannerChrome() {
  document.querySelectorAll(".insp-more").forEach(function (d) { d.removeAttribute("open"); });
  var left = $("left-sidebar");
  if (left) setLeftTab(left.getAttribute("data-left") || savedPreference(LEFT_KEY) || "library", false);
  renderFloorTabs();
  syncViewPills();
  updateToolHint();
}

function setLeftTab(id, persist) {
  var left = $("left-sidebar");
  if (!left) return;
  if (id !== "library" && id !== "structure" && id !== "tree" && id !== "home" && id !== "project") id = "library";
  if (document.body.classList.contains("studio")) left.removeAttribute("data-ps-left");
  left.setAttribute("data-left", id);
  if (document.body.classList.contains("studio") && persist !== false) window.dispatchEvent(new CustomEvent("studio-left", { detail: id }));
  document.querySelectorAll("#leftTabs [data-left-tab]").forEach(function (b) {
    b.classList.toggle("active", b.getAttribute("data-left-tab") === id);
  });
  if (persist !== false) {
    try {
      localStorage.setItem(LEFT_KEY, id);
    } catch (_) {}
  }
}

function syncViewPills() {
  var cc = $("center-canvas");
  if (!cc) return;
  var pill = $("viewModePill");
  // the dropdown form of the same group, shown by css where the buttons do not fit
  if (pill && !pill.querySelector("select.view-mode-select")) pill.appendChild(viewModeSelect());
  syncViewModeGroup(pill);
  syncPageTitle();
  var mode =cc.classList.contains("max-view-2d") ? "plan" : cc.classList.contains("max-view-3d") ? "3d" : "split";
  // The strip belongs to a visible pane; keeping it under 3D hides floor
  // navigation whenever the user maximizes the plan.
  var host = $("floor-tabs");
  var pane = $(mode === "plan" ? "view-2d" : "view-3d");
  if (host && pane && host.parentElement !== pane) pane.appendChild(host);
}

export function renderFloorTabs() {
  var host = $("floor-tabs");
  if (!host) return;
  ensureFloors();
  var floors = S.workspace && S.workspace.floors ? S.workspace.floors : [];
  /* A whole row of a phone screen for one pill and a plus is a bad trade: on
     the compact layout the strip earns its 32px only once there is a second
     floor to switch to. Adding one lives in the More sheet's File section. */
  if (floors.length < 2 && document.body.classList.contains("compact-nav")) {
    host.hidden = true;
    return;
  }
  host.hidden = false;
  host.innerHTML = "";
  // lowest storey first, each tooltip carrying its level
  floorsByElevation(S.workspace).forEach(function (floor) {
    var i = floors.indexOf(floor);
    var b = document.createElement("button");
    b.type = "button";
    var name = floorDisplayName(floor, i);
    var elev = Number(floor.elevation) || 0;
    b.textContent = name;
    b.title = floorText("elevTip", { elev: (elev > 0 ? "+" : "") + fmtLenText(elev) }) + " · " + t("floor_rename_tip");
    b.classList.toggle("active", floor.id === S.workspace.activeFloor);
    var hold = 0;
    var held = false;
    b.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse") return;
      held = false;
      clearTimeout(hold);
      if (canEditPlan()) hold = setTimeout(function () { held = true; renameFloorInline(b, floor, name); }, 550);
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (type) { b.addEventListener(type, function () { clearTimeout(hold); }); });
    b.addEventListener("contextmenu", function (e) { if (held) e.preventDefault(); });
    /* A double-click is read off the click itself (detail 2) rather than a
       dblclick listener: the first click of the pair switches floor, which
       rebuilds this strip, so a dblclick would land on a button that is no
       longer in the page and the field would open where nobody can see it. */
    b.addEventListener("click", async function (e) {
      if (held) { held = false; return; } // the release of a press-and-hold
      if (e.detail >= 2) { renameFloorInline(b, floor, name); return; }
      // Re-clicking the current floor must not rebuild the strip or refit the view.
      if (floor.id === S.workspace.activeFloor) { switchFloor(floor.id); return; }
      if (!await switchFloorAndWait(floor.id, { fromTab: true })) return;
      // an empty storey starts on Structure, with the ribbon on Build
      if (enterFloorWorkSet(S)) syncWorkSetUI();
      coachEvaluate();
    });
    host.appendChild(b);
  });
  var add = document.createElement("button");
  add.type = "button";
  add.className = "floor-add";
  add.disabled = !canEditPlan();
  add.innerHTML = '<i class="ph ph-plus"></i>';
  add.title = t("floor_add");
  add.addEventListener("click", addFloorFromUI);
  host.appendChild(add);
  if (floors.length > 1) {
    var ref = document.createElement("button");
    ref.type = "button";
    ref.className = "floor-ref";
    /* An explicit show/hide toggle for the floor-below underlay: an eye that
       opens and closes with it (syncFloorRefToggle), aria-pressed for its
       state. The "over Ground floor" text is part of the toggle, so it is
       clickable too. */
    ref.innerHTML = '<i class="ph ph-eye-slash" aria-hidden="true"></i><span class="floor-ref-note" hidden></span>';
    ref.addEventListener("click", toggleReferenceFromStrip);
    host.appendChild(ref);
    var all = document.createElement("button");
    all.type = "button";
    all.className = "floor-all";
    all.innerHTML = '<i class="ph ph-buildings" aria-hidden="true"></i><span class="floor-all-label"></span>';
    all.addEventListener("click", toggleWholeHouseFromStrip);
    host.appendChild(all);
  }
  syncFloorRefToggle();
  syncWholeHouseToggle();
}

/* "Whole house": the 3D pane stacks every storey at its level around the one
   being edited (js/floor_stack.js, js/view3d/floor_stack.js). */
function toggleWholeHouseFromStrip() {
  toggleWholeHouse(S.workspace);
  markDirty();
  syncFloorStack();
  syncWholeHouseToggle();
}

function syncWholeHouseToggle() {
  var host = $("floor-tabs");
  var btn = host && host.querySelector(".floor-all");
  if (!btn) return;
  var on = wholeHouseOn(S.workspace);
  var tip = floorText(on ? "wholeHouseOff" : "wholeHouseOn");
  btn.title = tip;
  btn.setAttribute("aria-label", tip);
  btn.setAttribute("aria-pressed", on ? "true" : "false");
  btn.classList.toggle("active", on);
  var label = btn.querySelector(".floor-all-label");
  if (label) label.textContent = floorText("wholeHouse");
  fitWholeHouseLabel();
}

/* The strip is capped narrow in the 3D pane (it shares the top edge with the
   view's own buttons): the label shows wherever it fits on the strip's one
   row and drops to the icon (its tooltip says the rest) where it does not. */
var wholeHouseFitWatch = null;
function fitWholeHouseLabel() {
  var host = $("floor-tabs");
  var btn = host && host.querySelector(".floor-all");
  if (!btn) return;
  btn.classList.remove("tight");
  var first = host.firstElementChild;
  if (host.offsetParent && first && (btn.offsetTop > first.offsetTop + 4 || host.scrollWidth > host.clientWidth + 1))
    btn.classList.add("tight");
  if (!wholeHouseFitWatch && typeof ResizeObserver === "function") {
    var area = document.getElementById("center-canvas") || document.body;
    wholeHouseFitWatch = new ResizeObserver(function () { fitWholeHouseLabel(); });
    wholeHouseFitWatch.observe(area);
    // a 2D/3D/split switch moves the strip between panes without resizing the canvas
    host.parentElement && wholeHouseFitWatch.observe(host.parentElement.parentElement || host.parentElement);
  }
}

/* The strip's "show the floor below" button: the same state as the Layers
   row (js/floors.js toggleReferenceFloor), so the two cannot disagree. */
function toggleReferenceFromStrip() {
  if (!toggleReferenceFloor(S.workspace)) return;
  markDirty();
  render2D();
  syncFloorRefToggle();
}

function syncFloorRefToggle() {
  var host = $("floor-tabs");
  var btn = host && host.querySelector(".floor-ref");
  if (!btn) return;
  var ws = S.workspace;
  var on = referenceShown(ws);
  var ref = on ? floorById(ws.referenceFloor, ws) : referenceTarget(ws);
  var below = floorBelow(ws), above = floorAbove(ws);
  var isAbove = !!(ref && above && ref.id === above.id && !(below && below.id === ref.id));
  var label = floorText(isAbove ? (on ? "hideAbove" : "showAbove") : (on ? "hideBelow" : "showBelow"));
  if (btn.title !== label) {
    btn.title = label;
    btn.setAttribute("aria-label", label);
  }
  var pressed = on ? "true" : "false";
  if (btn.getAttribute("aria-pressed") !== pressed) btn.setAttribute("aria-pressed", pressed);
  btn.classList.toggle("active", on);
  var eye = btn.querySelector("i");
  var eyeClass = "ph " + (on ? "ph-eye" : "ph-eye-slash");
  if (eye && eye.className !== eyeClass) eye.className = eyeClass;
  var note = btn.querySelector(".floor-ref-note");
  if (note) {
    var text = on && ref ? floorText(isAbove ? "under" : "over", { name: floorDisplayName(ref, (ws.floors || []).indexOf(ref)) }) : "";
    if (note.textContent !== text) note.textContent = text;
    if (note.hidden !== !text) note.hidden = !text;
    btn.classList.toggle("with-note", !!text);
  }
}

/* A floor's name edits in place: the pill becomes a field, Enter keeps the new
   name (one undo step), Escape or an empty field keeps the old one. */
function renameFloorInline(button, floor, shown) {
  if (!canEditPlan() || !button.isConnected) return;
  var input = document.createElement("input");
  input.type = "text";
  input.className = "floor-rename";
  input.maxLength = 60;
  input.value = shown;
  input.setAttribute("aria-label", t("floor_rename_tip"));
  // The field takes the pill's place instead of sitting inside it: a text
  // field inside a <button> is invalid and Firefox never delivers it the clicks.
  button.replaceWith(input);
  input.focus();
  input.select();
  var done = false;
  var finish = function (keep) {
    if (done) return;
    done = true;
    var next = input.value.trim().slice(0, 60);
    const current = floorById(floor.id);
    if (canEditPlan() && current && keep && next && next !== shown) {
      pushHistory();
      current.name = next;
    }
    renderFloorTabs();
    refreshTree();
  };
  input.addEventListener("keydown", function (e) {
    e.stopPropagation(); // typing a name must not reach the plan's shortcuts
    if (e.key === "Enter") { e.preventDefault(); finish(true); }
    else if (e.key === "Escape") { e.preventDefault(); finish(false); }
  });
  input.addEventListener("blur", function () { finish(true); });
}

/* The work set was reset for a storey: the layer chips and both panes hear it,
   and `resync` asks the ribbon (js/pro_ribbon.js) to bring the work set's tab
   forward even when the work set was Structure already. */
function syncWorkSetUI() {
  window.dispatchEvent(new CustomEvent("layers:changed", { detail: { resync: true } }));
}

// Also reachable as the "addFloor" action (File menu / the phone's More sheet),
// because the strip that used to be the only way in is hidden on a compact
// layout until a second floor exists.
export function addFloorFromUI() {
  if (!canEditPlan()) return;
  ensureFloors();
  // on top of the highest storey, named "Floor 1", "Floor 2"…
  var elevation = nextFloorElevation(S.workspace, S);
  var name = nextFloorName(S.workspace, function (n) { return floorText("floorN", { n: n }); });
  pushHistory();
  addFloor(name, elevation, false);
  // same undo step: show the storey below under it, and cut the stairwells
  // of any stairs that come up from it
  var below = floorBelow(S.workspace);
  if (below) {
    setReferenceFloor(below.id, true);
    S.workspace.referenceFollows = true;
    var rise = elevation - (Number(below.elevation) || 0);
    var cut = cutStairwellVoids(below.scene, rise, slabOpenings(), stairVoidFields, { stairsFloorId: below.id });
    if (cut) flash(floorText("stairwellCut", { name: floorDisplayName(below, S.workspace.floors.indexOf(below)) }), "success");
  }
  // a new storey starts with its walls: no pin, Structure is the work set
  workSetForNewFloor();
  syncWorkSetUI();
  S.dirty3D = true;
  render2D();
  refreshTree();
  fillProps();
  fitView();
  renderFloorTabs();
  coachEvaluate();
}

function updateToolHint() {
  var el = $("plan-hint");
  if (!el) return;
  var msg = "";
  if (S.placeType) msg = tTouch("hint_tool_place");
  else if (roomPickText()) msg = roomPickText();
  else if (S.tool === "wall") msg = tTouch("hint_tool_wall");
  else if (S.tool === "rect") {
    msg = tTouch(S.rectDraft ? "hint_tool_rect_next" : "hint_tool_rect");
    // a mouse can also pull the whole rectangle out in one press
    if (!S.rectDraft && !document.body.classList.contains("compact-nav")) msg = t("ux_hintRect");
  }
  else if (S.tool === "walloffset") msg = tTouch("hint_tool_offset");
  else if (S.tool === "wallbreak") msg = tTouch("hint_tool_break");
  else if (S.tool === "wallbite") msg = tTouch("hint_tool_wallbite");
  else if (S.tool === "walljoin") msg = tTouch("hint_tool_join");
  else if (S.tool === "wallreverse") msg = tTouch("hint_tool_reverse");
  else if (S.tool === "wallpaint") msg = tTouch("hint_tool_paint");
  else if (S.tool === "erase") msg = tTouch("hint_tool_erase");
  else if (S.tool === "door" || S.tool === "window" || S.tool === "passage")
    msg = tTouch("hint_tool_opening");
  if (el.textContent !== msg) el.textContent = msg;
  var hide = !msg;
  if (el.hidden !== hide) el.hidden = hide;
}

function refreshAfterScene(freshBlank) {
  /* The start screen swaps the whole model out. Without re-deriving the
     parametric project, `S.parametric.runtime` keeps a record — including a
     COLLISION BOX — for every item of the plan that was just replaced, and
     rebuildProject's own garbage collection is what removes them. The three
     in-home game modes build their courses from that map, so a skipped rebuild
     left them climbing furniture that is no longer in the plan. main.js
     already does this after its own defaultApartment() call at boot. */
  rebuildProject(S, FURN);
  loadMEP(S.mep || null);
  refreshMEPPanel();
  S.dirty3D = true;
  fitView(freshBlank);
  render2D();
  fillProps();
  withoutRoomPrompts(refreshTree);
  renderFloorTabs();
}

export async function openStartScreen() {
  var el = $("start-screen");
  if (!el) return;
  el.hidden = false;
  startScreenOpened(el);
  syncEmptyPlan();
}

function closeStartScreen(remember) {
  var el = $("start-screen");
  if (el && !el.hidden) {
    el.hidden = true;
    startScreenClosed();
  }
  if (remember) {
    try {
      localStorage.setItem(START_KEY, "1");
    } catch (_) {}
  }
}

// Called only when the replacement has been chosen, including by drawing readers.
export async function startFreshDocument(intention) {
  if (!await prepareReplacement()) return false;
  pushHistory(undefined, undefined, "project-import");
  commitFreshDocument(intention);
  return true;
}

function commitFreshDocument(intention) {
  const previousIntention = S.workspace.guidance?.intention;
  S.workspace = freshWorkspace(intention);
  importSpatialProject(S, { id: S.workspace.id });
  importParametricProject(S, {});
  S.ignoredWarnings = {};
  S.roof = null;
  S.viewAxis = "top";
  S.planRot = 0;
  S.hour = DEFAULT_HOUR;
  S.northAngle = 0;
  S.placeType = S.roomStamp = null;
  cancelDraftGestures();
  S.site = { ...BLANK_SITE };
  window.dispatchEvent(new CustomEvent("site:reload"));
  S.wallDrawDefaults = {};
  S.mep = null;
  loadMEP(null);
  loadSmart(null);
  clearBlueprintReference();
  setStartWallLocation(intention, previousIntention);
  resetLayers();
  S.workSet = "structure";
  saveLayers();
  window.dispatchEvent(new CustomEvent("layers:changed"));
  ensureFloors();
  select(null);
  planDocumentChanged();
}

export function finishDrawingStart() {
  setTool("select");
  S.workspace.guidance = normalizePlanningGuide({ enabled: detectRooms().length > 0, intention: "explore" });
  captureFloor();
  refreshAfterScene();
}

async function applyStart(kind) {
  if (!canEditPlan() && kind !== "skip") return;
  var intention = kind === "blank" ? "design" : ["recreate", "design", "explore"].includes(kind) ? kind : null;
  if (intention) kind = "blank";
  var fresh = kind === "blank" || kind === "demo" || kind === "showcase";
  if (fresh && !await startFreshDocument(intention)) return false;
  if (kind === "blank") {
    setTool(intention === "explore" ? "select" : "rect");
  } else if (kind === "demo") {
    defaultApartment();
    setTool("select");
  } else if (kind === "showcase") {
    showcaseHouse();
    setTool("select");
    syncPlanStyleUI();
    syncCutawayUI();
  } else if (kind === "generate") {
    closeStartScreen(true);
    import("./generator/dialog.js").then(({ openGenerateDialog }) => {
      // The command owns history and runs this only after its checks pass.
      openGenerateDialog({ prepareDocument: prepareReplacement, startDocument: () => commitFreshDocument(null) });
    });
    return;
  } else if (kind === "import") {
    var inp = $("importfile");
    if (inp) {
      inp.addEventListener("change", () => closeStartScreen(true), { once: true });
      inp.click();
    }
    return;
  } else if (kind === "saved") {
    closeStartScreen(true);
    var loadBtn = document.querySelector("[data-act='load']");
    if (loadBtn) loadBtn.click();
    return;
  }
  closeStartScreen(true);
  if (!fresh) { syncEmptyPlan(); return; }
  captureFloor();
  refreshAfterScene(kind === "blank");
  if (intention && intention !== "explore") {
    if (typeof window.__setViewMode === "function") window.__setViewMode("plan");
    // the studio layout suggests one step at a time instead (js/studio_shell/next_step.js)
    if (!document.body.matches(".studio, .st-phone")) openPlanningGuide();
  }
}

function maybeShowStart() {
  try {
    if (localStorage.getItem(START_KEY)) return;
  } catch (_) {}
  openStartScreen();
}

function bindLibraryDrag() {
  var ui = $("furnUI");
  var plan = $("plan");
  var view2 = $("view-2d");
  var view3 = $("view-3d");
  var dragType = null, dropGhostEl = null;
  if (!ui) return;
  function hideDropGhost() {
    if (dropGhostEl) dropGhostEl.hidden = true;
  }
  function showDropGhost(e) {
    var f = dragType && FURN[dragType];
    if (!f || !view2 || !(S.SC > 0)) return;
    if (!dropGhostEl) {
      dropGhostEl = document.createElement("div");
      dropGhostEl.className = "furn-drop-ghost";
      dropGhostEl.setAttribute("aria-hidden", "true");
      view2.appendChild(dropGhostEl);
    }
    var rect = view2.getBoundingClientRect();
    dropGhostEl.style.left = e.clientX - rect.left + "px";
    dropGhostEl.style.top = e.clientY - rect.top + "px";
    dropGhostEl.style.width = Math.min(Math.max(16, rect.width - 8), Math.max(16, Number(f.w || 40) * S.SC)) + "px";
    dropGhostEl.style.height = Math.min(Math.max(16, rect.height - 8), Math.max(16, Number(f.d || 40) * S.SC)) + "px";
    dropGhostEl.hidden = false;
  }
  ui.addEventListener("dragstart", function (e) {
    var item = e.target.closest(".furn-item[data-type]");
    if (!item || !e.dataTransfer) return;
    dragType = item.dataset.type;
    e.dataTransfer.setData("text/furn-type", item.dataset.type);
    e.dataTransfer.effectAllowed = "copy";
  });
  ui.addEventListener("dragend", function () {
    dragType = null;
    hideDropGhost();
  });
  function onDragOver(e) {
    if (!e.dataTransfer) return;
    if (Array.prototype.indexOf.call(e.dataTransfer.types, "text/furn-type") < 0 &&
        Array.prototype.indexOf.call(e.dataTransfer.types, "text/plain") < 0) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (view2 && (e.currentTarget === plan || e.currentTarget === view2)) showDropGhost(e);
  }
  function placeDrop(type, x, z) {
    if (!canEditPlan()) return;
    setTool("select");
    S.placeType = type;
    window.dispatchEvent(new CustomEvent("planner-place"));
    placeFurnAt(type, x, z);
    if (S.placeType === type) {
      S.placeType = null;
      window.dispatchEvent(new CustomEvent("planner-place"));
    }
  }
  function dropOnPlan(e) {
    var type = e.dataTransfer && (e.dataTransfer.getData("text/furn-type") || e.dataTransfer.getData("text/plain"));
    if (!type || !FURN[type]) return;
    e.preventDefault();
    e.stopPropagation();
    var rect = plan.getBoundingClientRect();
    var x = wx(e.clientX - rect.left, e.clientY - rect.top);
    var z = wz(e.clientX - rect.left, e.clientY - rect.top);
    placeDrop(type, x, z);
    dragType = null;
    hideDropGhost();
  }
  function dropOn3d(e) {
    var type = e.dataTransfer && (e.dataTransfer.getData("text/furn-type") || e.dataTransfer.getData("text/plain"));
    if (!type || !FURN[type]) return;
    e.preventDefault();
    e.stopPropagation();
    var p = dropPoint();
    placeDrop(type, p.x, p.z);
    dragType = null;
    hideDropGhost();
  }
  [plan, view2].forEach(function (el) {
    if (!el) return;
    el.addEventListener("dragover", onDragOver);
    el.addEventListener("drop", dropOnPlan);
  });
  if (view3) {
    view3.addEventListener("dragover", onDragOver);
    view3.addEventListener("drop", dropOn3d);
  }
  if (view2) view2.addEventListener("dragleave", function (e) {
    if (!e.relatedTarget || !view2.contains(e.relatedTarget)) hideDropGhost();
  });

  /* Touch has no HTML5 drag-and-drop, so on a phone a library piece could only
     be tap-armed and then tapped onto the plan. Holding one now lifts it
     (~0.35 s, a short buzz) and it drags onto the plan with the same drop
     ghost and the same placement as a mouse drop. A quick tap still arms
     placement (mobile_shell.js); moving before the hold completes is a list
     scroll, exactly as before. */
  var touchLift = null, swallowClickUntil = 0;
  ui.addEventListener("pointerdown", function (e) {
    if (e.pointerType !== "touch") return;
    var item = e.target.closest(".furn-item[data-type]");
    if (!item || !FURN[item.dataset.type]) return;
    var d = { id: e.pointerId, x: e.clientX, y: e.clientY, type: item.dataset.type, item: item, live: false };
    d.timer = setTimeout(function () {
      d.live = true;
      dragType = d.type;
      item.classList.add("touch-lifted");
      try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
    }, 350);
    touchLift = d;
  });
  // once lifted, the finger drags the piece, not the list
  ui.addEventListener("touchmove", function (e) {
    if (touchLift && touchLift.live) e.preventDefault();
  }, { passive: false });
  function overPlan(x, y) {
    var el = document.elementFromPoint(x, y);
    return !!el && !!plan && (el === plan || (!!view2 && view2.contains(el)));
  }
  window.addEventListener("pointermove", function (e) {
    var d = touchLift;
    if (!d || e.pointerId !== d.id) return;
    if (!d.live) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) { clearTimeout(d.timer); touchLift = null; }
      return;
    }
    if (overPlan(e.clientX, e.clientY)) showDropGhost(e);
    else hideDropGhost();
  });
  function endLift(e, drop) {
    var d = touchLift;
    if (!d || e.pointerId !== d.id) return;
    clearTimeout(d.timer);
    touchLift = null;
    d.item.classList.remove("touch-lifted");
    if (!d.live) return;
    swallowClickUntil = Date.now() + 500; // the lift is not also a tap-to-arm
    hideDropGhost();
    dragType = null;
    if (drop && overPlan(e.clientX, e.clientY)) {
      var rect = plan.getBoundingClientRect();
      placeDrop(d.type, wx(e.clientX - rect.left, e.clientY - rect.top), wz(e.clientX - rect.left, e.clientY - rect.top));
    }
  }
  window.addEventListener("pointerup", function (e) { endLift(e, true); });
  window.addEventListener("pointercancel", function (e) { endLift(e, false); });
  ui.addEventListener("click", function (e) {
    if (Date.now() < swallowClickUntil && e.target.closest(".furn-item[data-type]")) {
      e.stopPropagation();
      e.preventDefault();
    }
  }, true);
}

function updateCostChip() {
  var chip = $("costChip");
  var tot = $("costTotal");
  if (!chip || !tot) return;
  var text = tot.textContent || "";
  chip.textContent = text;
  chip.hidden = !text || text === "₪0";
}

function initPlannerChrome() {
  applyPlannerChrome();
  /* Undo/redo can add or remove a storey, so the tab strip has to be redrawn
     from the restored workspace. Registered rather than called from history.js:
     this module is its own entry point in index.html, outside main.js's graph,
     so nothing there can import it. */
  onAfterRestore(renderFloorTabs);
  // the Layers row can flip the same overlay; keep the strip's button in step
  onAfterRender(syncFloorRefToggle);

  document.querySelectorAll("#leftTabs [data-left-tab]").forEach(function (b) {
    b.addEventListener("click", function () {
      setLeftTab(b.getAttribute("data-left-tab"));
    });
  });

  var start = $("start-screen");
  if (start) {
    start.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-start]");
      if (!btn) return;
      applyStart(btn.getAttribute("data-start"));
    });
    wireStartScreen(start, function () { closeStartScreen(true); syncEmptyPlan(); });
  }

  var costChip = $("costChip");
  if (costChip) {
    costChip.addEventListener("click", function (e) {
      e.stopPropagation();
      var sec = document.querySelector(".cost-section");
      if (sec) sec.classList.remove("collapsed");
      sec && sec.scrollIntoView({ block: "nearest" });
    });
  }

  bindLibraryDrag();
  initPlannerWorkflow();
  initPlanningGuide();
  onLangChange(function () {
    applyPlannerChrome();
    updateToolHint();
  });
  window.addEventListener("planner-tool", updateToolHint);
  window.addEventListener("planner-place", updateToolHint);
  // the rectangle hint changes with its first corner, which fires no tool event
  onAfterRender(updateToolHint);
  var cc = $("center-canvas");
  if (cc && window.MutationObserver) {
    new MutationObserver(syncViewPills).observe(cc, { attributes: true, attributeFilter: ["class"] });
  }
  // Dollhouse is 3D with the cutaway on: its chip in the 3D pane moves the highlight too
  window.addEventListener("walls3d:changed", syncViewPills);
  labelViewButtons($("viewModePill"));
  onLangChange(function () {
    labelViewButtons($("viewModePill"));
    document.querySelectorAll("select.view-mode-select").forEach(fillViewModeSelect); // the phone header has its own
    // applyStatic reset the tab title to the static one; name the view again
    syncPageTitle();
  });
  var tot = $("costTotal");
  if (tot && window.MutationObserver) {
    new MutationObserver(updateCostChip).observe(tot, { childList: true, characterData: true, subtree: true });
  }
  updateCostChip();

  if (typeof window.__setViewMode === "function") {
    var saved = null;
    try {
      saved = localStorage.getItem(VIEW_KEY);
    } catch (_) {}
    if (window.innerWidth > 768) window.__setViewMode(saved || "plan");
  }

  maybeShowStart();
  initCoach();
  initEmptyPlan();
  window.dispatchEvent(new CustomEvent("planner-boot-ready", { detail: "chrome" }));
}

if (window.__home3dStylesReady) await window.__home3dStylesReady;
window.dispatchEvent(new CustomEvent("planner-boot-start", { detail: "chrome" }));
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initPlannerChrome);
} else {
  initPlannerChrome();
}

// used by ui.js runAction without a circular init race: these are live bindings
window.__plannerChrome = {
  openStartScreen: openStartScreen,
  applyStart,
  applyPlannerChrome: applyPlannerChrome,
  renderFloorTabs: renderFloorTabs,
  addFloorFromUI: addFloorFromUI,
  setLeftTab: setLeftTab,
  updateToolHint: updateToolHint,
};
