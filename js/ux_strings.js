/* Strings for the start screen, the empty-plan card, the plan's right-click
   menu and the export menu, English and Hebrew side by side. Kept out of
   js/i18n/*.js, which are frozen at their size by the structure gate; importing
   this module makes them answer to t("ux_…") and data-i18n="ux_…". */
import { registerStrings } from "./i18n.js";

export const UX_TEXT = {
  ux_startTitle: ["Start a home plan", "מתחילים תוכנית בית"],
  ux_startIntro: ["Draw or generate the rooms, furnish them, then walk through in 3D.", "ציירו או צרו את החדרים, רהטו אותם, ואז סיירו בהם בתלת־ממד."],
  ux_design: ["Design a new home", "לתכנן בית חדש"],
  ux_designD: ["Draw the first room on an empty plan", "ציירו את החדר הראשון על תוכנית ריקה"],
  ux_recreate: ["Recreate my home", "לשחזר את הבית שלי"],
  ux_recreateD: ["Trace a floor plan, or draw from measurements", "עקבו אחרי תשריט קיים, או ציירו לפי מידות"],
  ux_generate: ["Generate an apartment", "ליצור דירה אוטומטית"],
  ux_generateD: ["Choose a size and get a furnished layout", "בחרו גודל וקבלו דירה מרוהטת"],
  ux_lookAround: ["Or open a finished home", "או פתחו בית מוכן"],
  ux_showcase: ["Showcase house", "בית לדוגמה"],
  ux_showcaseD: ["Shown as a dollhouse", "בתצוגת בית בובות"],
  ux_demo: ["Two-bedroom apartment", "דירת שני חדרי שינה"],
  ux_demoD: ["Furnished, ready to edit", "מרוהטת ומוכנה לעריכה"],
  ux_openSaved: ["Open last save", "פתיחת השמירה האחרונה"],
  ux_openFile: ["Open a plan file", "פתיחת קובץ תוכנית"],
  ux_explore: ["Empty canvas", "דף ריק"],
  ux_keepPlan: ["Keep the current plan", "להמשיך עם התוכנית הנוכחית"],
  ux_close: ["Close", "סגירה"],
  ux_emptyTitle: ["This floor is empty", "הקומה הזאת ריקה"],
  ux_emptyText: ["Draw a room from corner to corner, or start from something ready.", "ציירו חדר מפינה לפינה, או התחילו ממשהו מוכן."],
  ux_drawRoom: ["Draw a room", "ציור חדר"],
  ux_roomPreset: ["Add a ready-made room", "הוספת חדר מוכן"],
  ux_traceImage: ["Trace a floor plan image", "ציור לפי תמונת תשריט"],
  ux_hintRect: ["Drag from one corner to the other, or click both corners", "גררו מפינה לפינה, או לחצו על שתי הפינות"],
  ux_roomExists: ["There is already a room here", "כבר יש כאן חדר"],
  ux_zoomFit: ["Zoom to the whole plan", "הצגת כל התוכנית"],
  ux_shortcuts: ["Keyboard shortcuts", "קיצורי מקלדת"],
  ux_rotate: ["Rotate 90°", "סיבוב ב־90°"],
  ux_properties: ["Properties", "מאפיינים"],
  ux_expJson: ["Plan file, to open again later (JSON)", "קובץ תוכנית לפתיחה חוזרת (JSON)"],
  ux_expPng2d: ["Picture of the plan (PNG)", "תמונה של התוכנית (PNG)"],
  ux_expPng3d: ["Picture of the 3D view (PNG)", "תמונה של תצוגת התלת־ממד (PNG)"],
  ux_expGlb: ["3D model (GLB)", "מודל תלת־ממד (GLB)"],
  ux_expMore: ["Drawings, DXF, IFC and more", "שרטוטים, DXF, IFC ועוד"],
  ux_photoPreparing: ["Preparing the 3D scene for your photo…", "מכינים את הסצנה התלת־ממדית לצילום…"],
  ux_clearCache: ["Clear cached app files and reload", "ניקוי קובצי האפליקציה השמורים וטעינה מחדש"],
};

registerStrings(UX_TEXT);
