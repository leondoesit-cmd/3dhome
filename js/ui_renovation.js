/* The renovation commands (pro:renovationStart, pro:wallDemolish,
   pro:renovationView in js/pro_actions.js); what they do to the walls is
   js/renovation.js. */
import { canEditPlan, S } from "./state.js";
import { getLang, t } from "./i18n.js";
import { cannotKeepWall, markExisting, phaseCounts, toggleDemolition } from "./renovation.js";
import { isRenovation, PHASE_VIEWS } from "./phase_view.js";
import { pushHistory } from "./history.js";
import { render2D } from "./plan2d.js";
import { flash } from "./ui.js";
import { fillProps } from "./ui_props.js";
import { updateCost } from "./ui_tree.js";
import { setPhaseView } from "./ui_layers.js";

const TEXT = {
  noWalls: ["Draw the home as it is first, then start the renovation.", "שרטטו קודם את הבית כפי שהוא, ואז התחילו את השיפוץ."],
  started: ["Every wall is now marked existing. Walls you draw from here are new; select a wall and choose Demolish to take it down.",
    "כל הקירות סומנו כקיימים. קירות שתציירו מעכשיו הם חדשים; בחרו קיר ולחצו על הריסה כדי לסמן אותו להריסה."],
  counts: ["Renovation: {existing} walls stay, {demolition} to demolish, {new} new.", "שיפוץ: {existing} קירות נשארים, {demolition} להריסה, {new} חדשים."],
  pickWall: ["Select the wall to demolish, then choose Demolish again.", "בחרו את הקיר להריסה ולחצו שוב על הריסה."],
  isNew: ["This wall is new. Delete it instead.", "הקיר הזה חדש. מחקו אותו במקום."],
  demolished: ["To be demolished: {n}. The other walls are marked existing.", "להריסה: {n}. שאר הקירות מסומנים כקיימים."],
  demolish: ["Marked for demolition.", "סומן להריסה."],
  keep: ["The wall stays.", "הקיר נשאר."],
  all: ["Showing the whole renovation.", "מוצג כל השיפוץ."],
  existing: ["Showing the home as it is today.", "מוצג הבית כפי שהוא היום."],
  demolition: ["Showing what is demolished.", "מוצג מה נהרס."],
  new: ["Showing the home after the renovation.", "מוצג הבית אחרי השיפוץ."],
};
const say = (key, values = {}, type) => flash(TEXT[key][getLang() === "he" ? 1 : 0].replace(/\{(\w+)\}/g, (_, name) => values[name]), type);
const viewer = () => !canEditPlan();

function redraw() {
  S.dirty3D = true;
  fillProps();
  render2D();
  updateCost();
}

export function startRenovation() {
  if (viewer()) return;
  if (!S.walls.length) { say("noWalls"); return; }
  if (isRenovation()) { say("counts", phaseCounts(S.walls)); return; }
  pushHistory();
  markExisting(S.walls);
  redraw();
  say("started", {}, "success");
}

export function demolishSelected() {
  if (viewer()) return;
  const chosen = S.sel?.kind === "wall" ? [S.sel.ref] : [];
  if (!chosen.length) { say(S.walls.length ? "pickWall" : "noWalls"); return; }
  if (isRenovation() && phaseCounts(chosen).new) { say("isNew"); return; }
  if (cannotKeepWall(chosen[0], "existing")) return flash(t("phase_wall_replaced"), "error");
  pushHistory();
  const done = toggleDemolition(S.walls, chosen);
  redraw();
  say(!done.demolish ? "keep" : done.started ? "demolished" : "demolish", { n: done.count }, "success");
}

/* All → today → demolition → after, and round again. */
export function nextRenovationView() {
  if (!isRenovation()) { startRenovation(); return; }
  setPhaseView(PHASE_VIEWS[(PHASE_VIEWS.indexOf(S.phaseView) + 1) % PHASE_VIEWS.length]);
  say(S.phaseView);
}
