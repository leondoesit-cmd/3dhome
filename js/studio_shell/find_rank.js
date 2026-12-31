/* What the single search answers: pure, tested without a page.
   A row is { label, names: [its other language], aliases: [the
   catalog's other names], words: "everyday words", ... }. */

const plain = text => String(text || "").toLowerCase().replace(/[\u0591-\u05C7]/g, "").replace(/["'״׳’?!.,]/g, "").replace(/[\s_/·-]+/g, " ").trim();

export function prepareQuery(text) {
  const original = String(text || "").trim();
  const preview = original.length > 96 ? original.slice(0, 95) + "…" : original;
  const query = plain(original.slice(0, 128));
  const name = query.replace(/^(add|new|insert|הוסף|להוסיף) /, "");
  return { original, preview, query, name };
}

function oneOff(a, b) { // one wrong, missing, extra or swapped letter
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

const singular = w => w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
const same = (a, b) => singular(a) === singular(b);

/* 0 the name itself, 1 its first word or an alias, 2 whole words of the name,
   3 whole everyday words, 4 and 5 the same while a word is still being typed,
   6 part of an alias, 7 inside the name, 8 a likely typo; -1 no match. A row's
   own `rank` is for one its source has already matched. */
const GUESS = 8;
function rankOf(q, row) {
  const names = [row.label, ...(row.names || [])].map(plain).filter(Boolean), aliases = (row.aliases || []).map(plain), typed = q.split(" ");
  const whole = text => { const own = text.split(" "); return typed.every(w => own.some(o => same(o, w))); };
  const starts = text => { const own = text.split(" "); return typed.every(w => own.some(o => o.startsWith(w))); };
  const words = row.words && plain(names.join(" ") + " " + row.words);
  if (names.some(n => same(n, q))) return 0;
  if (row.phrases?.some(phrase => plain(phrase) === q)) return 0;
  if (names.some(n => n.startsWith(q + " ")) || aliases.includes(q)) return 1;
  if (names.some(whole)) return 2;
  if (row.context && whole(plain(names.join(" ") + " " + row.context))) return 2;
  if (words && whole(words)) return 3;
  if (names.some(starts)) return 4;
  if (words && starts(words)) return 5;
  if (aliases.some(starts)) return 6;
  if (q.length > 1 && names.some(n => n.includes(q))) return 7;
  // people get the first letter right, and four letters are too few to guess from
  const near = (w, o) => o.startsWith(w) || (w.length > 4 && w[0] === o[0] && oneOff(w, o));
  if (q.length > 4 && names.some(n => typed.every(w => n.split(" ").some(o => near(w, o))))) return GUESS;
  return -1;
}
export function matchRank(query, row) {
  return score(prepareQuery(query), row);
}

function score({ query, name }, row) {
  if (!query) return -1;
  let rank = rankOf(query, row);
  if (name !== query && (rank < 0 || rank > 1)) {
    const named = rankOf(name, row);
    if (named >= 0 && named <= 3) rank = named;
  }
  return row.rank != null && (rank < 0 || rank > row.rank) ? row.rank : rank;
}

function best(query, rows, limit) {
  const hits = rows.map((row, at) => ({ row, at, rank: score(query, row) })).filter(m => m.rank >= 0)
    .sort((a, b) => a.rank - b.rank || (a.row.priority || 0) - (b.row.priority || 0) || a.at - b.at);
  return hits.filter(m => m.rank < GUESS || hits[0].rank === GUESS).slice(0, limit);
}

/* `sources`: [{ id, rows, limit }], in the order shown for equal matches. `ask`: the AI row, if there
   is an assistant. The first row is what Enter runs. A sentence that is no
   tool's or part's name puts the assistant first; it is always a row of its
   own, so nothing is sent to it unseen. */
export function findResults(text, sources, ask) {
  return rankResults(prepareQuery(text), sources, ask);
}

/* What a question is about: "how much does the flat cost" is about "cost". */
const FILLER = new Set(("how much many do does did can could should would is are was the a an i we my our to of for in on at it this that where what which when why "
  + "change set find see get make want need please show me flat apartment house home "
  + "כמה איך איפה היכן מה איזה איזו מתי למה אפשר ניתן צריך רוצה אני אנחנו את של על זה הזה הזאת יש לי לשנות לקבוע למצוא לראות לעשות להראות תראה בבקשה "
  + "דירה הדירה בדירה בית הבית בבית").split(" "));
function topicOf(prepared) {
  const words = prepared.query.split(" "), left = words.filter(w => !FILLER.has(w));
  return words.length > 2 && left.length && left.length < words.length ? { query: left.join(" "), name: left.join(" ") } : null;
}

/* Rooms (`subject` rows) named inside a sentence: "make the kitchen wider", "ספה לסלון". */
function mentioned(prepared, sources) {
  const words = prepared.query.split(" "), bare = words.map(w => w.replace(/^ו?[הבלמ]/, ""));
  return sources.map(({ id, rows, limit = 5 }) => ({ id, rank: 5, rows: rows.filter(row => {
    const name = row.subject ? plain(row.label).split(" ") : [];
    return name.length && words.some((_, at) => name.every((part, i) => words[at + i] === part || bare[at + i] === part || bare[at + i] === part.replace(/^ה/, "")));
  }).slice(0, limit) })).filter(g => g.rows.length);
}

export function rankResults(prepared, sources, ask) {
  const groups = matching(prepared, sources);
  const topic = ask && !groups.length ? topicOf(prepared) : null, about = topic ? matching(topic, sources).filter(g => g.rank <= 5 && !g.fallback) : [];
  if (ask && !groups.length) for (const group of mentioned(prepared, sources)) if (!about.some(g => g.id === group.id)) about.push(group);
  // a question is still the assistant's; the tools and rooms it is about come below
  if (about.length) return [{ id: "ask", rows: [ask] }, ...about.sort((a, b) => a.rank - b.rank)];
  return arranged(groups, prepared, ask);
}

function matching(prepared, sources) {
  const groups = [];
  for (const { id, rows, limit = 5, fallback } of sources) {
    const hits = best(prepared, rows, limit);
    if (hits.length) groups.push({ id, rank: hits[0].rank, rows: hits.map(h => h.row), fallback });
  }
  return groups;
}

function arranged(groups, prepared, ask) {
  groups.sort((a, b) => a.rank - b.rank);
  // another editor's tools only when this one has nothing as close
  const near = groups.find(g => !g.fallback)?.rank ?? Infinity;
  for (let i = groups.length; i--;) if (groups[i].fallback && groups[i].rank >= Math.min(near, GUESS)) groups.splice(i, 1);
  // a guess at a typo is only worth showing when nothing really matches
  if (groups[0]?.rank < GUESS) for (let i = groups.length; i--;) if (groups[i].rank === GUESS) groups.splice(i, 1);
  if (ask) {
    const sentence = !ask.manual && groups.length && prepared.query.split(" ").length > 2 && groups[0].rank > 2;
    if (!groups.length) groups.push({ id: "noMatch", rows: [] });
    groups[sentence ? "unshift" : "push"]({ id: "ask", rows: [ask] });
  }
  return groups;
}

export function pickerRows(buttons) {
  return [...buttons].filter(b => !b.disabled).map(b => ({
    icon: b.querySelector("i")?.dataset.iconSource || "ph-square",
    label: b.querySelector("span").textContent.trim(), run: () => b.click(),
  }));
}

export function wireOptions(list, row, run) {
  list.addEventListener("pointerdown", event => event.preventDefault());
  list.addEventListener("click", event => {
    const option = event.target.closest(".st-find-row");
    const choice = row(option);
    if (choice) run(choice);
  });
}

export function initialRow(rows, typed) {
  return typed && rows.length && !rows[0].manual ? 0 : -1;
}

export function filletPriority(bind, sketching) {
  if (bind === "mcmd:sketchfillet") return sketching ? -1 : 1;
  if (bind === "mcmd:filletfeature") return sketching ? 1 : -1;
  return 0;
}

/* The last tools used, newest first, without repeats. */
export function remembered(list, id, keep = 6) { return [id, ...list.filter(x => x !== id)].slice(0, keep); }
