/* Accessible status colours (after SolidCraft's colour-vision modes). The
   setting puts data-palette="cvd" on <html>, which swaps the error, warning
   and success tokens (css/styles_19_color_vision.css) for shades that stay
   apart under protanopia and deuteranopia (tools/token_check.mjs proves it).
   Kept per browser in localStorage; applied at boot before anything is drawn.
   The planner and the CAD editor share the document, so one switch covers both. */
import { getLang } from "./i18n.js";

const STORE_KEY = "modelforge:statusPalette";
const CV_STRINGS = {
  label: ["Status colours", "צבעי מצב"],
  option: ["Colour-blind safe (red/green deficiency)", "בטוחים לעיוורון צבעים (חסר אדום/ירוק)"],
  hint: ["Errors, warnings and success marks use colours that stay distinct for protanopia and deuteranopia. Icons still differ too.",
    "שגיאות, אזהרות וסימני הצלחה בצבעים שנשארים נבדלים בעיוורון אדום/ירוק. גם הסמלים נשארים שונים."],
};
const cvText = key => (CV_STRINGS[key] ? CV_STRINGS[key][getLang() === "he" ? 1 : 0] : key);

export function storedStatusPalette() {
  try { return localStorage.getItem(STORE_KEY) === "cvd" ? "cvd" : "standard"; } catch (_) { return "standard"; }
}

export function applyStatusPalette(palette, persist = true, doc = typeof document !== "undefined" ? document : null) {
  const value = palette === "cvd" ? "cvd" : "standard";
  if (doc && doc.documentElement) {
    if (value === "cvd") doc.documentElement.setAttribute("data-palette", "cvd");
    else doc.documentElement.removeAttribute("data-palette");
  }
  if (persist) {
    try { if (value === "cvd") localStorage.setItem(STORE_KEY, "cvd"); else localStorage.removeItem(STORE_KEY); } catch (_) { /* private mode: this page only */ }
    if (typeof window !== "undefined" && typeof CustomEvent === "function") window.dispatchEvent(new CustomEvent("palettechange", { detail: { palette: value } }));
  }
  return value;
}

export function applyStoredStatusPalette() { return applyStatusPalette(storedStatusPalette(), false); }

// The Settings > General rows: a label, the switch and a hint.
export function buildStatusPaletteSetting(doc = document) {
  const label = doc.createElement("span");
  label.className = "t";
  label.textContent = cvText("label");
  label.style.marginTop = "6px";
  const row = doc.createElement("label");
  row.className = "settings-check-row";
  row.style.cssText = "display:flex; gap:8px; align-items:center;";
  const box = doc.createElement("input");
  box.type = "checkbox";
  box.checked = storedStatusPalette() === "cvd";
  box.addEventListener("change", () => applyStatusPalette(box.checked ? "cvd" : "standard"));
  row.appendChild(box);
  row.appendChild(doc.createTextNode(cvText("option")));
  const hint = doc.createElement("span");
  hint.className = "t";
  hint.textContent = cvText("hint");
  hint.style.cssText = "font-size:max(10px, var(--fs-floor, 0px)); opacity:0.75;";
  return [label, row, hint];
}
