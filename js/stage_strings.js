import { getLang } from "./i18n.js";

const STRINGS = {
  stage_title: ["Project stages", "שלבי הפרויקט"],
  stage_intro: [
    "An optional order of work. Skip, revisit or finish stages in any order; nothing changes on the plan until you press Start.",
    "סדר עבודה מוצע, לא חובה. אפשר לדלג, לחזור או לסיים שלבים בכל סדר; שום דבר בתוכנית לא משתנה עד שלוחצים על התחלה.",
  ],
  stage_site: ["Site and permits", "מגרש והיתרים"],
  stage_structure: ["Structure", "מבנה"],
  stage_services: ["Services", "מערכות"],
  stage_interior: ["Interior", "עיצוב פנים"],
  stage_present: ["Present", "הצגה"],
  stage_site_hint: ["Gather documents and questions before you draw.", "איסוף מסמכים ושאלות לפני השרטוט."],
  stage_structure_hint: [
    "Walls, openings and floors; in a renovation, what comes down and what is new.",
    "קירות, פתחים וקומות; בשיפוץ — מה נהרס ומה נבנה מחדש.",
  ],
  stage_services_hint: ["Electricity, plumbing, air conditioning and smart-home points.", "חשמל, אינסטלציה, מיזוג ונקודות בית חכם."],
  stage_interior_hint: ["Furniture, kitchen, finishes and materials.", "ריהוט, מטבח, גימורים וחומרים."],
  stage_present_hint: ["Clean views and drawings to share.", "תצוגות ושרטוטים נקיים לשיתוף."],
  stage_status_todo: ["To do", "לביצוע"],
  stage_status_done: ["Done", "הושלם"],
  stage_status_skipped: ["Skipped", "דולג"],
  stage_start: ["Start this stage", "התחלת השלב"],
  stage_mark_done: ["Mark done", "סימון כהושלם"],
  stage_reopen: ["Reopen", "פתיחה מחדש"],
  stage_skip: ["Skip", "דילוג"],
  stage_revisit: ["Revisit", "חזרה לשלב"],
  stage_current: ["Working on this", "בעבודה כעת"],
  stage_next: ["Suggested next: {name}", "השלב הבא המוצע: {name}"],
  stage_all_done: ["Every stage is done or skipped.", "כל השלבים הושלמו או דולגו."],
  stage_site_more: ["Site checklist", "רשימת המגרש"],
  site_docs_title: ["Documents to prepare", "מסמכים להכנה"],
  site_doc_survey: ["Survey map of the plot", "מפת מדידה של המגרש"],
  site_doc_ownership: ["Proof of ownership or rights (e.g. a land registry extract)", "הוכחת בעלות או זכויות (למשל נסח טאבו)"],
  site_doc_zoning: ["Zoning and planning information for the plot", "מידע תכנוני ותב״ע למגרש"],
  site_doc_existing_permits: ["Earlier permits and approved drawings", "היתרים קודמים ותוכניות מאושרות"],
  site_doc_photos: ["Photos and measurements of the existing state", "תמונות ומידות של המצב הקיים"],
  site_doc_consultants: ["Contacts: architect, engineer, surveyor", "אנשי קשר: אדריכל, מהנדס, מודד"],
  site_note: ["Notes and questions for the municipality or architect", "הערות ושאלות לרשות המקומית או לאדריכל"],
  site_disclaimer: [
    "A general list, not legal advice. Requirements differ from place to place; ask your local planning office or architect what applies to you.",
    "רשימה כללית, לא ייעוץ משפטי. הדרישות משתנות ממקום למקום; כדאי לברר מול הוועדה המקומית או האדריכל מה נדרש אצלכם.",
  ],
  site_find: ["Find the site on the map", "איתור המגרש במפה"],
  site_rules: ["Check building rules", "בדיקת תקנות בנייה"],
};

export function stageText(key, vars) {
  const pair = Object.hasOwn(STRINGS, key) ? STRINGS[key] : undefined;
  const text = pair?.[getLang() === "he" ? 1 : 0] ?? pair?.[0] ?? key;
  return vars ? text.replace(/\{(\w+)\}/g, (match, name) => vars[name] ?? match) : text;
}
