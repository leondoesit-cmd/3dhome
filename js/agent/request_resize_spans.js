// Each successful match owns [start, end) in the normalized token list.
// Room names and numbers can contain words which also have grammatical roles.
import { matchingKinds, kindKeys } from "./request_rooms.js";
import { amount, resizeAmount } from "./request_numbers.js";

function normalize(input) {
  return String(input || "").toLowerCase().replace(/[’‘׳]/g, "'").replace(/[״“”]/g, '"')
    .replace(/\bbed room/g, "bedroom")
    .replace(/(?<![א-ת])ה?ממ["']?ד(?![א-ת])/g, "ממד")
    // A hyphen joining ב or ל to a number is punctuation. Leave a minus
    // sign as a separate token so it cannot disappear into a positive amount.
    .replace(/(^|\s)([בל])[-־–—]/g, "$1$2 ")
    .replace(/(?<=\p{L})[-־–—](?=\p{L})/gu, " ").replace(/\s+/g, " ").trim();
}

function tokens(text) {
  // Keep parenthesized keys intact (including commas), and split 3x4m and ב30ס"מ.
  const words = text.match(/\([^()]*\)|(?<![\d./])(?:1\/[23]|[13]\/4)(?![\d/])|\d+(?:[.,]\d+)?|\.\d+|'s\b|[\p{L}"]+(?:'(?!s\b)[\p{L}]*)?|[^\s]/gu) || [];
  return words.map(w => {
    return /^\.\d/.test(w) ? "0" + w : /^\d/.test(w) ? w.replace(",", ".") : w;
  });
}

const BLOCK = /\b(?:don'?t|do not|never|not|without|was|were|before|how|what|if|whether|than|are|is(?! too ))\b|(?<![א-ת])(?:ו?ש?(?:אל|לא|בלי|אין|אם|האם|היה|היתה|הייתה|לפני)|יותר מ[^ ]*)(?![א-ת])/;
const OPEN = /^(?:(?:please|(?:can|could) you|i (?:want|need)|(?<preference>i(?:'d| would) like)|בבקשה|אני (?:רוצה|צריך|צריכה)|(?:האם )?(?:אפשר|תוכל|תוכלי|ניתן|אתה יכול|את יכולה)|בוא),? )+/;
const PURPOSE = / (?:to fit |so (?:that )?|for |כדי ש|בשביל |להכניס |להתאים )/;
const COMPLAINT = /^(?:(?:is )?too (?:narrow|small|short|wide|big|large|long|deep)|(?:צרה?|קטנה?|קצרה?|רחבה?|גדולה?|ארוך|ארוכה) מדי)$/;

const kinds = matchingKinds.map(([pattern, types]) => ({
  test: new RegExp("^(?:" + pattern.source + ")$"), pattern, types,
}));
const phraseAt = (words, i, length) => words.slice(i, i + length).join(" ");
const article = /^(?:the|my|our|this|that|current|selected)$/;
const integer = /^[1-9]\d*$/;

// A small integer next to a room is its label, unless it starts a measurement.
// In "Bedroom 2 by 30 cm", 'by' introduces a delta, not the second dimension.
function labelAt(t, i, exact = false) {
  if (!integer.test(t[i]) || amount(t, i).k) return false;
  const next = t[i + 1];
  if (/^(?:wide|long|deep|רוחב|אורך|עומק|x|×|על)$/.test(next)) return false;
  if (next === "by") {
    const second = amount(t, i + 2);
    const relative = t.slice(0, i).some(w => verbMap.has(w) && verbMap.get(w) !== "set");
    if (second && (!relative || t[i - 1] === "room") &&
        (second.k === 100 || !second.k && (second.v < 20 || Number(t[i]) > 30))) return false;
    return true;
  }
  if (exact || /^ב/.test(next)) return true;
  // An unlabelled "living room 5 left" gives a wall displacement.
  if (direction(next) || direction(next, headings) || /^(?:in|out|to|פנימה|החוצה)$/.test(next)) return false;
  return Number(t[i]) < 20;
}

function roomReader(rooms, selected) {
  const names = new Map(), keys = new Map();
  for (const room of rooms) {
    keys.set("(" + String(room.key).toLowerCase() + ")", room.key);
    const name = tokens(normalize(room.name)).join(" ");
    if (name.length < 2) continue;
    if (!names.has(name)) names.set(name, []);
    names.get(name).push(room.key);
  }
  const longest = Math.max(3, ...Array.from(names.keys(), name => name.split(" ").length));

  function lookup(phrase) {
    if (names.has(phrase)) return names.get(phrase);
    const loose = phrase.replace(/ ה(?=[א-ת])/g, " ");
    if (names.has(loose)) return names.get(loose);
    // KINDS also includes prefixed forms of אמבטיה. Keep the preposition
    // visible here, so באמבטיה obeys the same location rule as בסלון.
    if (/^[בל]אמבטיה$/.test(phrase)) return;
    const kind = kinds.find(k => k.test.test(phrase === "אמבטיה" ? "האמבטיה" : phrase));
    if (kind) return kindKeys(rooms, kind.pattern, kind.types, true);
    if (/^(?:room|חדר|חדר זה|חדר הזה)$/.test(phrase)) return selected == null ? [] : [selected];
  }

  return (t, start) => {
    if (keys.has(t[start])) return { end: start + 1, keys: [keys.get(t[start])] };
    const i = start + Number(article.test(t[start]));
    for (let end = Math.min(t.length, i + longest); end > i; end--) {
      if (integer.test(t[end - 1]) && !labelAt(t, end - 1, true)) continue;
      const raw = phraseAt(t, i, end - i);
      const full = lookup(raw);
      const prefix = full ? "" : raw.match(/^ו?ש?[במל]?ה?(?=[א-ת])/)?.[0] || "";
      const stem = raw.slice(prefix.length);
      const found = full || lookup(stem);
      if (!found) continue;
      let candidates = found, stop = end;
      if (!integer.test(t[end - 1]) && labelAt(t, end)) {
        const number = t[end];
        candidates = rooms.filter(r => found.includes(r.key) && String(r.name).match(/\d+$/)?.[0] === number).map(r => r.key);
        stop++;
      }
      if (keys.has(t[stop])) {
        const key = keys.get(t[stop++]);
        if (!candidates.includes(key)) return null;
        candidates = [key];
      }
      const generic = /^(?:room|חדר|חדר זה|חדר הזה)$/.test(stem);
      return { end: stop, keys: candidates, generic: generic && stop === end, prefix };
    }
  };
}

const sides = {
  left: /^(?:left|west|western|שמאל|שמאלי|מערב|מערבי)$/,
  right: /^(?:right|east|eastern|ימין|ימני|מזרח|מזרחי)$/,
  top: /^(?:top|upper|north|northern|עליון|צפון|צפוני)$/,
  bottom: /^(?:bottom|lower|south|southern|תחתון|דרום|דרומי)$/,
};
const headings = {
  left: /^(?:leftwards?|שמאלה|מערבה)$/, right: /^(?:rightwards?|ימינה|מזרחה)$/,
  top: /^(?:up|upwards?|למעלה|צפונה)$/, bottom: /^(?:down|downwards?|למטה|דרומה)$/,
};
const direction = (word, table = sides) => Object.keys(table).find(k => table[k].test(word));

function wallAt(t, start, roomAt, before) {
  // "the kitchen's east wall", "the east wall in the kitchen", "הקיר המזרחי במטבח"
  let i = before ? before.end : start;
  if (before && t[i] === "'s") i++;
  if (article.test(t[i])) i++;
  const hebrew = /^ה?קיר$/.test(t[i]);
  if (hebrew) i++;
  const side = direction(t[i]?.replace(/^ה/, ""));
  if (!side || !hebrew && t[i + 1] !== "wall") return;
  i += hebrew ? 1 : 2;
  if (before) return { ...before, end: i, side };
  if (/^(?:of|in|inside|של|ב)$/.test(t[i])) i++;
  const after = roomAt(t, i);
  if (after) return { ...after, side };
}

function donorAt(t, i, roomAt) {
  const lead = /^(?:at the expense of|(?:and )?take (?:it |that )?from|על חשבון|ו?תיקח)(?: |$)/.exec(phraseAt(t, i, 5));
  if (!lead) return;
  const donor = roomAt(t, i + lead[0].trim().split(" ").length);
  if (!donor?.keys.length || lead[0].includes("תיקח") && !donor.prefix?.includes("מ")) return;
  return donor;
}

const verbs = {
  widen: "widen תרחיב הרחב להרחיב נרחיב",
  narrow: "narrow תצר הצר להצר",
  lengthen: "lengthen תאריך הארך להאריך נאריך",
  shorten: "shorten תקצר קצר לקצר",
  grow: "enlarge expand extend increase grow stretch תגדיל הגדל להגדיל נגדיל",
  shrink: "shrink reduce decrease cut תקטין הקטן להקטין צמצם תצמצם לצמצם",
  set: "make set resize change תעשה עשה לעשות תשנה שנה לשנות תקבע קבע לקבוע יהיה תהיה להיות",
  shift: "move push pull shift תזיז הזז להזיז דחוף תדחף לדחוף",
};
const verbMap = new Map(Object.entries(verbs).flatMap(([key, words]) => words.split(" ").map(w => [w, key])));
const transfers = new Map([
  ["add", "grow"], ["תוסיף", "grow"], ["הוסף", "grow"], ["להוסיף", "grow"],
  ["take", "shrink"], ["תוריד", "shrink"], ["הורד", "shrink"], ["להוריד", "shrink"],
]);
const axes = {
  width: /^(?:width|widthwise|רוחב)$/, depth: /^(?:depth|length|lengthwise|אורך|עומק)$/,
};
const modifiers = {
  widen: /^(?:wider|רחבה? יותר|יותר רחבה?)$/, narrow: /^(?:narrower|צרה? יותר|יותר צרה?)$/,
  lengthen: /^(?:longer|deeper|(?:ארוך|ארוכה|עמוקה?) יותר|יותר (?:ארוך|ארוכה|עמוקה?))$/,
  shorten: /^(?:shorter|קצרה? יותר|יותר קצרה?)$/,
  grow: /^(?:bigger|larger|גדולה? יותר|יותר גדולה?)$/, shrink: /^(?:smaller|קטנה? יותר|יותר קטנה?)$/,
};
const filler = /^(?:the|a|my|our|of|'s|by|to|off|please|about|את|של|ב|ל|בבקשה|קצת)$/;

function slot(t, i, roomAt, previous) {
  const word = t[i], pair = phraseAt(t, i, 2);
  const one = { end: i + 1 }, two = { end: i + 2 };
  const donor = donorAt(t, i, roomAt);
  if (donor) return { type: "donor", end: donor.end };
  const room = roomAt(t, i);
  const wall = wallAt(t, i, roomAt, room);
  if (wall) return { type: "wall", ...wall };
  if (room) return { type: "room", ...room };
  for (const n of [3, 2]) {
    if (i + n <= t.length && COMPLAINT.test(phraseAt(t, i, n))) return { type: "complaint", end: i + n };
  }
  if (/^(?:it|אותו|אותה)$/.test(word)) return { type: "pronoun", ...one };
  if (/^(?:should|must|to) be$/.test(pair)) return { type: "verb", value: "set", ...two };
  if (/^(?:has|needs?) to be$/.test(phraseAt(t, i, 3))) return { type: "verb", value: "set", end: i + 3 };
  if (verbMap.has(word)) return { type: "verb", value: verbMap.get(word), word, ...one };
  if (transfers.has(word)) return { type: "verb", value: transfers.get(word), word, transfer: true, ...one };
  const modifier = direction(word, modifiers);
  if (modifier) return { type: "modifier", value: modifier, ...one };
  if (direction(pair, modifiers)) return { type: "modifier", value: direction(pair, modifiers), ...two };
  if (word === "in") {
    const axis = direction(t[i + 1], axes);
    if (axis) return { type: "axis", value: axis, ...two };
  }
  const axis = direction(word, axes) || direction(word.replace(/^[בלמ]?ה?/, ""), axes);
  if (axis) return { type: "axis", value: axis, ...one };
  if (/^(wide|רחבה?)$/.test(word)) return { type: "adjective", value: "width", ...one };
  if (/^(long|short|deep|ארוך|ארוכה|עמוקה?)$/.test(word)) return { type: "adjective", value: "depth", ...one };
  const a = resizeAmount(t, i);
  if (a) return { type: "amount", ...a };
  if (previous?.type === "amount" && /^(?:by|x|×|על)$/.test(word)) return { type: "separator", ...one };
  if (previous?.type === "adjective" && word === "and") return { type: "separator", ...one };
  if (/^(?:to|towards?|on|from|לכיוון|לצד|מצד|בצד|כלפי)$/.test(word)) {
    const j = i + 1 + Number(/^(?:the|its)$/.test(t[i + 1]));
    const side = direction(t[j]?.replace(/^ה/, ""));
    if (side) return { type: "direction", value: side, end: j + 1 };
  }
  const side = direction(word, headings) || direction(word) || direction(word.replace(/^[מל]ה?/, ""));
  if (side && !roomAt(t, i + 1)) return { type: "direction", value: side, ...one };
  if (/^(?:in|inside|ב)$/.test(word) && roomAt(t, i + 1)) return { type: "location", ...one };
  if (/^(?:in|inwards?|פנימה|out|outwards?|החוצה)$/.test(word) || /^כלפי (?:פנים|חוץ)$/.test(pair)) {
    return { type: "motion", inward: /^(?:in|פנימה)/.test(word) || pair === "כלפי פנים", ...(word === "כלפי" ? two : one) };
  }
  if (pair === "a bit" || pair === "a little" || pair === ", say") return { type: "filler", ...two };
  if (word === "," || word === "." && previous?.type === "complaint") return { type: "break", ...one };
  if (word === "by") return { type: "by", ...one };
  if (filler.test(word)) return { type: "filler", ...one };
}

// Only consume known objects. A verb after a conjunction is another job.
const object = /^(?:(?:a|an|the|my|our|some) )?(?:(?:dining |coffee )?tables?|chairs?|desks?|sofas?|couches?|beds?|wardrobes?|cabinets?|shelves|shelf|islands?|fridges?|refrigerators?|dishwashers?|radiators?|wheelchairs?|pianos?|benches|bench|stools?|counters?|sinks?|ovens?|doors?|windows?|rugs?|armchairs?|bookcases?|drawers?|washing machines?)$/;
const objectHe = /^ל?ה?(?:שולחן|שולחנות|כיסא|כסא|כיסאות|כסאות|ספה|ספות|מיטה|מיטות|ארון|ארונות|מדף|מדפים|מקרר|מדיח|פסנתר|ספסל|כיור|תנור|דלת|חלון|שטיח|כורסה|שולחן אוכל|מכונת כביסה)$/;

function purposeObjects(lead, clause) {
  const text = clause.replace(/[.!?]+$/, "");
  if (lead === "so" || lead === "so that") return /^(?:(?:the|a) )?(?:hallway|corridor|door|table|desk|bed|sofa|wheelchair|piano) fits$/.test(text);
  if (lead === "כדי ש" && !/^יהיה מקום /.test(text)) return false;
  if (/^[א-ת]/.test(lead)) {
    const nouns = text.replace(/^(?:יהיה מקום |את )/, "").split(/ ו ?/);
    return nouns.every(noun => objectHe.test(noun));
  }
  return text.split(" and ").every(noun => object.test(noun));
}

// A purpose can explain extra nouns, never a second sentence or an answer
// appended by requestText. Leave any comma and its following words to parse.
function withoutPurpose(text, purpose) {
  if (!purpose) return text;
  const before = text.slice(0, purpose.index);
  const tail = text.slice(purpose.index + purpose[0].length);
  const [clause] = tail.split(",");
  if (before.endsWith(",") || !purposeObjects(purpose[0].trim(), clause.trim())) return;
  return before + tail.slice(clause.length);
}

// Adding or taking a measurement requires a linked room dimension.
function validTransfer(t, spans, verb) {
  const parts = spans.filter(s => s.type !== "filler" && s.type !== "by");
  if (parts.length !== 4 || parts[0] !== verb || parts[3].end !== t.length) return false;
  const axis = parts.find(s => s.type === "axis");
  const room = parts.find(s => s.type === "room");
  const a = parts.find(s => s.type === "amount");
  if (!axis || !room || !a || room.prefix && room.prefix !== "ה" || a.absolute || a.relative) return false;
  const between = (first, second) => t.slice(first.end, second.start).join(" ");
  if (verb.word === "add" || verb.word === "take") {
    const link = verb.word === "add" ? "to" : "off";
    if (parts[1] !== a || !/^(?:a|about)?$/.test(between(verb, a))) return false;
    if (axis.start < room.start) {
      return [link, link + " the"].includes(between(a, axis)) && between(axis, room) === "of";
    }
    return between(a, room) === link && /^(?:'s)?$/.test(between(room, axis));
  }
  const prefix = verb.value === "grow" ? "ל" : "מ";
  return verb.end === parts[1].start && t[axis.start].startsWith(prefix) && axis.end === room.start &&
    (a.end === axis.start || room.end === a.start);
}

export function resizeSpans(input, rooms, selected) {
  const raw = normalize(input);
  const opening = OPEN.exec(raw);
  const text = raw.slice(opening?.[0].length || 0);
  if (!text || BLOCK.test(text) || text === raw && /\?/.test(text)) return;
  const purpose = PURPOSE.exec(text);
  const request = withoutPurpose(text, purpose);
  if (!request) return;
  const t = tokens(request.replace(/[.!?]+(?=,|$)/g, "").trim());
  const roomAt = roomReader(rooms, selected);
  const spans = [];
  for (let i = 0; i < t.length;) {
    const hit = slot(t, i, roomAt, spans.at(-1));
    if (!hit) return;
    spans.push({ start: i, ...hit });
    i = hit.end;
  }
  const transfer = spans.find(s => s.transfer);
  if (transfer && !validTransfer(t, spans, transfer)) return;
  const preference = Boolean(opening?.groups.preference);
  return { spans, preference, purposeAt: purpose ? tokens(text.slice(0, purpose.index)).length : null };
}
