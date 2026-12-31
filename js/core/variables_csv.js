/* Variables and named dimensions as a spreadsheet file.
 *
 *   Name, Kind, Expression, Unit, Value
 *
 * Expression is what drives the number ("Width / 2", or "430" with unit "mm");
 * Value is the current result, for reading only. Import never touches the
 * document: it answers a plan (rows, errors, before and after values) worked
 * out on a copy, and applies only when every row is valid. */
import { collectSymbols, dimensionUnit, isValidName, nameAvailable, quantityUnitFactor, resolveEquations, symbolKind } from "../sketch_equations.js";
import { documentLengthUnit } from "./document_length_units.js";
import { parseSketchDimensionEntry } from "./sketch_dimension_entry.js";

export const CSV_ROW_LIMIT = 2000;
const COLUMNS = ["name", "kind", "expression", "unit", "value"];
const HEADERS = {
  name: ["name", "variable", "global variable", "שם", "משתנה"],
  kind: ["kind", "type", "סוג"],
  expression: ["expression", "equation", "formula", "value or expression", "ביטוי", "נוסחה", "משוואה", "ערך או ביטוי"],
  unit: ["unit", "units", "יחידה", "יחידות"],
  value: ["value", "result", "evaluates to", "ערך", "תוצאה"],
};
const KINDS = { length:["length","אורך"], angle:["angle","זווית"], number:["number","מספר"], variable: ["variable", "global variable", "var", "משתנה", "משתנה גלובלי"], dimension: ["dimension", "dim", "מידה"] };
const UNITS = { number:["number","מספר"], mm: ["mm", "מ\"מ", "מ״מ", "ממ"], cm: ["cm", "ס\"מ", "ס״מ", "סמ"], m: ["m", "מ'", "מ׳", "מטר"], in: ["in", "\"", "inch", "אינץ'", "אינץ׳"], ft: ["ft", "'"], deg: ["deg", "°", "מעלות"], rad: ["rad"] };
const lookupWord = (table, word) => Object.keys(table).find(key => table[key].includes(word));
const tidy = text => String(text ?? "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").replace(/\u00a0/g, " ").trim();
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const NUMBER_UNIT = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(mm|cm|in|ft|m|deg|rad)$/i;

/* ---- writing ---- */
/* A spreadsheet runs a cell that starts with = + - @ as a formula. Such text
   gets a leading ', which import removes again; a leading ' of its own is
   doubled the same way, so every text comes back as it was. */
function cell(text, delimiter) {
  let out = String(text ?? "");
  if (/^['=+\-@\t\r\n]/.test(out) && !NUMBER.test(out.replace(",", "."))) out = "'" + out;
  return out.includes(delimiter) || /["\r\n]|^\s|\s$/.test(out) ? '"' + out.replace(/"/g, '""') + '"' : out;
}

/* `decimalComma` writes the file a European spreadsheet expects: ; between
   cells and a decimal comma. The byte-order mark keeps Hebrew readable. */
export function exportVariablesCsv(def, { decimalComma = false, headers = ["Name", "Kind", "Expression", "Unit", "Value"], kinds = { variable: "Variable", dimension: "Dimension" } } = {}) {
  const delimiter = decimalComma ? ";" : ",", unit = documentLengthUnit(def.context?.units?.length);
  const number = value => { const text = String(value); return decimalComma && NUMBER.test(text) ? text.replace(".", ",") : text; };
  const round = value => Number.isFinite(Number(value)) ? String(Number(Number(value).toPrecision(12))) : "";
  const rows = [headers];
  const line = (name, kind, node, plainUnit = "") => {
    const {exprUnit, value, exprError} = node;
    const expr = String(node.expr ?? "").trim();
    const split = !exprUnit && NUMBER_UNIT.exec(expr.trim());
    const declared = exprUnit || (split ? split[2].toLowerCase() : !expr || NUMBER.test(expr) ? plainUnit : "");
    const factor = quantityUnitFactor("any", declared) || 1;
    const shown = value == null ? "" : round(value / factor);
    rows.push([name, kinds[kind] || kind, number(split ? split[1] : expr || shown), declared, exprError ? "" : number(shown)]);
  };
  for (const variable of def.variables || []) {
    line(variable.name, variable.exprUnit ? variable.kind || "length" : "variable", variable);
  }
  for (const [name, entry] of collectSymbols(def)) {
    if (entry.kind !== "dimension" || entry.node.driven) continue;
    line(name, "dimension", entry.node, dimensionUnit(entry.node) === "angle" ? "deg" : unit);
  }
  return "\ufeff" + rows.map(row => row.map(text => cell(text, delimiter)).join(delimiter)).join("\r\n") + "\r\n";
}

/* ---- reading ---- */
/* Excel saves "CSV" in the machine's own code page and "Unicode text" in
   UTF-16; only "CSV UTF-8" is UTF-8. */
export function decodeCsvBytes(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder("utf-16le").decode(data);
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder("utf-16be").decode(data);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(data); }
  catch { return new TextDecoder("windows-1255").decode(data); }
}

/* Rows of { line, cells }, quotes honoured. `line` is where the row starts. */
export function parseCsv(text) {
  let source = String(text ?? "").replace(/^\ufeff/, ""), first = 1, delimiter;
  const declared = /^sep=(.)\r?\n/i.exec(source);
  if (declared) { delimiter = declared[1]; source = source.slice(declared[0].length); first = 2; }
  else {
    const counts = { ",": 0, ";": 0, "\t": 0 };
    let quoted = false;
    for (const ch of source) {
      if (ch === '"') quoted = !quoted;
      else if (!quoted && ch === "\n" && Object.values(counts).some(Boolean)) break;
      else if (!quoted && ch in counts) counts[ch]++;
    }
    delimiter = counts["\t"] ? "\t" : counts[";"] ? ";" : ",";
  }
  const rows = [];
  let cells = [], value = "", quoted = false, wasQuoted = false, line = first, start = first, error = null;
  const endCell = () => { cells.push(value); value = ""; wasQuoted = false; };
  const endRow = () => { endCell(); if (cells.some(item => item.trim())) rows.push({ line: start, cells, error }); cells = []; error = null; };
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') { value += '"'; i++; }
      else if (ch === '"') quoted = false;
      else { if (ch === "\n") line++; value += ch; }
    } else if (ch === '"' && !value.trim() && !wasQuoted) { quoted = wasQuoted = true; value = ""; }
    else if (ch === delimiter) endCell();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[i + 1] === "\n") i++;
      endRow(); line++; start = line;
    } else if (wasQuoted) { if (ch.trim()) { error = "badQuote"; value += ch; } }
    else value += ch;
  }
  if (quoted) error = "openQuote";
  if (value || cells.length || error) endRow();
  return { rows, delimiter };
}

/* 1,5 is a number only where the file's own separator is not a comma.
   Returns { text } or { error }. */
function readNumber(text, delimiter) {
  if (/^[+-]?\d+,\d+$/.test(text)) return delimiter === "," ? { error: "ambiguousNumber" } : { text: text.replace(",", ".") };
  if (/^[+-]?\d{1,3}(?:[.,\s]\d{3})+[.,]?\d*$/.test(text) && /[,\s]/.test(text)) return { error: "ambiguousNumber" };
  return { text };
}

function readColumns(rows) {
  const heads = (rows[0]?.cells || []).map(text => { const word = tidy(text).toLowerCase(); return Object.keys(HEADERS).find(key => HEADERS[key].includes(word)); });
  // One recognised word can be a variable called "Unit"; a header has Name and more.
  if (heads.includes("name") && heads.filter(Boolean).length > 1) return { columns: heads, body: rows.slice(1) };
  const width = Math.max(0, ...rows.map(row => row.cells.length));
  return { columns: width >= 4 ? COLUMNS : ["name", "expression", "unit"], body: rows };
}

const unguard = text => /^'['=+\-@\t\r\n]/.test(text) ? text.slice(1) : text.replace(/^=/, "");

/* Everything the import would do, worked out on a copy of the document.
   `rows[].status`: add | change | same | error. Errors carry a code, and a
   detail where the evaluator has one. `ok` is false when anything is wrong. */
export function planVariablesImport(def, text) {
  const { rows: raw, delimiter } = parseCsv(text), { columns, body } = readColumns(raw);
  const trial = structuredClone({ variables: def.variables || [], sketches: def.sketches || [], context: def.context || {} });
  const oldErrors = new Set(resolveEquations(trial).errors.map(errorKey));
  const before = new Map([...collectSymbols(trial)].map(([name, entry]) => [name, { value: entry.node.value, error: entry.node.exprError }]));
  const seen = new Map(), rows = [], unit = documentLengthUnit(def.context?.units?.length);
  if (!body.length) return { rows, ok: false, error: "empty", trial, changes: 0, kept: [] };
  if (body.length > CSV_ROW_LIMIT) return { rows, ok: false, error: "tooMany", trial, changes: 0, kept: [] };
  for (const { line, cells, error } of body) {
    const at = Object.fromEntries(columns.map((key, index) => [key, key ? tidy(unguard(tidy(cells[index]))) : ""]));
    const row = { line, name: at.name || "", kind: "variable", expression: at.expression || "", status: "error" };
    rows.push(row);
    const fail = (code, detail) => { row.status = "error"; row.error = code; if (detail) row.detail = detail; };
    if (error) { fail(error); continue; }
    if (cells.slice(columns.length).some(cell => tidy(cell))) { fail("extraCells"); continue; }
    if (!row.name) { fail("noName"); continue; }
    const symbol = collectSymbols(trial).get(row.name), requested = at.kind ? lookupWord(KINDS, at.kind.toLowerCase()) : symbol?.kind || "variable";
    if (!requested) { fail("badKind"); continue; }
    const typed = ["length","angle","number"].includes(requested);
    const asked = typed ? "variable" : requested;
    const node = symbol?.node;
    const kind = typed ? requested : asked === "variable" ? node?.kind : undefined;
    row.kind = asked;
    if (seen.has(row.name)) { fail("duplicate", String(seen.get(row.name))); continue; }
    seen.set(row.name, line);
    if (!isValidName(row.name)) { fail("badName"); continue; }
    if (asked === "dimension" && symbol?.kind !== "dimension") { fail("noDimension"); continue; }
    if (asked === "variable" && symbol?.kind === "dimension") { fail("nameIsDimension"); continue; }
    if (!symbol && !nameAvailable(trial, row.name)) { fail("reserved"); continue; }
    if (symbol?.node.driven) { fail("driven"); continue; }
    const written = readNumber(at.expression || at.value || "", delimiter);
    if (written.error) { fail(written.error); continue; }
    if (!written.text) { fail("noValue"); continue; }
    let expr = written.text, exprUnit;
    const destination = asked === "dimension" ? dimensionUnit(node) : kind;
    if (at.unit) {
      const named = lookupWord(UNITS, at.unit.toLowerCase());
      if (!named || (destination && !quantityUnitFactor(destination, named))) { fail("badUnit"); continue; }
      if (kind || (asked === "dimension" && (!NUMBER.test(expr) || node.exprUnit))) exprUnit = named;
      else if (NUMBER.test(expr)) expr += named;
      else if (!at.expression || !/[\p{L}_]/u.test(expr)) expr = "(" + expr + ")*1" + named;
    }
    if (asked === "variable" && !at.unit) {
      if (node && (!typed || node.kind === kind)) exprUnit = node.exprUnit;
      else if (typed) exprUnit = kind === "length" ? "cm" : kind === "angle" ? "deg" : "number";
    }
    row.expression = expr;
    const old = node && String(node.expr ?? "").trim();
    row.before = before.get(row.name)?.value;
    if (asked === "dimension") {
      const literal = NUMBER_UNIT.exec(expr);
      try {
        // An existing expression carries its own unit through the shared editor parser.
        const symbols = collectSymbols(trial);
        const lookup = name => {
          const other = symbols.get(name)?.node;
          return other ? Number(other.value) || 0 : pending(body, columns, name) ? 1 : undefined;
        };
        const kindOf = name => symbols.has(name) ? symbolKind(symbols.get(name)) : destination;
        const entered = exprUnit ? {expr, exprUnit} : literal && !old ? { value: evaluateDimension(literal, node), expr: null }
          : parseSketchDimensionEntry(expr, node, unit, lookup, kindOf);
        const previousUnit = node.exprUnit;
        // An unchanged legacy expression in a full export still uses canonical units.
        const legacy = columns.includes("value") && !at.unit && !previousUnit && old === expr;
        node.exprUnit = legacy ? undefined : entered.exprUnit;
        if (entered.expr == null) { delete node.expr; node.value = entered.value; } else node.expr = entered.expr;
        row.status = previousUnit === node.exprUnit && String(node.expr ?? "").trim() === old && Math.abs(Number(row.before) - Number(node.value)) < 1e-9 ? "same" : "change";
      } catch (failure) { fail("badExpression", failure.message); }
    } else if (node) {
      row.status = sameExpression(old, expr) && node.exprUnit === exprUnit && node.kind === kind ? "same" : "change";
      if (row.status === "change") { row.previous = old; Object.assign(node, {expr, exprUnit, kind}); }
    } else { row.status = "add"; trial.variables.push({ id: "import:" + line, name: row.name, expr, exprUnit, kind }); }
  }
  const { errors } = resolveEquations(trial);
  // A refused second row for a name must not hide what the accepted one does.
  const after = collectSymbols(trial), named = new Map(rows.filter(row => row.status !== "error").map(row => [row.name, row])), affected = [];
  for (const [name, entry] of after) {
    const row = named.get(name), message = entry.node.exprError;
    if (row) {
      row.after = entry.node.value;
      if (message) Object.assign(row, { status: "error", error: /^Circular/.test(message) ? "cycle" : "badExpression", detail: message });
    } else if (message && !before.get(name)?.error) affected.push({ name, message });
    else if (!row && !message && Math.abs((Number(before.get(name)?.value) || 0) - (Number(entry.node.value) || 0)) > 1e-9) affected.push({ name, before: before.get(name)?.value, after: entry.node.value });
  }
  // A dimension without a name can be driven by a variable too.
  const sketchNames = new Map(trial.sketches.map(sketch => [sketch.id, sketch.name || sketch.id]));
  for (const issue of errors) if (!after.has(issue.name) && !oldErrors.has(errorKey(issue))) affected.push({ name: String(sketchNames.get(issue.sketchId) ?? issue.name), unnamed: true, message: issue.message });
  const ok = rows.every(row => row.status !== "error") && !affected.some(item => item.message);
  return { rows, ok, trial, affected, changes: rows.filter(row => ["add", "change"].includes(row.status)).length, kept: [...before.keys()].filter(name => !seen.has(name)) };
}

const errorKey = issue => (issue.sketchId ?? "") + "|" + issue.name;
const evaluateDimension = (literal, node) => parseSketchDimensionEntry(literal[0], node, "cm", () => undefined).value;
const pending = (body, columns, name) => { const at = columns.indexOf("name"); return body.some(row => tidy(row.cells[at]) === name); };
/* "430 mm" and "430mm" are one expression; so are 5 and 5.0. */
function sameExpression(a, b) {
  const plain = text => String(text ?? "").replace(/\s+/g, "");
  if (plain(a) === plain(b)) return true;
  return NUMBER.test(plain(a)) && NUMBER.test(plain(b)) && Number(a) === Number(b);
}

/* Write a valid plan onto the live document. The caller owns the undo step. */
export function applyVariablesImport(def, plan, newId) {
  if (!plan?.ok) return 0;
  const symbols = collectSymbols(def), trial = collectSymbols(plan.trial);
  let applied = 0;
  for (const row of plan.rows) {
    if (row.status !== "add" && row.status !== "change") continue;
    const source = trial.get(row.name).node, target = symbols.get(row.name)?.node;
    if (row.status === "add") (def.variables ||= []).push({ id: newId(), name: row.name, expr: source.expr, kind:source.kind, exprUnit:source.exprUnit });
    else if (row.kind === "variable") Object.assign(target, {expr:source.expr, kind:source.kind, exprUnit:source.exprUnit});
    else { target.exprUnit = source.exprUnit; if (source.expr == null) delete target.expr; else target.expr = source.expr; target.value = source.value; }
    applied++;
  }
  resolveEquations(def);
  return applied;
}

export const previewNumber = value => Number.isFinite(Number(value)) && value != null ? String(Number(Number(value).toPrecision(8))) : "";
