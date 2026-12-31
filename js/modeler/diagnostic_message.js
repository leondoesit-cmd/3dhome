/* The sentence a rebuild problem shows in the tree and the Messages panel, in
   the UI language. The common sketch and reference problems have their own
   wording; anything else shows what the check said. */
import { getLang } from "../i18n.js";

export function diagnosticText(issue, name = "", he = getLang() === "he") {
  const said = issue.message || issue.code || (he ? "בעיה בבנייה מחדש" : "Rebuild issue"), dof = Number(issue.dof);
  const sketch = name || (he ? "הסקיצה" : "Sketch"), line = (en, hebrew) => (he ? `⁨${sketch}⁩: ${hebrew}` : `${sketch} ${en}`);
  if (issue.code === "under-constrained-sketch" && Number.isFinite(dof)) return line(`has ${dof} ${dof === 1 ? "degree" : "degrees"} of freedom`, dof === 1 ? "נותרה דרגת חופש אחת" : `נותרו ${dof} דרגות חופש`);
  if (he && issue.code === "over-constrained-sketch") return line("", issue.severity === "error" ? "האילוצים סותרים זה את זה" : "יש אילוצים מיותרים");
  if (he && issue.code === "missing-sketch-reference") return line("", "מחוברת לבסיס שאינו קיים");
  if (issue.code === "missing-topology-reference" || issue.code === "ambiguous-topology-reference") {
    // the raw reference id helps the resolver, not a person reading the tree
    const owner = String(said).split(/\s+has an?\s+/i)[0] || (he ? "הפעולה" : "Feature"), lost = issue.code === "missing-topology-reference";
    return he ? `⁨${owner}⁩: ${lost ? "פאה או קצה שנבחרו כבר לא קיימים" : "יותר מפאה או קצה אחד מתאימים"}` : owner + (lost ? " lost a selected face or edge" : " has more than one matching face or edge");
  }
  return said;
}
