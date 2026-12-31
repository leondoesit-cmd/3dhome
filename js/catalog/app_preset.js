/* Catalogue products as pieces of this app: the preset a click or an agent
   places. Agents name a product by the id search_products gave them; the
   presets they may use are remembered here for the session. */
import { FURN, clearVSpanCache, variantList } from "../furniture.js";
import { fitItemToSurfaces } from "../item_surface_limits.js";
import { carryChildren, descendantsOf, releaseLockedRiders, reseat } from "../stack.js";
import { touchItem3D } from "../state.js";
import { refLocked } from "../user_layers.js";
import { canRecolour } from "../item_look.js";
import { matchVariant } from "./match.js";
import { presetFor, rememberPreset } from "./placing.js";
import { swapFields } from "./similar.js";
import { loadCatalogs, searchProducts } from "./store.js";
import { buyLink, sellerOf, shoppingList } from "./shopping.js";

export function productPreset(product) {
  // the maker's own 3D file, once it was imported (js/ui_catalog_model.js)
  if (product.mesh && FURN[product.mesh]) return presetFor({ ...product, type: product.mesh, variant: null }, () => false);
  const variants = (variantList(product.type) || []).map((v) => v.id);
  return presetFor({ ...product, variant: variants.includes(product.variant) ? product.variant : matchVariant(product.type, product, variants) }, (type) => canRecolour(FURN[type]));
}

/** Pieces with a design of their own are ordered from that design, not swapped. */
export const swappable = (it) => !!it && !it.cab && it.type !== "cabsys" && it.type !== "stairs" && !refLocked(it);
/** The placed piece becomes this product where it stands: same id, room side, riders and links. */
export function swapForProduct(it, product) {
  return applyPreset(it, swappable(it) ? productPreset(product) : null);
}
/** The same with a preset at hand (command item.replace). */
export function applyPreset(it, preset) {
  if (!swappable(it)) return false;
  if (!preset || !FURN[preset.type]) return false;
  const { x, z, ...next } = swapFields(it, preset), was = it.type;
  releaseLockedRiders(it);
  carryChildren(it, x - it.x, z - it.z, new Set([it]));
  Object.assign(it, next, { x, z });
  for (const key of ["finishColor", "variant", "product"]) if (it[key] == null) delete it[key];
  delete it.finishes; delete it.spec; // they described the piece that stood here before
  clearVSpanCache(was); clearVSpanCache(it.type);
  fitItemToSurfaces(it);
  reseat(it);
  touchItem3D(it, "build");
  descendantsOf(it, new Set([it]), []).forEach((c) => touchItem3D(c, "move"));
  return true;
}

const upTo = (value, max) => !(max > 0) || (value != null && value <= max);
/** Agent tool search_products. Sizes in cm; a product without a type cannot be placed. */
export async function searchCatalogProducts(args = {}) {
  let catalogs;
  try { catalogs = await loadCatalogs(); } catch { return { ok: false, reason: "CATALOGS_UNAVAILABLE" }; }
  const limit = Math.min(50, Math.max(1, Number(args.limit) || 12));
  const rows = searchProducts(catalogs, args.query, { type: args.type || "", max: Infinity }).rows.map((r) => r.product)
    .filter((p) => upTo(p.w, args.maxWidth) && upTo(p.d, args.maxDepth) && upTo(p.h, args.maxHeight) && upTo(p.price, args.maxPrice) && (!args.currency || p.currency === args.currency));
  if (args.sort === "price") rows.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
  const products = rows.slice(0, limit).map((p) => {
    const preset = FURN[p.type] ? productPreset(p) : null;
    if (preset) rememberPreset(p.id, preset);
    return { productId: p.id, name: p.name, brand: p.brand || undefined, sku: p.sku || undefined, type: p.type, w: p.w, d: p.d, h: p.h, color: p.colorName || undefined, price: p.price ?? null, currency: p.currency || undefined,
      seller: sellerOf(p) || undefined, url: p.url || undefined, ...(p.stock === "out" && { outOfStock: true }), placeable: !!preset };
  });
  return { ok: true, catalogs: catalogs.map((c) => ({ name: c.name, products: c.products.length })), total: rows.length, products,
    ...(!catalogs.length && { hint: "No catalogue is imported. The user adds one with Interior > Product catalogues." }) };
}

/** Agent tool get_shopping_list. */
export function agentShoppingList(storeys) {
  const list = shoppingList(storeys);
  return { ok: true, lines: list.lines.map((l) => ({ productId: l.product.id, name: l.product.name, sku: l.product.sku, qty: l.qty, price: l.product.price ?? null, total: l.total, currency: l.product.currency, seller: sellerOf(l.product), buy: buyLink(l.product).url, resized: l.resized || undefined, itemIds: l.items.map((i) => i.id) })),
    estimates: list.estimates, estimateILS: list.estimateILS,
    totals: list.totals, withoutPrice: list.unpriced, notFromCatalogue: list.unlinked };
}
