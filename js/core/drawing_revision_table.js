/* The revision table and the title block's REV are one fact. The last row
   carries no letter of its own: it prints doc.title.revision, so editing REV
   in the title block, or adding a row here, can never leave the two saying
   different things. Earlier rows keep the letter they were issued with. */
import { TEXT_SIZES, line, rect, sheetFrame, text } from "../cad_sheet.js";
import { sheetTextWidth } from "../cad_sheet/title.js";

const LETTERS = [..."ABCDEFGHJKLMNPRTUVWY"];                      // ASME Y14.35 skips I, O, Q, S, X, Z

/** The revision after this one: B after A, AA after Y, 3 after 2, 02 after 01. */
export function nextRevision(revision) {
  const current = String(revision ?? "").trim().toUpperCase();
  if (!current || current === "-") return "A";
  if (/^\d+$/.test(current)) return String(Number(current) + 1).padStart(current.length, "0");
  const digits = current.match(/^(.*\D)(\d+)$/);
  if (digits) return digits[1] + String(Number(digits[2]) + 1).padStart(digits[2].length, "0");
  const codes = [...current].map((char) => LETTERS.indexOf(char));
  if (codes.includes(-1)) return current + "1";
  let i = codes.length - 1;
  while (i >= 0 && ++codes[i] === LETTERS.length) codes[i--] = 0;
  return (i < 0 ? "A" : "") + codes.map((code) => LETTERS[code]).join("");
}

export const revisionTable = (doc) => (Array.isArray(doc?.annotations) ? doc.annotations : []).find((item) => item?.kind === "revisionTable") || null;

/** Rows as printed, oldest first, the last one tied to the title block. */
export function revisionRows(doc) {
  const saved = revisionTable(doc)?.rows, rows = Array.isArray(saved) ? saved.filter(Boolean) : [];
  return rows.map((row, index) => ({ ...row, rev: index === rows.length - 1 ? String(doc.title?.revision || "A") : String(row.rev || "") }));
}

/* Every edit writes both sides at once. `doc` is the live document; the caller
   has already opened the undo step. */
export function addRevision(doc, { rev, zone = "", description = "", date = "", by = "" }, id) {
  const next = String(rev ?? "").trim() || nextRevision(doc.title?.revision);
  let table = revisionTable(doc);
  if (!table) (doc.annotations ||= []).push(table = { id, kind: "revisionTable", x: null, y: null, rows: [] });
  else if (table.rows.length) table.rows.at(-1).rev = String(doc.title?.revision || "A");
  if (table.rows.some((row) => row.rev && row.rev === next)) throw Object.assign(new Error("revisionRepeat"), { code: "revisionRepeat" });
  table.rows.push({ rev: next, zone, description, date, by });
  (doc.title ||= {}).revision = next;
  return table;
}

export function updateRevision(doc, index, { rev, ...fields }) {
  const rows = revisionTable(doc)?.rows, row = rows?.[index];
  if (!row) return false;
  const next = String(rev ?? "").trim() || revisionRows(doc)[index].rev;
  if (revisionRows(doc).some((other, i) => i !== index && other.rev === next)) throw Object.assign(new Error("revisionRepeat"), { code: "revisionRepeat" });
  Object.assign(row, fields, { rev: next });
  if (index === rows.length - 1) (doc.title ||= {}).revision = next;
  return true;
}

export function removeRevision(doc, index) {
  const table = revisionTable(doc);
  if (!table?.rows[index]) return false;
  const last = index === table.rows.length - 1;
  table.rows.splice(index, 1);
  if (!table.rows.length) doc.annotations = doc.annotations.filter((item) => item !== table);
  else if (last) doc.title.revision = table.rows.at(-1).rev;
  return true;
}

const ROW = 5.4, COLUMNS = [["zone", "ZONE", 6], ["rev", "REV", 6], ["description", "DESCRIPTION", 44], ["date", "DATE", 16], ["by", "BY", 14]];

/** The table in the top right corner of the frame, or where it was dragged. */
export function revisionTableItems(doc) {
  const table = revisionTable(doc), rows = revisionRows(doc);
  if (!rows.length) return null;
  const size = TEXT_SIZES.meta, columns = COLUMNS.filter(([key]) => key !== "zone" || rows.some((row) => row.zone));
  const widths = columns.map(([key, caption, least]) => Math.max(least, sheetTextWidth(caption, size), ...rows.map((row) => sheetTextWidth(row[key], size))) + 3);
  const w = widths.reduce((sum, width) => sum + width, 0), h = ROW * (rows.length + 1), frame = sheetFrame(doc);
  const x = Number.isFinite(table.x) ? table.x : frame.x1 - w, y = Number.isFinite(table.y) ? table.y : frame.y0;
  const items = [rect(x, y, w, h, "frame", { fill: "#ffffff" })];
  let left = x;
  columns.forEach(([key, caption], column) => {
    if (column) items.push(line(left, y, left, y + h, "frame"));
    items.push(text(left + 1.5, y + ROW - 1.6, caption, { size: TEXT_SIZES.meta, weight: "600", color: "#6b7280" }));
    rows.forEach((row, i) => { if (row[key]) items.push(text(left + 1.5, y + ROW * (i + 2) - 1.6, String(row[key]), { size })); });
    left += widths[column];
  });
  for (let i = 1; i <= rows.length; i++) items.push(line(x, y + ROW * i, x + w, y + ROW * i, i === 1 ? "frame" : "thin"));
  return { items, x, y, w, h, rowAt: (py) => { const i = Math.floor((py - y) / ROW) - 1; return i >= 0 && i < rows.length ? i : -1; } };
}

/** The paper an undragged table takes, for the automatic view layout. */
export function automaticRevisionBox(doc) {
  const table = revisionTable(doc);
  if (!table || Number.isFinite(table.x) || Number.isFinite(table.y)) return null;
  const built = revisionTableItems(doc);
  return built && { x: built.x, y: built.y, w: built.w, h: built.h };
}
