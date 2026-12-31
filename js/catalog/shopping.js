/* Catalogue prices stay in the shop currency. The furniture estimate uses the cost panel's ILS prices. */
import { itemPrice, flabel } from "../furniture_meta.js";
import { csvCell } from "../wall_schedule.js";
import { changedSides, webUrl } from "./placing.js";

/** Group catalogue purchases by product and unchosen pieces by furniture type. */
export function shoppingList(storeys) {
  const lines = new Map();
  const estimates = new Map();
  let unlinked = 0, estimateILS = 0;
  for (const { name, items, placeOf } of storeys) for (const it of items) {
    const place = placeOf?.(it) ?? name;
    const price = itemPrice(it);
    estimateILS += price;
    if (!it.product) {
      unlinked++;
      const group = estimates.get(it.type) || { type: it.type, qty: 0, total: 0, places: [], unit: price };
      group.qty++;
      group.total += price;
      if (group.unit !== price) group.unit = null;
      if (place && !group.places.includes(place)) group.places.push(place);
      estimates.set(it.type, group);
      continue;
    }
    const p = it.product, line = lines.get(p.id) || lines.set(p.id, { product: p, qty: 0, places: [], resized: 0, items: [] }).get(p.id);
    if ((p.at || 0) > (line.product.at || 0)) line.product = p; // the newest price known
    line.qty++; line.items.push(it);
    if (place && !line.places.includes(place)) line.places.push(place);
    if (changedSides(it).length) line.resized++;
  }
  const list = [...lines.values()].sort((a, b) => sellerOf(a.product).localeCompare(sellerOf(b.product)) || String(a.product.name).localeCompare(String(b.product.name)));
  const totals = new Map();
  for (const l of list) { l.total = l.product.price ? Math.round(l.product.price * l.qty * 100) / 100 : null; if (l.total) totals.set(l.product.currency || "", (totals.get(l.product.currency || "") || 0) + l.total); }
  return {
    lines: list, estimates: [...estimates.values()], estimateILS,
    totals: [...totals].map(([currency, total]) => ({ currency, total: Math.round(total * 100) / 100 })),
    unpriced: list.filter(l => !l.total).length, unlinked,
  };
}
export function sellerOf(p) {
  if (p.seller) return p.seller;
  if (p.url) try { return new URL(p.url).hostname.replace(/^www\./, ""); } catch { /* no address */ }
  return p.brand || "";
}
/** The product's own page, or a web search for it when the catalogue has no link. */
export function buyLink(p) {
  const url = webUrl(p.url);
  if (url) return { url, search: false };
  const words = [p.brand, p.gtin || p.sku, p.name].filter(Boolean).join(" ").slice(0, 200);
  return { url: "https://www.google.com/search?" + new URLSearchParams({ q: words }), search: true };
}
export function shoppingCSV(list, titles, missingProduct = "") {
  const rows = [titles, ...list.lines.map(({ product: p, qty, total, places }) => [p.name || "", p.brand || "", p.sku || "", p.gtin || "", sellerOf(p), qty, p.price ?? "", total ?? "", p.currency || "", p.w ?? "", p.d ?? "", p.h ?? "", p.colorName || "", places.join(", "), webUrl(p.url)])];
  for (const group of list.estimates || []) {
    rows.push([flabel(group.type) || group.type, "", "", "", missingProduct, group.qty, group.unit ?? "",
      group.total || "", "ILS", "", "", "", "", group.places.join(", "), ""]);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}

/** What a fresh look at the product's page says: the fields to store, and
 *  whether they differ (the price, or only that it sold out or is back). */
export function priceNews(product, hit, at) {
  const now = { price: hit.price, currency: hit.currency || product.currency, at, ...(hit.stock && { stock: hit.stock }) };
  return { now, changed: now.price !== product.price || now.currency !== product.currency || (!!now.stock && now.stock !== (product.stock || "in")) };
}
