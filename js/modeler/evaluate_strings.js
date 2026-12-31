// Strings of the Evaluate analyses, distance, section properties and reference
// meshes, apart from the panels so the command catalog and Node tests read them.
import { getLang } from "../i18n.js";

export const EVALUATE_STRINGS = {
  // commands
  meshin: ["Import mesh", "ייבוא רשת"], refmeshes: ["Reference meshes", "רשתות ייחוס"], draftcheck: ["Draft analysis", "בדיקת שיפועי חליצה"],
  thickness: ["Wall thickness", "עובי דופן"], overhang: ["Print overhang", "בליטות בהדפסה"], distance: ["Minimum distance", "מרחק מזערי"], sectionprops: ["Section properties", "תכונות חתך"],
  // shared
  scope: ["Check", "מה לבדוק"], scopeAll: ["Whole model", "כל המודל"], run: ["Run", "הפעלה"], cancel: ["Cancel", "ביטול"], cancelled: ["Cancelled", "בוטל"],
  working: ["Preparing the bodies…", "מכין את הגופים…"], percent: ["{n}% done", "הושלמו {n}%"], building: ["Building {name}…", "בונה את {name}…"],
  stale: ["The model changed, so the result was removed. Run it again.", "המודל השתנה ולכן התוצאה הוסרה. יש להפעיל שוב."],
  noBodies: ["There is no solid or mesh to check yet.", "אין עדיין גוף או רשת לבדיקה."], failed: ["The check could not be completed", "לא ניתן היה להשלים את הבדיקה"],
  badNumber: ["Enter a valid number in every field.", "יש להזין מספר תקין בכל השדות."], total: ["Checked area", "שטח שנבדק"], face: ["face {n}", "פאה {n}"], oneFace: ["face", "פאה"], body: ["Body {n}", "גוף {n}"],
  show: ["Show", "הצגה"], more: ["and {n} more", "ועוד {n}"], direction: ["Direction", "כיוון"], fromFace: ["Selected face", "הפאה שנבחרה"], needFlat: ["Select one flat face in the model first.", "יש לבחור תחילה פאה מישורית אחת במודל."],
  exact: ["Exact geometry", "גאומטריה מדויקת"], approximate: ["Measured on triangles", "נמדד על משולשים"], exploded: ["Measured in the assembled position, not the exploded view.", "נמדד במצב המורכב, לא בתצוגה המפוצצת."],
  // draft
  minDraft: ["Minimum draft (°)", "שיפוע מזערי (°)"], draftOk: ["Enough draft", "שיפוע מספיק"], draftNeeds: ["Needs draft", "דרוש שיפוע"], draftNegative: ["Other mould half", "חצי התבנית השני"], draftUndercut: ["Undercut", "חתירה (תת־חיתוך)"],
  undercutFaces: ["Undercuts", "חתירות"], needsFaces: ["Faces that need draft", "פאות שדורשות שיפוע"], draftClean: ["Every face releases from the mould.", "כל הפאות משתחררות מהתבנית."],
  // thickness
  minWall: ["Thinner than ({unit})", "דק מ־({unit})"], maxWall: ["Thicker than ({unit})", "עבה מ־({unit})"], optional: ["not checked", "לא נבדק"], method: ["Measure by", "שיטת מדידה"], ray: ["Straight through", "קו ישר לעומק"], ball: ["Largest ball inside", "כדור חסום"],
  thinnest: ["Thinnest", "הדק ביותר"], thickest: ["Thickest", "העבה ביותר"], average: ["Average", "ממוצע"], thinArea: ["Too thin", "דק מדי"], thickArea: ["Too thick", "עבה מדי"], unknownArea: ["Not measured", "לא נמדד"], thinSpots: ["Thin places", "מקומות דקים"], thinClean: ["No wall is thinner than the limit.", "אין דופן דקה מהגבול."],
  // overhang
  limitAngle: ["Support needed above (°)", "דרושה תמיכה מעל (°)"], up: ["Up", "למעלה"], overArea: ["Needs support", "דורש תמיכה"], overVolume: ["Support volume, at most", "נפח תמיכה, לכל היותר"], contact: ["On the plate", "מונח על המשטח"], worst: ["Steepest overhang", "הבליטה התלולה ביותר"], height: ["Print height", "גובה ההדפסה"], fine: ["Prints without support", "מודפס ללא תמיכה"],
  best: ["Find best orientation", "מציאת הכיוון הטוב"], bestTitle: ["Best print orientations", "כיווני ההדפסה הטובים"], current: ["Current", "נוכחי"], option: ["Option {n}", "אפשרות {n}"],
  // distance
  bodies: ["Bodies", "גופים"], faces: ["Faces", "פאות"], pickBodies: ["Click two bodies or meshes in the model.", "יש ללחוץ על שני גופים או רשתות במודל."], pickFaces: ["Click two faces in the model.", "יש ללחוץ על שתי פאות במודל."],
  first: ["First", "ראשון"], second: ["Second", "שני"], waiting: ["waiting for a click", "ממתין ללחיצה"], result: ["Distance", "מרחק"], touching: ["They touch.", "הם נוגעים זה בזה."], overlapping: ["They overlap, so there is no gap.", "הם חופפים, ולכן אין מרווח."], reset: ["Start over", "התחלה מחדש"], same: ["Pick a different body for the second click.", "יש לבחור גוף אחר בלחיצה השנייה."], meshFace: ["Mesh surface", "משטח רשת"], faceUnknown: ["The face under the click could not be told apart. Pick another face, or measure bodies.", "לא ניתן לזהות את הפאה שמתחת ללחיצה. יש לבחור פאה אחרת, או למדוד גופים."], nothing: ["Nothing measurable was under the click.", "לא היה מתחת ללחיצה דבר שאפשר למדוד."],
  // section
  plane: ["Cutting plane", "מישור חיתוך"], axisX: ["Across X", "ניצב ל־X"], axisY: ["Across Y (horizontal)", "ניצב ל־Y (אופקי)"], axisZ: ["Across Z", "ניצב ל־Z"], currentView: ["Current section view", "תצוגת החתך הנוכחית"], offset: ["Position ({unit})", "מיקום ({unit})"],
  area: ["Area", "שטח"], perimeter: ["Perimeter", "היקף"], centroid: ["Centroid X, Y, Z", "מרכז כובד X, Y, Z"], ix: ["Ix, bending about u", "Ix, כפיפה סביב u"], iy: ["Iy, bending about v", "Iy, כפיפה סביב v"], ixy: ["Ixy", "Ixy"], i1: ["Largest I", "I מרבי"], i2: ["Smallest I", "I מזערי"], angle: ["Angle of main axis", "זווית הציר הראשי"], radii: ["Radius of gyration u, v", "רדיוס אינרציה u, v"], sx: ["Section modulus about u", "מודול חתך סביב u"], sy: ["Section modulus about v", "מודול חתך סביב v"], torsion: ["Torsion constant J, about", "קבוע פיתול J, בקירוב"], islands: ["Separate areas / holes", "אזורים נפרדים / חורים"],
  torsionThin: ["The torsion constant is not shown: the walls are too thin for their length to calculate it reliably.", "קבוע הפיתול אינו מוצג: הדפנות דקות מדי ביחס לאורכן ולכן אי אפשר לחשב אותו באופן אמין."],
  axesNote: ["u (long arm) and v are the section axes drawn at the centroid.", "u (הזרוע הארוכה) ו־v הם צירי החתך המצוירים במרכז הכובד."], noCut: ["The plane does not cut the model.", "המישור אינו חותך את המודל."], openMesh: ["A mesh has open edges here, so its area may be incomplete.", "לרשת יש כאן קצוות פתוחים, ולכן השטח עלול להיות חלקי."], copy: ["Copy values", "העתקת הערכים"], copied: ["Copied", "הועתק"],
  // reference meshes
  importTitle: ["Import {name}", "ייבוא {name}"], reading: ["Reading the file…", "קורא את הקובץ…"], units: ["Units in the file", "יחידות בקובץ"], upAxis: ["Up in the file", "כיוון מעלה בקובץ"], sizeNow: ["Size in the model", "גודל במודל"], triangles: ["Triangles", "משולשים"], add: ["Add to model", "הוספה למודל"], unitKnown: ["The file states its units.", "היחידות רשומות בקובץ."], unitGuess: ["The file does not state its units. Check the size below.", "היחידות אינן רשומות בקובץ. יש לבדוק את הגודל."],
  micron: ["micron", "מיקרון"], millimeter: ["mm", "מ״מ"], centimeter: ["cm", "ס״מ"], inch: ["inch", "אינץ׳"], foot: ["foot", "רגל"], meter: ["m", "מ׳"],
  added: ["{name} was added as a reference mesh.", "{name} נוספה כרשת ייחוס."], noMeshes: ["No reference meshes in this document.", "אין רשתות ייחוס במסמך הזה."], meshNote: ["Reference meshes are saved with the model. They are not solids, so they do not enter booleans, mass or exports.", "רשתות הייחוס נשמרות עם המודל. הן אינן גופים, ולכן אינן נכללות בפעולות גוף, במסה או בייצוא."],
  name: ["Name", "שם"], color: ["Color", "צבע"], visible: ["Visible", "גלוי"], moveX: ["X ({unit})", "X ({unit})"], moveY: ["Y ({unit})", "Y ({unit})"], moveZ: ["Z ({unit})", "Z ({unit})"], turnX: ["Turn X (°)", "סיבוב X (°)"], turnY: ["Turn Y (°)", "סיבוב Y (°)"], turnZ: ["Turn Z (°)", "סיבוב Z (°)"], scaleBy: ["Scale", "קנה מידה"], remove: ["Remove", "הסרה"], open: ["Has open edges", "יש קצוות פתוחים"], closed: ["Closed surface", "משטח סגור"],
  editMesh: ["Edit reference mesh", "עריכת רשת ייחוס"], removeMesh: ["Remove reference mesh", "הסרת רשת ייחוס"], loadFailed: ["{name} could not be shown", "לא ניתן להציג את {name}"], wrongDocument: ["Open a part or an assembly first.", "יש לפתוח תחילה חלק או הרכבה."], docChanged: ["Another document was opened, so the mesh was not added.", "נפתח מסמך אחר, ולכן הרשת לא נוספה."],
  // file errors
  "err:truncated": ["The file is cut short. Download or export it again.", "הקובץ קטוע. יש להוריד או לייצא אותו שוב."], "err:empty": ["The file has no triangles.", "אין משולשים בקובץ."], "err:nonfinite": ["The file has invalid coordinates.", "יש בקובץ קואורדינטות לא תקינות."], "err:bad-index": ["The file refers to points that do not exist.", "הקובץ מפנה לנקודות שאינן קיימות."],
  "err:not-zip": ["This is not a 3MF file.", "זה אינו קובץ 3MF."], "err:bad-zip": ["The 3MF package is damaged.", "חבילת ה־3MF פגומה."], "err:bad-3mf": ["The 3MF model could not be read.", "לא ניתן לקרוא את מודל ה־3MF."], "err:missing-part": ["The 3MF package is missing a part.", "חסר חלק בחבילת ה־3MF."], "err:bad-unit": ["The 3MF file uses an unknown unit.", "קובץ ה־3MF משתמש ביחידה לא מוכרת."],
  "err:polygon": ["One face in the file has more than 5,000 corners. Split it into smaller faces first.", "לפאה אחת בקובץ יש יותר מ־5,000 פינות. יש לפצל אותה תחילה לפאות קטנות יותר."],
  "err:unsupported": ["Choose an STL, 3MF or OBJ file.", "יש לבחור קובץ STL, 3MF או OBJ."], "err:too-large": ["The file is too large to open here.", "הקובץ גדול מכדי להיפתח כאן."], "err:too-many-triangles": ["The mesh has more than 750,000 triangles. Simplify it first.", "ברשת יש יותר מ־750,000 משולשים. יש לפשט אותה תחילה."],
  // library file
  geometryMissing: ["{n} imported meshes or STEP bodies were no longer stored here, so they are not in the file.", "{n} רשתות או גופי STEP מיובאים כבר אינם שמורים כאן, ולכן אינם בקובץ."],
  // step
  stepMissing: ["STEP export needs exact solids. These have none: {names}", "ייצוא STEP דורש גופים מדויקים. אין כאלה עבור: {names}"],
};

export function evalText(key, values = {}) {
  const pair = EVALUATE_STRINGS[key];
  if (!pair) return key;
  return (getLang() === "he" ? pair[1] : pair[0]).replace(/\{(\w+)\}/g, (whole, name) => name in values ? values[name] : whole);
}

export const evaluateLabel = (id) => EVALUATE_STRINGS[id] ? evalText(id) : null;

/* A worker or file error in the reader's words; unknown ones keep their text. */
export function evaluateErrorText(error) {
  const message = String(error?.message || error), code = "err:" + (error?.code || message.split(/[\s:]/)[0]);
  return EVALUATE_STRINGS[code] ? evalText(code) : evalText("failed") + ": " + message;
}
