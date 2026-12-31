/* The words of the card after a wall drag; no page needed, so tests read it. */
import { getLang } from "../i18n.js";

const names = walls => walls.slice(0, 4).map(w => "W" + w.id).join(", ") + (walls.length > 4 ? " +" + (walls.length - 4) : "");

/* `others` are walls the wider edit moves beyond what the drag already did. */
export function wallCardFacts({ plan, local }) {
  const moved = plan.walls.filter(w => w.moved > 1e-9);
  return {
    unmet: local.unresolved.after.length,
    others: moved,
    maxMove: moved.reduce((most, w) => Math.max(most, w.moved), 0),
    left: plan.unresolved.after.length,
    canMove: plan.ok && moved.length > 0 && plan.unresolved.after.length < local.unresolved.after.length,
  };
}

export function wallCardWords(f, length = v => v) {
  const he = getLang() === "he";
  if (!f) return { stale: he ? "התוכנית השתנתה מאז. דבר לא שונה." : "The plan has changed since. Nothing was moved." };
  const title = he
    ? f.unmet === 1 ? "הקיר זז. מידה קבועה אחת כבר לא מתאימה" : `הקיר זז. ${f.unmet} מידות קבועות כבר לא מתאימות`
    : f.unmet === 1 ? "Wall moved. One fixed dimension no longer fits" : `Wall moved. ${f.unmet} fixed dimensions no longer fit`;
  let detail;
  if (f.canMove) {
    detail = he ? `כדי לשמור עליה יזוזו ${names(f.others)}, עד ${length(f.maxMove)} (מסומן בקו מקווקו)`
      : `Keeping it would move ${names(f.others)}, by up to ${length(f.maxMove)} (dashed on the plan)`;
    if (f.left) detail += he ? `. ${f.left} עדיין לא יתאימו` : `. ${f.left} would still not fit`;
  } else detail = he ? "שום קיר אחר לא הוזז. אפשר לשנות את המידה או להפוך אותה לייחוס בלבד" : "No other wall was moved. Change the dimension, or make it reference only";
  return { title, detail, keep: he ? "השארת השינוי שלי" : "Keep my change",
    wide: he ? "שמירת המידה" : "Keep the dimension", undo: he ? "ביטול ההזזה" : "Undo my move" };
}
