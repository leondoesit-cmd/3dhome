/* The plan's right-click menu around the actions js/main.js builds for a
   selection: what an empty spot offers, and the shortcut each row has. */
import { t } from "./i18n.js";
import { canEditPlan } from "./state.js";
import { fitView, render2D } from "./plan2d.js";
import { setTool } from "./interaction.js";
import "./ux_strings.js";

const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || "");
const ctrl = key => (mac ? "⌘" : "Ctrl+") + key;

/* key of a menu row → the shortcut that does the same */
export function menuShortcut(key) {
  return { ctx_duplicate: ctrl("D"), ctx_delete: "Del", ux_shortcuts: "?", ux_drawRoom: "8" }[key] || "";
}

export function rotateItem() {
  return { key: "ux_rotate", icon: "ph ph-arrow-clockwise", run: () => window.__runAction?.("rotSel90") };
}

export function emptySpotItems() {
  return [
    { key: "ux_drawRoom", icon: "ph ph-rectangle", run: () => setTool("rect") },
    { key: "ux_roomPreset", icon: "ph ph-layout", run: () => setTool("roomstamp") },
    { key: "ux_zoomFit", icon: "ph ph-corners-out", run: () => { fitView(); render2D(); }, gap: true },
    { key: "ux_shortcuts", icon: "ph ph-keyboard", run: () => window.__runAction?.("shortcuts") },
  ];
}

export function fillMenu(menu, items, close) {
  menu.replaceChildren(...items.map(item => {
    const row = document.createElement("button");
    row.type = "button";
    row.setAttribute("role", "menuitem");
    row.className = (item.danger ? "danger" : "") + (item.gap || item.danger ? " gap" : "");
    const icon = document.createElement("i"); icon.className = item.icon; icon.setAttribute("aria-hidden", "true");
    const text = document.createElement("span"); text.textContent = item.label || t(item.key);
    row.append(icon, text);
    const keys = menuShortcut(item.key);
    if (keys) {
      const kbd = document.createElement("kbd");
      kbd.className = "menu-kbd";
      kbd.textContent = keys;
      row.append(kbd);
    }
    row.addEventListener("click", () => {
      close();
      if (canEditPlan() || item.key === "ux_zoomFit" || item.key === "ux_shortcuts" ||
          item.key === "ctx_editProps" || item.key === "ctx_wallType") item.run();
    });
    return row;
  }));
}

/* Arrow keys, Home and End walk the rows once the menu has the focus. */
export function menuKeys(menu) {
  menu.addEventListener("keydown", event => {
    const rows = [...menu.querySelectorAll("button:not(:disabled)")], at = rows.indexOf(document.activeElement);
    if (event.key === "Escape" && menu.classList.contains("on") && document.body.classList.contains("studio")) {
      event.preventDefault();
      event.stopPropagation();
      window.__hideCtxMenu?.();
      return;
    }
    if (document.body.classList.contains("studio") && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.stopPropagation();
      return;
    }
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
    if (next == null || !rows.length) return;
    event.preventDefault(); event.stopPropagation();
    rows[(next + rows.length) % rows.length].focus();
  });
}
