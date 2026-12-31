/* The header's Project and View menus, one open at a time in any editor. */
import { uiDir } from "../text_dir.js";
import { el, icon } from "./panel.js";
import { msg } from "./strings.js";

let menu = null, opener = null;

export function menuOpen() { return !!menu; }
export function closeHeaderMenu() {
  if (!menu) return;
  const held = menu.contains(document.activeElement);
  const popup = menu;
  menu = null;
  popup.remove();
  opener.setAttribute("aria-expanded", "false");
  if (held && opener.isConnected) opener.focus();
}
/* `content()` builds the list when the menu opens; `host` is where it is drawn
   (an editor's own page, which lies over the planner). */
export function headerMenuButton(id, host, content) {
  const b = el("button", "st-head-menu st-head-" + id);
  b.type = "button";
  b.dir = uiDir();
  b.setAttribute("aria-haspopup", "dialog");
  b.setAttribute("aria-expanded", "false");
  b.title = msg(id);
  const own = icon(id === "view" ? "ph-eye" : "ph-folder");
  own.classList.add("st-head-own"); // the button as an icon, where the header is narrow
  b.append(own, el("span", "", msg(id)), icon("ph-caret-down"));
  b.addEventListener("click", () => toggleHeaderMenu(b, host, msg(id), content));
  return b;
}
/* Opens the menu under `b`, or closes it when it is the one that is open. */
export function toggleHeaderMenu(b, host, label, content) {
  const again = menu && opener === b;
  closeHeaderMenu();
  if (again) return;
  opener = b;
  menu = el("div", "st-menu");
  menu.dir = b.dir || (uiDir());
  menu.setAttribute("role", "dialog");
  menu.setAttribute("aria-label", label);
  menu.append(content());
  menu.addEventListener("focusout", event => {
    if (menu && event.relatedTarget !== opener && !menu.contains(event.relatedTarget)) closeHeaderMenu();
  });
  host.append(menu);
  const r = b.getBoundingClientRect();
  menu.style.top = Math.round(r.bottom + 6) + "px";
  const edge = menu.dir === "rtl" ? r.right - menu.offsetWidth : r.left;
  menu.style.left = Math.round(Math.max(8, Math.min(edge, window.innerWidth - menu.offsetWidth - 8))) + "px";
  b.setAttribute("aria-expanded", "true");
  menu.querySelector('.st-tool:not(:disabled), summary, [aria-checked="true"]')?.focus();
}
let wired = false;
export function wireHeaderMenus() {
  if (wired) return;
  wired = true;
  document.addEventListener("pointerdown", event => {
    if (menu && !menu.contains(event.target) && !opener.contains(event.target)) closeHeaderMenu();
  }, true);
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !menu) return;
    closeHeaderMenu();
    event.stopImmediatePropagation();
    event.preventDefault();
  }, true);
  window.addEventListener("resize", closeHeaderMenu);
}
