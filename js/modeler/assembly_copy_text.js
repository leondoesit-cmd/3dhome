import { getLang } from "../i18n.js";

export const copyText = (en, he) => getLang() === "he" ? he : en;
export const copiesTitle = () => copyText("Copies…", "עותקים…");
export const featurePatternTitle = () => copyText("Pattern from a feature", "מערך לפי תכונה");
export const featurePatternHint = () => copyText(
  "Add a part with a linear pattern of holes or cuts. Mate the component to the first hole or cut, then choose the two parts.",
  "הוסיפו חלק עם מערך ליניארי של חורים או חיתוכים. הצמידו את הרכיב לחור או לחיתוך הראשון ואז בחרו את שני החלקים."
);
export const firstPartTitle = () => getLang() === "he" ? "שרטוט החלק הראשון" : "Draw the first part";
export const firstPartHint = () => getLang() === "he" ? "הרכבה מתחילה בחלק: משרטטים אחד או פותחים קובץ" : "An assembly starts from a part: draw one or open a file";
const COPY_DIRECTIONS = { x: ["across (X)", "לרוחב (X)"], y: ["upwards (Y)", "לגובה (Y)"], z: ["in depth (Z)", "לעומק (Z)"] };
export const copyDirection = axis => copyText(...COPY_DIRECTIONS[axis]);
