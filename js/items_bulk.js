/* One value for many selected pieces: what they share, and setting it. No DOM.
   Every setter goes through the rule the single-piece inspector uses, so a
   locked piece, a size a model refuses or a height past the ceiling is left
   out and reported, never forced. */
import { S, touchItem3D } from "./state.js";
import { FURN, clearVSpanCache, isLamp, itemVSpan, lampColor, variantList, variantOf } from "./furniture.js";
import { applyItemDimension, requestItemDimension } from "./core/project.js";
import { applyCabinetDimension, requestCabinetDimension } from "./parametric_cabinet.js";
import { clearCabinetVSpanCache } from "./furniture_api.js";
import { constrainStackElevation, fitItemToSurfaces } from "./item_surface_limits.js";
import { descendantsOf, detach, releaseLockedRiders, reseat } from "./stack.js";
import { canRecolour } from "./item_look.js";
import { refLocked } from "./user_layers.js";
import { syncSmartFromLamp } from "./smarthome.js";

const DIM = { w: "width", d: "depth", h: "height" };
const same = (a, b) => a === b || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 0.05);

/* { value, mixed }: the shared value, or the first one marked mixed. */
export function shared(items, get) {
  const first = get(items[0]);
  return { value: first, mixed: items.some((it) => !same(get(it), first)) };
}
const hex = (n) => "#" + (Number(n) >>> 0).toString(16).padStart(6, "0").slice(-6);
export const itemColour = (it) => it.finishColor || variantOf(it)?.col || FURN[it.type]?.col || "#c9bfa6";
const recolourable = (it) => !it.cab && canRecolour(FURN[it.type]);

/* The finishes every one of these pieces offers under the same name. */
export function sharedVariants(items) {
  const lists = items.map((it) => (it.cab || it.type === "stairs" ? null : variantList(it.type)));
  if (lists.some((l) => !l)) return [];
  return lists[0].filter((v) => lists.every((l) => l.some((o) => o.id === v.id && o.en === v.en)));
}

/* Only fields all the pieces have; lamp settings for the lamps among them. */
export function bulkFields(items) {
  if (items.length < 2) return null;
  const lamps = items.filter(isLamp), variants = sharedVariants(items);
  return {
    elev: shared(items, (it) => Math.round(itemVSpan(it).lo * 10) / 10),
    ...(items.some((it) => it.type === "stairs") ? {} : { w: shared(items, (it) => it.w), d: shared(items, (it) => it.d), h: shared(items, (it) => it.h) }),
    ...(variants.length > 1 ? { variant: { ...shared(items, (it) => variantOf(it)?.id), options: variants } } : {}),
    ...(items.every(recolourable) ? { color: { ...shared(items, itemColour), own: items.some((it) => it.finishColor) } } : {}),
    ...(lamps.length ? { lamps: { count: lamps.length, on: shared(lamps, (it) => it.lightOn !== false),
      level: shared(lamps, (it) => it.lightI ?? 1), color: shared(lamps, (it) => hex(lampColor(it))) } } : {}),
  };
}

// what stands on a piece follows its new top
function restack(it) {
  reseat(it);
  descendantsOf(it, new Set([it]), []).forEach((c) => touchItem3D(c, "move"));
}

function setDimension(it, field, value, ceiling) {
  if (same(it[field], value)) return true;
  const request = it.cab ? requestCabinetDimension(it, DIM[field], value, ceiling) : requestItemDimension(S, it, DIM[field], value, FURN[it.type] || {});
  if (request.status !== "applied") return false;
  const done = it.cab ? applyCabinetDimension(S, it, request) : applyItemDimension(S, it, request, null, FURN[it.type] || {});
  if (!done) return false;
  releaseLockedRiders(it);
  if (it.cab) clearCabinetVSpanCache(); else clearVSpanCache(it.type);
  fitItemToSurfaces(it);
  if (field === "h") restack(it);
  return true;
}
const LAMP = {
  lampOn: (it, v) => { it.lightOn = !!v; },
  lampLevel: (it, v) => { it.lightI = Math.min(2, Math.max(0, v)); },
  lampColor: (it, v) => { it.lightColor = parseInt(v.slice(1), 16); },
};

/* Sets `field` on every piece that takes it. -> { changed, of } */
export function applyBulk(items, field, value, { ceiling } = {}) {
  const wanted = field in LAMP ? items.filter(isLamp) : items;
  let changed = 0;
  for (const it of wanted) {
    if (refLocked(it)) continue;
    if (field in DIM) { if (!setDimension(it, field, value, ceiling)) continue; }
    else if (field === "elev") {
      const next = constrainStackElevation(it, value);
      releaseLockedRiders(it);
      if (it.on != null) detach(it);
      it.elev = next;
      restack(it);
      if (Math.abs(next - value) > 0.05) { touchItem3D(it, "move"); continue; } // as near as it can get
    } else if (field === "variant") {
      if (!variantList(it.type)?.some((v) => v.id === value)) continue;
      it.variant = value;
      clearVSpanCache(it.type);
      fitItemToSurfaces(it);
      restack(it);
    } else if (field === "color") {
      if (!recolourable(it)) continue;
      if (value) it.finishColor = value; else delete it.finishColor;
    } else if (field in LAMP) {
      LAMP[field](it, value);
      syncSmartFromLamp(it);
    } else return { changed: 0, of: 0 };
    touchItem3D(it, field === "elev" ? "move" : "build");
    changed++;
  }
  return { changed, of: wanted.length };
}
