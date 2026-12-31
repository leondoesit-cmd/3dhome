/* Strings for the room finishes: skirting, cornice, ceiling design and wall
   finish zones (js/ui_room_finishes.js, js/ui_wall_zones.js). English, Hebrew. */
import { getLang } from "./i18n.js";

const S = {
  // shared
  height: ["Height", "גובה"],
  profile: ["Profile", "פרופיל"],
  finish: ["Finish", "גימור"],
  pickFinish: ["Choose material…", "בחירת חומר…"],
  colour: ["Colour", "צבע"],
  repeat: ["Pattern repeat", "אורך חזרת הדוגמה"],
  clearFinish: ["Remove material", "הסרת חומר"],
  on: ["Show", "הצגה"],
  auto: ["Automatic", "אוטומטי"],
  allRooms: ["Apply to all rooms", "החלה על כל החדרים"],
  appliedAll: ["Applied to {n} rooms", "הוחל על {n} חדרים"],
  length: ["{v} in this room", "{v} בחדר זה"],
  h_edit: ["Room finishes", "גימורי חדר"],
  // skirting
  skirting: ["Skirting", "פנלים"],
  custom: ["Custom", "מותאם אישית"],
  none: ["None", "ללא"],
  sk_square: ["Square", "ישר"],
  sk_round: ["Rounded", "מעוגל"],
  sk_chamfer: ["Chamfered", "קטום"],
  sk_torus: ["Torus", "טורוס"],
  sk_ogee: ["Ogee", "אוג׳י"],
  sk_victorian: ["Victorian", "ויקטוריאני"],
  // cornice
  cornice: ["Cornice", "קרניז"],
  co_square: ["Square", "ישר"],
  co_cove: ["Cove", "קעור"],
  co_ogee: ["Ogee", "אוג׳י"],
  co_stepped: ["Stepped", "מדורג"],
  co_classic: ["Classic", "קלאסי"],
  // ceiling
  ceiling: ["Ceiling", "תקרה"],
  type: ["Type", "סוג"],
  ce_none: ["Painted slab", "תקרה צבועה"],
  ce_flat: ["Flat, own finish", "שטוחה עם גימור"],
  ce_tray: ["Dropped tray", "הנמכה"],
  ce_cove: ["Cove with hidden LED", "הנמכה עם לד נסתר"],
  ce_slats: ["Wood slats", "סרגלי עץ"],
  ce_beams: ["Exposed beams", "קורות גלויות"],
  place: ["Dropped part", "החלק המונמך"],
  perimeter: ["Along the walls", "לאורך הקירות"],
  centre: ["Centre", "במרכז"],
  drop: ["Drop", "גובה הנמכה"],
  margin_perimeter: ["Band width", "רוחב הרצועה"],
  margin_centre: ["Distance from walls", "מרחק מהקירות"],
  dir: ["Direction", "כיוון"],
  along: ["Along the room", "לאורך החדר"],
  across: ["Across the room", "לרוחב החדר"],
  width: ["Width", "רוחב"],
  gap: ["Gap", "מרווח"],
  spacing: ["Clear spacing", "מרווח נקי"],
  depth: ["Depth", "עומק"],
  led: ["LED on", "לד דולק"],
  ledLevel: ["Brightness", "בהירות"],
  ledTone: ["Light", "גוון אור"],
  k2700: ["2700 K, very warm", "2700K, חם מאוד"],
  k3000: ["3000 K, warm", "3000K, חם"],
  k4000: ["4000 K, neutral", "4000K, ניטרלי"],
  k6500: ["6500 K, daylight", "6500K, אור יום"],
  kCustom: ["Custom colour", "צבע אחר"],
  ledInfo: ["{v} strip, {lm} lm", "פס באורך {v}, {lm} לומן"],
  seeWalk: ["Ceilings show in walk mode, or with ceilings switched on in 3D.", "התקרות מוצגות במצב הליכה, או כשתצוגת התקרות פעילה בתלת־ממד."],
  clickRoom: ["Choose a room to finish · Esc cancels", "בחרו חדר לגימור · Esc לביטול"],
  pickRoom: ["Select a room first, then choose its finish.", "בחרו חדר ואז את הגימור שלו."],
  pickWall: ["Select a wall first, then add finish zones to it.", "בחרו קיר ואז הוסיפו לו אזורי גימור."],
  // wall zones
  zones: ["Finish zones", "אזורי גימור"],
  zonesHint: ["Tiles, panels or paint on part of a wall face, over the wall's own finish.", "אריחים, חיפוי או צבע על חלק מפאת הקיר, מעל הגימור הבסיסי."],
  face: ["Wall face", "פאת הקיר"],
  faceRoom: ["Towards {n}", "לכיוון {n}"],
  faceRoomPlain: ["Towards the room", "לכיוון החדר"],
  faceOut: ["Outside", "כלפי חוץ"],
  addBand: ["Wainscot", "חיפוי תחתון"],
  addFull: ["Whole face", "כל הפאה"],
  addRect: ["Draw on wall", "ציור על הקיר"],
  z_band: ["Band", "רצועה"],
  z_full: ["Whole face", "כל הפאה"],
  z_rect: ["Rectangle", "מלבן"],
  from: ["From floor", "מהרצפה"],
  to: ["Up to", "עד גובה"],
  start: ["From left", "משמאל"],
  zoneWidth: ["Width", "רוחב"],
  area: ["Net area {v}", "שטח נטו {v}"],
  remove: ["Delete zone", "מחיקת אזור"],
  openElevation: ["Edit in elevation", "עריכה בחזית"],
  drawHint: ["Drag a rectangle on the wall. Esc cancels.", "גררו מלבן על הקיר. Esc לביטול."],
  noZones: ["No zones on this face.", "אין אזורים בפאה זו."],
  notHere: ["This kind of wall takes no finish zones.", "סוג קיר זה אינו תומך באזורי גימור."],
  h_zone: ["Wall finish zone", "אזור גימור בקיר"],
};

export function finishText(key, vars) {
  const pair = S[key], he = getLang() === "he";
  let text = pair ? pair[he ? 1 : 0] : key;
  // a figure with its Latin unit keeps its own order inside a Hebrew line
  if (vars) text = text.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : he ? `\u2068${vars[k]}\u2069` : vars[k]));
  return he && text.endsWith("...") ? text + "\u200f" : text;
}

export const FINISH_TEXT_KEYS = Object.keys(S);
