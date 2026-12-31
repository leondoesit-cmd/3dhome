/* Reads the files makers and shops send: CSV and TSV in any delimiter and the
   usual encodings, Excel (.xlsx), XML feeds. Gives plain rows and trees; what
   they mean is js/catalog/fields.js. No DOM, so Node and the relay run it. */
import { readZip } from "../core/mesh_formats.js";
import { decodeEntities } from "../prodsize.js";

export class CatalogError extends Error { constructor(code, detail = "") { super(code + (detail ? ": " + detail : "")); this.name = "CatalogError"; this.code = code; this.detail = detail; } }
export const MAX_ROWS = 20000, MAX_COLS = 200, MAX_TABLE_BYTES = 60 * 1024 * 1024;

/* UTF-8 or UTF-16 by the byte order mark; a file that is not valid UTF-8 is
   from an older Excel: Hebrew Windows when it has Hebrew letters there, else
   Western. */
export function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { /* an older encoding */ }
  const hebrew = new TextDecoder("windows-1255").decode(bytes);
  return (hebrew.match(/[א-ת]{2,}/g) || []).length > 2 ? hebrew : new TextDecoder("windows-1252").decode(bytes);
}

export function guessDelimiter(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 12);
  let best = ",", most = 0;
  for (const d of [",", ";", "\t", "|"]) {
    const counts = lines.map((l) => l.replace(/"(?:[^"]|"")*"/g, "").split(d).length - 1), least = Math.min(...counts);
    const score = least * 10 + counts.filter((c) => c === counts[0]).length;
    if (counts[0] && score > most) { most = score; best = d; }
  }
  return best;
}
export function parseDelimited(text, delimiter = guessDelimiter(text)) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  const endCell = () => { if (row.length < MAX_COLS) row.push(cell.trim()); cell = ""; };
  const endRow = () => { endCell(); if (row.some(Boolean)) rows.push(row); row = []; };
  text = text.replace(/^\ufeff/, "");
  for (let i = 0; i < text.length && rows.length < MAX_ROWS; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ""; } // 80" in the middle of a cell is an inch mark
    else if (c === delimiter) endCell();
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; endRow(); }
    else cell += c;
  }
  if (cell || row.length) endRow();
  return rows;
}

/* ---- XML: { name, attrs, children, text } ---- */
export function parseXML(source) {
  const root = { name: "", attrs: {}, children: [], text: "" }, stack = [root];
  const token = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[?!][^>]*>|<(\/?)([\w:.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
  for (let m; (m = token.exec(source));) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[6] !== undefined) top.text += decodeEntities(m[6]);
    else if (m[3]) {
      if (m[2]) { while (stack.length > 1 && stack.pop().name !== m[3]); continue; }
      const node = { name: m[3], attrs: {}, children: [], text: "" };
      for (const a of (m[4] || "").matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs[a[1]] = decodeEntities(a[2] ?? a[3]);
      top.children.push(node);
      if (!m[5]) { stack.push(node); if (stack.length > 200) throw new CatalogError("bad-xml"); }
    }
  }
  return root;
}
export function xmlFind(node, name, out = []) {
  for (const child of node.children) { if (child.name === name) out.push(child); xmlFind(child, name, out); }
  return out;
}

/* ---- Excel ---- */
const colIndex = (ref) => { let n = 0; for (const c of /^[A-Z]*/.exec(ref)[0]) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
const textOf = (node) => xmlFind(node, "t").map((t) => t.text).join("");

/** -> [{ name, rows, links }]; links[row][col] is the address behind a cell. */
export async function readXlsx(bytes) {
  let files;
  try { files = await readZip(bytes, (n) => /^xl\/.*\.(xml|rels)$/.test(n) && !/drawing|theme|styles/.test(n), { maxBytes: 200 * 1024 * 1024 }); }
  catch (error) { throw new CatalogError(error.code === "too-large" ? "too-large" : "bad-xlsx"); }
  const xml = (path) => (files.has(path) ? parseXML(new TextDecoder().decode(files.get(path))) : null);
  const book = xml("xl/workbook.xml");
  if (!book) throw new CatalogError("bad-xlsx");
  const relations = (path) => Object.fromEntries((xml(path) ? xmlFind(xml(path), "Relationship") : []).map((r) => [r.attrs.Id, r.attrs.Target]));
  const shared = xml("xl/sharedStrings.xml"), strings = shared ? xmlFind(shared, "si").map((si) => (textOf(si))) : [];
  const targets = relations("xl/_rels/workbook.xml.rels"), sheets = [];
  for (const s of xmlFind(book, "sheet")) {
    if (s.attrs.state && s.attrs.state !== "visible") continue;
    const target = String(targets[s.attrs["r:id"]] || ""), path = target.startsWith("/") ? target.slice(1) : "xl/" + target, sheet = xml(path);
    if (!sheet) continue;
    const rows = [], links = [], outside = relations(path.replace(/([^/]+)$/, "_rels/$1.rels"));
    for (const r of xmlFind(sheet, "row").slice(0, MAX_ROWS)) {
      const at = (Number(r.attrs.r) || rows.length + 1) - 1, row = [];
      if (at >= MAX_ROWS) break;
      for (const c of r.children) {
        if (c.name !== "c") continue;
        const col = c.attrs.r ? colIndex(c.attrs.r) : row.length, v = c.children.find((x) => x.name === "v")?.text ?? "";
        if (col >= MAX_COLS) continue;
        row[col] = (c.attrs.t === "s" ? strings[Number(v)] ?? "" : c.attrs.t === "inlineStr" ? textOf(c) : c.attrs.t === "e" ? "" : v).trim();
      }
      rows[at] = Array.from(row, (x) => x ?? "");
    }
    for (const h of xmlFind(sheet, "hyperlink")) {
      const ref = String(h.attrs.ref || "").split(":")[0], url = outside[h.attrs["r:id"]], row = Number(/\d+$/.exec(ref)?.[0]) - 1;
      if (url && row >= 0) (links[row] ||= [])[colIndex(ref)] = url;
    }
    // a merged cell holds its value for all the rows it covers (a series name)
    for (const m of xmlFind(sheet, "mergeCell").slice(0, 5000)) {
      const [a, b] = String(m.attrs.ref || "").split(":"), r0 = Number(/\d+$/.exec(a || "")?.[0]) - 1, r1 = Number(/\d+$/.exec(b || "")?.[0]) - 1, c = colIndex(a || "");
      for (let r = r0 + 1; r <= r1 && r < rows.length; r++) if (rows[r] && !rows[r][c]) rows[r][c] = rows[r0]?.[c] || "";
    }
    const kept = [], keptLinks = [];
    rows.forEach((row, i) => { if (row?.some(Boolean)) { kept.push(Array.from(row, (x) => x ?? "")); keptLinks.push(links[i] || []); } });
    if (kept.length) sheets.push({ name: s.attrs.name || "", rows: kept, links: keptLinks });
  }
  return sheets;
}
