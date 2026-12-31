/* What a floor with nothing on it says: a card in the middle of the plan with
   the ways to begin. It is there only while the floor is empty, the Select
   tool is up and nothing is being placed or traced, so the first wall, tool or
   library piece takes its place. */
import { S } from "./state.js";
import { t, onLangChange } from "./i18n.js";
import { onAfterRender } from "./plan2d.js";
import { setTool } from "./interaction.js";
import "./ux_strings.js";

const CHOICES = [
  ["ux_drawRoom", "ph-rectangle", () => setTool("rect"), true],
  ["ux_roomPreset", "ph-layout", () => setTool("roomstamp")],
  ["ux_generate", "ph-magic-wand", () => window.__runAction?.("autoGenerate")],
  ["ux_traceImage", "ph-image", () => window.__runAction?.("importBlueprintTrace")],
];

/* Pure: is this floor waiting for its first wall? */
export function planIsEmpty(state) {
  const none = list => !list || !list.length;
  return none(state.walls) && none(state.items) && none(state.annotations) && none(state.markers) &&
    (state.tool || "select") === "select" && !state.placeType && !state.blueprintTrace;
}

let card = null;

function build() {
  const el = document.createElement("section");
  el.className = "empty-plan";
  el.setAttribute("aria-labelledby", "emptyPlanTitle");
  const title = document.createElement("h2"); title.id = "emptyPlanTitle"; title.dataset.i18n = "ux_emptyTitle";
  const text = document.createElement("p"); text.dataset.i18n = "ux_emptyText";
  const row = document.createElement("div"); row.className = "empty-plan-actions";
  for (const [key, icon, run, primary] of CHOICES) {
    const button = document.createElement("button");
    button.type = "button"; if (primary) button.className = "primary";
    const glyph = document.createElement("i"); glyph.className = "ph " + icon; glyph.setAttribute("aria-hidden", "true");
    const label = document.createElement("span"); label.dataset.i18n = key;
    button.append(glyph, label);
    button.addEventListener("click", run);
    row.append(button);
  }
  el.append(title, text, row);
  return el;
}

function label() {
  card?.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n); });
}

export function syncEmptyPlan() {
  const start = document.getElementById("start-screen");
  const show = planIsEmpty(S) && !(start && !start.hidden);
  if (!card) {
    if (!show) return;
    card = build(); label();
    document.getElementById("view-2d")?.append(card);
  }
  if (card.hidden === show) card.hidden = !show;
}

export function initEmptyPlan() {
  onAfterRender(syncEmptyPlan);
  for (const name of ["planner-tool", "planner-place"]) window.addEventListener(name, syncEmptyPlan);
  onLangChange(label);
  syncEmptyPlan();
}
