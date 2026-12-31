import { updateStoredFloorItems } from "../floor_scene.js";
/* Newer facts of a shop's products (price, stock) written onto the pieces of
   every storey. Undo keeps the closed storeys' stored scenes by identity, so
   one of those is replaced, never edited in place. */

const renewed = (items, news) => {
  if (!Array.isArray(items) || !items.some((it) => news.has(it.product?.id))) return items;
  return items.map((it) => (news.has(it.product?.id) ? { ...it, product: { ...it.product, ...news.get(it.product.id) } } : it));
};

/** `news`: product id -> the fields that changed. Call after pushHistory(). */
export function applyProductNews(state, news) {
  for (const it of state.items || []) if (news.has(it.product?.id)) it.product = { ...it.product, ...news.get(it.product.id) };
  updateStoredFloorItems(state.workspace, items => renewed(items, news));
}
