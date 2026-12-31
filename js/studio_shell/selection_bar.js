/* The short bar beside the selected object in the plan: its likeliest actions,
   Details (the inspector) and the full right-click menu. Placement is
   js/studio_shell/place_bar.js; the actions are js/studio_tasks.js. */
import { S } from "../state.js";
import { planRotRad } from "../plan_view.js";
import { getLang } from "../i18n.js";
import { conHits, onAfterRender, requestRender2D, rotatePx, sx, sz } from "../plan2d.js";
import { roomByKey } from "../geometry.js";
import { selectionActions, selectionKind } from "../studio_tasks.js";
import { el, icon, toolLabel, toolName } from "./panel.js";
import { pillsOf } from "../distance_pills.js";
import { roomStampBoxes } from "../plan2d/room_labels.js";
import { outsideDimBoxes } from "../plan2d/dim_chains.js";
import { choosePlace, coveredBy, selectionBox, selectionKey, pendingClearance } from "./place_bar.js";
import { msg } from "./strings.js";

let bar = null, shownFor = "", barHooks = null, queued = false;
const clearance = pendingClearance();
let lastPlacement = "", lastPaint = "", fittedWidth = 0, lastSide = {};
let overflow = [];

export function gameActive() {
  return document.body.matches(".rc-playing, .zombies-on, .lava-on");
}

function button(name, iconName, run, danger) {
  const b = el("button", danger ? "danger" : "");
  b.type = "button";
  b.title = name;
  b.append(icon(iconName), toolLabel(name));
  b.setAttribute("aria-label", name);
  b.addEventListener("click", run);
  return b;
}

function openAllActions(event) {
  const opener = event.currentTarget, r = opener.getBoundingClientRect();
  const items = overflow.map(b => ({
    label: b.title, icon: b.querySelector("i").className, danger: b.classList.contains("danger"), run: () => b.click(),
  }));
  // the click that opens the menu must not count as a click outside it
  requestAnimationFrame(() => {
    if (opener.isConnected && !bar.hidden) window.__showCtxMenu?.(bar.dir === "rtl" ? r.right : r.left, r.bottom + 6, opener, items);
  });
}

function fill(kind) {
  const he = getLang() === "he";
  bar.dir = he ? "rtl" : "ltr";
  fittedWidth = 0;
  bar.replaceChildren(...selectionActions(kind).map(a => {
    const b = button(a.name ? a.name[he ? "he" : "en"] : toolName(a.tool), a.tool.icon, () => barHooks.run(a.tool), a.danger);
    b.hidden = !!a.menu;
    b.classList.toggle("in-menu", !!a.menu);
    return b;
  }));
  bar.append(button(msg("details"), "ph-sliders-horizontal", barHooks.details));
  const more = button(msg("moreActions"), "ph-dots-three", openAllActions);
  more.classList.add("st-sel-more");
  bar.append(more);
  bar.setAttribute("aria-label", msg("selection"));
}

function fitActions(width) {
  if (width === fittedWidth) return;
  fittedWidth = width;
  const all = [...bar.children].slice(0, -1), actions = all.filter(b => !b.classList.contains("in-menu"));
  // the menu has its own Delete, with its shortcut
  overflow = all.filter(b => b.classList.contains("in-menu") && !b.classList.contains("danger"));
  for (const b of actions) b.hidden = false;
  bar.classList.remove("compact");
  if (bar.offsetWidth > width) bar.classList.add("compact");
  while (bar.offsetWidth > width && actions.length) {
    const b = actions.pop();
    b.hidden = true;
    overflow.unshift(b);
  }
}

/* The part of the plan nothing floats over, in the plan's own pixels. */
export function freeRegion(host) {
  const h = host.getBoundingClientRect(), region = { left: 12, top: 12, right: h.width - 12, bottom: h.height - 12 };
  for (const panel of document.querySelectorAll(".st-dock:not([hidden]), body.st-insp-open #right-inspector")) {
    const r = panel.getBoundingClientRect();
    if (!r.width || r.right <= h.left || r.left >= h.right) continue;
    if (r.left - h.left < h.right - r.right) region.left = Math.max(region.left, r.right - h.left + 12);
    else region.right = Math.min(region.right, r.left - h.left - 12);
  }
  return region;
}

/* A strip along the top of the plan, in the room the panels and the floor
   buttons leave; a phone places it over the tasks (css/studio_start.css). */
export function placeStrip(strip) {
  const small = document.body.classList.contains("st-phone"), host = strip.parentNode, region = freeRegion(host);
  const floors = document.getElementById("floor-tabs")?.getBoundingClientRect(), base = host.getBoundingClientRect();
  let top = 0;
  if (floors?.width) {
    const atLeft = floors.left - base.left < base.width / 2;
    const left = atLeft ? Math.max(region.left, floors.right - base.left + 12) : region.left;
    const right = atLeft ? region.right : Math.min(region.right, floors.left - base.left - 12);
    if (small || right - left >= 380) Object.assign(region, { left, right });
    // too little room beside the floors: the whole width under them and the layers chip
    else for (const id of ["floor-tabs", "psLayersChip"]) {
      const r = document.getElementById(id)?.getBoundingClientRect();
      if (r?.width) top = Math.max(top, r.bottom - base.top + 8);
    }
  }
  strip.style.left = small ? "" : (region.left + region.right) / 2 + "px";
  // buttons at the top of the view: the strip starts under the ones it would cover
  if (!small) for (const button of document.querySelectorAll("#view-3d > .view-edit-btn")) {
    const r = button.getBoundingClientRect(), width = Math.min(strip.offsetWidth || region.right - region.left, region.right - region.left);
    if (r.width && r.top - base.top < 60 && r.right - base.left > (region.left + region.right - width) / 2 && r.left - base.left < (region.left + region.right + width) / 2) top = Math.max(top, r.bottom - base.top + 8);
  }
  strip.style.top = top ? top + "px" : "";
  strip.style.maxWidth = small ? "" : Math.max(0, region.right - region.left) + "px";
  return small || region.right > region.left;
}

export function selectionOnScreen(plan = document.getElementById("view-2d")) {
  const surface = document.getElementById("plan").getBoundingClientRect(), base = plan.getBoundingClientRect();
  return selectionBox(S.sel, S, (x, z) => {
    const p = rotatePx(sx(x), sz(z));
    return [p.x + surface.left - base.left, p.y + surface.top - base.top];
  }, ref => (roomByKey(ref)?.pts || []).map(p => [p.x, p.z]));
}

/* Details slides over the plan's edge: a selected piece it would cover moves
   out from under it (the view pans; nothing in the plan changes). */
export function bringSelectionClear() {
  clearance.request(S.sel);
  queueSelectionBar();
}

function clearPanel() {
  if (!clearance.take(S.sel)) return;
  if (!document.body.classList.contains("st-insp-open")) return;
  const plan = document.getElementById("view-2d");
  if (!plan.offsetWidth || !S.sel || S.sel.kind === "room") return;
  const by = coveredBy(selectionOnScreen(plan), freeRegion(plan));
  if (!by) return;
  const a = planRotRad();
  S.OX -= by * Math.cos(a);
  S.OY += by * Math.sin(a);
  requestRender2D();
}

// what covering a held distance and a number outside the building costs (a name is 100)
const HELD = 70, OUTSIDE = 45;
export function refreshSelectionBar() {
  if (!bar) return;
  const on = document.body.classList.contains("studio"), kind = selectionKind(S.sel);
  const busy = clearance.busy || S.placeType || (S.tool && S.tool !== "select");
  const suspended = !on || gameActive();
  if (suspended && !document.body.classList.contains("st-phone")) clearance.cancel();
  else if (!suspended) clearPanel();
  const plan = document.getElementById("view-2d");
  if (suspended || busy || !kind || !selectionActions(kind).length || !plan.offsetWidth) {
    bar.hidden = true;
    lastPlacement = "";
    return;
  }
  const key = kind + "|" + getLang();
  if (key !== shownFor) { fill(kind); shownFor = key; }
  if (bar.parentNode !== plan) plan.append(bar);
  bar.hidden = false;
  const region = freeRegion(plan), box = selectionOnScreen(plan);
  const surface = document.getElementById("plan").getBoundingClientRect(), base = plan.getBoundingClientRect();
  const onPlan = b => ({ x: b.x + surface.left - base.left, y: b.y + surface.top - base.top, w: b.w, h: b.h || 16, cost: b.cost });
  const held = [...conHits.map(b => ({ ...b, cost: HELD })), ...roomStampBoxes(), ...outsideDimBoxes().map(b => ({ ...b, cost: OUTSIDE }))].map(onPlan);
  const labels = [...(S.sel.ref ? pillsOf("2d").filter(p => p.itemId === S.sel.ref.id) : []), ...held];
  // once painted, the labels count; the bar does not follow them as the pointer comes and goes
  const placement = JSON.stringify([key, box, region, labels.length > 0, document.documentElement.dataset.look]);
  if (placement === lastPlacement) return;
  lastPlacement = placement;
  fitActions(region.right - region.left);
  const selected = selectionKey(S.sel);
  const at = choosePlace(box, { width: bar.offsetWidth, height: bar.offsetHeight }, region, 28, labels, lastSide.key === selected && lastSide.side);
  lastSide = { key: selected, side: at?.side };
  if (!at) { bar.hidden = true; lastPlacement = ""; return; }
  bar.style.left = Math.round(at.left) + "px";
  bar.style.top = Math.round(at.top) + "px";
}
// HUD animations can repaint without moving the selection or the viewport.
function afterPaint() {
  if (!document.body.classList.contains("studio") || !S.sel || clearance.busy || gameActive() || S.placeType || S.tool !== "select") return;
  const { kind, ref, refs } = S.sel;
  if (!selectionActions(kind).length) return;
  const geometry = (refs || [ref]).map(r => [r?.x, r?.z, r?.w, r?.d, r?.rot, r?.s, r?.width]);
  const wall = kind === "wall" ? ref : kind === "opening" ? S.walls.find(w => w.id === ref.wall) : null;
  const ends = wall && [S.nodes[wall.a], S.nodes[wall.b], wall.bulge, wall.geometry, wall.curve];
  const signature = JSON.stringify([S.SC, S.OX, S.OY, S.CW, S.CH, S.planRot, geometry, ends,
    kind === "room" ? roomByKey(ref)?.pts : null]);
  if (signature === lastPaint) return;
  lastPaint = signature;
  queueSelectionBar();
}

export function queueSelectionBar() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; refreshSelectionBar(); barHooks?.visibility?.(); });
}

/* A press on the drawing that has not ended yet. */
export function drawingPressed() { return clearance.busy; }

/* `given`: run(tool), details(), released() after a press on the drawing ends. */
export function initSelectionBar(given) {
  barHooks = given;
  bar = el("div", "st-selbar");
  bar.setAttribute("role", "toolbar");
  bar.hidden = true;
  // the plan under the bar must not take its clicks as drawing
  for (const type of ["pointerdown", "mousedown", "dblclick", "wheel"]) bar.addEventListener(type, e => e.stopPropagation(), { passive: true });
  const canvas = document.getElementById("center-canvas");
  canvas.addEventListener("pointerdown", event => {
    if (!document.body.matches(".studio, .st-phone") || !event.target.matches("#plan, #plan-hud, #v3d")) return;
    clearance.begin(event.pointerId);
    if (document.body.classList.contains("st-phone")) barHooks.pressed();
    queueSelectionBar();
  }, true);
  for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, event => {
    if (clearance.end(event.pointerId)) requestAnimationFrame(barHooks.released);
  }, true);
  window.addEventListener("blur", () => {
    clearance.cancel();
    barHooks.released();
  });
  window.addEventListener("planner-place", queueSelectionBar);
  window.addEventListener("planner-tool", queueSelectionBar);
  window.addEventListener("resize", () => {
    fittedWidth = 0;
    lastPlacement = "";
    queueSelectionBar();
  });
  onAfterRender(afterPaint);
}
export function relabelSelectionBar() { shownFor = ""; lastPlacement = ""; queueSelectionBar(); }
