/* Strings for the finishes and styles dialog (js/ui_finishes.js) and the
   scopes of the material gallery, English and Hebrew side by side. */
import { getLang } from "./i18n.js";

const S = {
  title: ["Finishes and styles", "גימורים וסגנונות"],
  tab_furniture: ["Furniture", "ריהוט"],
  tab_paint: ["Wall paint", "צבע קירות"],
  tab_styles: ["Styles", "סגנונות"],
  pick_item: ["Select a piece of furniture on the plan or in 3D, then open this again to change its finishes.", "בחרו רהיט בתוכנית או בתלת־ממד ופתחו שוב כדי לשנות את הגימורים שלו."],
  no_parts: ["The finish of this piece cannot be changed.", "אי אפשר לשנות את הגימור של הרהיט הזה."],
  part: ["Part", "חלק"],
  apply_to: ["Apply to", "החל על"],
  one: ["This piece", "הרהיט הזה"],
  type_room: ["In this room: {kind}", "בחדר: {kind}"],
  type_home: ["On this floor: {kind}", "בקומה: {kind}"],
  room: ["Everything in this room", "כל הריהוט בחדר הזה"],
  search: ["Search finishes", "חיפוש גימורים"],
  search_hint: ["Name or colour family, e.g. oak, sage, brass", "שם או משפחת צבע, למשל אלון, מרווה, פליז"],
  suits: ["Suggested", "מומלצים"],
  all: ["All", "הכל"],
  recent: ["Recent", "אחרונים"],
  favourites: ["Favourites", "מועדפים"],
  original: ["Original finish", "גימור מקורי"],
  none: ["No finishes match.", "לא נמצאו גימורים מתאימים."],
  none_fav: ["No favourites yet. Use the star on a finish to keep it here.", "אין עדיין מועדפים. סמנו גימור בכוכב כדי לשמור אותו כאן."],
  fav_add: ["Add {name} to favourites", "הוספת {name} למועדפים"],
  fav_remove: ["Remove {name} from favourites", "הסרת {name} מהמועדפים"],
  apply: ["Apply", "החל"],
  apply_n: ["Apply to {n} pieces", "החל על {n} רהיטים"],
  done_one: ["{name}: finish applied. Undo brings back the old one.", "{name}: הגימור הוחל. ביטול יחזיר את הקודם."],
  done_n: ["Finish applied to {n} pieces. One Undo brings them all back.", "הגימור הוחל על {n} רהיטים. ביטול אחד יחזיר את כולם."],
  photo: ["Photo or more textures…", "תמונה או טקסטורות נוספות…"],
  photo_own: ["Your picture", "תמונה שבחרת"],
  fav_type: ["Favourite for: {kind}", "מועדף עבור: {kind}"],
  fav_of_type: ["For: {kind}", "עבור: {kind}"],
  fav_general: ["All favourites", "כל המועדפים"],
  board_note: ["Look only. Ordered board: {board}.", "משנה מראה בלבד. הלוח בהזמנה: {board}."],
  board_note_plain: ["This changes how it looks, not the board that is ordered.", "זה משנה רק את המראה, לא את הלוח שמוזמן."],
  board_open: ["Change the board", "שינוי הלוח"],
  board_open_drop: ["Change the board (drops this choice)", "שינוי הלוח (הבחירה תבוטל)"],
  gone: ["The piece or the open floor changed meanwhile, so nothing was applied.", "הרהיט או הקומה הפתוחה השתנו בינתיים, ולכן דבר לא הוחל."],
  moved_on: ["The plan changed meanwhile. Check the picture and the count, then apply again.", "התוכנית השתנתה בינתיים. בדקו את התמונה ואת המספר, והחילו שוב."],
  photos_share: ["Size and relief apply to all the pictures on this cabinet.", "הגודל והתבליט חלים על כל התמונות בארון הזה."],
  same: ["It already looks like this.", "זה כבר המראה הנוכחי."],
  applied: ["{name}: {n} pieces changed. Undo reverts them together.", "{name}: {n} רהיטים שונו. ביטול יחזיר את כולם יחד."],
  applied_one: ["{name} applied.", "{name} הוחל."],
  locked: ["Nothing changed: the piece is locked.", "דבר לא שונה: הרהיט נעול."],
  preview: ["Preview of the piece with these finishes", "תצוגה מקדימה של הרהיט עם הגימורים"],
  where: ["Where", "היכן"],
  whole_home: ["Whole floor", "כל הקומה"],
  room_n: ["Room {n}", "חדר {n}"],
  sheen: ["Sheen", "ברק"],
  sheen_apply: ["Change sheen only", "שינוי ברק בלבד"],
  paint_note: ["Paint replaces wall textures in the chosen rooms. On a wall between two rooms, only the side of the chosen room is painted.", "הצבע מחליף טקסטורות קיר בחדרים שנבחרו. בקיר בין שני חדרים נצבע רק הצד של החדר שנבחר."],
  painted: ["{name} painted.", "{name} נצבע."],
  sheen_done: ["Wall sheen set to {name}.", "ברק הקירות נקבע ל{name}."],
  include: ["Change", "שנה"],
  walls: ["Walls", "קירות"],
  floors: ["Floors", "רצפות"],
  furniture: ["Furniture", "ריהוט"],
  cabinets: ["Designed cabinet colours", "צבעי ארונות מתוכננים"],
  style_done: ["{name}: {rooms} rooms and {items} pieces. One undo reverts it all.", "{name}: {rooms} חדרים ו־{items} רהיטים. ביטול אחד מחזיר הכל."],
  style_locked: ["{n} locked rooms or pieces were left as they are.", "{n} חדרים או רהיטים נעולים נשארו כפי שהם."],
  need_target: ["Select a wall, room or piece first, then choose where to apply the material.", "בחרו קודם קיר, חדר או רהיט ואז היכן להחיל את החומר."],
  g_type_room: ["Furniture: same type in room", "ריהוט: אותו סוג בחדר"],
  g_type_home: ["Furniture: same type on this floor", "ריהוט: אותו סוג בקומה הזו"],
  g_room: ["Furniture: whole room", "ריהוט: כל החדר"],
  open_finishes: ["Finish and texture", "גימור וטקסטורה"],
};

export function finishText(key, vars) {
  const pair = S[key];
  let text = pair ? pair[getLang() === "he" ? 1 : 0] : key;
  for (const [name, value] of Object.entries(vars || {})) text = text.replaceAll("{" + name + "}", String(value));
  return text;
}
/** The label of a data record with { he, en }. */
export function nameOf(record) {
  const names = record.name && typeof record.name === "object" ? record.name : record;
  return getLang() === "he" ? names.he : names.en;
}
