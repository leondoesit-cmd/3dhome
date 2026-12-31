/* The look and the colours, chosen from a list: in More, under the theme
   button and in the phone's More sheet. Three looks, then five colour themes. */
import { chooseMirror, isRtlLang, mirrored } from "../text_dir.js";
import { STUDIO_LOOKS, studioLook } from "../studio_tasks.js";
import { getLang } from "../i18n.js";
import { toggleHeaderMenu } from "./header_menu.js";
import { el } from "./panel.js";
import { msg } from "./strings.js";

const LS_LOOK = "mf.look";
export const COLOURS = ["light", "soft", "mid", "dark", "chrome"];

function read(key) { try { return localStorage.getItem(key); } catch { return null; } }
let unsaved = null; // a look the browser would not store: it holds for this visit

export function storedLook() { return studioLook(unsaved || read(LS_LOOK)).id; }

export function chooseLook(id) {
  unsaved = null;
  try { localStorage.setItem(LS_LOOK, id); } catch { unsaved = id; }
  window.dispatchEvent(new CustomEvent("studio-look"));
}

function radio(label, on, run) {
  const b = el("button", "ps-look-item");
  b.type = "button";
  b.setAttribute("role", "menuitemradio");
  b.setAttribute("aria-checked", String(on));
  b.append(el("span", "ps-look-dot"), el("span", "", label));
  b.addEventListener("click", run);
  return b;
}

export function lookList() {
  const look = storedLook(), he = getLang() === "he";
  const theme = document.documentElement.getAttribute("data-theme");
  const box = el("div", "ps-look");
  // a list that stays open shows the new choice, with the keyboard still on it
  const pick = (label, on, run) => box.append(radio(label, on, () => {
    run();
    if (!box.isConnected) return;
    const fresh = lookList(), at = [...box.querySelectorAll(".ps-look-item")].indexOf(document.activeElement);
    box.replaceWith(fresh);
    fresh.querySelectorAll(".ps-look-item")[at]?.focus();
  }));
  box.append(el("h4", "", msg("preview")));
  for (const item of STUDIO_LOOKS) pick(item.name[he ? "he" : "en"], look === item.id, () => chooseLook(item.id));
  box.append(el("h4", "", msg("colours")));
  for (const id of COLOURS) pick(msg(id), theme === id, () => window.dispatchEvent(new CustomEvent("choose-theme", { detail: { theme: id } })));
  const sides = mirrorSwitch();
  if (sides) box.append(el("h4", "", msg("sides")), sides);
  return box;
}

/* The same list as a menu under the theme button. */
export function openLookMenu(button) { toggleHeaderMenu(button, document.body, msg("designColours"), lookList); }

/* "Right-to-left layout": in the View menu, the phone's More sheet and the list
   above. Only a right-to-left language has one; every copy shows the choice. */
export function mirrorSwitch(cls = "") {
  if (!isRtlLang(getLang())) return null;
  const b = radio("", mirrored(), () => chooseMirror(!mirrored()));
  b.setAttribute("role", "menuitemcheckbox");
  b.className = ("ps-look-item ps-look-check " + cls).trim();
  b.lastChild.append(el("b", "", msg("mirror")), el("small", "", msg("mirrorNote")));
  return b;
}
globalThis.window?.addEventListener?.("mirror-change", () => {
  for (const b of document.querySelectorAll(".ps-look-check")) b.setAttribute("aria-checked", String(mirrored()));
});
