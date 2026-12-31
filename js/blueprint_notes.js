/* What a photo import has to say about its draft, in the app's language. The
   recognisers (js/blueprint.js, js/core/blueprint_*.js) report in fixed
   English sentences; here each becomes a short line, sorted by what the user
   should do: `check` first, the rest behind "more". No page needed. */
import { getLang } from "./i18n.js";

const RULES = [
  [/^Scale is estimated/, "check", "The scale is a guess: no printed size could be read. Enter the plan's full width, or calibrate by a size you know.", "קנה המידה הוא ניחוש: לא נקראה אף מידה מודפסת. הזינו את הרוחב המלא של התוכנית, או כיילו לפי מידה ידועה."],
  [/^Measured wall extraction failed/, "check", "The walls could not be measured from the picture, so their places are estimates.", "לא ניתן היה למדוד את הקירות מהתמונה, ולכן המיקום שלהם משוער."],
  [/^The wall graph has (\d+)/, "check", "The walls are in {1} separate parts. See where they should connect.", "הקירות נמצאים ב־{1} חלקים נפרדים. בדקו היכן הם צריכים להתחבר."],
  [/^No readable room labels/, "check", "No room names were read. Name the rooms yourself.", "לא נקראו שמות חדרים. תנו שמות לחדרים."],
  [/could not read the rooms \((.*)\)\.$/, "check", "The plan reader did not run, so rooms are not recognised: {1}", "קורא התוכניות לא פעל, ולכן החדרים לא זוהו: {1}"],
  [/^OCR (reached|could not)/, "check", "Not all printed text was read. Check the sizes and names.", "לא כל הטקסט המודפס נקרא. בדקו מידות ושמות."],
  [/^(\d+) additional furniture/, "more", "{1} furniture symbols were matched by shape. Check what they are.", "{1} סמלי ריהוט זוהו לפי צורה. בדקו מה הם."],
  [/^No furniture was/, "more", "No furniture was recognised, and none was added.", "לא זוהו רהיטים, ולא נוספו רהיטים."],
  [/^Inconsistent printed/, "more", "Printed sizes that disagree with the others were not used for the scale.", "מידות מודפסות שלא מתאימות לאחרות לא שימשו לקנה המידה."],
  [/^Some printed lengths have no unit/, "more", "Sizes without a unit were read as centimetres.", "מידות בלי יחידה נקראו כסנטימטרים."],
  [/^(\d+) opening classifications/, "more", "{1} doors were recognised by their drawn swing.", "{1} דלתות זוהו לפי קשת הפתיחה המצוירת."],
  [/^(\d+) invalid openings/, "check", "{1} doors or windows did not fit their wall and were left out.", "{1} דלתות או חלונות לא התאימו לקיר ולא נכנסו."],
  [/^Adjusted a ([\d.]+) cm door/, "check", "A door of {1} cm was moved slightly to fit its wall.", "דלת של {1} ס״מ הוזזה מעט כדי להתאים לקיר."],
  [/^Adjusted a ([\d.]+) cm window/, "check", "A window of {1} cm was moved slightly to fit its wall.", "חלון של {1} ס״מ הוזז מעט כדי להתאים לקיר."],
  [/^Printed dimensions disagree/, "check", "The printed sizes that were read disagree with each other, so the scale is a guess. Calibrate by a size you know.", "המידות המודפסות שנקראו סותרות זו את זו, ולכן קנה המידה הוא ניחוש. כיילו לפי מידה ידועה."],
  [/^Printed dimensions were not used/, "more", "As you chose, the printed sizes did not set the scale.", "לפי בחירתכם, המידות המודפסות לא קבעו את קנה המידה."],
  [/^Verify geometry and printed/, "more", "Heights, window sills and wall thicknesses are estimates.", "גבהים, אדני חלונות ועובי הקירות הם הערכה."],
  [/^Wall materials follow/, "check", "Wall materials were guessed from the colours of the sheet: blue as concrete, red as block. Which walls carry load is not confirmed.", "חומרי הקירות נוחשו לפי צבעי הגיליון: כחול כבטון, אדום כבלוקים. אילו קירות נושאים לא אומת."],
  [/^The photo was straightened/, "more", "The photo was straightened first.", "התמונה יושרה תחילה."],
];
const SPAN = /^Printed ([\d.]+) cm differs from reconstructed ([\d.]+) cm/;
const pick = (en, he) => (getLang() === "he" ? he : en);
const own = v => `\u2068${v}\u2069`;

/* → { check: [line], more: [line], sizes: [{ printed, drawn }] }, each once. */
export function blueprintNotes(warnings) {
  const out = { check: [], more: [], sizes: [] };
  const add = (kind, line) => { if (!out[kind].includes(line)) out[kind].push(line); };
  for (const warning of warnings || []) {
    const span = SPAN.exec(warning);
    if (span) { out.sizes.push({ printed: Number(span[1]), drawn: Number(span[2]) }); continue; }
    const rule = RULES.find(r => r[0].test(warning));
    if (!rule) { add("more", warning); continue; }
    const m = rule[0].exec(warning);
    add(rule[1], pick(rule[2], rule[3]).replace("{1}", m[1] == null ? "" : own(m[1])));
  }
  return out;
}

/* `mark` is the number the size carries on the draft, if it is drawn there. */
export function sizeNote({ printed, drawn }, mark = 0) {
  const at = mark ? pick(`Mark ${mark}: `, `סימון ${mark}: `) : "";
  return at + pick(`Printed ${own(printed + " cm")}, drawn ${own(drawn + " cm")}`, `מודפס ${own(printed + " ס״מ")}, משורטט ${own(drawn + " ס״מ")}`);
}

const ROOMS = { "Living room": "סלון", Bedroom: "חדר שינה", Bathroom: "חדר רחצה", Balcony: "מרפסת", Kitchen: "מטבח", "Dining room": "פינת אוכל", Entrance: "כניסה" };
/* A name the app gave because the sheet had none; printed names stay as they are. */
export const draftRoomName = name => name === "to name" ? pick("Room to name", "חדר ללא שם") : pick(name, ROOMS[name] || name);
