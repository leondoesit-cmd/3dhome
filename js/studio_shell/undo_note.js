/* After an Undo that touched a wall or several objects: which ones came back.
   One small edit to one object is seen on the plan and needs no message. */
import { getLang } from "../i18n.js";
import { undoSummary } from "../history.js";
import { hasSharedPlan } from "../plan_sync.js";
import { flash } from "../ui.js";

const NAMED = 3;

/* In a shared plan other people's changes stay, so the plan as a whole need not
   equal the earlier one and nothing is promised about it. */
export function undoWords(summary, shared = false) {
  const objects = (summary?.changed || []).filter(o => o.label);
  if (summary?.exact === false && !shared) return { error: true, text: getLang() === "he"
    ? "לא הכול חזר למצב הקודם. פתחו את ההיסטוריה כדי לבחור נקודה קודמת."
    : "Not everything returned to how it was. Open History to choose an earlier point." };
  if (objects.length < 2 && objects[0]?.kind !== "wall") return null;
  const limit = objects.length === NAMED + 1 ? objects.length : NAMED;
  const names = objects.slice(0, limit).map(o => `\u2068${o.label}\u2069`).join(", "), rest = objects.length - limit;
  const he = getLang() === "he", back = shared ? "" : he ? " התוכנית חזרה למצב שלפני הצעד הזה." : " The plan is as it was before this step.";
  const change = objects.every(o => o.change === objects[0].change) && objects[0].change;
  const verb = ({ add: ["added ", "הוספת "], edit: ["change to ", "שינוי ב: "], del: ["deleted ", "מחיקת "] }[change] || ["", ""])[he ? 1 : 0];
  return { error: false, text: he
    ? `בוטל: ${verb}${names}${rest > 0 ? ` ועוד ${rest}` : ""}.${back}`
    : `Undone: ${verb}${names}${rest > 0 ? ` and ${rest} more` : ""}.${back}` };
}

export function initUndoNote() {
  let dismiss = null;
  window.addEventListener("plan-undo", () => {
    const words = undoWords(undoSummary(), hasSharedPlan());
    dismiss?.();
    dismiss = words ? flash(words.text, words.error ? "error" : undefined) : null;
  });
}
