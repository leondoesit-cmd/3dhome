/* Strings of the wall types dialog (js/ui_wall_types.js), English and Hebrew. */
import { getLang } from "./i18n.js";

const S = {
  invalidThickness: ["Enter a thickness of at least 0.1 cm for each layer.", "הזינו עובי של 0.1 ס״מ לפחות לכל שכבה."],
  title: ["Wall types", "סוגי קירות"], type: ["Wall type", "סוג קיר"], name: ["Name", "שם"], category: ["Used as", "שימוש"],
  layers: ["Layers, from outside to inside", "שכבות, מבחוץ פנימה"], material: ["Material", "חומר"], thickness: ["Thickness (cm)", "עובי (ס״מ)"],
  color: ["Colour", "צבע"], main: ["Main", "ראשית"], mainHint: ["The layer the wall is built around", "השכבה שהקיר בנוי סביבה"],
  remove: ["Remove this layer", "הסרת השכבה"], add: ["Add a layer", "הוספת שכבה"], total: ["Total {v} cm", "סה״כ {v} ס״מ"],
  outside: ["Outside", "חוץ"], inside: ["Inside", "פנים"], used: ["{n} walls in this plan use it", "{n} קירות בתוכנית משתמשים בו"],
  duplicate: ["Duplicate", "שכפול"], copy: ["{name} copy", "{name} — עותק"], save: ["Save", "שמירה"], cancel: ["Cancel", "ביטול"],
};
const MATERIALS = {
  "generic-masonry": ["Masonry", "בנייה כללית"], plaster: ["Plaster", "טיח"], "concrete-block": ["Concrete block", "בלוק בטון"], render: ["Outside render", "טיח חוץ"],
  "rigid-insulation": ["Rigid insulation", "בידוד קשיח"], "reinforced-concrete": ["Reinforced concrete", "בטון מזוין"], "gypsum-board": ["Gypsum board", "לוח גבס"],
  "steel-stud-air-cavity": ["Steel studs and air", "שלד פלדה ואוויר"], "tempered-glass": ["Tempered glass", "זכוכית מחוסמת"],
  "waterproofing-membrane": ["Waterproofing", "איטום"], finish: ["Finish", "גמר"],
};
const CATEGORIES = {
  generic: ["Any wall", "כל קיר"], interior: ["Inside wall", "קיר פנים"], exterior: ["Outside wall", "קיר חוץ"], structural: ["Load-bearing", "קיר נושא"],
  masonry: ["Masonry", "בנייה"], glazing: ["Glass", "זכוכית"], foundation: ["Foundation", "יסודות"], custom: ["Custom", "מותאם אישית"],
};
const NAMES = {
  "Generic wall": "קיר כללי", "Interior masonry": "קיר פנים בנוי", "Insulated exterior": "קיר חוץ מבודד", "Reinforced concrete": "בטון מזוין", "Concrete block": "בלוק בטון",
  "Drywall partition": "מחיצת גבס", "Glass wall": "קיר זכוכית", "Foundation wall": "קיר יסוד",
};
const pick = (pair) => pair[getLang() === "he" ? 1 : 0];
export const wallTypeText = (key, vars = {}) => pick(S[key]).replace(/\{(\w+)\}/g, (_, k) => vars[k]);
/* A value the user wrote themself is shown as it is. */
export const materialLabel = (id) => MATERIALS[id] ? pick(MATERIALS[id]) : id;
export const categoryLabel = (id) => CATEGORIES[id] ? pick(CATEGORIES[id]) : id;
export const wallTypeName = (type) => getLang() === "he" && Object.hasOwn(NAMES, type.name) ? NAMES[type.name] : type.name;
export const WALL_MATERIALS = Object.keys(MATERIALS), WALL_CATEGORIES = Object.keys(CATEGORIES);
