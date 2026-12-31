/* Strings for the drawing annotations, tables and DXF export (js/modeler_drawing/
   annotation_tools.js, js/modeler/drawing_annotation_ui.js), Hebrew and English
   side by side. Kept out of js/modeler_strings*.js, which are frozen at their
   size by the structure gate. What is printed ON the paper stays in drafting
   English, like the rest of the sheet. */
import { getLang } from "./i18n.js";

const S = {
  // tools: [Hebrew, English]
  ordinatedims: ["מידות קואורדינטה", "Ordinate dimensions"],
  baselinedims: ["מידות בסיס מנקודת ייחוס", "Baseline from datum"],
  holetable: ["טבלת קדחים", "Hole table"],
  gdt: ["מסגרת סבילות גאומטרית", "Feature control frame"],
  datumfeature: ["סימון משטח ייחוס", "Datum feature"],
  surfacefinish: ["טיב פני שטח", "Surface finish"],
  weldsymbol: ["סימון ריתוך", "Weld symbol"],
  revisiontable: ["הוספת מהדורה לטבלה", "Revision table"],
  exportDxf: ["ייצוא DXF", "Export DXF"],
  flatDxf: ["פריסה שטוחה DXF", "Flat pattern DXF"],
  group: ["שרטוט", "Drawing"],
  needPart: ["נדרש חלק או הרכבה עם גוף", "Needs a part or assembly with a body"],
  needSheet: ["נדרש חלק פח", "Needs a sheet metal part"],
  // hints
  hint_ordinatedims: ["בחרו נקודת ייחוס: הקדחים והפינות יקבלו מידות", "Pick the datum point: holes and corners are dimensioned"],
  hint_baselinedims: ["בחרו נקודת ייחוס: כל המידות יימדדו ממנה", "Pick the datum point: every size is measured from it"],
  hint_holetable: ["בחרו את ראשית הצירים במבט ואז את מיקום הטבלה", "Pick the origin on a view, then where the table goes"],
  hint_symbol: ["לחצו על קצה ואז מקמו את הסימון. נייר ריק: בלי חץ", "Click geometry, then place the symbol. Empty paper: no leader"],
  noFeatures: ["אין במבט הזה קדחים או פינות נוספים למדידה", "This view has no further holes or corners to dimension"],
  tooMany: ["יש במבט {n} מיקומים. בחרו קדחים בלבד או כיוון אחד", "This view has {n} positions. Choose holes only, or one direction"],
  placed: ["נוספו {n} מידות", "{n} dimensions placed"],
  noHoles: ["אין במבט הזה קדחים הנראים מלפנים", "This view shows no holes face-on"],
  changed: ["השרטוט השתנה בזמן העריכה. נסו שוב", "The drawing changed meanwhile. Try again"],
  // forms
  features: ["מה למדוד", "Dimension"],
  feat_all: ["קדחים ופינות", "Holes and corners"], feat_holes: ["מרכזי קדחים ומעגלים", "Hole and circle centres"], feat_edges: ["פינות בלבד", "Corners only"],
  direction: ["כיוון", "Direction"],
  dir_both: ["אופקי ואנכי", "Horizontal and vertical"], dir_x: ["אופקי", "Horizontal"], dir_y: ["אנכי", "Vertical"],
  datumHint: ["כל הערכים נמדדים מהנקודה שנבחרה. ביטול אחד מסיר את כולם.", "All values are measured from the point you picked. One undo removes them all."],
  characteristic: ["מאפיין", "Characteristic"],
  straightness: ["ישרות", "Straightness"], flatness: ["מישוריות", "Flatness"], circularity: ["עגוליות", "Circularity"], cylindricity: ["גליליות", "Cylindricity"],
  profileLine: ["פרופיל קו", "Profile of a line"], profileSurface: ["פרופיל משטח", "Profile of a surface"], angularity: ["זוויתיות", "Angularity"],
  perpendicularity: ["ניצבות", "Perpendicularity"], parallelism: ["מקבילות", "Parallelism"], position: ["מיקום", "Position"], concentricity: ["קונצנטריות / קואקסיאליות", "Concentricity / coaxiality"],
  symmetry: ["סימטריה", "Symmetry"], circularRunout: ["זריקה מעגלית", "Circular runout"], totalRunout: ["זריקה כוללת", "Total runout"],
  tolerance: ["סבילות", "Tolerance"], diameter: ["אזור סבילות גלילי (⌀)", "Cylindrical zone (⌀)"],
  modifier: ["תנאי חומר", "Material condition"], mod_: ["ללא (RFS)", "None (RFS)"], mod_M: ["Ⓜ מרב החומר", "Ⓜ Maximum material"], mod_L: ["Ⓛ מזער החומר", "Ⓛ Least material"],
  projected: ["אזור מוקרן Ⓟ, גובה", "Projected zone Ⓟ, height"],
  datum1: ["ייחוס ראשי", "Primary datum"], datum2: ["ייחוס משני", "Secondary datum"], datum3: ["ייחוס שלישוני", "Tertiary datum"],
  datumMod: ["תנאי חומר לייחוס", "Datum modifier"],
  above: ["טקסט מעל המסגרת", "Text above the frame"], below: ["טקסט מתחת למסגרת", "Text below the frame"],
  letter: ["אות הייחוס", "Datum letter"],
  process: ["עיבוד", "Material removal"], proc_any: ["כל תהליך", "Any process"], proc_machined: ["נדרש עיבוד שבבי", "Required"], proc_none: ["אסור עיבוד שבבי", "Not permitted"],
  roughness: ["חספוס, למשל Ra 1.6", "Roughness, for example Ra 1.6"], method: ["שיטת ייצור או ציפוי", "Production method or treatment"],
  allowance: ["תוספת לעיבוד", "Machining allowance"], lay: ["כיוון סימני העיבוד", "Lay"], none: ["ללא", "None"],
  "lay_=": ["= מקביל לקצה", "= Parallel to the edge"], "lay_⊥": ["⊥ ניצב לקצה", "⊥ Square to the edge"], lay_X: ["X מוצלב", "X Crossed"], lay_M: ["M רב־כיווני", "M Multidirectional"],
  lay_C: ["C מעגלי", "C Circular"], lay_R: ["R רדיאלי", "R Radial"], lay_P: ["P ללא כיוון", "P Non-directional"],
  allSurfaces: ["כל המשטחים סביב", "All surfaces around"],
  arrowSide: ["צד החץ", "Arrow side"], otherSide: ["הצד השני", "Other side"],
  weld_: ["ללא", "None"], weld_fillet: ["פילט", "Fillet"], weld_square: ["השקה ישרה", "Square butt"], weld_v: ["השקה V", "V butt"], weld_bevel: ["השקה חד־צדדית", "Bevel butt"],
  weld_u: ["השקה U", "U butt"], weld_j: ["השקה J", "J butt"], weld_plug: ["פקק או חריץ", "Plug or slot"], weld_spot: ["נקודה", "Spot"], weld_seam: ["תפר", "Seam"],
  size: ["גודל", "size"], length: ["אורך-פסיעה", "length-pitch"], angle: ["זווית מדר", "groove angle"], root: ["מרווח שורש", "root opening"], contour: ["צורת פני הריתוך", "contour"], weldFinish: ["גימור (G/M/C)", "finish (G/M/C)"],
  cont_: ["ללא", "None"], cont_flush: ["שטוח", "Flush"], cont_convex: ["קמור", "Convex"], cont_concave: ["קעור", "Concave"],
  weldAround: ["ריתוך סביב", "Weld all around"], fieldWeld: ["ריתוך באתר", "Field weld"], tail: ["זנב: תהליך או מפרט", "Tail: process or specification"],
  origin: ["ראשית הצירים", "Origin"], org_keep: ["כפי שנבחרה", "As picked"], org_00: ["פינה שמאלית תחתונה", "Lower left corner"], org_10: ["פינה ימנית תחתונה", "Lower right corner"], org_01: ["פינה שמאלית עליונה", "Upper left corner"], org_11: ["פינה ימנית עליונה", "Upper right corner"],
  revNew: ["מהדורה חדשה", "New revision"], revEdit: ["עריכת מהדורה", "Edit revision"], rev: ["מהדורה", "Revision"], zone: ["אזור בגיליון", "Zone"], description: ["תיאור", "Description"], date: ["תאריך", "Date"], by: ["אישר", "Approved by"], revRemove: ["מחיקת השורה", "Delete this row"],
  revHint: ["השורה האחרונה בטבלה היא ה-REV שבכותרת. עריכת אחד מהם משנה את שניהם.", "The table's last row is the title block's REV. Editing either changes both."],
  // undo steps
  op_dims: ["הוספת מידות מנקודת ייחוס", "Add datum dimensions"], op_add: ["הוספת סימון לשרטוט", "Add drawing symbol"], op_edit: ["עריכת סימון בשרטוט", "Edit drawing symbol"], op_delete: ["מחיקת סימון מהשרטוט", "Delete drawing symbol"], op_revision: ["עדכון טבלת מהדורות", "Update revision table"],
  // export
  dxfContent: ["תוכן", "Contents"], dxfSheet: ["הגיליון כולו", "Whole sheet"], dxfScale: ["קנה מידה", "Scale"],
  dxfPaper: ["כפי שמודפס", "As printed"], dxfModel: ["גודל אמיתי 1:1", "Full size 1:1"], dxfUnit: ["יחידות", "Units"],
  dxfHint: ["קווים גלויים, נסתרים וציריים, מידות, טקסט, קיווקוו ומסגרת נשמרים בשכבות נפרדות. קשתות ומעגלים נשארים קשתות ומעגלים.", "Visible, hidden and centre lines, dimensions, text, hatch and border go to separate layers. Arcs and circles stay arcs and circles."],
  dxfDone: ["קובץ DXF נשמר: {n} ישויות", "DXF saved: {n} entities"],
  dxfShaded: ["פני שטח מוצללים אינם נכללים", "shaded faces are left out"], dxfImages: ["תמונות אינן נכללות", "images are left out"],
  dxfOther: ["שימו לב, מבטים בקנה מידה אחר אינם בגודל אמיתי: {list}", "Note: views at another scale are not full size: {list}"],
  dxfFailed: ["ייצוא DXF נכשל: {error}", "DXF export failed: {error}"],
  dxfFlatHint: ["קו חיתוך בשכבה CUT, קווי כיפוף ב-BEND_UP וב-BEND_DOWN, והערות כיפוף ב-NOTES. קנה מידה 1:1.", "The blank is on CUT, bend lines on BEND_UP and BEND_DOWN, bend notes on NOTES. Scale 1:1."],
  // rules (error codes)
  gdtCharacteristic: ["בחרו מאפיין", "Choose a characteristic"], gdtTolerance: ["הסבילות חייבת להיות מספר חיובי", "The tolerance must be a positive number"],
  gdtDiameter: ["למאפיין הזה אין אזור סבילות גלילי", "This characteristic has no cylindrical zone"], gdtModifier: ["תנאי חומר אינו חל על המאפיין הזה", "A material condition does not apply to this characteristic"],
  gdtProjected: ["אזור מוקרן חל על מיקום או כיוון בלבד, בגובה חיובי", "A projected zone applies to position or orientation only, with a positive height"],
  gdtDatumOrder: ["מלאו ייחוס ראשי לפני משני", "Fill the primary datum before the next one"], gdtDatumLetter: ["אות ייחוס: A עד Z בלי I, O, Q; ייחוס משותף כ-A-B", "Datum letters run A to Z without I, O, Q; a common datum reads A-B"],
  gdtDatumRepeat: ["אותו ייחוס מופיע פעמיים", "The same datum appears twice"], gdtDatumForbidden: ["לסבילות צורה אין ייחוס", "A form tolerance takes no datum"], gdtDatumRequired: ["למאפיין הזה נדרש ייחוס", "This characteristic needs a datum"],
  finishValue: ["הזינו ערך חספוס, למשל 1.6", "Enter a roughness value, for example 1.6"], weldType: ["בחרו סוג ריתוך לפחות בצד אחד", "Choose a weld on at least one side"],
  revisionRepeat: ["המהדורה הזו כבר מופיעה בטבלה", "That revision is already in the table"],
};

/** A string in the UI's language, with {name} replaced from `values`. */
export function annotationText(key, values) {
  const pair = S[key];
  if (!pair) return key;
  let text = getLang() === "he" ? pair[0] : pair[1];
  for (const [name, value] of Object.entries(values || {})) text = text.replaceAll("{" + name + "}", String(value));
  return text;
}
export const annotationStringPairs = () => Object.entries(S);
