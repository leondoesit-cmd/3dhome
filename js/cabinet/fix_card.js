/* The fix a cabinet warning carries, as a button that first shows what it
   would change. The change itself is js/cabinet/fixes.js. */
import { getLang } from "../i18n.js";
import { mm1 } from "./shop_checks.js";

const hebrewFix = () => getLang() === "he";
const pick = (en, iw) => (hebrewFix() ? iw : en);

export function fixLabel(fix) {
  if (fix.kind === "thicker") return pick(`Use ${mm1(fix.after.t * 10).replace(".0", "")} mm shelves…`, `מדפים ${mm1(fix.after.t * 10).replace(".0", "")} מ״מ…`);
  if (fix.kind === "doorPair") return pick("Split into two doors…", "חלוקה לשתי דלתות…");
  return pick("Remove the plinth…", "הסרת הסוקל…");
}

/* The preview, one plain line each. */
export function fixLines(plan) {
  const { fix, price, weight } = plan, lines = [];
  const mm = t => mm1(t * 10).replace(".0", "");
  if (fix.kind === "thicker") {
    lines.push(pick(`All shelves in this cabinet: ${mm(fix.before.t)} → ${mm(fix.after.t)} mm`, `כל המדפים בארון: מ־${mm(fix.before.t)} ל־${mm(fix.after.t)} מ״מ`));
    lines.push(pick(`Sag: ${mm1(fix.before.final)} → ${mm1(fix.after.final)} mm (limit ${mm1(fix.after.limit)})`, `שקיעה: מ־${mm1(fix.before.final)} ל־${mm1(fix.after.final)} מ״מ (מותר ${mm1(fix.after.limit)})`));
  } else if (fix.kind === "doorPair") lines.push(pick("One wide door becomes a pair", "דלת רחבה אחת הופכת לזוג"));
  else lines.push(pick("The hanging cabinet loses its plinth", "הסוקל של הארון התלוי יוסר"));
  const step = (from, to, unit) => (Math.abs(to - from) < 0.05 ? "" : `${to > from ? "+" : "−"}${unit(Math.abs(to - from))}`);
  const cost = step(price.from, price.to, v => "₪" + Math.round(v).toLocaleString("en-US"));
  const mass = step(weight.from, weight.to, v => mm1(v) + pick(" kg", " ק״ג"));
  if (cost) lines.push(pick("Price: ", "מחיר: ") + `\u2066${cost}\u2069`);
  if (mass) lines.push(pick("Weight: ", "משקל: ") + `\u2066${mass}\u2069`);
  for (const w of plan.newWarnings) lines.push(pick("New: ", "חדש: ") + w.msg);
  return lines;
}

/* `plan(fix)` previews, `apply(plan)` commits; both answer {ok, reason}. */
export function fixCard(fix, { plan, apply, done, open = false }) {
  const make = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    if (tag === "button") node.type = "button";
    return node;
  };
  const card = make("div", "cb-fix");
  const say = reason => card.replaceChildren(make("div", "cb-fix-lines", reason), start);
  const start = make("button", "cb-fix-open", fixLabel(fix));
  function preview(focus) {
    const ready = plan(fix);
    if (!ready.ok) { say(ready.reason); return; }
    const list = make("ul", "cb-fix-lines"), row = make("div", "cb-fix-actions");
    list.append(...fixLines(ready).map(line => make("li", "", line)));
    const yes = make("button", "btn-accent", pick("Apply", "החל")), no = make("button", "", pick("Not now", "לא עכשיו"));
    yes.addEventListener("click", () => {
      const result = apply(ready);
      if (!result.ok) say(result.reason);
      else done?.(true);
    });
    no.addEventListener("click", () => { card.replaceChildren(start); start.focus(); done?.(false); });
    row.append(yes, no);
    card.replaceChildren(list, row);
    if (focus) yes.focus();
  }
  start.addEventListener("click", () => preview(true));
  card.append(start);
  if (open) preview(false);
  return card;
}
