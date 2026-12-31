/* Strings for Mirror Components (js/modeler/assembly_mirror_ui.js). */
import { getLang } from "./i18n.js";

const S = {
  command: ["Mirror components", "שיקוף רכיבים"],
  unlink: ["Unlink mirrored component", "ניתוק רכיב משוקף"],
  terms: ["mirror component assembly opposite hand symmetric copy", "שיקוף רכיב הרכבה יד נגדית עותק סימטרי mirror"],
  title: ["Mirror components", "שיקוף רכיבים"],
  hint: ["Choose what each component becomes on the other side. Pick a flat face first to mirror about it.", "בחרו מה יהפוך כל רכיב בצד השני. אפשר לבחור קודם משטח ישר ולשקף סביבו."],
  components: ["Components to mirror", "רכיבים לשיקוף"],
  plane: ["Mirror plane", "מישור שיקוף"],
  planeRight: ["Right plane (X)", "מישור ימין (X)"],
  planeTop: ["Top plane (Y)", "מישור עליון (Y)"],
  planeFront: ["Front plane (Z)", "מישור חזית (Z)"],
  offset: ["Plane offset", "היסט המישור"],
  kindNo: ["Do not mirror", "ללא שיקוף"],
  kindCopy: ["Same part, turned over", "אותו חלק, הפוך"],
  kindOpposite: ["Opposite-hand part", "חלק יד נגדית"],
  planePicked: ["Picked face · {name}", "המשטח שנבחר · {name}"],
  axis: ["Turn the copy over its", "היפוך העותק סביב"],
  axisAuto: ["Automatic", "אוטומטי"],
  axisX: ["Own X plane", "מישור X שלו"],
  axisY: ["Own Y plane", "מישור Y שלו"],
  axisZ: ["Own Z plane", "מישור Z שלו"],
  linked: ["Keep linked to the original", "להשאיר מקושר למקור"],
  none: ["Choose at least one component.", "בחרו לפחות רכיב אחד."],
  building: ["Building the mirrored part…", "בונה את החלק המשוקף…"],
  failed: ["The mirrored part could not be built: {why}", "לא ניתן לבנות את החלק המשוקף: {why}"],
  changed: ["The assembly changed while the part was being built. Mirror again.", "ההרכבה השתנתה בזמן בניית החלק. שקפו שוב."],
  done: ["Mirrored {n} components", "שוקפו {n} רכיבים"],
  notSymmetric: ["{names}: not symmetric, so a repositioned copy is not a true mirror image. Use an opposite-hand part for that.", "{names}: החלק אינו סימטרי, ולכן עותק ממוקם מחדש אינו תמונת מראה אמיתית. לשם כך בחרו חלק יד נגדית."],
  mirroredName: ["{name} (mirrored)", "{name} (משוקף)"],
  copyName: ["{name} (mirror)", "{name} (שיקוף)"],
  update: ["Update mirrored parts", "עדכון חלקים משוקפים"],
  updated: ["Updated {n} mirrored components", "עודכנו {n} רכיבים משוקפים"],
  upToDate: ["All mirrored parts match their originals.", "כל החלקים המשוקפים תואמים למקור."],
  stale: ["The original changed after this copy was made. Its position follows, its shape does not until you update.", "המקור השתנה אחרי יצירת העותק. המיקום מתעדכן לבד, הצורה רק אחרי עדכון."],
  staleShort: ["Out of date", "לא מעודכן"],
  mirroredShort: ["Mirrored", "משוקף"],
  noteSame: ["Mirrored from “{name}”. Position and shape follow the original; mate the original to move both.", "שיקוף של ”{name}“. המיקום והצורה עוקבים אחרי המקור; קשרו את המקור כדי להזיז את שניהם."],
  noteOpposite: ["Opposite-hand part made from “{name}”. Its position follows the original; mate the original to move both.", "חלק יד נגדית שנוצר מ־”{name}“. המיקום עוקב אחרי המקור; קשרו את המקור כדי להזיז את שניהם."],
  editsOriginal: ["This copy is linked to its original, so the original opens for editing. To change only the copy, cancel and unlink it first.", "העותק מקושר למקור, ולכן המקור נפתח לעריכה. כדי לשנות רק את העותק, בטלו ונתקו אותו קודם."],
  unlinkFirst: ["This copy follows its original. Change the original, or unlink the copy first.", "העותק עוקב אחרי המקור. שנו את המקור, או נתקו קודם את העותק."],
  groupTogether: ["A linked mirrored copy and its original must go into the sub-assembly together, or unlink the copy first.", "עותק משוקף מקושר והמקור שלו חייבים להיכנס יחד לתת־המכלול, או שמנתקים קודם את העותק."],
  noLinked: ["No linked mirrored components.", "אין רכיבים משוקפים מקושרים."],
  unlinked: ["Mirrored components are now independent.", "הרכיבים המשוקפים עצמאיים כעת."],
};

export function mirrorText(key, values) {
  let text = (S[key] || [key, key])[getLang() === "he" ? 1 : 0];
  for (const [name, value] of Object.entries(values || {})) text = text.replace("{" + name + "}", value);
  return text;
}
