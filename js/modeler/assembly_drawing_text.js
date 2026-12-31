import { getLang } from "../i18n.js";

const labels = {
  parts: ["Parts list", "רשימת חלקים"],
  drawing: ["Drawing", "שרטוט"],
  notes: ["Drawing notes", "הערות לשרטוט"],
  size: ["L × W × T", "אורך × רוחב × עובי"],
  hint: ["Drag view along projection · D dimension · S section", "גררו מבט לאורך קו ההיטל · D למידה · S לחתך"],
  notesHeading: ["NOTES", "הערות"],
  balloons: ["Auto component balloons", "מספור רכיבים אוטומטי"],
};

export function assemblyDrawingText(key) {
  return labels[key][getLang() === "he" ? 1 : 0];
}
