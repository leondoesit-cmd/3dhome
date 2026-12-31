/* The rail of tasks and the dock beside it, one set per editor (planner, model
 * editor, cabinet designer). A task opens its tools in the dock; a pinned task
 * stays beside the drawing, any other steps aside when the work starts. */
import { uiDir } from "../text_dir.js";
import { getLang } from "../i18n.js";
import { studioTasks, taskForBinding } from "../studio_tasks.js";
import { keepOneStop, toolbarStep } from "../ribbon_keys.js";
import { el, icon, markActive, taskBody } from "./panel.js";
import { msg } from "./strings.js";

const LS_PINS = "mf.studioPins";
const nameOf = task => task.name[getLang() === "he" ? "he" : "en"];

/* Pins of every editor in one list: "furnish" for the planner (as first
   stored), "cab:layout" for the others. */
let pins = null;
function pinned(key) {
  if (!pins) {
    pins = new Set(["furnish", "layers", "cab:layout"]);
    try { const saved = JSON.parse(localStorage.getItem(LS_PINS)); if (Array.isArray(saved)) pins = new Set(saved); } catch { /* first visit */ }
  }
  return pins.has(key);
}
function togglePin(key) {
  if (pinned(key)) pins.delete(key); else pins.add(key);
  try { localStorage.setItem(LS_PINS, JSON.stringify([...pins])); } catch { /* private window */ }
}

export function iconButton(name, label, run) {
  const b = el("button", "st-icon");
  b.type = "button";
  b.title = label;
  b.setAttribute("aria-label", label);
  b.append(icon(name));
  b.addEventListener("click", run);
  return b;
}

/* `editor` plan | model | cab. `run(tool)` runs a catalog tool. `extra` more
   rail entries ({id, name(), icon}) with no tools of their own. `withSide(id)`
   says which tasks also show the editor's own column in the dock. `opened(id)`
   is told of every change, null when the dock closes. */
export function createTaskRail({ editor, run, extra = [], withSide = () => false, opened = () => {} }) {
  const rail = el("nav", "st-rail"), dock = el("section", "st-dock"), head = el("header", "st-dock-head"), body = el("div", "st-dock-body");
  let open = null, active = "", side = false;
  const key = id => (editor === "plan" ? id : editor + ":" + id);
  const buttons = () => [...rail.querySelectorAll("[data-task]")];
  const nameFor = id => { const own = extra.find(e => e.id === id); return own ? own.name() : nameOf(studioTasks(editor).find(t => t.id === id)); };
  dock.hidden = true;
  dock.append(head, body);

  function show(id, showSide) {
    const other = open !== id;
    open = id;
    side = !!id && (withSide(id) || !!showSide);
    dock.hidden = !id;
    dock.dataset.open = id || "";
    dock.classList.toggle("with-side", side);
    for (const b of buttons()) b.setAttribute("aria-expanded", String(b.dataset.task === id));
    if (id) {
      const on = pinned(key(id)), pin = iconButton(on ? "ph-push-pin-slash" : "ph-push-pin", msg(on ? "unpin" : "pin"), () => {
        togglePin(key(id));
        show(id, side);
        head.querySelector("button").focus();
      });
      pin.setAttribute("aria-pressed", String(on));
      head.replaceChildren(el("h3", "", nameFor(id)), pin, iconButton("ph-x", msg("close"), close));
      const task = studioTasks(editor).find(t => t.id === id);
      body.replaceChildren(...(task ? [taskBody(task, run)] : []));
      if (other) dock.scrollTop = body.scrollTop = 0; // a new task starts at its first tool
      dock.setAttribute("aria-label", nameFor(id));
      markActive(dock, active);
    }
    opened(id, !!id && pinned(key(id)));
  }
  function close() {
    const from = open, held = dock.contains(document.activeElement);
    show(null);
    if (held) rail.querySelector(`[data-task="${from}"]`)?.focus();
  }
  function sync(bind) {
    active = bind || "";
    markActive(dock, active);
    const owner = active && active !== "tool:select" ? taskForBinding(editor, active) : null;
    for (const b of buttons()) b.classList.toggle("armed", b.dataset.task === owner);
  }
  function fill() {
    const entry = (id, name, iconName) => {
      const b = el("button", "st-task");
      b.type = "button";
      b.dataset.task = id;
      b.title = name;
      b.setAttribute("aria-expanded", String(open === id));
      b.append(icon(iconName), el("span", "", name));
      b.addEventListener("click", () => { if (open === id) close(); else show(id); });
      return b;
    };
    rail.dir = dock.dir = uiDir(getLang());
    const tasks = studioTasks(editor).filter(task => !task.header);
    rail.replaceChildren(...tasks.map(task => entry(task.id, nameOf(task), task.icon)));
    if (extra.length) rail.append(el("span", "st-rail-gap"), ...extra.map(e => entry(e.id, e.name(), e.icon)));
    rail.setAttribute("aria-label", msg("tasks"));
    keepOneStop(buttons());
    sync(active);
  }
  rail.addEventListener("keydown", event => {
    const all = buttons(), at = all.indexOf(event.target), next = at < 0 ? -1 : toolbarStep(event.key, at, all.length, rail.dir === "rtl");
    if (next < 0) return;
    event.preventDefault();
    event.stopPropagation();
    all.forEach((b, i) => { b.tabIndex = i === next ? 0 : -1; });
    all[next].focus();
  });
  fill();
  return {
    rail, dock, show, close, sync,
    get open() { return open; },
    relabel() { fill(); if (open) show(open, side); },
    /* the work starts: a task that is not pinned steps aside */
    stepAside() { if (open && !pinned(key(open))) show(null); },
  };
}
