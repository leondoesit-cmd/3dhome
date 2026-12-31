/* Strings for the CAD history tree's issue marks (js/core/tree_issue_marks.js,
   js/modeler_tree.js), its reference arrows, the "part in context" form and the
   model status line, English and Hebrew side by side. Kept out of
   js/modeler_strings.js, which is frozen at its size. */
import { getLang } from "./i18n.js";

const S = {
  treeIssueError: ["Error", "שגיאה"],
  treeIssueWarning: ["Warning", "אזהרה"],
  treeIssuesInside: ["Issues inside", "בעיות בפנים"],
  treeBuiltIn: ["Built in", "נבנה תוך"],
  treeExpand: ["Expand", "פתיחה"],
  treeCollapse: ["Collapse", "סגירה"],
  treeRename: ["Rename", "שינוי שם"],
  treeShared: ["shared", "משותף"],
  treeCopyIssue: ["Copy error message", "העתק הודעת שגיאה"],
  depPanel: ["Reference arrows", "חיצי תלות"],
  depParents: ["Parent references", "מקורות"],
  depChildren: ["Child references", "תלויים"],
  depParent: ["Parent", "מקור"],
  depChild: ["Child", "תלוי"],
  depInside: ["inside", "בתוך"],
  depOutside: ["outside visible tree", "מחוץ לעץ הגלוי"],
  depNone: ["No enabled authored references", "אין קשרי תלות להצגה"],
  ctxPart: ["New part in context", "חלק חדש בהקשר ההרכבה"],
  ctxPartHint: ["The new part's Right plane attaches to this face. Sketch and add features, then Finish component. Parent geometry is shown transparent.",
    "המישור הימני של החלק החדש נצמד לפאה הזו. שרטטו והוסיפו פעולות, ואז סיימו את עריכת הרכיב. שאר ההרכבה מוצגת שקופה."],
  ctxPartName: ["Component name", "שם הרכיב"],
  ctxPartDefault: ["New in-context part", "חלק חדש"],
  ctxPartFace: ["Parent planar face", "פאה מישורית בהרכבה"],
  ctxPartNoFace: ["Select a component with a planar face", "בחרו רכיב עם פאה מישורית"],
  "mode:fully-parametric": ["fully parametric", "פרמטרי מלא"],
  "mode:hybrid": ["hybrid", "משולב"],
  "mode:direct-only": ["direct only", "עריכה ישירה בלבד"],
  stBodyOne: ["body", "גוף"],
  stBodies: ["bodies", "גופים"],
  stSolids: ["Native solids", "מוצקים מדויקים"],
  stDisconnected: ["Disconnected solids", "מוצקים מנותקים"],
  stInContext: ["In context", "בהקשר ההרכבה"],
  stBodiesUnmeasured: ["{n} body projections · solid count not yet measured", "{n} גופים · המוצקים עוד לא נספרו"],
  stBodyUnmeasured: ["1 body projection · solid count not yet measured", "גוף אחד · המוצקים עוד לא נספרו"],
  "kind:face": ["faces", "פאות"], "kind:edge": ["edges", "קצוות"], "kind:vertex": ["vertices", "קודקודים"], "kind:ref": ["references", "ייחוסים"],
  "kind:face:1": ["face", "פאה"], "kind:edge:1": ["edge", "קצה"], "kind:vertex:1": ["vertex", "קודקוד"], "kind:ref:1": ["reference", "ייחוס"],
  treeIssueCopied: ["Error message copied", "הודעת השגיאה הועתקה"],
  stCancel: ["Cancel", "ביטול"],
  stCancelTitle: ["Cancel this tab's pending exact computations", "ביטול החישובים המדויקים הממתינים בלשונית זו"],
  stCancelLabel: ["Cancel exact computation", "ביטול החישוב המדויק"],
  stCancelled: ["Exact computation cancelled", "החישוב המדויק בוטל"],
  stLoading: ["Loading CAD runtime", "טוען את מנוע ה־CAD"],
  stRestoring: ["Restoring exact geometry", "משחזר גאומטריה מדויקת"],
  stComputing: ["Computing exact geometry", "מחשב גאומטריה מדויקת"],
  stQueued: ["Queued exact geometry", "גאומטריה מדויקת בתור"],
  stSecondsUnit: ["s", " שנ׳"],
  stQueuedMore: ["queued", "בתור"],
};

export function treeIssueText(key) {
  const pair = S[key];
  return pair ? (getLang() === "he" ? pair[1] : pair[0]) : key;
}

/* "2 faces · 1 edge" for the picked topology; a kind with no word keeps its own. */
export function pickedKindsText(kinds) {
  return Object.keys(kinds).map(kind => {
    const key = "kind:" + kind + (kinds[kind] === 1 ? ":1" : "");
    return kinds[kind] + " " + (S[key] ? treeIssueText(key) : kind);
  }).join(" · ");
}

// The editor's t() with these keys added, for code that takes one translator.
export function withTreeIssueText(t) {
  return key => (S[key] ? treeIssueText(key) : t(key));
}
