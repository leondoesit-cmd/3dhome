/* The planner's Share button in the new layout: what people send, by name,
   instead of the live co-editing dialog, which stays as the last choice. */
import { getLang } from "../i18n.js";
import { proTools } from "../pro_catalog.js";
import { el, icon } from "./panel.js";
import { closeHeaderMenu, toggleHeaderMenu } from "./header_menu.js";
import { msg } from "./strings.js";

const SHARE_ROWS = [
  ["pro:presentation", "sharePresentation", "sharePresentationSub"],
  ["act:png2d", "sharePlan", ""],
  ["act:png3d", "share3d", ""],
  ["pro:proDrawing", "shareSheet", "shareSheetSub"],
  ["act:exportjson", "shareFile", "shareFileSub"],
];

function row(glyph, name, sub, go) {
  const b = el("button", "st-tool st-share-row"), text = el("span");
  b.type = "button";
  text.append(el("span", "", msg(name)));
  if (sub) text.append(el("small", "", msg(sub)));
  b.append(icon(glyph), text);
  b.addEventListener("click", () => { closeHeaderMenu(); go(); });
  return b;
}

/* `on()`: is the new layout showing; `run(tool)`: runs a catalog tool. */
export function initShareMenu({ on, run }) {
  document.addEventListener("click", event => {
    const button = on() && event.target.closest?.("#topbar [data-ps='share']");
    if (!button) return;
    event.stopImmediatePropagation();
    toggleHeaderMenu(button, document.body, msg("share"), () => {
      const list = el("div", "st-tools"), tools = proTools("plan");
      list.lang = getLang();
      for (const [bind, name, sub] of SHARE_ROWS) {
        const tool = tools.find(t => t.bind === bind);
        if (tool) list.append(row(tool.icon, name, sub, () => run(tool)));
      }
      list.append(row("ph-users", "shareLive", "shareLiveSub", () => import("../workspace.js").then(m => m.openWorkspace("collaborate"))));
      return list;
    });
  }, true);
}
