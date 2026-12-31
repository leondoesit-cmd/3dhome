/* A catalogue product put into the plan: the piece of the app that stands for
   it, at the product's own size and colour, with what is needed to buy the
   original kept on the piece (`it.product`). No DOM and no three. */
import { DEFAULT_FX } from "../quant/settings.js";

const HEX = /^#[0-9a-f]{6}$/i;
const line = (v, max) => (typeof v === "string" || typeof v === "number" ? String(v).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max) : "");
/* Only a plain web address is ever kept: it ends up in links and pictures. */
export function webUrl(value, base) {
  try { const u = new URL(String(value || "").trim(), base || undefined); return /^https?:$/.test(u.protocol) && !u.username ? u.href.slice(0, 1000) : ""; } catch { return ""; }
}
const length = (v) => (Number.isFinite(v) && v >= 0.2 && v <= 2000 ? Math.round(v * 10) / 10 : null);

/** What a placed piece remembers of its product, checked field by field, or null. */
export function cleanProduct(raw) {
  if (!raw || typeof raw !== "object" || !/^p_[a-z0-9]{1,20}$/.test(raw.id || "")) return null;
  const out = { id: raw.id };
  for (const [key, max] of [["name", 160], ["sku", 60], ["gtin", 14], ["brand", 60], ["seller", 60], ["colorName", 60], ["material", 80]]) { const v = line(raw[key], max); if (v) out[key] = v; }
  if (!out.name && !out.sku) return null;
  for (const key of ["url", "image"]) { const v = webUrl(raw[key]); if (v) out[key] = v; }
  for (const key of ["w", "d", "h"]) { const v = length(raw[key]); if (v !== null) out[key] = v; }
  if (Number.isFinite(raw.price) && raw.price > 0 && raw.price < 1e8) { out.price = raw.price; if (/^[A-Z]{3}$/.test(raw.currency || "")) out.currency = raw.currency; }
  if (raw.stock === "out" || raw.stock === "in") out.stock = raw.stock;
  if (Number.isFinite(raw.at)) out.at = raw.at;
  return out;
}
/* The product fields of a saved piece: the catalogue product, and the page a
   real size was looked up on (js/ui_prodsize.js). */
export function savedProduct(it) {
  const product = cleanProduct(it.product), from = it.spec && typeof it.spec === "object" ? it.spec : null, spec = {};
  if (from) {
    for (const [key, max] of [["brand", 60], ["model", 80], ["query", 200], ["title", 200], ["host", 120]]) spec[key] = line(from[key], max);
    spec.url = webUrl(from.url);
    if (from.manual) spec.manual = true;
    for (const key of ["w", "d", "h"]) { const v = length(from[key]); if (v !== null) spec[key] = v; }
    if (Number.isFinite(from.at)) spec.at = from.at;
  }
  return { ...(product && { product }), ...(from && (spec.title || spec.query) && { spec }) };
}
export function cleanSize(raw) {
  if (!raw || typeof raw !== "object") return null;
  const size = {};
  for (const key of ["w", "d", "h"]) if (raw[key] != null) { const v = length(Number(raw[key])); if (v === null) return null; size[key] = v; }
  return Object.keys(size).length ? size : null;
}
export function cleanTraits(raw) {
  if (!raw || typeof raw !== "object") return null;
  const out = {}, product = cleanProduct(raw.product);
  if (HEX.test(raw.finishColor || "")) out.finishColor = raw.finishColor.toLowerCase();
  if (/^[\w-]{1,40}$/.test(raw.variant || "")) out.variant = raw.variant;
  if (product) out.product = product;
  return Object.keys(out).length ? out : null;
}

/** product -> { type, size, traits } for item.place; canColour(type) says
 *  whether the piece can take a colour of its own. */
export function presetFor(product, canColour = () => true) {
  if (!product?.type) return null;
  const size = cleanSize({ w: product.w, d: product.d, h: product.h });
  return { type: product.type, ...(size && { size }),
    traits: cleanTraits({ product, variant: product.variant, finishColor: product.color && canColour(product.type) ? product.color : undefined }) };
}

/* Presets an agent may name by product id (js/catalog/app_preset.js). */
const remembered = new Map();
export function rememberPreset(id, preset) {
  remembered.delete(id); remembered.set(id, preset);
  if (remembered.size > 500) remembered.delete(remembered.keys().next().value);
}
export const rememberedPreset = (id) => remembered.get(String(id)) || null;

/* The product the pointer is about to place. Kept next to S.placeType: it only
   counts while that same type is armed. */
let armed = null;
export const armPreset = (preset) => { armed = preset || null; };
export const placePreset = (type) => (armed && armed.type === type ? armed : null);
export const presetParams = (type) => { const p = placePreset(type); return p ? { ...(p.size && { size: p.size }), ...(p.traits && { traits: p.traits }) } : {}; };

/** The product's price in shekels (the app's price list is in shekels), or null. */
export function productPrice(it) {
  const p = it?.product;
  if (!p || !(p.price > 0)) return null;
  const rate = DEFAULT_FX[p.currency || "ILS"];
  return rate ? Math.round((p.price / rate) * 100) / 100 : null;
}
/** Sides of a placed piece that no longer have the product's size. */
export const changedSides = (it) => ["w", "d", "h"].filter((k) => it.product?.[k] != null && Math.abs(it[k] - it.product[k]) > 0.6);
