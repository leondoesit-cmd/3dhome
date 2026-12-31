/* A task's tools as a panel: the main ones as rows, the rest in named groups,
   closed. Used by the dock beside the rail and by the header's Project and
   View menus. Keyboard: the panel is one Tab stop, arrows move inside it. */
import { proLabel } from "../pro_catalog.js";
import { getLang } from "../i18n.js";
import { keepOneStop, toolbarStep } from "../ribbon_keys.js";
import { msg } from "./strings.js";

export function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
export function icon(name) {
  const i = el("i", "ph " + name);
  i.setAttribute("aria-hidden", "true");
  return i;
}
export function toolLabel(name) {
  const span = el("span", "", name);
  if (getLang() === "he" && /\d/.test(name)) {
    span.replaceChildren(...name.split(/(\d+(?:[.,]\d+)?°?)/).map((part, i) => {
      if (!(i % 2)) return part;
      const number = el("bdi", "", part);
      number.dir = "ltr";
      return number;
    }));
  }
  return span;
}
export function toolName(tool) { return proLabel(tool.label, getLang()); }

let keyText = key => key;
export function useKeyLabels(fn) { keyText = fn; }
export function keyFor(key) { return keyText(key); }

function toolRow(tool, run) {
  const name = toolName(tool), b = el("button", "st-tool");
  b.type = "button";
  b.dataset.proBind = tool.bind || "";
  b.append(icon(tool.icon), toolLabel(name));
  if (tool.key) {
    const shortcut = el("kbd", "", keyText(tool.key));
    shortcut.dir = "ltr";
    b.append(shortcut);
  }
  b.title = name;
  if ((tool.bind || "").startsWith("planned:")) { b.classList.add("planned"); b.title = name + " · " + msg("notYet"); }
  if (!tool.bind) { b.disabled = true; b.title = name + " · " + msg("notYet"); }
  else b.addEventListener("click", () => run(tool));
  return b;
}

const ROWS = ".st-tool, .st-more > summary";
/* One Tab stop per panel; closed groups are skipped. */
export function wireRows(root) {
  const all = () => [...root.querySelectorAll(ROWS)];
  const shown = () => all().filter(row => !row.disabled && row.getClientRects().length);
  keepOneStop(all().filter(row => !row.disabled), all());
  root.addEventListener("keydown", event => {
    const rows = shown(), at = rows.indexOf(event.target);
    if (at < 0) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.stopPropagation();
      if (event.target.matches("summary")) {
        event.preventDefault();
        event.target.parentElement.open = event.key === (document.documentElement.dataset.textDir === "rtl" ? "ArrowLeft" : "ArrowRight");
        return;
      }
      // tiles (a phone's sheet) stand side by side; a list has nothing beside a row
      let grid = event.target.parentElement;
      while (getComputedStyle(grid).display === "contents") grid = grid.parentElement;
      const style = getComputedStyle(grid);
      if (style.display !== "grid" || !style.gridTemplateColumns.includes(" ")) return;
      const by = (event.key === "ArrowLeft") === (style.direction === "rtl") ? 1 : -1;
      if (!rows[at + by]) return;
      event.preventDefault();
      rows[at + by].focus();
      return;
    }
    const next = toolbarStep(event.key, at, rows.length);
    if (next < 0) return;
    event.preventDefault();
    event.stopPropagation();
    rows[next].focus();
  });
  root.addEventListener("focusin", event => {
    if (!event.target.matches(ROWS)) return;
    for (const row of all()) { row.tabIndex = row === event.target ? 0 : -1; delete row.dataset.stop; }
    event.target.dataset.stop = "1";
  });
}

let lastGroup = "";
/* The list alone; the caller adds its own heading. */
export function taskBody(task, run) {
  const body = el("div", "st-tools");
  body.setAttribute("role", "group");
  body.setAttribute("aria-label", task.name[getLang() === "he" ? "he" : "en"]);
  for (const tool of task.main) body.append(toolRow(tool, run));
  /* The rest by name, each group closed with its count: one "More" over
     thirty tools would only hide them again. The last one opened stays open. */
  if (task.more.length) body.append(el("h4", "st-more-head", msg("more")));
  // a group of one, or the only short one, is just an extra click before its tools
  const bare = group => group.tools.length === 1 || task.more.length === 1 && group.tools.length <= 6;
  for (const group of [...task.more.filter(bare), ...task.more.filter(group => !bare(group))]) {
    if (bare(group)) {
      for (const tool of group.tools) body.append(toolRow(tool, run));
      continue;
    }
    const box = el("details", "st-more"), head = el("summary");
    box.dataset.group = group.key;
    box.open = lastGroup === group.key;
    head.append(icon("ph-caret-right"), el("span", "", proLabel(group.label, getLang())), el("small", "", String(group.tools.length)));
    const tools = el("div", "st-more-tools");
    for (const tool of group.tools) tools.append(toolRow(tool, run));
    box.append(head, tools);
    box.addEventListener("toggle", () => { if (box.open) lastGroup = group.key; else if (lastGroup === group.key) lastGroup = ""; });
    body.append(box);
  }
  wireRows(body);
  return body;
}

/* The armed tool stays marked wherever its button is drawn. */
export function markActive(root, bind) {
  for (const row of root.querySelectorAll(".st-tool")) {
    const on = !!bind && row.dataset.proBind === bind;
    row.classList.toggle("on", on);
    if (on) row.setAttribute("aria-current", "true"); else row.removeAttribute("aria-current");
  }
}
