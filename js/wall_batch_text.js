/* Words and summaries of the many-walls dialog (js/ui_wall_batch.js). No page
   needed, so tests read it. */
import { getLang } from "./i18n.js";
import { materialLabel } from "./wall_type_strings.js";

const S = {
  title: ["Change many walls", "שינוי קירות רבים"],
  intro: ["Pick a group, or click walls on the map to add or remove them.", "בחרו קבוצה, או לחצו על קירות במפה כדי להוסיף או להסיר."],
  exterior: ["Exterior", "חוץ"], interior: ["Interior", "פנים"], mamad: ["Safe room", "ממ״ד"], unknown: ["Not sure", "לא ידוע"],
  walls: ["{n} walls", "{n} קירות"], wall1: ["1 wall", "קיר אחד"], at: ["{n} at {t} cm", "{n} בעובי {t} ס״מ"], change: ["Change walls", "שינוי הקירות"],
  ask: ["Is the marked space the safe room?", "האם החלל המסומן הוא הממ״ד?"],
  chosen: ["{n} walls chosen", "נבחרו {n} קירות"], chosen1: ["1 wall chosen", "נבחר קיר אחד"],
  stale: ["The plan changed while this was open. The walls shown here are up to date; check them before you apply.", "התוכנית השתנתה בזמן שהחלון היה פתוח. הקירות כאן מעודכנים; בדקו אותם לפני ההחלה."],
  safeOnly: ["The marked space will be saved as the safe room. To change walls too, choose a type or thickness.", "החלל המסומן יישמר כממ״ד. כדי לשנות גם קירות, בחרו סוג או עובי."],
  saveSafe: ["Save the safe room", "שמירת הממ״ד"], safeDone: ["Saved as the safe room", "נשמר כממ״ד"],
  safeNot: ["Not saved: that space is locked or has changed", "לא נשמר: החלל נעול או השתנה"],
  need: ["These {n} walls need at least {v} cm.", "{n} הקירות האלה צריכים לפחות {v} ס״מ."], need1: ["This wall needs at least {v} cm.", "הקיר הזה צריך לפחות {v} ס״מ."], useMin: ["Use {v} cm", "{v} ס״מ"],
  yes: ["Yes, safe room", "כן, ממ״ד"], no: ["No", "לא"],
  type: ["Wall type", "סוג קיר"], keepType: ["Keep each wall's type", "השארת הסוג של כל קיר"],
  thickness: ["Thickness (cm)", "עובי (ס״מ)"], keepThickness: ["no change", "ללא שינוי"],
  anchor: ["Which side stays in place?", "איזה צד נשאר במקום?"], center: ["Centre line", "קו האמצע"], inner: ["Room side", "הצד הפונה לחדר"], face: ["Each wall's own reference", "קו הייחוס של כל קיר"],
  min: ["Thinnest possible for these walls: {v} cm", "העובי הקטן ביותר לקירות האלה: {v} ס״מ"],
  minWhy: ["fixed layers: {layers}, {v} cm", "שכבות קבועות: {layers}, {v} ס״מ"],
  thinner: ["Change them to “{name}”", "החלפה ל„{name}”"],
  remember: ["New {kind} walls start like this", "קירות {kind} חדשים יתחילו כך"],
  apply: ["Change {n} walls", "שינוי {n} קירות"], applyOne: ["Change 1 wall", "שינוי קיר אחד"], cancel: ["Cancel", "ביטול"],
  none: ["Choose walls and a new type or thickness.", "בחרו קירות וסוג או עובי חדש."], same: ["These walls are already like this.", "הקירות האלה כבר כאלה."],
  ready: ["{n} walls will change.", "{n} קירות ישתנו."], ready1: ["1 wall will change.", "קיר אחד ישתנה."],
  blocked: ["{n} can't: {why}", "{n} לא יכולים: {why}"], blockedOne: ["1 can't: {why}", "אחד לא יכול: {why}"],
  skip: ["Change the others and leave these as they are", "לשנות את האחרים ולהשאיר אותם כמו שהם"],
  done: ["{n} walls changed. Undo returns all of them.", "{n} קירות שונו. ביטול מחזיר את כולם."], rooms: ["{n} rooms changed their clear size", "המידה הפנימית של {n} חדרים השתנתה"],
  locate: ["Show wall W{id} on the plan", "הצגת קיר W{id} בתוכנית"],
  map: ["Map of the walls", "מפת הקירות"], bigMap: ["Enlarge", "הגדלה"], smallMap: ["Make smaller", "הקטנה"], wall: ["Wall W{id}, {t} cm", "קיר W{id}, {t} ס״מ"],
};
const WHY = {
  thickness: ["thinner or thicker than their layers allow", "העובי מחוץ למה שהשכבות מאפשרות"], wallLocked: ["locked", "נעולים"],
  layerLocked: ["the structure layer is locked", "שכבת המבנה נעולה"], viewOnly: ["the plan is view-only", "התוכנית לצפייה בלבד"],
  opening: ["a door or window would no longer fit", "דלת או חלון כבר לא ייכנסו"], anchor: ["they have no single room side", "אין להם צד אחד הפונה לחדר"],
  curvedAnchor: ["curved walls can only grow around their centre line", "קיר מעוגל משתנה רק סביב קו האמצע"],
};
const pick = pair => pair[getLang() === "he" ? 1 : 0];

export const batchText = (key, vars = {}) => pick(S[key]).replace(/\{(\w+)\}/g, (_, k) => vars[k]);
export const reasonText = reason => pick(WHY[reason] || ["the corner would break", "הפינה הייתה נפתחת"]);
export const round = v => String(Math.round(v * 100) / 100);
export const wallCount = n => batchText(n === 1 ? "wall1" : "walls", { n });

/* "14 at 20 cm", "2 at 7 cm", thickest first. */
export function thicknessParts(groups) {
  const by = new Map();
  for (const g of groups) by.set(g.thickness, (by.get(g.thickness) || 0) + g.count);
  return [...by].sort((a, b) => b[0] - a[0]).map(([t, n]) => batchText("at", { n, t: round(t) }));
}

/* The limit all the chosen walls share, with what makes it so. */
export function sharedMinimum(rows) {
  const limits = rows.map(r => r.limits).filter(Boolean);
  if (!limits.length) return null;
  const tight = limits.reduce((most, l) => (l.min > most.min ? l : most));
  return { min: tight.min, fixed: tight.fixed };
}

export function minimumText(limit) {
  const total = limit.fixed.reduce((sum, l) => sum + l.thickness, 0);
  const names = [...new Set(limit.fixed.map(l => materialLabel(l.material || l.role)))].join(", ");
  return batchText("min", { v: round(limit.min) }) + (total ? " (" + batchText("minWhy", { layers: names, v: round(total) }) + ")" : "");
}

/* What Apply would do, from planWallBatch's rows. */
export function batchSummary(rows) {
  const changes = rows.filter(r => !r.blocked && r.to && (r.to.typeId !== r.from.typeId || r.to.thickness !== r.from.thickness));
  const blocked = rows.filter(r => r.blocked), reasons = [...new Set(blocked.map(r => r.reason))];
  return { changes: changes.length, blocked: blocked.map(r => r.id), reasons, thickness: reasons.includes("thickness") };
}
