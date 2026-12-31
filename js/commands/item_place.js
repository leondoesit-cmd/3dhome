// Pure domain command for placing one catalog item. Browser integrations inject
// the runtime factory/orientation services; Node callers only need dimensions.
import { tabletopPlacement } from "../placement_resolver.js";
import { manualLayerLocked } from "../layers.js";
import { S, allocatePlanId } from "../state.js";
import { itemVSpan } from "../furniture_api.js";
import { commandSurfacePose } from "./item_surface_pose.js";
import { cleanSize, cleanTraits, rememberedPreset } from "../catalog/placing.js";
import { catalogEmbedding, isKitchenRunUnit } from "../item_embedding.js";

export const ITEM_PLACE_CODES = Object.freeze([
  "locked",
  "INVALID_ITEM_TYPE",
  "ITEM_TYPE_NOT_FOUND",
  "INVALID_ITEM_POSITION",
  "INVALID_ITEM_DIMENSIONS",
  "ITEM_CREATE_FAILED",
  "PLACEMENT_GEOMETRY_CHANGED",
  "PRODUCT_NOT_FOUND",
]);

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function fail(reason) {
  return { ok: false, reason: reason };
}

function versionOf(env) {
  if (env && env.version && typeof env.version.current === "function")
    return env.version.current();
  if (env && env.version != null && typeof env.version !== "object") return env.version;
  return null;
}

function catalogOf(env) {
  return env && (env.itemCatalog || env.catalog || env.services && env.services.itemCatalog);
}

function catalogEntry(catalog, type) {
  if (!catalog) return null;
  if (catalog instanceof Map) return catalog.get(type) || null;
  return Object.prototype.hasOwnProperty.call(catalog, type) ? catalog[type] : null;
}

function dimension(entry, shortName, longName) {
  if (!entry || typeof entry !== "object") return NaN;
  var value = entry[shortName] != null ? entry[shortName] : entry[longName];
  return Number(value);
}

function snap2(value) {
  return Math.round(value / 2) * 2;
}

function surfaceTop(host, state) {
  // A probe must not create a parametric definition during command preview.
  return state === S ? itemVSpan({ ...host, id: undefined }).hi : (host.elev || 0) + host.h;
}

// A custom cabinet factory supplies its design in the catalogue entry. Probe
// that design rather than building a default cabinet for the same dimensions.
function surfaceItem(pose, entry) {
  if (pose.type !== "cabsys" || !entry?.cab) return pose;
  return { ...pose, id: entry.id, cab: structuredClone(entry.cab) };
}

export function prepareItemPlace(params, env) {
  params = params || {};
  if (params.productId != null) { // a product found with search_products
    const product = rememberedPreset(params.productId);
    if (!product) return fail("PRODUCT_NOT_FOUND");
    params = { ...params, type: product.type, size: product.size, traits: product.traits };
  }
  var type = typeof params.type === "string" ? params.type.trim() : "";
  if (!type) return fail("INVALID_ITEM_TYPE");
  var entry = catalogEntry(catalogOf(env), type);
  if (!entry) return fail("ITEM_TYPE_NOT_FOUND");
  if (manualLayerLocked(env.state || {}, "item", {type,ulayer:params.ulayer})) return fail("locked");
  var x = Number(params.x), z = Number(params.z);
  if (!finite(x) || !finite(z)) return fail("INVALID_ITEM_POSITION");
  var w = dimension(entry, "w", "width"),
    d = dimension(entry, "d", "depth"),
    h = dimension(entry, "h", "height");
  // a real product stands at its own size (js/catalog/placing.js)
  const size = params.size == null ? null : cleanSize(params.size), traits = cleanTraits(params.traits);
  if (params.size != null && !size) return fail("INVALID_ITEM_DIMENSIONS");
  if (size) { w = size.w ?? w; d = size.d ?? d; h = size.h ?? h; }
  if (!finite(w) || w <= 0 || !finite(d) || d <= 0 || !finite(h) || h <= 0)
    return fail("INVALID_ITEM_DIMENSIONS");
  var rot = params.rot == null ? 0 : Number(params.rot);
  if (!finite(rot)) return fail("INVALID_ITEM_POSITION");
  const exactPosition = params.exactPosition === true;
  const fittedKitchen = (params.fittedKitchen === true || params.configuration?.fittedKitchen === true) &&
    isKitchenRunUnit(type);
  const pose = { type, x: exactPosition ? x : snap2(x), z: exactPosition ? z : snap2(z), rot, w, d, h,
    ...(fittedKitchen && { configuration: { fittedKitchen } }),
    ...(entry.embed && { embed: entry.embed }) };
  const surface = tabletopPlacement(pose, env.state?.items || [], params.rot != null);
  if (surface && !surface.fits) return fail("INVALID_ITEM_POSITION");
  if (surface) {
    pose.rot = surface.rot;
    pose.elev = surfaceTop(surface.host, env.state);
  }
  const previewFacing = !surface && env.state === S && params.rot == null && !!env.services?.applyAutoFace;
  if (previewFacing) env.services.applyAutoFace(pose, pose.x, pose.z, {});
  if (size) pose.w = w; // a bought curtain does not stretch to its window
  // the seating service may fit a piece to its place: a curtain to its window,
  // a picture to eye height
  const fitted = previewFacing && (pose.w !== w || pose.elev != null) ? { ...(pose.w !== w && { w: pose.w }), ...(pose.elev != null && { elev: pose.elev }) } : null;
  const resolved = commandSurfacePose(surfaceItem(pose, entry), pose.x, pose.z, env.state);
  if (!resolved || (surface && (resolved.elev != null || resolved.x !== pose.x || resolved.z !== pose.z)) ||
      (exactPosition && Math.hypot(resolved.x - pose.x, resolved.z - pose.z) > 1e-5))
    return fail("INVALID_ITEM_POSITION");

  if (fitted && resolved.elev != null) fitted.elev = resolved.elev;

  return {
    ok: true,
    plan: {
      command: "item.place",
      expectedVersion: params.expectedVersion != null ? params.expectedVersion : versionOf(env),
      params: {
        type: type,
        ...(params.ulayer != null && {ulayer:params.ulayer}),
        ...resolved,
        rot: pose.rot,
        ...(exactPosition && { exactPosition }),
        ...(fittedKitchen && { configuration: { fittedKitchen } }),
        ...(previewFacing && { previewFacing: true }),
        ...(entry.embed && entry.embed !== catalogEmbedding(type) && { embed: structuredClone(entry.embed) }),
        ...(surface && { on: surface.host.id, elev: surfaceTop(surface.host, env.state) }),
        rotationSpecified: params.rot != null,
        ...(size && { sized: true }),
        ...(traits && { traits }),
        ...(fitted && { ...(fitted.elev != null && { elev: fitted.elev }), fitted }),
        w: fitted?.w ?? w,
        d: d,
        h: h,
      },
    },
  };
}

export function previewItemPlace(plan) {
  var params = plan && plan.params;
  if (!params) return null;
  return {
    kind: "item",
    type: params.type,
    center: { x: params.x, z: params.z },
    width: params.w,
    depth: params.d,
    height: params.h,
    rotation: params.rot,
    ...(params.on != null && { on: params.on }),
    ...(params.elev != null && { elev: params.elev }),
    style: "ghost-valid",
  };
}

export function applyItemPlace(plan, env) {
  var state = env && env.state,
    params = plan && plan.params,
    services = env && env.services || {};
  if (!state || !Array.isArray(state.items) || !params) return fail("ITEM_CREATE_FAILED");
  if (manualLayerLocked(state,"item",params)) return fail("locked");
  // A batch may have moved the support or put another lamp on it since preview.
  const surface = tabletopPlacement(params, state.items, true);
  if (surface?.host.id !== params.on || (surface && !surface.fits)) return fail("PLACEMENT_GEOMETRY_CHANGED");
  const current = commandSurfacePose(surfaceItem(params, catalogEntry(catalogOf(env), params.type)), params.x, params.z, state);
  if (!current || Math.hypot(current.x - params.x, current.z - params.z) > 1e-5 || current.elev != null)
    return fail("PLACEMENT_GEOMETRY_CHANGED");

  var item;
  if (typeof services.createItem === "function") {
    item = surface
      ? services.createItem(params.type, params.x, params.z, params.rot, surface.host)
      : services.createItem(params.type, params.x, params.z, params.rot);
  } else {
    if (!finite(Number(state.idc))) return fail("ITEM_CREATE_FAILED");
    item = {
      id: allocatePlanId(state),
      type: params.type,
      x: params.x,
      z: params.z,
      w: params.w,
      d: params.d,
      h: params.h,
      rot: params.rot,
    };
  }
  if (!item || item.id == null || !finite(Number(item.x)) || !finite(Number(item.z)))
    return fail("ITEM_CREATE_FAILED");

  if (params.sized) { item.w = params.w; item.d = params.d; item.h = params.h; }
  if (params.traits) Object.assign(item, structuredClone(params.traits));
  if (params.ulayer != null) item.ulayer = params.ulayer;
  if (manualLayerLocked(state,"item",item)) return fail("locked");
  if (params.rotationSpecified) { item.rot=params.rot; item.rotUser=true; }
  if (params.configuration?.fittedKitchen) item.configuration = { ...item.configuration, fittedKitchen: true };
  if (params.fitted) Object.assign(item, params.fitted);
  if (params.embed && !item.embed) item.embed = structuredClone(params.embed);
  if (params.elev != null && item.elev == null) item.elev = params.elev;
  if (surface && item.on == null) {
    item.on = surface.host.id;
    item.elev = surfaceTop(surface.host, state);
  }
  if (!surface && typeof services.applyAutoFace === "function" && !params.rotationSpecified && !params.previewFacing)
    services.applyAutoFace(item, params.x, params.z, {});
  // Fitted cabinets and generated pieces can have custom factory dimensions
  // and sub-centimetre poses. Check the built item's own footprint as well.
  const final = commandSurfacePose(item, item.x, item.z, state);
  if (!final || (surface && (final.elev != null || final.x !== item.x || final.z !== item.z)) ||
      (params.exactPosition && Math.hypot(final.x - params.x, final.z - params.z) > 1e-5))
    return fail("PLACEMENT_GEOMETRY_CHANGED");
  Object.assign(item, final);
  state.items.push(item);
  return {
    ok: true,
    created: [{ kind: "item", id: item.id }],
    changed: [],
    effects: {
      dirty3D: true,
      refreshTree: true,
      refreshInspector: true,
      updateCost: true,
      events: [{ type: "planner-item-created", entityId: item.id }],
    },
  };
}

export const itemPlaceCommand = Object.freeze({
  id: "item.place",
  failureCodes: ITEM_PLACE_CODES,
  prepare: prepareItemPlace,
  preview: previewItemPlace,
  apply: applyItemPlace,
});
