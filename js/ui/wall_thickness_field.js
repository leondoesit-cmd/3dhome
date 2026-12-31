/* The wall thickness, where walls are drawn: beside the wall type, and in the
   typed length entry. Both write the same drawing default. */
import { S } from "../state.js";
import { t, onLangChange } from "../i18n.js";
import { displayUnit, fmtLen, parseLen } from "../display_units.js";
import { resolveWallDrawDefaults, setWallDrawThickness } from "../wall_draw.js";

const domain = () => S.tool === "rect" ? "rooms" : "plan";
const shown = () => fmtLen(resolveWallDrawDefaults().thickness, { domain: domain(), suffix: false });

/** @param {{redraw: () => void, refuse: (text: string) => void}} hooks */
export function wallThicknessField({ redraw, refuse }) {
  const label = document.createElement("label");
  label.className = "wd-thick";
  const caption = document.createElement("span");
  const input = document.createElement("input");
  input.type = "text";
  input.inputMode = "decimal";
  input.autocomplete = "off";
  label.append(caption, input);

  let typing = false;
  let unit, current;
  const value = () => current?.text === input.value ? current.cm : parseLen(input.value, domain());
  const apply = () => {
    const cm = value();
    // A valid change refreshes the room's Create button synchronously.
    input.removeAttribute("aria-invalid");
    const result = setWallDrawThickness(cm);
    current = result.ok ? {text:input.value, cm} : null;
    input.toggleAttribute("aria-invalid", !result.ok);
    if (!result.ok || S.tool !== "rect" || !S.rectDraft) redraw();
    return result;
  };
  /** Keep invalid input available for correction. */
  const commit = () => {
    if (!typing) return true;
    const result = apply();
    if (!result.ok) {
      const cm = n => fmtLen(n, { domain: domain() });
      refuse(t("wd_thickLimits", { min: cm(result.min), max: cm(result.max) }));
      return false;
    }
    typing = false;
    sync();
    return true;
  };
  const sync = () => {
    caption.textContent = t("wd_thickness") + " (" + t("guide_unit_" + displayUnit(domain())) + ")";
    const nextUnit = displayUnit(domain());
    const changed = unit !== nextUnit;
    unit = nextUnit;
    if (typing && (!changed || !current)) return;
    input.removeAttribute("aria-invalid");
    input.value = shown();
    current = {text:input.value, cm:resolveWallDrawDefaults().thickness};
  };
  input.addEventListener("focus", () => input.select());
  input.addEventListener("input", () => { typing = true; current = null; apply(); });
  input.addEventListener("change", commit);
  input.addEventListener("blur", commit);
  input.addEventListener("keydown", e => {
    if (label.closest("#cad-entry")) return; // the entry owns its keys
    if (e.key === "Enter") commit();
    else if (e.key === "Escape") { typing = false; setWallDrawThickness(before); redraw(); }
    else return;
    e.preventDefault();
    e.stopPropagation();
    input.blur(); // the next digit belongs to the plan again
  });
  let before = resolveWallDrawDefaults().thickness;
  input.addEventListener("focus", () => { before = resolveWallDrawDefaults().thickness; });
  for (const event of ["planner-tool", "planner-draw-defaults", "planner-units"]) window.addEventListener(event, sync);
  onLangChange(sync);
  sync();
  const reset = () => { typing = false; sync(); };
  return { label, input, sync, commit, reset, isFor: tool => tool === "wall" && !!S.drawing };
}
