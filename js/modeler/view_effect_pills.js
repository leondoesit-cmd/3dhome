/* Status pills for what changes the CAD 3D view (I11, after SolidCraft's
   viewport_status): a section cut, the transparent display style and an
   isolated assembly component each show a pill at the top centre of the view
   with a button that turns it off, so a view that looks wrong says why.
   activeViewEffects is pure; syncViewEffectPills draws them. */
import { getLang } from "../i18n.js";

const EFFECT_TEXT = {
  section: ["Section view on", "חתך פעיל"],
  transparent: ["Transparent display", "תצוגה שקופה"],
  isolate: ["Isolated component", "רכיב מבודד"],
  clear: ["Turn off", "כבה"],
};
const effectText = key => EFFECT_TEXT[key][getLang() === "he" ? 1 : 0];

// [{id, label}] in a stable order.
export function activeViewEffects(state = {}) {
  const effects = [];
  if (state.section && state.section.enabled) effects.push("section");
  if (state.displayStyle === "transparent") effects.push("transparent");
  if (state.docType === "assembly" && state.assembly && state.assembly.isolated) effects.push("isolate");
  return effects.map(id => ({ id, label: effectText(id) }));
}

// `clear` maps an effect id to the function that turns it off.
export function syncViewEffectPills(view, state, clear = {}, { visible = true } = {}) {
  const canvas = view && (view.rr?.domElement || view.canvas);
  const host = canvas && canvas.parentElement;
  if (!host) return null;
  let bar = host.querySelector(":scope > .md-effect-pills");
  const effects = visible ? activeViewEffects(state) : [];
  if (!effects.length) { if (bar) bar.hidden = true; return bar; }
  const doc = host.ownerDocument;
  if (!bar) {
    bar = doc.createElement("div");
    bar.className = "md-effect-pills";
    bar.setAttribute("role", "status");
    bar.addEventListener("click", event => {
      const id = event.target.closest && event.target.closest("[data-clear-effect]")?.getAttribute("data-clear-effect");
      if (id && typeof bar._clear?.[id] === "function") { event.stopPropagation(); bar._clear[id](); }
    });
    host.appendChild(bar);
  }
  bar._clear = clear;
  bar.hidden = false;
  const key = effects.map(effect => effect.id).join(",") + getLang();
  if (bar.dataset.key === key) return bar;
  bar.dataset.key = key;
  bar.textContent = "";
  for (const effect of effects) {
    const pill = doc.createElement("span");
    pill.className = "md-effect-pill";
    pill.dataset.effect = effect.id;
    pill.appendChild(doc.createTextNode(effect.label));
    if (typeof clear[effect.id] === "function") {
      const off = doc.createElement("button");
      off.type = "button";
      off.className = "md-effect-pill-x";
      off.setAttribute("data-clear-effect", effect.id);
      off.setAttribute("aria-label", effectText("clear") + ": " + effect.label);
      off.title = effectText("clear");
      off.textContent = "×";
      pill.appendChild(off);
    }
    bar.appendChild(pill);
  }
  return bar;
}
