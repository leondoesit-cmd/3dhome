/* What the columns and fields of a catalogue mean: names in English, Hebrew,
   German, French, Italian and Spanish, units, sizes, prices, colours. */
import { foldAxes, labeledDims, normalizeText, readNumber, unitFactor } from "../prodsize.js";

const NAMES = {
  sku: "sku|item no|item number|item code|article|article no|article number|art no|art nr|artikelnummer|product code|product id|code|id|model no|model number|reference|ref|référence|codice|código|mpn|מקט|מק\"ט|מק'ט|מספר פריט|קוד|קוד פריט|קוד מוצר|דגם מספר",
  gtin: "gtin|gtin13|gtin14|gtin12|gtin8|ean|ean13|upc|barcode|ברקוד",
  name: "name|title|product|product name|item|item name|description short|bezeichnung|produktname|artikel|nom|désignation|nome|nombre|שם|שם מוצר|שם פריט|שם המוצר|מוצר|פריט|תיאור פריט",
  brand: "brand|manufacturer|vendor|maker|supplier|marke|hersteller|marque|fabricant|marca|fabricante|מותג|יצרן|ספק",
  series: "series|collection|family|range|line|item_group_id|serie|kollektion|gamme|collezione|colección|סדרה|קולקציה",
  category: "category|product type|type|product_type|google_product_category|group|department|kategorie|warengruppe|catégorie|categoria|categoría|קטגוריה|סוג|סוג מוצר|קבוצה|מחלקה",
  w: "width|w|wide|breite|b|largeur|larghezza|ancho|product width|product_width|רוחב",
  d: "depth|d|deep|tiefe|t|profondeur|profondità|profundidad|fondo|product depth|product_depth|עומק",
  h: "height|h|high|höhe|hoehe|hauteur|altezza|alto|altura|product height|product_height|גובה",
  l: "length|l|long|länge|laenge|longueur|lunghezza|largo|longitud|product length|product_length|אורך",
  dia: "diameter|dia|ø|durchmesser|diamètre|diametro|diámetro|קוטר",
  size: "size|sizes|dimensions|dimension|dims|measurements|w x d x h|wxdxh|lxwxh|l x w x h|maße|masse|abmessungen|dimensioni|dimensiones|medidas|mesures|מידות|מידה|גודל|מידות מוצר",
  unit: "unit|units|dimension unit|einheit|unité|unità|unidad|יחידה|יחידות|יחידת מידה",
  color: "color|colour|colors|farbe|couleur|colore|צבע|גוון",
  material: "material|materials|finish|surface|oberfläche|matière|matériau|materiale|acabado|חומר|חומרים|גימור",
  price: "price|retail price|rrp|msrp|list price|unit price|regular price|preis|vk|uvp|prix|prezzo|precio|מחיר|מחיר לצרכן|מחיר מחירון|מחיר ליחידה",
  salePrice: "sale price|sale_price|special price|offer price|angebotspreis|מחיר מבצע",
  currency: "currency|währung|devise|valuta|moneda|מטבע",
  url: "url|link|product url|product link|page|web|website|permalink|webseite|lien|קישור|לינק|כתובת|קישור למוצר",
  image: "image|image url|image link|image_link|picture|photo|main image|bild|bild url|immagine|imagen|תמונה|קישור לתמונה",
  model: "3d|3d model|model 3d|glb|gltf|virtual_model_link|model file|3d file|מודל תלת מימד|תלת מימד|קובץ תלת מימד",
  seller: "seller|retailer|store|shop|dealer|händler|vendeur|venditore|tienda|חנות|משווק|מוכר",
  weight: "weight|net weight|gewicht|poids|peso|shipping_weight|משקל",
  stock: "availability|stock|in stock|verfügbarkeit|disponibilité|disponibilità|disponibilidad|מלאי|זמינות",
  note: "description|details|body|beschreibung|descrizione|descripción|text|תיאור|פירוט",
};
const NUMERIC = ["w", "d", "h", "l", "dia"];
const key = (s) => normalizeText(String(s ?? "")).toLowerCase().replace(/^g:/, "").replace(/[_\-./]+/g, " ").replace(/\s+/g, " ").trim();
const LOOKUP = new Map();
for (const [field, names] of Object.entries(NAMES)) for (const n of names.split("|")) if (!LOOKUP.has(key(n))) LOOKUP.set(key(n), field);
export const CATALOG_FIELDS = Object.freeze(Object.keys(NAMES));

/* "Width (mm)", "רוחב בס״מ", "H [cm]" -> { field, unit } */
export function readHeader(header) {
  const plain = key(header);
  if (!plain) return null;
  const m = /^(.*?)\s*(?:[([]\s*([^)\]]+?)\s*[)\]]|\s(?:in |ב-?)?(mm|cm|m|inch|inches|in|ס"מ|סמ|מ"מ|ממ|ב?ס"מ))\s*$/.exec(plain);
  const unit = m && String(m[2] || m[3] || "").replace(/^(in |ב-?)(?=\S)/, "").trim();
  if (m && unitFactor(unit)) { const field = LOOKUP.get(m[1].trim()); if (field) return { field, unit }; }
  const bare = plain.replace(/\s*[([].*?[)\]]\s*/g, " ").trim();
  if (LOOKUP.has(plain)) return { field: LOOKUP.get(plain) };
  if (LOOKUP.has(bare)) return { field: LOOKUP.get(bare), ...(m && /[₪$€£]|ils|nis|usd|eur|gbp|ש"ח/i.test(m[2] || "") ? { currency: readCurrency(m[2]) } : {}) };
  const currency = readCurrency(plain), noMoney = plain.replace(/[₪$€£]|\b(ils|nis|usd|eur|gbp)\b|ש"ח/g, "").trim();
  if (currency && LOOKUP.get(noMoney) === "price") return { field: "price", currency };
  return null;
}

/** The header row and what each column holds. -> { row, columns: [{field, unit}|null] } or null */
export function findHeader(rows) {
  let best = null;
  rows.slice(0, 25).forEach((cells, row) => {
    const seen = new Set(), columns = cells.map((c) => { const h = readHeader(c); if (!h || seen.has(h.field)) return null; seen.add(h.field); return h; });
    const score = seen.size + (seen.has("name") ? 1 : 0) + (NUMERIC.some((f) => seen.has(f)) || seen.has("size") ? 1 : 0);
    if (seen.size > 1 && (!best || score > best.score)) best = { row, columns, score };
  });
  return best && { row: best.row, columns: best.columns };
}

/* The unit of numbers that state none, from how large they are: furniture is
   some tens to some hundreds of cm. */
export function guessTableUnit(numbers) {
  const sorted = numbers.filter((n) => n > 0).sort((a, b) => a - b);
  if (!sorted.length) return "cm";
  const mid = sorted[sorted.length >> 1];
  return mid >= 320 ? "mm" : mid < 5 ? "m" : "cm";
}

export function readLength(value, unit) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "object") return readLength(value.value ?? value["@value"], unitCode(value.unitCode || value.unitText) || unit);
  const text = plainFractions(normalizeText(String(value))).replace(/(\d),(\d{3})(?!\d)/g, "$1$2").trim();
  // 120-200: an extending table is drawn closed
  const m = /^(?:ca\.?|approx\.?|~|כ-)?\s*(\d+(?:[.,]\d+)?(?:\s+\d+\/\d+)?|\d+\/\d+)\s*([^\d\s/–-][^\d\s]*)?(?:\s*[/–-]\s*\d+(?:[.,]\d+)?\s*([^\d\s]+)?)?/i.exec(text);
  if (!m) return null;
  const n = readNumber(m[1]), f = unitFactor(m[2]) ?? unitFactor(m[3]) ?? unitFactor(unit) ?? 1;
  const cm = n * f;
  return cm >= 0.2 && cm <= 2000 ? Math.round(cm * 10) / 10 : null;
}
const unitCode = (u) => ({ CMT: "cm", MMT: "mm", MTR: "m", INH: "in", FOT: "ft" }[String(u || "").toUpperCase()] || u);

const VULGAR = { "¼": "1/4", "½": "1/2", "¾": "3/4", "⅛": "1/8", "⅜": "3/8", "⅝": "5/8", "⅞": "7/8", "⅓": "1/3", "⅔": "2/3" };
const plainFractions = (s) => s.replace(/(\d?)\s*([¼½¾⅛⅜⅝⅞⅓⅔])/g, (_, d, f) => (d ? d + " " : "") + VULGAR[f]);
const N = "(\\d+(?:[.,]\\d+)?(?:\\s+\\d+/\\d+)?)", UNIT = "((?:mm|cm|m|in(?:ch(?:es)?)?)(?![a-z])|\"|ס\"מ|סמ|מ\"מ|ממ)", U = "(?:" + UNIT + ")?"; // the M of "MO-80" is no metre
const TAG = "(?:\\(?\\b([wdhlb])(?:idth|epth|eight|ength|reite)?\\b\\)?\\.?)?", ONE = "\\s*" + TAG + "\\s*[:.]?\\s*" + N + "\\s*" + U + "\\s*" + TAG;
const SIZE = new RegExp("(?:ø|⌀|dia\\.?|קוטר)?" + ONE + "\\s*[x×*✕]" + ONE + "(?:\\s*[x×*✕]" + ONE + ")?(?:\\s*" + UNIT + ")?", "i");
/* "ר' 109, ע' 54, ג' 183" and "109 ר' x 54 ע' x 183 ג'": the sides by their
   first letter, as Israeli shops write them. */
const SIDE_HE = { "ר": "w", "ע": "d", "ג": "h", "א": "l", W: "w", B: "w", D: "d", T: "d", H: "h", L: "l" }, UNIT_HE = "(?:\\s*(מ\"מ|ממ|ס\"מ|סמ|מ')(?![א-ת]))?";
const LETTER_FIRST = new RegExp("(?:(?<![א-ת\\d])|(?<=[סמ]\"מ))([רעגא])['׳]\\s*[:=-]?\\s*(\\d+(?:\\.\\d+)?)" + UNIT_HE, "g"), LETTER_LAST = new RegExp("(\\d+(?:\\.\\d+)?)" + UNIT_HE + "\\s*\\(?([רעגא])['׳]\\)?(?![א-ת])", "g");
// "W 780 D 820 H 900 mm", "B78 T82 H90 cm"
const LETTER_LATIN = /(?<![\p{L}\d])([WBDTHL])\s*[:=.]?\s*(\d+(?:[.,]\d+)?)(?:\s*("|mm|cm|in)(?![a-z]))?(?!\p{L}|[.,]?\d|["\/])/gu;
// 102"w 40"d 30"h, and 259 cm w 102 cm d
const LETTER_AFTER = /(?<![\d.,])(\d+(?:[.,]\d+)?(?:\s+\d+\/\d+)?)\s*("|mm|cm|in)\s*([wdhl])(?![a-z])/gi;
function letterSides(text, unit) {
  const after = {};
  for (const m of text.matchAll(LETTER_AFTER)) after[m[3].toLowerCase()] ??= Math.round(readNumber(m[1]) * unitFactor(m[2]) * 10) / 10;
  if (Object.keys(after).length > 1) return after;
  for (const [re, letter, number, own] of [[LETTER_FIRST, 1, 2, 3], [LETTER_LAST, 3, 1, 2], [LETTER_LATIN, 1, 2, 3]]) {
    const hits = [...text.matchAll(re)], out = {};
    const run = hits.filter((m, i) => (i && m.index - hits[i - 1].index < 40) || (hits[i + 1] && hits[i + 1].index - m.index < 40)); // written together
    if (run.length < 2) continue;
    const near = /(מ"מ|ס"מ|(?<=\d)"|\bmm\b|\bcm\b|(?<=\d)mm\b|(?<=\d)cm\b)(?![א-ת])/.exec(text.slice(Math.max(0, run[0].index - 40), run[run.length - 1].index + 40));
    const f = unitFactor(near?.[1]) || unitFactor(unit) || unitFactor(guessTableUnit(run.map((m) => readNumber(m[number]))));
    for (const m of run) out[SIDE_HE[m[letter]]] ??= Math.round(readNumber(m[number]) * (unitFactor(m[own]) || f) * 10) / 10;
    if (Object.keys(out).length > 1) return out;
  }
  return null;
}

/* The seat, the legs and the arms have heights of their own. */
const OF_A_PART = /\b(?:seat|leg|arm|armrest|back|cushion|clearance|shelf|drawer|headboard|footboard|inner|inside|interior|floor to \w+)\s*(?:rest\s*)?(?:height|depth|width|length|h|d|w)\b\s*[:·=-]*\s*\d+(?:[.,/]\d+)?(?:\s*(?:"|cm|mm|in(?:ch(?:es)?)?\b))?|(?:גובה|עומק|רוחב)\s+(?:ה?מושב|ה?רגל(?:יים)?|ה?משענת|ידיות)\s*[:·=-]*\s*\d+(?:[.,]\d+)?(?:\s*(?:ס"מ|מ"מ))?/gi;
/* "Depth 80/154 cm": a corner sofa needs the room of its long side */
const TWO_DEPTHS = /(\bd(?:epth)?|\btiefe|עומק)(\s*[:·]?\s*)(\d{2,3})\s*\/\s*(\d{2,3})(?!\s*\/|\d)/gi;
/** The whole size among the words of a product page: right after a word that
 *  announces it. -> { size, several: the page lists more than one } or null */
/* "Dining table (black) W. 200 x H. 75.6 x D. 100 cm": sides with letters right after the product's own name */
const LETTERED = /(?<![\p{L}\d])[wbhdlt]\s*[.:]?\s*\d+(?:[.,]\d+)?\s*(?:cm|mm)?\s*[x×]\s*[wbhdlt]\s*[.:]?\s*\d+(?:[.,]\d+)?\s*(?:cm|mm)?(?:\s*[x×]\s*[wbhdlt]\s*[.:]?\s*\d+(?:[.,]\d+)?)?\s*(?:cm|mm)?/giu;
function sizeByName(words, name) {
  const parts = String(name || "").toLowerCase().split(/\s*\|\s*/).filter((x) => x.length > 5);
  for (const m of parts.length ? String(words).matchAll(LETTERED) : []) {
    const before = words.slice(Math.max(0, m.index - 120), m.index).toLowerCase(), size = parts.some((x) => before.includes(x)) && readSizeText(m[0]);
    if (size && Object.keys(size).length > 1) return { size, several: false };
  }
  return null;
}
/* "Dimensions intérieures du tiroir", "Dimensions espace sous plateau", "Box dimensions" */
const PART_SIZE = /int[ée]rieur|espace|tiroir|rangement|plateau|colis|emballage|assise|inner|inside|interior|sleeping|drawer|shelf|packag|carton|\bbox\b|\bseat\b|innenma|schublade|verpackung|interne|cassetto|imballo|פנימיות|אריזה|מגירה/i;
export function pageSize(words, name = "") {
  let best = {}, mattress = false, thin = null;
  const wholes = new Set();
  let overall = false;
  for (const m of String(words).matchAll(/overall|general dimensions|product dimensions|(?<!un)assembled|dimensions?|measurements?|\bsize\b|מידות|מידה|maße|abmessungen|mesures|dimensioni|medidas|dimensiones|afmetingen|produktmål|\bmål(?!\p{L})|\bmått(?!\p{L})|wymiary/giu)) {
    const after = words.slice(m.index + m[0].length, m.index + m[0].length + 160), label = after.slice(0, Math.max(0, after.search(/\d/)));
    const found = readSizeText(after), whole = /overall|general|product/i.test(m[0]) || /^\s*(?:totales?|hors tout|globales?|ext[ée]rieures?|overall|complessive|gesamt|totali|כלליות|חיצוניות)/i.test(after);
    if (!whole && PART_SIZE.test(label)) continue;
    if (whole && !overall && Object.keys(found).length > 2) { overall = true; best = {}; wholes.clear(); } else if (overall && !whole) continue;
    // a mirror or a picture shelf is thin from front to back only; anything else this small is a sample or a leg
    if (found.d < 10 && Math.min(found.w ?? 0, found.h ?? 0) >= 10 && Math.max(found.w ?? 0, found.h ?? 0) >= 40) thin ??= found;
    if (Object.values(found).some((v) => v < 10)) continue;
    if (Object.keys(found).length > Object.keys(best).length) { best = found; mattress = /mattress|מזרן|מזרון/i.test(words.slice(Math.max(0, m.index - 60), m.index)); }
    if (Object.keys(found).length > 2) wholes.add(Object.values(found).map(Math.round).join("x"));
  }
  if (Object.keys(best).length < 2 && thin) return { size: thin, several: false };
  return Object.keys(best).length > 1 ? { size: best, several: wholes.size > 1, ...(mattress && { mattress }) } : sizeByName(words, name);
}

/* "גובה הספה כ-76 ס"מ" is the height; a sofa is as high as its back */
const OF_THE_PIECE = /(רוחב|עומק|גובה|אורך)\s+(?:כללי\s+)?(?:של\s+)?ה(?:ספה|מיטה|שולחן|כי?סא|כורס[אה]|ארון|מזנון|שידה|מוצר|רהיט)(?=\s|:)/g;
const BACK_HEIGHT = /(?:\bback(?:rest)?\s*height|גובה\s+ה?(?:משענת|גב))\s*[:·=-]*\s*(\d+(?:[.,]\d+)?)\s*("|cm|mm|in|ס"מ|מ"מ)/i;
/* "Depth closed 97 | depth open 189 · seat: width 90 | depth 59": it stands closed, and the seat is a part */
const CLOSED = /(רוחב|עומק|width|depth|length)\s+(?:סגורה?|(?:when\s+)?closed)(?=\s*:?\s*\d)/gi;
const OPENED = /(?:רוחב|עומק|אורך|width|depth|length)\s+(?:פתוחה?|(?:when\s+)?open(?:ed)?)\s*:?\s*\d+(?:[.,]\d+)?/gi;
const SEAT_BLOCK = /(?:מושב|\bseat)\s*:\s*(?:(?:רוחב|עומק|גובה|width|depth|height)\s*:?\s*\d+(?:[.,]\d+)?\s*(?:cm|ס"מ)?\s*[|,]?\s*)+/gi;
/* "Packaging height: 15 cm": the box, not the piece */
const OF_THE_BOX = /\b(?:pack(?:ag\w*|ed|ing)?|shipping|carton|box|parcel)\s+(?:height|width|depth|length)\s*:?\s*\d+(?:[.,]\d+)?\s*(?:cm|mm|m|in)?\b/gi;
/* A size written in one text. `order` fits "L x W x H" headers. */
/* the sides in the languages of the makers we read; only before a number, and never inside "Sitzhöhe" or "siddehøjde" */
const SIDES = {
  width: "breite|largeur|larghezza|ancho|anchura|bredde|bredd|breedte|largura|szerokość|leveys", depth: "tiefe|profondeur|profondità|profundidad|fondo|dybde|djup|diepte|profundidade|głębokość|syvyys",
  height: "höhe|hauteur|altezza|alto|altura|højde|höjd|høyde|hoogte|wysokość|korkeus", length: "länge|longueur|lunghezza|largo|longitud|længde|längd|lengde|lengte|comprimento|długość|pituus", diameter: "durchmesser|diamètre|diametro|diámetro|średnica",
};
const SIDE_WORDS = Object.entries(SIDES).map(([side, words]) => [side, new RegExp("(?<!\\p{L})(?:" + words + ")(?=\\s*(?:\\((?:cm|mm|m)\\)\\s*)?(?:[:·=][\\s·]*(?:ca\\.?\\s*)?\\d|(?:ca\\.?\\s*)?\\d+(?:[.,]\\d+)?\\s*(?:cm|mm)\\b))", "giu")]);
export const englishSides = (text) => SIDE_WORDS.reduce((t, [side, words]) => t.replace(words, side), String(text));
/* French and Italian "L121 x P60 x H77": P is the depth, and then L is the front */
const FRENCH_SIDES = /(?<![\p{L}\d])(?:[LPHlph]\s*\.?\s*:?\s*\d+(?:[.,]\d+)?\s*(?:cm|mm)?\s*[x×\/-]\s*){1,2}[LPHlph]\s*\.?\s*:?\s*\d+(?:[.,]\d+)?/gu;
const frenchSides = (text) => text.replace(FRENCH_SIDES, (m) => /p/i.test(m) && /l/i.test(m) ? m.replace(/p/gi, "D").replace(/l/gi, "W") : m);
/* "160/180/200": the widths a bed comes in, not a size */
const BED_WIDTHS = /(?<![\d.,\/])(?:(?:70|80|90|100|120|140|160|180|200)\s*\/\s*){2,}(?:120|140|160|180|200)(?![\d.,]|\s*\/)/g;
/** The page's words up to where it starts to show other products. */
const ELSEWHERE = /you (?:may|might) also (?:like|love)|related products|similar products|complete the look|recently viewed|customers also|frequently bought|das könnte (?:dir|ihnen) auch|ähnliche produkte|vous aimerez aussi|produits similaires|potrebbe piacerti|también te puede|relaterede produkter|אולי יעניין|אולי תאהב|מוצרים דומים|מוצרים נוספים|מוצרים קשורים/i;
export function ownWords(words) { const at = String(words).search(ELSEWHERE); return at > 0 ? words.slice(0, at) : words; }
/* "Height · 37,8 cm · Width · 120 cm": label and value in cells of their own, the label first */
const CELL_LABEL = /(?<![\wא-ת])(height|width|depth|length|diameter|höhe|breite|tiefe|länge|גובה|רוחב|עומק|אורך|קוטר)\s*·[\s·]*(?=\d+(?:[.,]\d+)?\s*(?:cm|mm|in\b|"|ס"מ|מ"מ))/gi;
function joinCells(text) {
  const first = text.search(CELL_LABEL);
  return first < 0 || /\d\s*(?:cm|mm|in|"|ס"מ|מ"מ)[\s·]*$/i.test(text.slice(0, first)) ? text : text.replace(CELL_LABEL, "$1: ");
}
export function readSizeText(text, unit, order = "wdh") {
  text = joinCells(frenchSides(englishSides(plainFractions(normalizeText(String(text || "").normalize("NFC")))))).replace(OF_THE_PIECE, "$1").replace(/:\s*·\s*/g, ": ").replace(OF_THE_BOX, " ").replace(OPENED, " ").replace(CLOSED, "$1").replace(SEAT_BLOCK, " · ");
  const out = sizeIn(text, unit, order), back = BACK_HEIGHT.exec(text), high = back && Math.round(readNumber(back[1]) * unitFactor(back[2]) * 10) / 10;
  if (high > 40 && !(out.h > high) && (out.w || out.d || out.l)) out.h = high;
  return out;
}
/* "H x W x D: 80 x 120 x 45": the letters before the numbers say which is which */
const SIDE_NAME = { h: "h", height: "h", höhe: "h", ג: "h", גובה: "h", w: "w", width: "w", b: "w", breite: "w", ר: "w", רוחב: "w", d: "d", depth: "d", t: "d", tiefe: "d", ע: "d", עומק: "d", p: "p", profondeur: "p", profondità: "p", largeur: "w", larghezza: "w", hauteur: "h", altezza: "h", l: "l", length: "l", אורך: "l" };
const LEGEND = new RegExp("(?<![a-zא-ת])(" + Object.keys(SIDE_NAME).sort((a, b) => b.length - a.length).join("|") + ")\\s*[x×*\\/]\\s*(" + Object.keys(SIDE_NAME).sort((a, b) => b.length - a.length).join("|") + ")(?:\\s*[x×*\\/]\\s*(" + Object.keys(SIDE_NAME).sort((a, b) => b.length - a.length).join("|") + "))?(?![a-zא-ת])[\\s):·=(\\]]*(?:cm|mm|in|inches)?[\\s):·=]*(?=\\d)", "i");
function legendOrder(text) {
  const m = LEGEND.exec(text), sides = m && [m[1], m[2], m[3]].filter(Boolean).map((s) => SIDE_NAME[s.toLowerCase()]);
  if (sides?.includes("p")) sides.forEach((s, i) => { sides[i] = { p: "d", l: "w" }[s] || s; });
  return sides && new Set(sides).size === sides.length ? { order: sides, from: m.index + m[0].length } : null;
}
function sizeIn(text, unit, order) {
  text = text.replace(OF_A_PART, " ").replace(TWO_DEPTHS, (_, word, gap, a, b) => word + gap + Math.max(a, b));
  if (!text) return {};
  const legend = legendOrder(text);
  if (legend) { order = legend.order; text = text.slice(legend.from); }
  else text = text.replace(BED_WIDTHS, " ");
  const labeled = legend ? {} : labeledDims(text);
  if (Object.keys(labeled).length > 1) return labeled;
  const letters = legend ? null : letterSides(text, unit);
  if (letters) return letters;
  // 200/90/85, but not the halves of an inch
  const m = SIZE.exec(text.replace(/(\d{2,4})\s*\/\s*(\d{2,4})(?:\s*\/\s*(\d{2,4}))?/, (_, a, b, c) => a + " x " + b + (c ? " x " + c : "")));
  if (!m) return labeled;
  const parts = [[m[1], m[2], m[3], m[4]], [m[5], m[6], m[7], m[8]], [m[9], m[10], m[11], m[12]]].filter((p) => p[1]).map(([before, n, u, after]) => ({ tag: (before || after || "").toLowerCase(), n: readNumber(n), u }));
  const said = [m[13], ...parts.map((p) => p.u).reverse()].map(unitFactor).find((f) => f), inches = parts.some((p, i) => /\//.test([m[2], m[6], m[10]][i] || ""));
  const f = said || (inches ? 2.54 : unitFactor(unit)) || unitFactor(guessTableUnit(parts.map((p) => p.n))), out = {};
  const cm = parts.map((p) => Math.round(p.n * (unitFactor(p.u) || f) * 10) / 10);
  if (/ø|⌀|\bdia|קוטר/i.test(text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 20)) && cm.length === 2) return { dia: cm[0], h: cm[1] };
  const tagged = parts.filter((p) => p.tag).length > 1;
  cm.forEach((v, i) => { const a = tagged ? { b: "w" }[parts[i].tag] || parts[i].tag : order[i]; if (a && out[a] === undefined) out[a] = v; });
  return out;
}
export function sizeOrder(header) {
  const letters = (key(header).match(/\b[wdhlbt]\s*x\s*[wdhlbt](?:\s*x\s*[wdhlbt])?\b/) || [""])[0].replace(/[\sx]/g, "").replace(/b/g, "w").replace(/t/g, "d");
  return new Set(letters).size === letters.length && letters.length > 1 ? letters : "wdh";
}

/* "Sunday 102\" Sofa", "Bench 160 cm": one size in a name is the front of these. */
const BY_FRONT = /^(sofa|table|roundTable|coffee|desk|standingDesk|bench|console|sideboard|tvunit|dresser|curtain)$/;
export function nameFront(name, type) {
  if (!BY_FRONT.test(type || "")) return null;
  const hits = [...plainFractions(normalizeText(String(name || ""))).matchAll(/(?<![\d.,x×])(\d{2,3}(?:[.,]\d+)?)\s*-?\s*("|(?:cm|mm|in(?:ch(?:es)?)?)(?![a-z])|ס"מ)(?!\s*(?:[x×]|h(?:igh)?\b|d(?:eep)?\b|tall|seat))/gi)];
  if (hits.length !== 1) return null;
  const cm = Math.round(readNumber(hits[0][1]) * unitFactor(hits[0][2]) * 10) / 10;
  return cm >= 60 && cm <= 500 ? cm : null;
}

/* Which side is the front: a "length" with a width and no depth. A bed keeps
   its width; everything else is widest at the front. */
export function frontSize(dims, type) {
  const d = { ...dims };
  if (d.l != null && d.d == null && d.w != null) {
    if (/^(bed|crib|bunk|sunLounger|bathtub)$/.test(type || "")) { d.d = d.l; if (type === "bathtub") [d.w, d.d] = [d.l, d.w]; }
    else [d.w, d.d] = [Math.max(d.w, d.l), Math.min(d.w, d.l)];
    delete d.l;
  } else if (d.l != null && d.d == null && d.w == null && !/^(bed|crib|bunk|sunLounger|rug)$/.test(type || "")) { d.w = d.l; delete d.l; }
  if (type === "daybed" && d.w < d.d) [d.w, d.d] = [d.d, d.w];
  // "160/200" on a sofa bed is its mattress when opened, not the sofa
  if (type === "sofa" && d.w <= 200 && d.d >= 185 && d.d <= 215) { delete d.w; delete d.d; }
  return foldAxes(d);
}

/* ---- money ---- */
const MONEY = [[/₪|\b(ils|nis)\b|ש"ח|שח/i, "ILS"], [/€|\beur\b/i, "EUR"], [/£|\bgbp\b/i, "GBP"], [/\bchf\b/i, "CHF"], [/\bsek\b/i, "SEK"], [/\bdkk\b/i, "DKK"], [/\bpln\b|zł/i, "PLN"], [/¥|\bjpy\b/i, "JPY"], [/\bcad\b/i, "CAD"], [/\baud\b/i, "AUD"], [/\$|\busd\b/i, "USD"]];
export function readCurrency(text) {
  const t = normalizeText(String(text || ""));
  const known = MONEY.find(([re]) => re.test(t));
  return known ? known[1] : /^[A-Z]{3}$/.test(t.trim()) ? t.trim() : null;
}
/* "1,299.00 ₪", "1.299,00 €", "from $99", 1299 */
export function readPrice(value) {
  if (typeof value === "number") return value > 0 && value < 1e8 ? Math.round(value * 100) / 100 : null;
  const m = /\d[\d.,\s']*/.exec(String(value ?? "").replace(/\u00a0/g, " "));
  if (!m) return null;
  let s = m[0].replace(/[\s']/g, "").replace(/[.,]+$/, "");
  const dot = s.lastIndexOf("."), comma = s.lastIndexOf(","), last = Math.max(dot, comma);
  const decimals = last < 0 ? 0 : s.length - last - 1, both = dot >= 0 && comma >= 0;
  if (last >= 0 && (both || decimals !== 3) && decimals < 3) s = s.slice(0, last).replace(/[.,]/g, "") + "." + s.slice(last + 1);
  else s = s.replace(/[.,]/g, "");
  const n = Number(s);
  return n > 0 && n < 1e8 ? Math.round(n * 100) / 100 : null;
}

/* ---- colour ---- */
const COLORS = Object.entries({
  "#f4f3ef": "white|weiß|weiss|blanc|bianco|blanco|לבן|לבנה", "#1f1f21": "black|schwarz|noir|nero|negro|שחור|שחורה", "#8b8d90": "grey|gray|grau|gris|grigio|אפור|אפורה", "#4a4c50": "anthracite|charcoal|graphite|anthrazit|dark grey|dark gray|dunkelgrau|gris foncé|אנתרציט|גרפיט|אפור כהה|פחם",
  "#cfd0d1": "light grey|light gray|hellgrau|gris clair|אפור בהיר", "#d9c9ad": "beige|sand|ivory|cream|creme|crème|natural linen|בז'|בז|שמנת|חול", "#c4a57b": "oak|eiche|chêne|rovere|roble|natural wood|אלון|עץ טבעי", "#6b4a32": "walnut|nussbaum|noyer|noce|nogal|אגוז", "#4a3022": "dark brown|wenge|espresso|dunkelbraun|חום כהה|ונגה",
  "#8a5f41": "brown|braun|brun|marrone|marrón|חום", "#c9a27a": "birch|beech|pine|ash|birke|buche|kiefer|esche|ליבנה|בוק|אורן|מילה", "#b0835a": "tan|cognac|camel|caramel|קאמל|קוניאק", "#1f3350": "navy|dark blue|dunkelblau|bleu marine|כחול כהה|נייבי", "#4a78a8": "blue|blau|bleu|blu|azul|כחול|כחולה", "#9db7c9": "light blue|hellblau|תכלת",
  "#5b7f5a": "green|grün|gruen|vert|verde|ירוק|ירוקה", "#97a58a": "sage|mint|מרווה|מנטה", "#6b6b3f": "olive|olive green|זית|ירוק זית", "#a83a32": "red|rot|rouge|rosso|rojo|אדום|אדומה", "#6d2436": "burgundy|bordeaux|wine|בורדו", "#d9a7a7": "pink|rosa|rose|ורוד|ורודה", "#d8b13c": "yellow|mustard|gelb|jaune|giallo|amarillo|צהוב|חרדל", "#c9703a": "orange|terracotta|rust|כתום|טרקוטה", "#6d5a86": "purple|violet|lila|סגול",
  "#b9bcc0": "silver|chrome|steel|stainless|silber|כסף|כרום|נירוסטה", "#b8954a": "gold|brass|זהב|פליז",
}).flatMap(([hex, names]) => names.split("|").map((n) => [n, hex])).sort((a, b) => b[0].length - a[0].length);
const RAL = { 9010: "#f1ece1", 9016: "#f1f0ea", 9003: "#ecece7", 9005: "#0e0e10", 9006: "#a1a1a0", 9007: "#878581", 7016: "#383e42", 7035: "#c5c7c4", 7024: "#474a50", 7021: "#2f3234", 1013: "#e3d9c6", 1015: "#e6d2b5", 3003: "#861a22", 5010: "#004f7c", 6005: "#0f4336", 8017: "#442f29" };
const word = (text, w) => new RegExp("(^|[^\\p{L}])" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|[^\\p{L}])", "iu").test(text);
export function readColor(text) {
  const t = normalizeText(String(text || "")).toLowerCase();
  if (!t) return null;
  const hex = /#([0-9a-f]{6}|[0-9a-f]{3})\b/.exec(t), ral = /ral\s*(\d{4})/.exec(t);
  if (hex) return hex[1].length === 6 ? "#" + hex[1] : "#" + [...hex[1]].map((c) => c + c).join("");
  if (ral && RAL[ral[1]]) return RAL[ral[1]];
  const hit = COLORS.find(([name]) => word(t, name));
  return hit ? hit[1] : null;
}
