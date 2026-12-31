/* The task rail inside the model editor and the cabinet designer. Their own
 * ribbon stays mounted but hidden (its bindings are what the tasks run); the
 * model editor keeps its tree, the cabinet designer's families and presets
 * column opens with the Layout task. Both editors build their page when they
 * open, so the rail is mounted when the ribbon announces itself. */
import { relocate } from "../pro_compact.js";
import { createTaskRail } from "./task_rail.js";
import { taskBody } from "./panel.js";
import { studioTasks } from "../studio_tasks.js";
import { rememberTool } from "./find.js";
import { watchFeatureForms } from "./form_focus.js";
import { closeHeaderMenu, headerMenuButton } from "./header_menu.js";

const PLACES = {
  model: { root: "#modeler", body: ".md-body", work: ".md-mid", header: ".md-head" },
  cab: { root: "#cabdes", body: ".cb-body", work: ".cb-body > :not(.st-rail):not(.st-dock):not(.cb-panel)", header: ".cb-head-main", side: ".cb-left", sideTasks: ["layout"] },
};
const mounted = {};
let hooks = null;

/* The tool the editor itself shows as armed. */
function armed(editor, root) {
  const on = root.querySelector(editor === "model" ? '.md-rail [data-command].on, [data-command].on[aria-pressed="true"]' : "[data-tool].on");
  if (!on) return "";
  return editor === "model" ? "mcmd:" + on.dataset.command : "cab:tool:" + on.dataset.tool;
}

/* The model editor's Project button carries the open document's name. */
function showName(b) {
  const name = document.getElementById("mdName")?.value;
  if (!name) return;
  b.querySelector("span").textContent = name;
  b.querySelector("span").dir = "auto";
  b.title = b.title.split(" · ")[0] + " · " + name;
  b.setAttribute("aria-label", b.title);
}
const nameChanged = () => document.querySelectorAll("#modeler .st-head-project").forEach(showName);

function headerMenus(editor, root, run) {
  const header = root.querySelector(PLACES[editor].header);
  root.querySelectorAll(".st-head-menu").forEach(b => b.remove());
  if (!header) return;
  const anchor = header.querySelector(".pr-editors");
  for (const task of studioTasks(editor).filter(t => t.header).reverse()) {
    const b = headerMenuButton(task.id, root, () => taskBody(task, tool => { closeHeaderMenu(); run(tool); }));
    if (editor === "model" && task.id === "project") showName(b);
    if (!anchor) { header.append(b); continue; }
    b.style.order = getComputedStyle(anchor).order; // some headers place their children by order
    anchor.before(b);
  }
}

function mount(editor) {
  const place = PLACES[editor], root = document.querySelector(place.root), body = root && root.querySelector(place.body);
  if (!body) return;
  const old = mounted[editor];
  if (old && old.root === root && body.contains(old.tasks.rail)) { old.tasks.relabel(); headerMenus(editor, root, old.run); return; }
  const side = place.side && root.querySelector(place.side);
  const run = tool => {
    // a feature's form opens in the tree's column, which the dock lies over
    if (editor === "model") tasks.stepAside();
    rememberTool(editor, tool);
    hooks.run(tool.bind, tool.label);
    if (side && /^cab:tab:(fams|presets|mine)$/.test(tool.bind)) tasks.show("layout");
    settle();
  };
  const settle = () => requestAnimationFrame(() => tasks.sync(armed(editor, root)));
  const tasks = createTaskRail({
    editor, run, withSide: id => !!side && place.sideTasks.includes(id),
    opened: (id, pinned) => {
      tasks?.dock.classList.toggle("pinned", pinned);
      settleSize();
    },
  });
  let sizing = false;
  function settleSize() {
    if (sizing) return;
    sizing = true;
    requestAnimationFrame(() => { sizing = false; window.dispatchEvent(new Event("resize")); });
  }
  body.prepend(tasks.rail, tasks.dock);
  if (side) relocate(side, tasks.dock);
  headerMenus(editor, root, run);
  mounted[editor] = { root, tasks, side, run };
  const chip = editor === "model" && root.querySelector("#mdSketchPlaneChip");
  const sketchIdle = () => !!chip && !chip.hidden && !/^mcmd:s(?!elect)/.test(armed(editor, root));
  /* A sketch that opens with nothing to draw with shows what there is. */
  if (chip) watchFeatureForms(root.querySelector("#mdQuickSettings"), () => document.body.classList.contains("studio"), () => tasks.stepAside());
  if (chip) new MutationObserver(() => requestAnimationFrame(() => { if (sketchIdle() && !tasks.open) tasks.show("sketch"); }))
    .observe(chip, { attributes: true, attributeFilter: ["hidden"] });
  root.addEventListener("pointerdown", event => {
    if (event.target.closest(place.work) && !(tasks.open === "sketch" && sketchIdle())) tasks.stepAside();
  }, true);
  for (const type of ["click", "keyup"]) root.addEventListener(type, settle);
  root.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !tasks.open || !tasks.dock.contains(document.activeElement)) return;
    tasks.close();
    event.stopPropagation();
    event.preventDefault();
  }, true);
  if (editor === "cab") tasks.show("layout");
}
function unmount(editor) {
  const it = mounted[editor];
  if (!it) return;
  closeHeaderMenu();
  if (it.side) relocate(it.side, null);
  it.root.querySelectorAll(".st-head-menu").forEach(b => b.remove());
  it.tasks.rail.remove();
  it.tasks.dock.remove();
  delete mounted[editor];
}

/* A tool picked in the search field, as if from its task. */
export function runInEditor(editor, tool) {
  if (mounted[editor]) mounted[editor].run(tool);
  else { rememberTool(editor, tool); hooks.run(tool.bind, tool.label); } // a phone has no rail
}

export function placeEditorRails(on) {
  for (const editor of Object.keys(PLACES)) { if (on) mount(editor); else unmount(editor); }
}
export function initEditorRails(given) {
  hooks = given;
  window.addEventListener("modeler-document-name", nameChanged);
  document.addEventListener("change", event => { if (event.target.id === "mdName") nameChanged(); });
  window.addEventListener("editor-ready", () => placeEditorRails(document.body.classList.contains("studio")));
}
