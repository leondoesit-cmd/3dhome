/* Hardware prices imported from a supplier's CSV (article, price, currency,
   date, optional supplier), kept on this machine like the price book. Quotes and hardware lists
   use an imported price when the article has one. */

const STORE = "modelforge.cabinet.hwprices";
export const OLD_AFTER_DAYS = 180;
const LOCAL = ["", "ILS", "NIS", "₪"];
let cache = null;

export function parseCSVRows(text) {
  const src = String(text || "").replace(/^﻿/, "");
  const delim = (src.split(/\r?\n/)[0].match(/;/g) || []).length > (src.split(/\r?\n/)[0].match(/,/g) || []).length ? ";" : ",";
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim()));
}

function isoDate(value) {
  const s = String(value || "").trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/), y, mo, d;
  if (m) [, y, mo, d] = m;
  else if ((m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/))) [, d, mo, y] = m;
  else return null;
  const date = new Date(Date.UTC(+y, +mo - 1, +d));
  if (date.getUTCMonth() !== +mo - 1) return null;
  return date.toISOString().slice(0, 10);
}

/* → {prices: {article: {price, currency, date}}, errors: [{line, code}]}.
   A header row (price column not a number) is skipped. */
export function parsePriceCSV(text) {
  const rows = parseCSVRows(text), prices = {}, errors = [];
  rows.forEach((r, i) => {
    const article = (r[0] || "").trim(), raw = (r[1] || "").trim().replace(/[₪\s]/g, "").replace(/^(\d+),(\d{1,2})$/, "$1.$2");
    const price = Number(raw);
    if (i === 0 && !Number.isFinite(price)) return;
    if (!article) return errors.push({ line: i + 1, code: "article" });
    if (!raw || !Number.isFinite(price) || price < 0) return errors.push({ line: i + 1, code: "price" });
    const date = (r[3] || "").trim() ? isoDate(r[3]) : "";
    if (date === null) return errors.push({ line: i + 1, code: "date" });
    prices[article] = { price, currency: (r[2] || "").trim().toUpperCase(), date };
    if (r[4]?.trim()) prices[article].supplier = r[4].trim();
  });
  return { prices, errors };
}

function load() {
  if (cache) return cache;
  cache = { prices: {}, rates: {} };
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(STORE) || "null");
    if (v && typeof v.prices === "object") cache = { prices: v.prices, rates: v.rates || {} };
  } catch { /* a damaged price list is simply not used */ }
  return cache;
}
function save() {
  try { globalThis.localStorage?.setItem(STORE, JSON.stringify(cache)); } catch { /* private mode: kept for this session */ }
}
export function priceList() { return load(); }
export function importPrices(prices) { Object.assign(load().prices, prices); save(); }
export function clearPrices() { cache = { prices: {}, rates: {} }; save(); }
export function setRate(currency, rate) {
  if (rate > 0) load().rates[currency] = rate; else delete load().rates[currency];
  save();
}

/* What one unit of this article costs in the quote's currency, and why.
   status: "imported" | "old" | "undated" | "rate" (foreign currency without a
   rate, not used) | "missing". */
export function priceInfo(key, fallback, now = Date.now()) {
  const list = load(), row = list.prices[key];
  if (!row) return { unit: fallback, status: "missing" };
  const local = LOCAL.includes(row.currency), rate = local ? 1 : list.rates[row.currency];
  if (!rate) return { unit: fallback, status: "rate", row };
  const unit = row.price * rate;
  if (!row.date) return { unit, status: "undated", row };
  const age = (now - Date.parse(row.date)) / 86400000;
  return { unit, status: age > OLD_AFTER_DAYS ? "old" : "imported", row };
}
export function hasImportedPrices() { return Object.keys(load().prices).length > 0; }
