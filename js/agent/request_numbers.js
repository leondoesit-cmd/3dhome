// Reads the numbers of a spoken-style request ("two and a half metres", "מטר שמונים", "3 על 4").
// The in-browser assistant model only picks options; every figure in a proposal comes from here.
const WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15,
  couple: 2, twice: 2, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
  אחד: 1, אחת: 1, שני: 2, שתי: 2, שניים: 2, שתיים: 2, פעמיים: 2, שלוש: 3, שלושה: 3, ארבע: 4, ארבעה: 4, חמש: 5, חמישה: 5, שש: 6, שישה: 6,
  שבע: 7, שבעה: 7, שמונה: 8, תשע: 9, תשעה: 9, עשר: 10, עשרה: 10, עשרים: 20, שלושים: 30, ארבעים: 40, חמישים: 50, שישים: 60, שבעים: 70,
  שמונים: 80, תשעים: 90, מאה: 100, מאתיים: 200,
};
const UNITS = [
  [/^(cms?|centimet(er|re)s?|ס"?מ|סנטימטר(ים)?|סנטי?(ם|ים)?)$/, 1],
  [/^(met(er|re)s?|מטר(ים)?)$/, 100], [/^(mm|millimet(er|re)s?|מ"?מ|מילימטר(ים)?|מילי)$/, 0.1],
  [/^(feet|foot|ft)$/, 30.48], [/^(inch|inches)$/, 2.54],
];
const SHORT_METRE = /^(m|מ|מ')$/;
const TURN = /^(turns?|rotation|סיבוב)$/, DEGREE = /^(°|degrees?|deg|מעלות|מעלה)$/;
const BY = /^(x|×|by|על)$/, FILL = /^(wide|long|deep|width|depth|length|רוחב|אורך|עומק)$/;

function words(text) {
  return String(text).toLowerCase().replace(/[״“”]/g, '"').replace(/[׳’]/g, "'").replace(/[-־–]/g, " ")
    .replace(/(\d),(\d)/g, "$1.$2").replace(/(\d)([^\d.\s])/g, "$1 $2").replace(/([^\d.\s])(\d)/g, "$1 $2")
    .replace(/[?!,;:()]|\.(?!\d)/g, " ").split(/\s+/).filter(Boolean)
    // a lone Hebrew prefix in front of a figure ("ב-30", "ו־60") says nothing about the value
    .filter((w, i, all) => !(/^[בלוכהשמ]$/.test(w) && /^\d/.test(all[i + 1] || "") && !/^\d/.test(all[i - 1] || "")));
}
const bare = w => (w && !(w in WORDS) && /^[ובלכ]./.test(w) ? w.slice(1) : w);
const joined = w => w && w[0] === "ו" ? w.slice(1) : null;
function unit(w, afterDigits) {
  for (const [re, factor] of UNITS) if (w && re.test(w)) return factor;
  return afterDigits && w && SHORT_METRE.test(w) ? 100 : 0;
}
/** A part of one: half, quarter, three quarters. */
function fraction(t, i) {
  const w = bare(t[i]);
  if (/^(?:1\/[23]|[13]\/4)$/.test(w)) return { v: Number(w[0]) / Number(w[2]), end: i + 1 };
  if (w === "half" || w === "חצי") return { v: 0.5, end: i + 1 };
  if (w === "quarter" || w === "רבע") return { v: 0.25, end: i + 1 };
  if ((w === "three" && /^quarters?$/.test(t[i + 1] || "")) || (w === "שלושת" && t[i + 1] === "רבעי")) return { v: 0.75, end: i + 2 };
  return null;
}
/** "and a half" / "וחצי" after a number or a unit. */
function andPart(t, i) {
  if (t[i] === "and") return fraction(t, t[i + 1] === "a" ? i + 2 : i + 1);
  return joined(t[i]) ? fraction(t, i) : null;
}
function number(t, i) {
  const digits = /^\d+(\.\d+)?$/.test(t[i] || "");
  if (digits) return { v: Number(t[i]), end: i + 1, digits: true };
  let w = bare(t[i]);
  if (!(w in WORDS)) return null;
  let v = WORDS[w], end = i + 1;
  if (v < 10 && t[end] === "hundred") { v *= 100; end++; }
  for (;;) { // forty five, שבעים וחמש, מאה ועשרים
    const skip = t[end] === "and" && v >= 100 ? 1 : 0, next = t[end + skip];
    const add = WORDS[joined(next) in WORDS ? joined(next) : v >= 20 && /^[a-z]/.test(next || "") ? next : ""];
    if (!add || add >= v || (v % 100 && add >= 10) || v < 20) break;
    v += add; end += skip + 1;
  }
  return { v, end };
}
/** One amount: { v, k } where k is the length unit in cm (0 when none was said). */
export function amount(t, i) {
  const part = fraction(t, i);
  if (part) {
    let e = part.end; if (t[e] === "of") e++; if (t[e] === "a") e++;
    return { v: part.v, k: unit(t[e]), end: unit(t[e]) ? e + 1 : part.end, at: e, part: true };
  }
  let n = number(t, i), said = true;
  if (!n) { if (unit(bare(t[i])) !== 100) return null; n = { v: 1, end: i }; said = false; }
  const more = said && andPart(t, n.end);
  if (more && (unit(t[more.end]) || !n.digits)) n = { v: n.v + more.v, end: more.end };
  if (t[n.end] === "square" && unit(t[n.end + 1])) return { v: n.v, k: 0, end: n.end + 2, at: n.end, area: true };
  const k = unit(said ? t[n.end] : bare(t[n.end]), n.digits);
  if (!k) return { v: n.v, k: 0, end: n.end, at: n.end };
  let v = n.v, end = n.end + 1;
  if (/^(רבוע|רבועים)$/.test(t[end] || "")) return { v, k: 0, end: end + 1, at: end, area: true };
  if (k === 100) { // a metre and a quarter, מטר שמונים, שני מטר ועשרים
    const tail = andPart(t, end), cm = tail || t[end] === "and" ? null : number(t, end);
    if (tail) { v += tail.v; end = tail.end; }
    else if (cm && !cm.digits && cm.v >= 5 && cm.v < 100 && !BY.test(t[cm.end] || "x!") && !(unit(t[cm.end]) === 100)) { v += cm.v / 100; end = cm.end + (unit(t[cm.end]) === 1 ? 1 : 0); }
    else if (cm && !cm.digits && cm.v >= 10 && cm.v < 100 && BY.test(t[cm.end] || "")) { v += cm.v / 100; end = cm.end; }
  }
  return { v, k, end, at: n.end };
}
// Keep the preposition that introduced a resize measurement, including
// attached Hebrew forms such as ברבע and למטר.
export function resizeAmount(t, i) {
  const a = amount(t, i);
  if (!a || a.area || !a.k && a.part || !Number.isFinite(a.v)) return;
  const word = t[i];
  const lead = /^(?:a|about)$/.test(t[i - 1]) ? t[i - 2] : t[i - 1];
  const prefix = bare(word) !== word ? word[0] : lead;
  return { ...a, absolute: /^(?:to|ל)$/.test(prefix), relative: /^(?:by|ב)$/.test(prefix) };
}

const round = v => Math.round(v * 100) / 100;

/** → { cm, deg, n, size: [width, depth] }, each only when the request says it. */
export function requestNumbers(text, { bareCentimetres = false } = {}) {
  const t = words(text), found = [], out = {};
  for (let i = 0; i < t.length;) {
    const a = amount(t, i);
    if (!a) { i++; continue; }
    a.start = i; found.push(a); i = Math.max(a.end, i + 1);
  }
  for (let i = 0; i + 1 < found.length && !out.size; i++) {
    const a = found[i], b = found[i + 1], gap = t.slice(a.end, b.start).filter(w => !/^(a|and|ו|of|של)$/.test(w));
    const around = [t[a.start - 1], t[a.end], t[b.start - 1], t[b.end]].map(w => FILL.test(w || "") || FILL.test(bare(w) || ""));
    const pair = gap.length && gap.every(w => BY.test(w) || FILL.test(w) || FILL.test(bare(w))) && (gap.some(w => BY.test(w)) || around.filter(Boolean).length > 1);
    if (!pair || a.area || b.area) continue;
    const guess = Math.max(a.v, b.v) > 30 ? 1 : 100;
    out.size = [round(a.v * (a.k || b.k || guess)), round(b.v * (b.k || a.k || guess))];
    a.used = b.used = true;
  }
  for (const a of found) {
    const next = t[a.at];
    if (a.used || a.area) continue;
    if (out.deg == null && (DEGREE.test(next || "") || (a.part && TURN.test(next || "")))) { out.deg = a.part ? a.v * 360 : a.v; a.used = true; }
    else if (a.k && /^square$|^מרובע$/.test(t[a.end] || "")) { out.size = [round(a.v * a.k), round(a.v * a.k)]; a.used = true; }
    else if (a.k && out.cm == null) { out.cm = round(a.v * a.k); a.used = true; }
  }
  const count = found.find(a => !a.used && !a.area && !a.k && !a.part && (bareCentimetres || Number.isInteger(a.v)));
  if (count) out.n = count.v;
  return out;
}
