/* What a tutorial step calls the editor's controls, and where they are in the
   studio layout. A step's text names a control by its binding or string key,
   "{{mcmd:extrude}}" or "{{fcFldDepth}}", and is shown with the words printed
   on that control, so the two cannot drift apart in either language. */
import { PRO_CATALOG, proLabel } from "../pro_catalog.js";
import { studioTasks, taskForBinding } from "../studio_tasks.js";

const controlLabels = new Map();
for (const [, groups] of PRO_CATALOG.model.tabs)
  for (const [, tools] of groups) for (const tool of tools) if (!controlLabels.has(tool.bind)) controlLabels.set(tool.bind, tool.label);

/* `studio` puts the task before the tool ("Features › Extrude"); `say` reads
   an interface string by its key. */
export function withControlNames(text, { lang, studio, say }) {
  return text.replace(/\{\{([^}]+)\}\}/g, (whole, name) => {
    if (!name.includes(":")) return say(name);
    if (!controlLabels.has(name)) return whole;
    const tool = proLabel(controlLabels.get(name), lang);
    const task = studio && studioTasks("model").find(t => t.id === taskForBinding("model", name));
    return task ? (lang === "he" ? task.name.he : task.name.en) + " › " + tool : tool;
  });
}

/* The next thing to press for a tool in the studio layout: its task on the
   rail (a phone: in the bottom bar), then its group when that is closed, then
   the tool. Once the tool is picked the work is on the canvas. `sheets` is
   where a phone keeps its bar and sheet: outside the editor. */
export function studioControl(root, bind, sheets) {
  const task = taskForBinding("model", bind);
  const rail = sheets ? sheets.querySelector(`.st-tabs[data-editor="model"] > [data-task="${task}"]`) : root.querySelector(`.st-rail [data-task="${task}"]`);
  if (!rail) return null;
  if (bind.startsWith("mcmd:") && root.querySelector(`[data-command="${bind.slice(5)}"].on`)) return root.querySelector(".md-mid");
  const dock = sheets ? sheets.querySelector(".st-sheet") : root.querySelector(".st-dock");
  const tool = dock && !dock.hidden && dock.querySelector(`[data-pro-bind="${bind}"]`);
  if (!tool) return rail;
  const group = tool.closest("details");
  return group && !group.open ? group.querySelector("summary") : tool;
}
