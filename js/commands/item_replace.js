// Put a real product from an imported catalogue in the place of one piece. The
// piece keeps its id, its place on the wall and what stands on it.
import { rememberedPreset } from "../catalog/placing.js";
import { swapFields } from "../catalog/similar.js";
import { manualLayerLocked } from "../layers.js";

export const ITEM_REPLACE_CODES = Object.freeze([
  "AMBIGUOUS_ITEM_TARGET", "ITEM_SOURCE_NOT_FOUND", "ITEM_LOCKED", "ITEM_NOT_REPLACEABLE", "PERMISSION_DENIED",
  "PRODUCT_NOT_FOUND", "ITEM_TYPE_NOT_FOUND", "INVALID_ITEM_POSITION", "PLACEMENT_SERVICE_UNAVAILABLE",
]);
const fail = (reason) => ({ ok: false, reason });

function target(params, env) {
  if (params?.itemId == null) return fail("AMBIGUOUS_ITEM_TARGET");
  const item = (env?.state?.items || []).find((it) => String(it.id) === String(params.itemId));
  if (!item) return fail("ITEM_SOURCE_NOT_FOUND");
  if (item.locked || manualLayerLocked(env.state,"item",item)) return fail("ITEM_LOCKED");
  if (item.cab || item.type === "cabsys" || item.type === "stairs") return fail("ITEM_NOT_REPLACEABLE");
  if (typeof env.services?.canPlaceItem === "function" && !env.services.canPlaceItem(item)) return fail("PERMISSION_DENIED");
  return { ok: true, item };
}

export function prepareItemReplace(params, env) {
  const found = target(params, env);
  if (!found.ok) return found;
  const preset = params.productId == null ? null : rememberedPreset(params.productId), item = found.item, catalog = env.itemCatalog || env.catalog;
  if (!preset) return fail("PRODUCT_NOT_FOUND");
  if (!catalog || !Object.prototype.hasOwnProperty.call(catalog, preset.type)) return fail("ITEM_TYPE_NOT_FOUND");
  const next = swapFields(item, preset);
  if (manualLayerLocked(env.state,"item",next)) return fail("ITEM_LOCKED");
  if (![next.x, next.z, next.w, next.d, next.h].every(Number.isFinite)) return fail("INVALID_ITEM_POSITION");
  return { ok: true, plan: { command: "item.replace", expectedVersion: params.expectedVersion ?? env.version?.current?.() ?? null, params: {
    itemId: item.id, productId: String(params.productId), productName: preset.traits?.product?.name || "", type: next.type, fromType: item.type,
    from: { x: item.x, z: item.z }, to: { x: next.x, z: next.z }, width: next.w, depth: next.d, height: next.h, rotation: Number(item.rot) || 0,
  } } };
}

/** Drawn like a move: the new outline over the piece that stands there. */
export function previewItemReplace(plan) {
  const p = plan?.params;
  return p ? { kind: "item-move", itemId: p.itemId, type: p.type, name: p.productName, from: p.from, center: p.to, width: p.width, depth: p.depth, height: p.height, rotation: p.rotation,
    delta: { x: p.to.x - p.from.x, z: p.to.z - p.from.z }, style: "ghost-valid" } : null;
}

export function applyItemReplace(plan, env) {
  const found = target(plan?.params, env), preset = rememberedPreset(plan?.params?.productId), replace = env?.services?.replaceItem;
  if (!found.ok) return found;
  if (!preset) return fail("PRODUCT_NOT_FOUND");
  if (manualLayerLocked(env.state,"item",swapFields(found.item,preset))) return fail("ITEM_LOCKED");
  if (typeof replace !== "function") return fail("PLACEMENT_SERVICE_UNAVAILABLE");
  if (!replace(found.item, preset)) return fail("ITEM_NOT_REPLACEABLE");
  const changed = [{ kind: "item", id: found.item.id }];
  return { ok: true, created: [], changed, effects: { dirty3D: true, refreshTree: true, refreshInspector: true, updateCost: true, events: [{ type: "planner-item-changed", entityId: found.item.id }] } };
}

export const itemReplaceCommand = Object.freeze({ id: "item.replace", failureCodes: ITEM_REPLACE_CODES, prepare: prepareItemReplace, preview: previewItemReplace, apply: applyItemReplace });
