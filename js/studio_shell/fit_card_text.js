/* The words of the wall-to-wall card and of a blocked drag; no page needed, so
   tests read it. Lengths arrive through `length`, already in the plan's unit. */
import { getLang } from "../i18n.js";

const W = {
  title: ["Shelf or cabinet, wall to wall", "מדף או ארון מקיר לקיר"],
  pick: ["Click the floor between the two walls", "לחצו על הרצפה בין שני הקירות"],
  width: ["{w} wide, between {a} and {b}", "רוחב {w}, בין {a} ל־{b}"],
  uneven: ["The walls are not parallel: {narrow} to {wide}. It is as wide as the narrow end.", "הקירות לא מקבילים: {narrow} עד {wide}. הרוחב לפי הצד הצר."],
  drawn: ["Measured on the plan, so check on site before ordering.", "נמדד בתוכנית. מדדו בשטח לפני הזמנה."],
  depth: ["Depth", "עומק"], height: ["Height", "גובה"], elev: ["From the floor", "מהרצפה"], open: ["Open front", "חזית פתוחה"],
  stale: ["The plan changed. This is the new measure; press again to apply it.", "התוכנית השתנתה. זו המידה החדשה; לחצו שוב כדי להחיל."],
  deep: ["up to {d} deep", "עומק עד {d}"], short: ["The marked wall ends too early. There is room for a depth of {d}.", "הקיר המסומן נגמר מוקדם מדי. יש מקום לעומק של {d}."], useDepth: ["Use {d}", "עומק {d}"],
  tooHigh: ["No more room at this height", "כאן נגמר המקום בגובה שנבחר"],
  shortHigh: ["At the chosen height the marked wall leaves room for a depth of {d}.", "בגובה שנבחר, הקיר המסומן משאיר מקום לעומק של {d}."],
  endsHigh: ["The marked wall is not high enough here for the chosen height.", "הקיר המסומן נמוך מדי כאן לגובה שנבחר."],
  endsMark: ["Wall ends here", "הקיר נגמר כאן"],
  ends: ["The marked wall ends here.", "הקיר המסומן נגמר כאן."], toward: ["It fits further along, in the direction of the arrow.", "יש מקום בהמשך, בכיוון החץ."],
  apply: ["Fit it", "התאמה"], cancel: ["Cancel", "ביטול"], close: ["Close", "סגירה"], other: ["Other place", "מקום אחר"],
  gap: ["Stopped: it needs {need}, and there is {gap} between {a} and {b}", "נעצר: צריך {need}, ובין {a} ל־{b} יש {gap}"],
  wall: ["Stopped by {a}", "נעצר ב־{a}"], walls: ["Stopped by {a} and {b}", "נעצר ב־{a} וב־{b}"],
  snapOff: ["Turning Snap off does not let a piece through a wall.", "כיבוי ההצמדה לא מאפשר לעבור דרך קיר."],
  fit: ["Fit wall to wall ({w})", "התאמה מקיר לקיר ({w})"], release: ["Let go of the wall", "שחרור מהקיר"],
};
const WHY = {
  missing: ["There are no two facing walls here", "אין כאן שני קירות זה מול זה"], parallel: ["These two walls are not parallel enough", "שני הקירות לא מספיק מקבילים"],
  width: ["The gap is too small or too large for one cabinet", "הרווח קטן או גדול מדי לארון אחד"], dimensions: ["One of the sizes is out of range", "אחת המידות מחוץ לטווח"],
  span: ["One of the walls ends before the cabinet does", "אחד הקירות נגמר לפני הארון"], wall: ["Another wall is in the way", "קיר אחר בדרך"],
  item: ["Another piece is in the way", "פריט אחר בדרך"], door: ["A door would hit it", "דלת תיתקל בו"], locked: ["This piece is locked", "הפריט נעול"],
  lockedNew: ["Kitchen pieces or their layer are locked", "ארונות המטבח או השכבה שלהם נעולים"],
  surface: ["It is too high for the ceiling here", "גבוה מדי לתקרה כאן"],
  support: ["Something stands on this piece", "משהו עומד על הפריט"],
};
const fitPair = pair => pair[getLang() === "he" ? 1 : 0];

/* A name or a measure keeps its own direction inside a Hebrew sentence. */
export const fitWord = (key, vars = {}) => fitPair(W[key]).replace(/\{(\w+)\}/g, (_, k) => `\u2068${vars[k]}\u2069`);

const fitWalls = ids => ({ a: "W" + ids[0], b: "W" + ids[1] });

export function fitReason(plan, isNew) {
  const key = plan.reason === "conflict" ? plan.conflicts[0]?.kind : plan.reason === "locked" && isNew ? "lockedNew" : plan.reason;
  return fitPair(WHY[key] || WHY.missing);
}

export function fitLines(plan, length, isNew) {
  if (!plan.ok) {
    if (plan.reason !== "span" || !plan.shortWall) return [fitReason(plan, isNew)];
    const high = plan.limit?.height ? "High" : "", why = fitWord((plan.usableDepth >= 10 ? "short" : "ends") + high, { d: length(plan.usableDepth) });
    return plan.toward ? [why, fitWord("toward")] : [why];
  }
  const { narrow, wide } = plan.gap, lines = [fitWord("width", { w: length(plan.w), ...fitWalls(plan.wallIds) })];
  if (wide - narrow > 0.5) lines.push(fitWord("uneven", { narrow: length(narrow), wide: length(wide) }));
  return lines;
}

export function stopLine(stop, length) {
  const n = fitWalls(stop.wallIds);
  if (stop.reason === "gap" && stop.gap != null && stop.wallIds.length > 1) return fitWord("gap", { need: length(stop.need), gap: length(stop.gap), ...n });
  return fitWord(stop.wallIds.length > 1 ? "walls" : "wall", n);
}
