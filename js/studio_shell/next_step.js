/* A strip over the plan with one suggested step at a time, for a home begun
   from the start page: name the room, door, window, furniture, 3D. It waits
   while a tool is up and goes for good with its X. */
import { canEditPlan, S } from "../state.js";
import { uiDir } from "../text_dir.js";
import { getLang, onLangChange, t } from "../i18n.js";
import { detectRooms } from "../geometry.js";
import { onAfterRender } from "../plan2d.js";
import { drawingPressed, gameActive, placeStrip } from "./selection_bar.js";
import { roomPreset } from "../room_presets.js";
import { normalizePlanningGuide } from "../planning_guide.js";
import { editRoomDetails } from "../ui_planning_guide.js";
import { furnishRoomAction } from "../generator/room_panel.js";
import { setTool } from "../interaction.js";
import { el, icon } from "./panel.js";
import { nextStep, ROOM_USES, roomFacts, stepKey } from "./first_steps.js";
import { importChecking, initImportCheck, refreshImportCheck } from "./import_check.js";
import { startMsg } from "./start_strings.js";

let strip = null, stepHooks = null, shownKey = "", queuedStep = false, armedFor = null;
const progress = new Map();

function currentProgress() {
  const key = S.workspace.documentKey;
  if (!progress.has(key)) progress.set(key, { seen3d: false, skipped: new Set() });
  return progress.get(key);
}

function guidanceWanted() {
  return document.body.matches(".studio, .st-phone") && !gameActive() && S.workspace?.guidance?.enabled &&
    canEditPlan() && !progress.get(S.workspace.documentKey)?.dismissed;
}

function facts(seen) {
  const rooms = roomFacts(detectRooms(), S);
  return { ...seen, rooms, selected: S.sel?.kind === "room" ? S.sel.ref : null };
}

function act(label, run, primary) {
  const b = el("button", primary ? "primary" : "", label);
  b.type = "button";
  b.addEventListener("click", () => { run(); queueStep(); });
  return b;
}
function actionsOf(step, seen) {
  if (step.id === "use") return ROOM_USES.map(id => {
    const name = t(roomPreset(id).i18n);
    return act(name, () => {
      editRoomDetails({ roomKey: step.room, roomType: id, name });
      seen.requestedUse = null;
    });
  });
  if (step.id === "door" || step.id === "window")
    return [act(startMsg(step.id), () => { armedFor = step; setTool(step.id); }, true)];
  if (step.id === "furnish") return [
    act(startMsg("arrange"), () => {
      if (!roomFacts(detectRooms(), S).find(r => r.key === step.room)?.use) seen.requestedUse = step.room;
      else furnishRoomAction(step.room);
    }, true),
    act(startMsg("pick"), () => stepHooks.showTask("furnish")),
  ];
  return [act(startMsg("open3d"), () => window.__setViewMode(document.body.classList.contains("st-phone") ? "3d" : "split"), true)];
}
function stop() {
  currentProgress().dismissed = true;
  S.workspace.guidance = normalizePlanningGuide({ ...S.workspace.guidance, enabled: false });
  queueStep();
}

function refreshStep() {
  // ending the tool under a finger would take back what it is placing
  if (drawingPressed()) return;
  if (!guidanceWanted()) { refreshImportCheck(); if (strip) strip.hidden = true; return; }
  const seen = currentProgress(), now = facts(seen);
  let step = nextStep(now);
  if (step?.id === "see" && document.getElementById("view-3d")?.offsetWidth) {
    seen.seen3d = true;
    step = null;
  }
  // Only the opening on this room's boundary completes the armed tool.
  if (armedFor && S.tool === armedFor.id && now.rooms.find(r => r.key === armedFor.room)?.[armedFor.id]) {
    armedFor = null;
    setTool("select");
  }
  if (refreshImportCheck() || S.wallEditProposal || S.tool !== "select") { if (strip) strip.hidden = true; return; }
  armedFor = null;
  if (!step || step.id === "room" || S.placeType) { if (strip) strip.hidden = true; return; } // an empty plan has its own card
  if (!strip) {
    strip = el("section", "st-next");
    strip.id = "st-next"; // messages keep clear of it (js/ui/toast_place.js)
    const status = el("div", "st-next-text");
    status.setAttribute("role", "status");
    status.setAttribute("aria-atomic", "true");
    strip.append(status);
    document.getElementById("center-canvas").append(strip);
  }
  strip.hidden = !placeStrip(strip);
  const key = S.workspace.documentKey + "|" + stepKey(step) + getLang();
  if (key === shownKey) return;
  const restoreFocus = strip.contains(document.activeElement);
  shownKey = key;
  strip.dir = uiDir(getLang());
  const count = step.at ? startMsg("step", step) : "";
  strip.setAttribute("aria-label", count || startMsg(step.id));
  const text = strip.firstElementChild, title = el("strong", "", startMsg(step.id));
  text.replaceChildren(el("small", "", count), title);
  if (step.id !== "use") text.append(el("span", "", startMsg(step.id + "Text")));
  const row = el("div", "st-next-actions"), close = el("button", "st-icon");
  row.append(...actionsOf(step, seen), act(startMsg("skip"), () => {
    seen.requestedUse = null;
    seen.skipped.add(stepKey(step));
  }));
  close.type = "button";
  close.title = startMsg("stop");
  close.setAttribute("aria-label", startMsg("stop"));
  close.append(icon("ph-x"));
  close.addEventListener("click", stop);
  while (text.nextSibling) text.nextSibling.remove();
  strip.append(row, close);
  if (restoreFocus) row.querySelector("button")?.focus({ preventScroll: true });
}
function queueStep() {
  if (queuedStep || (!guidanceWanted() && !importChecking() && (!strip || strip.hidden))) return;
  queuedStep = true;
  requestAnimationFrame(() => { queuedStep = false; refreshStep(); });
}

export function initNextStep(given) {
  stepHooks = given;
  initImportCheck(() => { currentProgress().imported = true; });
  onAfterRender(queueStep);
  new MutationObserver(queueStep).observe(document.body, { attributes: true, attributeFilter: ["class", "data-project-role"] });
  for (const name of ["planner-tool", "planner-place", "planner-selection", "studio-look", "resize", "pointerup", "pointercancel"]) window.addEventListener(name, queueStep);
  onLangChange(queueStep);
}
