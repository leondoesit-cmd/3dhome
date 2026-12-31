/* Strings for the building-code check (js/ui_code_check.js), English and
   Hebrew side by side. Kept out of js/i18n/*.js, which are frozen at their
   size by the structure gate. */
import { getLang } from "./i18n.js";

const S = {
  title: ["Building code check", "בדיקת תקנות בנייה"],
  jurisdiction: ["Jurisdiction", "תחום שיפוט"],
  edition: ["Edition", "מהדורה"],
  disclaimer: [
    "Advisory only. Values marked “unverified” come from secondary summaries and were not checked against the code text. This is not a permit review; confirm with the authority having jurisdiction.",
    "בדיקה מייעצת בלבד. ערכים שמסומנים ״לא אומת״ לקוחים מסיכומים משניים ולא נבדקו מול נוסח התקנות. זו אינה בדיקת היתר; יש לאמת מול הרשות המוסמכת.",
  ],
  assumptions: [
    "Clear height uses the lowest surrounding wall. Width uses the short side of the interior bounding box or the narrowest clear span around enclosed rooms. Glazing and escape checks use exterior rough openings.",
    "הגובה נטו נקבע לפי הקיר הנמוך ביותר סביב החדר. הרוחב נקבע לפי הצלע הקצרה של המלבן הפנימי או לפי המרווח הצר ביותר סביב חדרים פנימיים. בדיקות הזיגוג והמילוט מבוססות על מידות הפתחים החיצוניים לפני התקנת המסגרות.",
  ],
  none: ["No issues found against this profile.", "לא נמצאו ליקויים מול פרופיל זה."],
  covered: ["Checked {n} of {m} rooms.", "נבדקו {n} מתוך {m} חדרים."],
  notChecked: ["Not checked", "לא נבדקו"],
  showRoom: ["Show this room on the plan", "הצגת החדר בתוכנית"],
  skip_untyped: ["No room type, so not checked", "אין סוג חדר, ולכן לא נבדק"],
  skip_declined: ["Closed space without a room. Use Create room on it.", "חלל סגור שאינו חדר. הפעילו עליו יצירת חדר."],
  skip_outdoor: ["Outdoor space, no rule applies", "שטח חוץ, אין כלל שחל עליו"],
  "skip_no-applicable-rule": ["No rule here applies to this type", "אין כאן כלל שחל על הסוג הזה"],
  "skip_unknown-profile": ["Not checked", "לא נבדק"],
  noRooms: ["No enclosed rooms to check.", "אין חדרים סגורים לבדיקה."],
  sources: ["Sources", "מקורות"],
  error: ["Below minimum", "מתחת למינימום"],
  warn: ["Check", "לבדיקה"],
  info: ["Confirm", "לאישור"],
  unverified: ["unverified", "לא אומת"],
  conflicting: ["sources disagree", "המקורות חלוקים"],
  conditional: ["applies only:", "חל רק:"],
  apartment: ["Dwelling", "הדירה"],
  required: ["required", "נדרש"],
  close: ["Close", "סגירה"],
  country_IL: ["Israel", "ישראל"],
  country_US: ["United States", "ארצות הברית"],
  country_GB: ["United Kingdom", "בריטניה"],
  country_DE: ["Germany", "גרמניה"],
  // one label per rule key in js/code_profiles.js
  habitableMinArea: ["Habitable room area", "שטח חדר מגורים"],
  habitableMinWidth: ["Habitable room width", "רוחב חדר מגורים"],
  largeRoomMinArea: ["One room must reach the larger minimum", "נדרש חדר אחד בשטח המינימלי המוגדל"],
  studioMinArea: ["One-room dwelling area", "שטח דירת חדר אחד"],
  halfRoomMinArea: ["Half-room area", "שטח חדרון"],
  halfRoomMinWidth: ["Half-room width", "רוחב חדרון"],
  ceilingHabitable: ["Ceiling height", "גובה תקרה"],
  ceilingCorridor: ["Hallway ceiling height", "גובה תקרה במסדרון"],
  corridorMinWidth: ["Hallway width", "רוחב מסדרון"],
  glazingRatio: ["Exterior window area to floor area", "שטח חלונות חיצוניים ביחס לשטח הרצפה"],
  noExteriorWindow: ["{room} has no exterior window", "אין חלון חיצוני בחדר {room}"],
  lowDaylight: ["Exterior glazing in {room} is under 10% of the floor area", "שטח החלונות החיצוניים בחדר {room} קטן מ־10% משטח הרצפה"],
  escapeMinArea: ["Emergency escape opening area", "שטח פתח מילוט"],
  escapeMinHeight: ["Emergency escape opening height", "גובה פתח מילוט"],
  escapeMinWidth: ["Emergency escape opening width", "רוחב פתח מילוט"],
  escapeMaxSill: ["Emergency escape sill height (maximum)", "גובה אדן פתח מילוט (מרבי)"],
  escapeOk: ["Escape window passes on its rough opening; confirm the net clear opening of the sash", "חלון המילוט עומד בדרישה לפי הפתח הגולמי; יש לאשר את פתח המעבר נטו של הכנף"],
  stairMaxRiser: ["Stair riser (maximum)", "רום מדרגה (מרבי)"],
  stairMinTread: ["Stair tread", "שלח מדרגה"],
  stairMaxPitch: ["Stair pitch (maximum)", "שיפוע מדרגות (מרבי)"],
  stairStrideMin: ["Stair 2 × riser + tread", "2 × רום + שלח"],
  stairStrideMax: ["Stair 2 × riser + tread (maximum)", "2 × רום + שלח (מרבי)"],
  singleBedroomMinArea: ["Single bedroom area", "שטח חדר שינה ליחיד"],
  singleBedroomMinWidth: ["Single bedroom width", "רוחב חדר שינה ליחיד"],
  doubleBedroomMinArea: ["Main bedroom area (double)", "שטח חדר שינה ראשי (זוגי)"],
  doubleBedroomMinWidth: ["Double bedroom width", "רוחב חדר שינה זוגי"],
  mainBedroomMinWidth: ["Main double bedroom width", "רוחב חדר השינה הזוגי הראשי"],
  dwellingMinArea: ["Dwelling area (sum of indoor rooms; internal walls not counted)", "שטח הדירה (סכום החדרים הפנימיים, ללא קירות פנימיים)"],
  guardMinHeight: ["Railing height (if it guards a drop)", "גובה מעקה (אם הוא מגן מפני נפילה)"],
  safeRoomRequired: ["No safe room (ממ״ד): required in new dwellings unless exempt", "אין ממ״ד: נדרש בדירות חדשות אלא אם ניתן פטור"],
  safeRoomArea: ["Safe room area (smaller needs Home Front Command approval)", "שטח ממ״ד (שטח קטן יותר טעון אישור פיקוד העורף)"],
  safeRoomAbsoluteMinArea: ["Safe room area", "שטח ממ״ד"],
  safeRoomMinWidth: ["Safe room width", "רוחב ממ״ד"],
  areaUnresolved: ["Clear area is unresolved. Area checks were skipped.", "לא ניתן לחשב את השטח נטו. בדיקות השטח לא בוצעו."],
  safeRoomHalfWall: ["Half wall W{id} ends at {height}. The plan cannot confirm a full-height enclosure or the ceiling height here.", "קיר חלקי W{id} מסתיים בגובה {height}. אי אפשר לוודא בתוכנית שהממ״ד סגור לכל גובהו או מה גובה התקרה כאן."],
  safeRoomCeiling: ["Safe room height", "גובה ממ״ד"],
  safeRoomWallThickness: ["Safe room wall thickness", "עובי קירות ממ״ד"],
  safeRoomSharedWall: ["Wall between two safe rooms", "עובי קיר בין שני ממ״דים"],
  safeRoomOuterWall: ["Safe room outer wall thickness", "עובי קיר חיצוני בממ״ד"],
  safeRoomWindowWall: ["Safe room outer wall with a window", "עובי קיר חיצוני עם חלון בממ״ד"],
  safeRoomInnerWindowWall: ["Safe room inner wall with a window", "עובי קיר פנימי עם חלון בממ״ד"],
  // when the permit plans were approved (js/safe_room_rules.js)
  safeRoomPeriod: ["Safe room rules: permit plans approved", "כללי ממ״ד: תוכניות ההיתר אושרו"],
  period_since: ["Since {from} (today's rules)", "מיום {from} (הכללים של היום)"],
  period_frontline: ["Since {from}, frontline community", "מיום {from}, יישוב קדמי"],
  period_between: ["{from} – {to}", "{from} – {to}"],
  period_none: ["Before 2.4.1992 (no safe room required)", "לפני 2.4.1992 (אין חובת ממ״ד)"],
};

export function codeText(key, vars) {
  const pair = S[key];
  let text = pair ? (getLang() === "he" ? pair[1] : pair[0]) : key;
  if (vars) text = text.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? vars[k] : m));
  return text;
}

export const CODE_TEXT_KEYS = Object.keys(S);
