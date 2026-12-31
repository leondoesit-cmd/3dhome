// Which rooms of the plan a request names ("in the bedroom", "במטבח", "Bedroom 2"),
// and the few phrases that need no model at all (undo, thanks). Pure.
export const KINDS = [
  // words, room types that answer to them (js/room_presets.js ids)
  [/master bedroom|parents['’]? (?:bed)?room|חדר ה?הורים|יחידת ה?הורים/g, ["masterBedroom"]],
  [/(?:kids?|child(?:ren)?|nursery)(?:['’]?s?)? ?(?:bed)?room|nursery|חדר ה?ילדים|חדר ה?ילד(?![א-ת])/g, ["kidsRoom"]],
  [/bed ?rooms?|חדרי? ה?שינה/g, ["bedroom", "masterBedroom", "kidsRoom"]],
  [/living ?room|lounge|sitting room|סלון|חדר ה?מגורים/g, ["living", "livingKitchen"]],
  [/kitchen|מטבח/g, ["kitchen", "livingKitchen"]],
  [/bath ?room|wash ?room|rest ?room|חדר ה?אמבטיה|חדר ה?רחצה|(?<![א-ת])[הבל]אמבטיה|שירותים/g, ["bathroom", "wc", "toilet", "ensuite"]],
  [/corridor|hall ?way|מסדרון|פרוזדור/g, ["corridor", "hall"]],
  [/dining room|פינת ה?אוכל|חדר ה?אוכל/g, ["dining"]],
  [/home office|study(?: room)?|חדר ה?עבודה|משרד(?!י)/g, ["office", "study"]],
  [/balcony|terrace|מרפסת/g, ["balcony", "terrace"]],
];
// Keep these aliases opt-in for callers that only want literal room names.
const safeRoomKind = [
  /\b(?:safe room|protected (?:room|space)|mamad)\b|(?<![א-ת])ה?(?:ממ["״'׳‘’“”]?ד|מרחב ה?מוגן)(?![א-ת])/g,
  ["safeRoom"],
];
export const matchingKinds = [...KINDS, safeRoomKind];
// furniture and jobs that carry a room's name without saying where
const NOT_A_ROOM = /kitchen (?:cabinets?|island|table|sink|units?|run)|(?:ארונות|ארון|שולחן|כיור|אי) ה?מטבח|(?:bedroom|bathroom|living room) (?:set|furniture)/g;
const plain = text => String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
export function kindKeys(rooms, pattern, types, matchKinds) {
  // Untyped "Bedroom 1" also answers to חדר שינה.
  const fits = types.map((type, i) => rooms.filter(r => r.type === type || matchKinds && !i && !r.type && plain(r.name).search(pattern) >= 0));
  const first = matchKinds && types[0] === "bedroom" ? fits.flat() : fits.find(list => list.length);
  return (first || []).map(r => r.key);
}
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** rooms: [{ key, name, type }] → [[keys that answer to the 1st named room], [2nd], …] in the order said.
 *  An empty list inside means: that room was named and the plan has none. */
export function namedRooms(text, rooms, { matchKinds = false } = {}) {
  let rest = plain(text).replace(NOT_A_ROOM, hit => "\u0000".repeat(hit.length));
  const found = [];
  const take = (pattern, keys) => {
    rest = rest.replace(pattern, (hit, ...more) => { found.push({ at: more.at(-2), keys: [...new Set(keys)] }); return "\u0000".repeat(hit.length); });
  };
  for (const name of [...new Set(rooms.map(r => plain(r.name)).filter(n => n.length > 1))].sort((a, b) => b.length - a.length)) {
    const loose = escaped(name).replace(/ (?=[א-ת])/g, " ה?");
    take(new RegExp((/^[a-z0-9]/.test(name) ? "\\b" : "(?<![א-ת])ו?ש?[הבלמ]?") + loose + (/\d$/.test(name) ? "(?!\\d)" : /[a-z]$/.test(name) ? "\\b(?! \\d)" : "(?![א-ת])"), "g"),
      rooms.filter(r => plain(r.name) === name).map(r => r.key));
  }
  const known = matchKinds || rooms.some(r => r.type || r.name);
  for (const [pattern, types] of matchKinds ? matchingKinds : KINDS) {
    if (known) take(pattern, kindKeys(rooms, pattern, types, matchKinds));
  }
  return found.sort((a, b) => a.at - b.at).map(f => f.keys);
}
export const saysBetween = text => /\bbetween\b|(?<![א-ת])בין(?![א-ת])/i.test(text);
export const saysWall = text => /\bwalls?\b|\bagainst\b|\bside\b|\bflush\b|קיר|צמוד|הצמד|תצמיד|בצד/i.test(text);

export const saysTurn = text => /\b(?:fac(?:e|es|ing)|turn|rotate|point|look|toward|flip)|פונ|פנה|פני|לכיוון|סובב|מול|הפוך/i.test(text);
/** The piece a request names or points at when the model gave none.
 *  pieces: [{ id, name: "Rug / שטיח" }] → id, "?" when two fit, or null. selected: the selected piece's id. */
export function pieceSaid(text, pieces, selected = null) {
  let rest = plain(text);
  const words = [];
  for (const name of new Set(pieces.map(p => p.name))) for (const word of plain(name).split(" / ")) if (word.length > 1) words.push([word, name]);
  const hits = new Set();
  for (const [word, name] of words.sort((a, b) => b[0].length - a[0].length)) { // "office chair" before "chair"
    const hebrew = /[א-ת]/.test(word), pattern = escaped(word).replace(/ /g, hebrew ? " ה?" : " ");
    rest = rest.replace(new RegExp(hebrew ? "(?<![א-ת])(?:ו?[הבל]?)" + pattern + "(?![א-ת])" : "\\b" + pattern + "\\b", "g"), hit => { hits.add(name); return "\u0000".repeat(hit.length); });
  }
  if (hits.size) {
    const fit = pieces.filter(p => hits.has(p.name));
    return fit.length === 1 ? fit[0].id : fit.find(p => p.id === selected)?.id ?? "?";
  }
  return selected != null && /\b(?:it|this|that)\b|(?<![א-ת])(?:אותו|אותה|זה|הזה|הזאת|הזו)(?![א-ת])/i.test(text) ? selected : null;
}
/** What a selection command ("delete", "rotate", "flip") would act on.
 *  need: the command's selection need, or undefined · item: the piece the model picked (id, "?" or null)
 *  kind: what is selected now ("item", "wall", …) or null. → { piece } | { say } | {} (the current selection). */
export function selectionFor(need, item, kind, text) {
  if (!need) return {};
  if (/wall/.test(need)) return kind === "wall" ? {} : { say: "local_select_first" };
  if (/several/.test(need)) return kind ? {} : { say: "local_select_first" };
  if (item === "?") return { say: "local_which_piece" };
  if (item != null) return { piece: item };
  // "knock down the wall" with a sofa selected must never offer the sofa
  const other = /\b(?:wall|door|window|room|opening)s?\b|קיר|דלת|חלון|חדר|פתח/i.test(text);
  return kind && !(kind === "item" && other) ? {} : { say: "local_select_first" };
}
const ASK = "(?:please |can you |אפשר )?", END = "(?: please| בבקשה)?[.! ]*$";
const UNDO = new RegExp("^" + ASK + "(?:undo(?: (?:that|this|it|last.*))?|(?:ל?בטל|תבטלי?|ביטול)(?: (?:את זה|(?:את )?ה?פעולה.*|את האחרון))?|(?:תחזור|חזור|תחזרי) אחורה)" + END, "i");
const REDO = new RegExp("^" + ASK + "(?:redo(?: (?:that|this|it))?|(?:בצע|תבצע|עשה) שוב)" + END, "i");
const POLITE = /^(?:thanks?(?: you)?.*|thx|hi|hello|hey|תודה.*|היי|הי|שלום|מה קורה|מה נשמע)[.!? ]*$/i;
/** "undo" | "redo" | "hello" | null */
export function shortcutOf(text) {
  const s = plain(text);
  return UNDO.test(s) ? "undo" : REDO.test(s) ? "redo" : s.length < 30 && POLITE.test(s) ? "hello" : null;
}
