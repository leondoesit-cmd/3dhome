/* Strings for the apartment generator dialog and "furnish this room"
   (js/generator/dialog.js, js/generator/room_tools.js), English and Hebrew. */
import { getLang } from "./i18n.js";

const S = {
  bedrooms: ["Bedrooms", "חדרי שינה"], studio: ["Studio", "סטודיו"], bathrooms: ["Bathrooms", "חדרי רחצה"], any: ["Any", "הכול"],
  area: ["Floor area", "שטח רצפה"], areaHint: ["Leave empty for a typical size", "השאירו ריק לגודל אופייני"],
  areaBad: ["Enter an area between {a} and {b}.", "הזינו שטח בין {a} ל-{b}."],
  kitchen: ["Kitchen", "מטבח"], kitchen_open: ["Open to the living room", "פתוח לסלון"], kitchen_closed: ["Separate room", "חדר נפרד"],
  style: ["Finish style", "סגנון גימור"], style_scandi: ["Scandinavian", "סקנדינבי"], style_modern: ["Modern", "מודרני"], style_warm: ["Warm walnut", "אגוז חם"], style_classic: ["Classic", "קלאסי"],
  include: ["Must include", "חובה לכלול"], balcony: ["Balcony", "מרפסת"], guestWc: ["Guest toilet", "שירותי אורחים"], laundry: ["Laundry", "חדר כביסה"], storage: ["Storage", "מחסן"], office: ["Study", "חדר עבודה"],
  place: ["Where", "מיקום"], replace: ["Replace the current plan", "להחליף את התוכנית הנוכחית"], append: ["Add beside the current plan", "להוסיף ליד התוכנית הנוכחית"],
  furnish: ["Furnish the rooms", "לרהט את החדרים"], services: ["Also lay out wiring and plumbing", "להוסיף גם תשתיות חשמל ואינסטלציה"],
  choose: ["Choose a plan", "בחרו תוכנית"], more: ["More variations", "עוד וריאציות"], back: ["Previous", "הקודמות"],
  card: ["{area}, {rooms} rooms", "{area}, {rooms} חדרים"], cardAria: ["Plan {n}: {area}, {list}", "תוכנית {n}: {area}, {list}"], seed: ["Plan number", "מספר תוכנית"],
  seedHint: ["The same number and choices always give the same apartment.", "אותו מספר ואותן בחירות נותנים תמיד אותה דירה."],
  missing: ["No room for: {list}. Try a larger area.", "אין מקום ל: {list}. נסו שטח גדול יותר."], none: ["No plan fits these choices.", "אין תוכנית שמתאימה לבחירות האלה."],
  create: ["Create this apartment", "ליצור את הדירה"], done: ["Apartment created. {n} design notes in the checks.", "הדירה נוצרה. {n} הערות תכנון בבדיקות."], issues: ["Apartment created with {n} rule issues.", "הדירה נוצרה עם {n} בעיות כללים."],
  failed: ["The apartment could not be created.", "לא ניתן ליצור את הדירה."],
  standard: ["Standard", "רגיל"],
  roomTitle: ["Automatic furnishing", "ריהוט אוטומטי"], furnishRoom: ["Furnish this room", "לרהט את החדר"], refurnish: ["Replace the furniture ({n} pieces)", "להחליף את הריהוט ({n} פריטים)"], next: ["Another arrangement", "סידור אחר"],
  shown: ["Arrangement {i} of {n}", "סידור {i} מתוך {n}"], roomType: ["Choose a room type first, so the right furniture is used.", "בחרו קודם סוג חדר, כדי שייבחר הריהוט המתאים."],
  notSquare: ["Automatic furnishing needs a room with square corners.", "ריהוט אוטומטי דורש חדר עם פינות ישרות."], roomNone: ["No arrangement fits this room.", "אין סידור שמתאים לחדר הזה."],
  viewer: ["This plan is open for viewing only.", "התוכנית פתוחה לצפייה בלבד."], clickRoom: ["Choose a room to furnish · Esc cancels", "בחרו חדר לריהוט · Esc לביטול"], selectRoom: ["Select a room first.", "בחרו קודם חדר."],
};
export function genText(key, vars) {
  const pair = S[key];
  let text = pair ? pair[getLang() === "he" ? 1 : 0] : key;
  if (vars) text = text.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? vars[k] : m));
  return text;
}
export const GEN_TEXT = S;
