/* Strings for the CAD history tree's issue marks (js/core/tree_issue_marks.js,
   js/modeler_tree.js), English and Hebrew side by side. Kept out of
   js/modeler_strings.js, which is frozen at its size. */
import { getLang } from "./i18n.js";

const S = {
  treeIssueError: ["Error", "שגיאה"],
  treeIssueWarning: ["Warning", "אזהרה"],
  treeIssuesInside: ["Issues inside", "בעיות בפנים"],
  treeBuiltIn: ["Built in", "נבנה תוך"],
  treeCopyIssue: ["Copy error message", "העתק הודעת שגיאה"],
  treeIssueCopied: ["Error message copied", "הודעת השגיאה הועתקה"],
};

export function treeIssueText(key) {
  const pair = S[key];
  return pair ? (getLang() === "he" ? pair[1] : pair[0]) : key;
}

// The editor's t() with these keys added, for code that takes one translator.
export function withTreeIssueText(t) {
  return key => (S[key] ? treeIssueText(key) : t(key));
}
