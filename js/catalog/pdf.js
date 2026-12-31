/* Products from a PDF catalogue or price list. Pure: it works on the text and
   its place on the page, as pdf.js gives it, so Node can test it.
   A page is either a table (a row of titles with values under them) or a
   layout: a name, item number, size and price standing together. */
import { normalizeText, unitFactor } from "../prodsize.js";
import { readCurrency, readHeader, readSizeText } from "./fields.js";
import { MAX_SCANNED_PAGES } from "./ocr.js";

const HEBREW = /[א-ת]/;
export const MAX_PDF_PAGES = 400;

/* A number right after a Hebrew word is drawn on that word's side, so the size
   "78 x 84 x 96" comes out of the page as "x 84 x 96 78". */
const sizeInOrder = (text) => text.replace(/(^|[^\d\s.,x×*]\s*)([x×*]\s*\d[\d.,]*(?:\s*[x×*]\s*\d[\d.,]*)?)\s+(\d[\d.,]*)(?!\s*[x×*\d])/gi, "$1$3 $2");
/* Hebrew runs from the right, but numbers and Latin inside it from the left. */
function readingOrder(parts) {
  if (!parts.some((p) => HEBREW.test(p.text))) return parts;
  const out = [];
  let run = []; // from the right
  const close = () => { out.push(...run.reverse()); run = []; };
  for (const p of [...parts].reverse()) { if (HEBREW.test(p.text)) { close(); out.push(p); } else run.push(p); }
  close();
  return out;
}

/** pdf.js text content -> cells { text, x0, x1, y, size }, y down the page. */
export function pageCells(content, height) {
  const items = [];
  for (const it of content.items || []) {
    const m = it.transform, text = normalizeText(String(it.str || "")).replace(/\s+/g, " ");
    if (!text.trim() || !m || Math.abs(m[1]) > Math.abs(m[0]) * 0.2 || m[0] <= 0) continue; // text that runs sideways is decoration
    items.push({ text, x0: m[4], x1: m[4] + (it.width || 0), y: height - m[5], size: Math.hypot(m[2], m[3]) || it.height || 8 });
  }
  items.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const lines = [];
  for (const it of items) {
    const line = lines.length && lines.slice(-3).find((l) => Math.abs(l.y - it.y) < 0.4 * Math.min(l.size, it.size));
    if (line) line.items.push(it); else lines.push({ y: it.y, size: it.size, items: [it] });
  }
  const cells = [];
  for (const line of lines) {
    let run = null;
    for (const it of line.items.sort((a, b) => a.x0 - b.x0)) {
      const gap = run ? it.x0 - run.x1 : Infinity;
      if (run && gap < 0.9 * Math.max(run.size, it.size)) { run.parts.push(it); run.x1 = Math.max(run.x1, it.x1); run.size = Math.max(run.size, it.size); } else cells.push(run = { parts: [it], x0: it.x0, x1: it.x1, y: line.y, size: it.size });
    }
  }
  return cells.map(({ parts, ...c }) => {
    const order = readingOrder(parts);
    let text = order[0].text;
    for (let i = 1; i < order.length; i++) {
      const [l, r] = order[i - 1].x0 < order[i].x0 ? [order[i - 1], order[i]] : [order[i], order[i - 1]];
      text += (r.x0 - l.x1 > 0.15 * c.size && !/\s$/.test(text) ? " " : "") + order[i].text;
    }
    text = text.replace(/\s+/g, " ").trim();
    return { ...c, text: HEBREW.test(text) ? sizeInOrder(text) : text };
  }).filter((c) => c.text);
}
export function linesOf(cells) {
  const lines = [];
  for (const c of [...cells].sort((a, b) => a.y - b.y || a.x0 - b.x0)) { const last = lines[lines.length - 1]; if (last && Math.abs(last.y - c.y) < 0.4 * Math.min(last.size, c.size)) last.cells.push(c); else lines.push({ y: c.y, size: c.size, cells: [c] }); }
  return lines;
}

/* ---- tables ---- */
const SIZES = ["w", "d", "h", "l", "dia", "size"];
function headerOf(line) {
  const seen = new Set();
  const heads = line.cells.map((c) => { const h = readHeader(c.text); if (!h || seen.has(h.field)) return { ...c, field: null }; seen.add(h.field); return { ...c, field: h.field }; });
  return seen.size > 1 && (seen.has("name") || seen.has("sku") || seen.has("series")) && (seen.has("price") || SIZES.some((f) => seen.has(f))) ? heads : null;
}
/** pages: [cells] -> { tables: [{ name, rows }] ready for readTable(), rest: [cells no table used] } */
export function pdfTables(pages) {
  const tables = [], rest = [];
  let open = null;
  for (const cells of pages) {
    const used = new Set(), rows = [];
    for (const line of linesOf(cells)) {
      const heads = headerOf(line);
      if (heads) {
        const titles = heads.map((h) => h.text), same = tables.find((t) => t.rows[0].join("|") === titles.join("|"));
        if (!same) tables.push({ name: "", rows: [titles] });
        open = same || tables[tables.length - 1]; open.heads = heads;
        line.cells.forEach((c) => used.add(c));
        continue;
      }
      if (!open) continue;
      const row = open.heads.map(() => ""), left = Math.min(...open.heads.map((h) => h.x0)), right = Math.max(...open.heads.map((h) => h.x1));
      const inside = line.cells.filter((c) => c.x1 >= left - 60 && c.x0 <= right + 60);
      for (const c of inside) {
        let best = 0, score = -Infinity;
        open.heads.forEach((h, i) => { const s = Math.min(c.x1, h.x1) - Math.max(c.x0, h.x0); if (s > score) { score = s; best = i; } });
        row[best] += (row[best] ? " " : "") + c.text;
      }
      const filled = row.filter(Boolean).length;
      if (filled) rows.push({ table: open, row, filled, at: row.findIndex(Boolean), y: line.y, size: line.size, cells: inside });
    }
    const main = rows.filter((r) => r.filled > 1);
    let held = [];
    const kept = [];
    rows.forEach((r, i) => {
      if (r.filled > 1) { kept.push(...held, r); held = []; return; }
      // a cell of several lines: its other lines stand just above or under the row
      const same = (m) => m.table === r.table && Math.abs(m.size - r.size) < 0.6, words = /^(name|note|series|material|color|category)$/.test(r.table.heads[r.at].field || "");
      const next = main.find((m) => m.y > r.y && same(m)), last = [...main].reverse().find((m) => m.y < r.y && same(m)), before = rows[i - 1];
      if (words && next && next.y - r.y < 1.4 * r.size && !(last && r.y - last.y < next.y - r.y)) r.of = next;
      else if (words && last && r.y - last.y < 1.8 * r.size && (last.row[r.at] || !next || next.row[r.at] || r.y - last.y <= next.y - r.y)) r.of = last;
      else if (words && before?.of && before.at === r.at && r.y - before.y < 1.5 * r.size && before.of.y < r.y) r.of = before.of;
      else if (words && next && !next.row[r.at] && next.y - r.y < 2.4 * r.size) r.of = next;
      if (r.of) { (r.of.extra ??= []).push(r); r.cells.forEach((c) => used.add(c)); return; }
      if (!/^(\d{1,3}|page \d+|עמוד \d+)$/i.test(r.row[r.at])) held.push(r); // else a page number
    });
    // lines after the last row are not headings of this table: they stay for the layout reader
    for (const r of kept) {
      if (r.extra) { const lines = [...r.extra.filter((x) => x.y < r.y), { row: r.row }, ...r.extra.filter((x) => x.y > r.y)], at = r.extra[0].at; r.row[at] = lines.map((x) => x.row[at]).filter(Boolean).join(" "); }
      r.table.rows.push(r.row); r.cells.forEach((c) => used.add(c));
    }
    rest.push(cells.filter((c) => !used.has(c)));
  }
  return { tables: tables.filter((t) => t.rows.length > 2).map(({ name, rows }) => ({ name, rows })), rest };
}

/* ---- layouts ---- */
const SKU = /(?:\b(?:art(?:icle)?|item|ref(?:erence)?|sku|code|cod|model|nr|no|bestell(?:nummer)?)\b\.?|מק"ט|קוד|מס' פריט)\s*(?:no\.?|nr\.?|number|#)?\s*[:.#]?\s*([A-Z0-9][A-Z0-9./-]*\d[A-Z0-9./-]*)/i;
const BARE_SKU = /^(?!\d+(?:[x×]\d+)+$)(?=.*\d{3})[A-Z]{0,6}[-.]?\d[A-Z0-9./-]{2,18}$/i;
const PRICE = /(?:[€$£₪]|\b(?:EUR|USD|GBP|ILS|NIS|CHF|SEK|DKK)\b|ש"ח)\s*\d[\d.,]*|(?<![\w.-])\d[\d.,]*(?:\s*,-)?\s*(?:[€$£₪]|\b(?:EUR|USD|GBP|ILS|NIS|CHF|SEK|DKK)\b|ש"ח)(?!\s*\d)/i;
const sized = (text, unit) => { const s = readSizeText(text, unit), n = Object.values(s).filter((v) => v >= 3).length; return n > 1 ? s : null; };
/* A price is not a size and a size is not an item number. */
const said = (text, unit) => ({ size: sized(text.replace(PRICE, " "), unit), price: PRICE.exec(text)?.[0] || "", sku: SKU.exec(text)?.[1] || (BARE_SKU.test(text) ? text : "") });

/** The unit the document states once for all its sizes, or "". */
export function statedUnit(text) {
  const m = /(?:dimensions?|measurements?|sizes?|ma(?:ß|ss)e|mesures|dimensioni|misure|medidas|מידות|מידה)[^.\n]{0,40}?(?:\b(?:in|en)\s+|\(|:\s*|ב-?)\s*(mm|cm|millimet(?:er|re)s?|centimet(?:er|re)s?|inch(?:es)?|ס"מ|מ"מ|סמ|ממ)(?![\p{L}])/iu.exec(normalizeText(text));
  if (!m) return "";
  const u = m[1].toLowerCase();
  return /^m[im]|^מ"?מ/.test(u) ? "mm" : /^c|^ס/.test(u) ? "cm" : /^inch/.test(u) ? "in" : unitFactor(u) ? u : "";
}
/* cells that stand together: under one another, or side by side on one line */
export function blocksOf(cells) {
  const parent = cells.map((_, i) => i), root = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const sorted = cells.map((c, i) => [c, i]).sort((a, b) => a[0].y - b[0].y);
  for (let a = 0; a < sorted.length; a++) for (let b = a + 1; b < sorted.length; b++) {
    const [p, i] = sorted[a], [q, j] = sorted[b], down = q.y - p.y, size = Math.max(p.size, q.size);
    if (down > 2.2 * size) break;
    const across = Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0);
    if (down < 0.4 * size ? across > -1.6 * size : across > 0 && down < 1.9 * size) parent[root(j)] = root(i);
  }
  const groups = new Map();
  cells.forEach((c, i) => { const r = root(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(c); });
  return [...groups.values()].map((list) => ({ lines: linesOf(list).map((l) => ({ y: l.y, size: Math.max(...l.cells.map((c) => c.size)), text: (l.cells.some((c) => HEBREW.test(c.text)) ? [...l.cells].reverse() : l.cells).map((c) => c.text).join("  ") })),
    x0: Math.min(...list.map((c) => c.x0)), x1: Math.max(...list.map((c) => c.x1)), y0: Math.min(...list.map((c) => c.y)), y1: Math.max(...list.map((c) => c.y)) }));
}
const HEADING = /^(?:dimensions?|measurements?|sizes?|details|materials?|finishes|מידות|מידה|פרטים)\s*:?$/i;
const wordy = (text) => !HEADING.test(text.trim()) && /\p{L}{3}/u.test(text.replace(/\b(?:mm|cm|inch|kg|lbs)\b/gi, "")) && text.length < 90 && !/[.!?]\s+\p{Lu}/u.test(text) && !/https?:|www\.|@/.test(text);
/** One page's products as raw fields for makeProduct(). */
export function layoutProducts(cells, o = {}) {
  const blocks = blocksOf(cells), out = [];
  // the largest words of the page: the series its pieces belong to
  const top = cells.reduce((a, b) => (!a || b.size > a.size ? b : a), null), middle = cells.map((c) => c.size).sort((a, b) => a - b)[cells.length >> 1], series = top && top.size > middle * 1.6 && wordy(top.text) ? top.text : "";
  const nameIn = (lines) => { const own = lines.filter((l) => wordy(l.text) && !PACKING.test(l.text) && !said(l.text, o.unit).size && !SKU.test(l.text) && !(l.text.replace(PRICE, "").trim().length < 3)); return own.length ? own.reduce((a, b) => (b.size > a.size + 0.4 ? b : a)) : null; };
  for (const b of blocks) {
    const marks = b.lines.map((l) => ({ ...l, ...said(l.text, o.unit) })), hits = marks.filter((l) => !PACKING.test(l.text) && !PARTIAL.test(l.text) && l.size && typeof l.size === "object");
    if (b.lines.some((l) => PACKING.test(l.text)) && !hits.length) continue;
    const whole = !hits.length && sized(b.lines.map((l) => l.text.replace(PRICE, " ")).join(" · "), o.unit); // Width / Depth / Height on their own lines
    if (!hits.length && !whole) continue;
    // the title may stand apart, over a picture
    let name = nameIn(b.lines);
    const above = blocks.filter((x) => x !== b && x.y1 < b.y0 && Math.min(x.x1, b.x1) > Math.max(x.x0, b.x0) && nameIn(x.lines)).sort((p, q) => q.y1 - p.y1)[0];
    const title = above && nameIn(above.lines), body = b.lines[b.lines.length - 1].size;
    if (title && (!name || title.size > name.size + 1.5) && b.y0 - above.y1 < 420) name = name && name.size > body + 0.4 ? name : title;
    if (!name) continue;
    const clean = (s) => s.replace(PRICE, " ").replace(SKU, " ").replace(/\s+/g, " ").replace(/^[\s·|,;:–-]+|[\s·|,;:–-]+$/g, "").trim();
    const common = { price: marks.find((l) => l.price)?.price || "", sku: marks.find((l) => l.sku && !l.size)?.sku || "" }, note = b.lines.map((l) => l.text).join(" · ").slice(0, 1200);
    if (hits.length < 2) { out.push({ name: clean(name.text), ...(series && series !== name.text && { series }), ...common, dims: hits[0]?.size || whole, note }); continue; }
    hits.forEach((l) => { // one name, several sizes: each line is a product
      const i = marks.indexOf(l), near = marks.slice(i + 1).findIndex((x) => x.size && typeof x.size === "object"), own = marks.slice(i, near < 0 ? marks.length : i + 1 + near);
      const label = clean(l.text).replace(/\d+(?:[.,]\d+)?\s*(?:mm|cm|m|in|"|ס"מ|מ"מ)?\s*[x×*✕]\s*[\dx×*✕.,\s]+(?:mm|cm|in|"|ס"מ|מ"מ)?/gi, " ").replace(/\s+/g, " ").trim();
      out.push({ name: clean(name.text) + (label && label !== clean(name.text) && label.length < 40 && /\p{L}{3}/u.test(label) ? " · " + label : ""), series: clean(name.text), price: own.find((x) => x.price)?.price || common.price, sku: own.find((x) => x.sku)?.sku || "", dims: l.size, note });
    });
  }
  return out;
}

/* ---- spec sheets ----
   A title, the size under names of its own ("Diameter  Ø500 mm"), and a priced
   article for every finish. */
const PACKING = /\b(?:box(?:es)?|pack(?:ag\w*|ing)|carton|colli|shipping|gross|net|weight|volume|cbm|verpackung|karton|emballage|imballo|embalaje)\b|אריזה|קרטון|משקל|נפח/i;
const PARTIAL = /\b(?:seat|sitz|assise|arm|armrest|leg|tray|table ?top|clearance|under|back|inside|internal|mattress|sleeping|thickness|cushions?|pillows?)\b|מושב|משענת|רגל|פנימי|מזרן|עובי/i;
const ARTICLE = /^(?=[A-Z0-9./-]*\d)(?=[A-Z0-9./-]*[A-Z])[A-Z0-9]{2,}(?:[-./][A-Z0-9]+)*$|^\d{5,}$/;
const AMOUNT = /^(?:[€$£₪]\s*)?\d{1,3}(?:[.,'\s]\d{3})*(?:[.,]\d{2}|,-)?(?:\s*[€$£₪])?$|^\d{2,6}(?:[.,]\d{2})?$/;
/* No size in words, only on the drawing: "211cm / 83\"" beside "90cm / 35½\"" is
   the plan's width and depth, and the largest of the other marks the height. */
const MARK = /^(\d{2,3}(?:[.,]\d)?)\s*cm(?:\s*\/\s*\d[\d\s½¼¾⅛⅜⅝⅞/]*["”]?)?$/i;
function drawnSize(lines) {
  const marks = lines.map((l) => l.cells.map((c) => MARK.exec(c.text)).filter(Boolean).map((m) => Number(m[1].replace(",", ".")))), at = marks.findIndex((m) => m.length === 2);
  if (at < 0) return null;
  const [w, d] = marks[at], up = marks.flatMap((m, i) => (i === at ? [] : m));
  return { w, d, ...(up.length && { h: Math.max(...up) }) };
}
const TAXED = /\bincl|inkl|\bttc\b|with vat|כולל מע/i, UNTAXED = /\bex(?:cl)?\b|exkl|\bht\b|zzgl|לפני מע|לא כולל/i;

/** One page -> { raws, rest: the cells of the parts that are no spec sheet }. */
export function specSheets(cells, o = {}) {
  const lines = linesOf(cells), raws = [], rest = [];
  const body = [...cells].map((c) => c.size).sort((a, b) => a - b)[cells.length >> 1] || 8;
  const titled = (l, i) => { const c = l.cells[0]; return c.size >= body * 1.25 && wordy(c.text) && !PACKING.test(c.text) && !ARTICLE.test(c.text) && !l.cells.some((x) => AMOUNT.test(x.text)) && !(i && lines[i - 1].cells[0].size >= c.size - 0.3 && l.y - lines[i - 1].y < 2 * c.size); };
  const starts = lines.map((l, i) => (titled(l, i) ? i : -1)).filter((i) => i >= 0);
  if (!starts.length) return { raws, rest: cells };
  if (starts[0] > 0) rest.push(...lines.slice(0, starts[0]).flatMap((l) => l.cells));
  starts.forEach((from, k) => {
    const part = lines.slice(from, starts[k + 1] ?? lines.length), title = part[0].cells[0].text, dims = {}, articles = [], heads = [];
    let packed = null;
    for (const l of part.slice(1)) {
      const pack = l.cells.find((c) => PACKING.test(c.text));
      if (pack && l.cells.length > 1 && !/\d/.test(pack.text) && !l.cells.some((c) => /\d/.test(c.text))) packed = { x0: Math.min(...l.cells.map((c) => c.x0)) - 4, y: l.y }; // the titles of a packing table
      const open = packed && l.y - packed.y < 90 ? l.cells.filter((c) => c.x0 < packed.x0) : l.cells;
      const text = open.map((c) => c.text).join(" ").replace(/[Øø⌀]\s*(?=\d)/g, "");
      if (text && !PACKING.test(text) && !PARTIAL.test(text)) for (const [f, v] of Object.entries(/\d/.test(text) ? readSizeText(text, o.unit) : {})) if (v >= 1) dims[f] ??= v;
      if (l.cells.some((c) => TAXED.test(c.text) || UNTAXED.test(c.text) || /price|preis|prix|prezzo|precio|מחיר/i.test(c.text))) heads.splice(0, heads.length, ...l.cells);
      const code = open.find((c) => ARTICLE.test(c.text)), money = open.filter((c) => c !== code && AMOUNT.test(c.text));
      if (!code || !money.length) continue;
      const over = (c) => heads.find((h) => Math.min(h.x1, c.x1) > Math.max(h.x0, c.x0) - 8), paid = money.find((c) => TAXED.test(over(c)?.text || "")) || money.find((c) => !UNTAXED.test(over(c)?.text || "")) || money[0];
      const label = open.filter((c) => c !== code && !money.includes(c)).map((c) => c.text).join(" ").trim();
      articles.push({ sku: code.text, price: paid.text, currency: readCurrency(paid.text) || readCurrency(over(paid)?.text), label });
    }
    if (!articles.length) { rest.push(...part.flatMap((l) => l.cells)); return; }
    const drawn = Object.keys(dims).length ? null : drawnSize(part), size = drawn || dims;
    const note = part.filter((l) => !l.cells.some((c) => PACKING.test(c.text) || sized(c.text, o.unit))).slice(0, 40).map((l) => l.cells.map((c) => c.text).join(" ")).join(" · ").slice(0, 1200);
    for (const { label, currency, ...a } of articles) {
      const same = !label || title.toLowerCase().includes(label.toLowerCase());
      raws.push({ ...a, name: same ? title : label.toLowerCase().includes(title.toLowerCase()) ? label : title + " · " + label, series: title, color: same ? "" : label, ...(currency && { currency }), ...(drawn && { sizeFrom: "drawing" }), dims: size, note });
    }
  });
  return { raws, rest };
}

/** open(bytes) -> a pdf.js document. -> { tables, raws, unit, currency } or { scanned: true }.
 *  reader() -> js/catalog/ocr.js, asked for only when the pages hold no text; then `seen` = { pages, of }. */
export async function readPdf(bytes, { open, reader, progress = () => {}, pause = () => new Promise((r) => setTimeout(r, 0)) }) {
  const doc = await open(bytes), pages = [], words = [];
  let seen = false, count = 0;
  try {
    const n = Math.min(doc.numPages, MAX_PDF_PAGES);
    count = doc.numPages;
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i), view = page.getViewport({ scale: 1 });
      const cells = pageCells(await page.getTextContent(), view.height);
      pages.push(cells); words.push(cells.map((c) => c.text).join(" "));
      page.cleanup?.(); progress(i, n);
      if (i % 5 === 0) await pause();
    }
    if (reader && words.join("").replace(/\s/g, "").length < 20) {
      seen = true; pages.length = words.length = 0;
      const ocr = await reader(), last = Math.min(n, MAX_SCANNED_PAGES);
      try {
        for (let i = 1; i <= last; i++) {
          progress(i, last, true);
          const page = await doc.getPage(i), cells = pageCells(await ocr.read(page), page.getViewport({ scale: 1 }).height);
          pages.push(cells); words.push(cells.map((c) => c.text).join(" "));
          page.cleanup?.();
        }
      } finally { await ocr.close(); }
    }
  } finally { await (doc.destroy || doc.loadingTask?.destroy)?.call(doc.destroy ? doc : doc.loadingTask); }
  const text = words.join("\n"), unit = statedUnit(text);
  if (text.replace(/\s/g, "").length < 20) return { scanned: true };
  const { tables, rest } = pdfTables(pages), raws = (tables.length ? rest : pages).flatMap((cells) => { const sheet = specSheets(cells, { unit }); return [...sheet.raws, ...layoutProducts(sheet.rest, { unit })]; });
  const currency = readCurrency((/[€$£₪]|\b(?:EUR|USD|GBP|ILS|NIS|CHF|SEK|DKK)\b|ש"ח/.exec(text) || [])[0]) || "";
  return { tables, raws, unit, currency, ...(seen && { seen: { pages: pages.length, of: count } }) };
}
