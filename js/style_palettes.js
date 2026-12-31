/* ==========================================================================
   STYLE PALETTES (style_palettes.js)
   --------------------------------------------------------------------------
   Coordinated schemes for a room or a whole home: wall paint, floors and one
   finish for every part of the furniture (js/item_finishes.js roles), chosen
   to be seen together. applyStyle() is a plain edit of the planner state; the
   caller wraps it in one undo step.

   Pure: no DOM, no THREE.
   ========================================================================== */
import { inRoom } from "./geometry/room_boundary.js";
import { materialRef, materialById } from "./material_library.js";
import { roomTypeOf } from "./room_types.js";

const STYLE = (id, he, en, noteHe, noteEn, s) => Object.freeze({ id, he, en, note: Object.freeze({ he: noteHe, en: noteEn }), ...s });

/* walls:  main | wet | sleep | accent paint colours (accent: the bedroom's and
           study's deeper tone)
   floors: dry | wet as [plan floor type, finish id]
   finish: per role, one id or a list — the lead piece of a room takes the
           first, the supporting ones the second, so a sofa and its armchairs
           relate without matching. */
export const STYLES = Object.freeze([
  STYLE("scandinavian", "סקנדינבי", "Scandinavian", "אלון בהיר, לבן שבור ופשתן אפור", "Pale oak, soft white and dove linen", {
    walls: { main: 0xf3f0e9, wet: 0xf4f4f1, sleep: 0xdfe0de, accent: 0xb9cbc9 },
    floors: { dry: ["wood", "fx_plank_whitewash"], wet: ["tiles", "fx_tile60_ivory"] },
    finish: { fabric: ["fx_linen_dove", "fx_linen_dusty_blue"], wood: "fx_veneer_birch", body: ["fx_lacquer_chalk", "fx_veneer_white_oak"],
      top: "fx_quartz_snow", metal: "fx_metal_black_steel", bedding: "fx_linen_ivory", rug: "fx_boucle_ivory", curtain: "fx_linen_ivory" } }),
  STYLE("japandi", "ג׳פנדי", "Japandi", "אלון טבעי, גווני אבן ושחור רך", "Natural oak, stone tones and soft black", {
    walls: { main: 0xefe8da, wet: 0xd9cdb9, sleep: 0xe6dcc3, accent: 0xb5a898 },
    floors: { dry: ["wood", "floor_wood"], wet: ["tiles", "fx_tile60_sand"] },
    finish: { fabric: ["fx_linen_oat", "fx_boucle_ivory"], wood: "fx_veneer_natural_oak", body: ["fx_veneer_white_oak", "fx_lacquer_soft_black"],
      top: "fx_quartz_sand", metal: "fx_metal_black_steel", bedding: "fx_linen_ivory", rug: "fx_linen_stone", curtain: "fx_linen_oat" } }),
  STYLE("mediterranean", "ים תיכוני", "Mediterranean", "סיד חם, טרקוטה, זית ועץ טיק", "Warm limewash, terracotta, olive and teak", {
    walls: { main: 0xf4eee0, wet: 0xe6dcc3, sleep: 0xefe3d8, accent: 0xb9cbc9 },
    floors: { dry: ["tiles", "fx_tile30_terracotta"], wet: ["tiles", "fx_tile30_olive"] },
    finish: { fabric: ["fx_linen_ivory", "fx_linen_olive"], wood: "fx_veneer_teak", body: ["fx_lacquer_ivory", "fx_lacquer_olive"],
      top: "fx_marble_marfil", metal: "fx_metal_brass", bedding: "fx_linen_ivory", rug: "fx_linen_rust", curtain: "fx_linen_ivory" } }),
  STYLE("industrial", "תעשייתי", "Industrial", "בטון, פלדה שחורה, אגוז ועור", "Concrete, blackened steel, walnut and leather", {
    walls: { main: 0xc3c5c4, wet: 0xa6a7a4, sleep: 0xcbc2b4, accent: 0x4d5154 },
    floors: { dry: ["concrete", "floor_concrete"], wet: ["tiles", "fx_tile60_anthracite"] },
    finish: { fabric: ["fx_leather_cognac", "fx_linen_charcoal"], wood: "fx_veneer_walnut", body: ["fx_lacquer_charcoal", "fx_veneer_smoked_oak"],
      top: "fx_quartz_concrete", metal: "fx_metal_black_steel", bedding: "fx_linen_stone", rug: "fx_linen_charcoal", curtain: "fx_linen_stone" } }),
  STYLE("classic", "קלאסי", "Classic", "אדרת דג, שמנת, דובדבן וכחול עמוק", "Herringbone, ivory, cherry and deep blue", {
    walls: { main: 0xefe8da, wet: 0xf3f0e9, sleep: 0xd3dee0, accent: 0x5f7a92 },
    floors: { dry: ["parquet", "floor_parquet"], wet: ["marble", "floor_marble"] },
    finish: { fabric: ["fx_velvet_midnight", "fx_linen_ivory"], wood: "fx_veneer_cherry", body: ["fx_lacquer_ivory", "fx_veneer_mahogany"],
      top: "fx_marble_bianco", metal: "fx_metal_brass", bedding: "fx_linen_ivory", rug: "fx_velvet_burgundy", curtain: "fx_velvet_taupe" } }),
  STYLE("midcentury", "אמצע המאה", "Mid-century", "אגוז חם, חרדל ופטרול", "Warm walnut, mustard and petrol", {
    walls: { main: 0xf3f0e9, wet: 0xb9cbc9, sleep: 0xeadfcb, accent: 0x7f8060 },
    floors: { dry: ["parquet", "fx_herring_walnut"], wet: ["tiles", "fx_tile30_white"] },
    finish: { fabric: ["fx_velvet_petrol", "fx_linen_mustard"], wood: "fx_veneer_light_walnut", body: ["fx_veneer_walnut", "fx_lacquer_chalk"],
      top: "fx_quartz_snow", metal: "fx_metal_brass", bedding: "fx_linen_ivory", rug: "fx_linen_rust", curtain: "fx_linen_oat" } }),
  STYLE("minimal", "מינימליסטי", "Minimal", "לבן, מלט ואפור, בלי ניגודים", "White, cement and grey, low contrast", {
    walls: { main: 0xf4f4f1, wet: 0xdfe0de, sleep: 0xf4f4f1, accent: 0xc3c5c4 },
    floors: { dry: ["concrete", "floor_concrete"], wet: ["tiles", "fx_tile60_greige"] },
    finish: { fabric: ["fx_boucle_ivory", "fx_boucle_grey"], wood: "fx_veneer_ash", body: ["fx_lacquer_chalk", "fx_lacquer_greige"],
      top: "fx_quartz_concrete", metal: "fx_metal_steel", bedding: "fx_linen_ivory", rug: "fx_boucle_grey", curtain: "fx_linen_ivory" } }),
  STYLE("coastal", "חוף", "Coastal", "עץ סחף, תכלת וחול", "Driftwood, sea blue and sand", {
    walls: { main: 0xf4f4f1, wet: 0xd3dee0, sleep: 0xd3dee0, accent: 0x93a7b6 },
    floors: { dry: ["wood", "fx_plank_driftwood"], wet: ["tiles", "fx_tile30_white"] },
    finish: { fabric: ["fx_linen_ivory", "fx_linen_indigo"], wood: "fx_veneer_driftwood", body: ["fx_lacquer_chalk", "fx_lacquer_dusty_blue"],
      top: "fx_marble_bianco", metal: "fx_metal_nickel", bedding: "fx_linen_ivory", rug: "fx_linen_dusty_blue", curtain: "fx_linen_ivory" } }),
  STYLE("farmhouse", "כפרי", "Farmhouse", "אלון דבש, מרווה ושמנת", "Honey oak, sage and cream", {
    walls: { main: 0xefe8da, wet: 0xcdd6c6, sleep: 0xeadfcb, accent: 0xaab59f },
    floors: { dry: ["wood", "fx_plank_honey"], wet: ["tiles", "fx_tile30_terracotta"] },
    finish: { fabric: ["fx_linen_oat", "fx_linen_sage"], wood: "fx_veneer_honey_oak", body: ["fx_lacquer_sage", "fx_lacquer_ivory"],
      top: "worktop_butcher_block", metal: "fx_metal_bronze", bedding: "fx_linen_ivory", rug: "fx_linen_stone", curtain: "fx_linen_oat" } }),
  STYLE("artdeco", "ארט דקו", "Art deco", "אמרלד, פליז, שיש ועץ כהה", "Emerald, brass, marble and dark timber", {
    walls: { main: 0xe6dcc3, wet: 0xcdd6c6, sleep: 0xe5cdc1, accent: 0x33493c },
    floors: { dry: ["parquet", "fx_herring_smoked"], wet: ["marbleDark", "floor_marbleDark"] },
    finish: { fabric: ["fx_velvet_emerald", "fx_velvet_rose"], wood: "fx_veneer_wenge", body: ["fx_gloss_black", "fx_veneer_rosewood"],
      top: "fx_marble_verde", metal: "fx_polished_gold", bedding: "fx_linen_ivory", rug: "fx_velvet_taupe", curtain: "fx_velvet_emerald" } }),
]);
/* Each style's [front, carcass] in the cabinet designer's own colours
   (FINISH in js/cabinet.js). */
const CABINET_LOOK = Object.freeze({
  scandinavian: ["white", "birch"], japandi: ["oak", "oak"], mediterranean: ["cream", "oak"], industrial: ["graphite", "walnut"],
  classic: ["cream", "walnut"], midcentury: ["walnut", "walnut"], minimal: ["white", "white"], coastal: ["white", "birch"],
  farmhouse: ["sage", "oak"], artdeco: ["black", "walnut"],
});
export function styleById(id) {
  return STYLES.find((s) => s.id === id) || null;
}

const WET = new Set(["bathroom", "ensuite", "wc", "laundry", "serviceBalcony"]);
const OUTDOOR = new Set(["balcony", "terrace", "serviceBalcony"]);
const SLEEP = new Set(["bedroom", "kidsRoom", "halfRoom", "safeRoom", "closet"]);
const ACCENT = new Set(["masterBedroom", "office"]);
/* The first piece of each group leads; the rest support it. */
const SUPPORT = new Set(["armchair", "recliner", "chair", "pouf", "bench", "stool", "barstool", "wardrobe", "dresser", "nightstand", "dressTable",
  "desk", "filingCab", "shoeCab", "bookshelf", "sideboard", "vanity", "island"]);
const NOT_FURNITURE = /^(man|woman|boy|girl|oldman|oldwoman|car|tree|hedge|plant|stairs|nft_|rdwc_|dwc_|ebb_|tower_|water_|grow_|led_|shade_)/;

/** The finishes a style gives one type of piece, keyed by role. */
export function styleFinishes(style, type) {
  if (NOT_FURNITURE.test(type)) return null;
  const out = {}, at = SUPPORT.has(type) ? 1 : 0;
  for (const [role, value] of Object.entries(style.finish)) {
    if (role === "curtain") continue;
    const id = role === "fabric" && type === "curtain" ? style.finish.curtain : Array.isArray(value) ? value[at] : value;
    out[role] = materialRef(id);
  }
  return out;
}

/** Wall colour and floor of a style for one kind of room. */
export function styleRoom(style, type) {
  const wall = WET.has(type) || type === "kitchen" ? style.walls.wet : ACCENT.has(type) ? style.walls.accent : SLEEP.has(type) ? style.walls.sleep : style.walls.main;
  return { wall, floor: OUTDOOR.has(type) ? null : WET.has(type) || type === "kitchen" ? style.floors.wet : style.floors.dry };
}

/** Items standing in one of `rooms`; what stands in a room inside it belongs to that room. */
export function itemsInRooms(items, rooms) {
  return items.filter((it) => rooms.some((r) => inRoom(r, it.x, it.z)));
}

/**
 * Put a style on `rooms` (detectRooms entries) of `state`.
 * @param {object} o
 * @param {object[]} o.rooms     the rooms to restyle
 * @param {boolean} [o.whole]    the whole home: also the default wall colour and pieces outside any room
 * @param {boolean} [o.walls]    default true; walls that carry a texture keep it
 * @param {boolean} [o.floors]   default true
 * @param {boolean} [o.furniture] default true; locked pieces are left alone
 * @param {boolean} [o.cabinets]  default false: designed cabinets keep their colours (they are what gets ordered)
 * @param {(it)=>string[]} [o.rolesOf]  roles a piece really has (others are not written)
 * @returns {{rooms:number, items:number, locked:number}} what changed
 */
export function applyStyle(state, style, o) {
  const done = { rooms: 0, items: 0, locked: 0 };
  state.roomMeta ||= {};
  for (const room of o.rooms) {
    const old = state.roomMeta[room.key];
    if (old && old.locked) { done.locked++; continue; }
    const meta = (state.roomMeta[room.key] ||= {}), plan = styleRoom(style, roomTypeOf(meta));
    if (o.walls !== false) meta.wall = plan.wall;
    if (o.floors !== false && plan.floor) {
      const [type, finish] = plan.floor;
      meta.floor = type;
      delete meta.floorScale;
      delete meta.floorBump;
      if (finish === "floor_" + type) delete meta.floorTex; // that IS the plain floor type
      else meta.floorTex = materialRef(finish);
    }
    done.rooms++;
  }
  if (o.whole && o.walls !== false) state.wallColor = style.walls.main;
  if (o.furniture !== false || o.cabinets) {
    for (const it of o.whole ? state.items : itemsInRooms(state.items, o.rooms)) {
      if (it.locked) { done.locked++; continue; }
      if (it.cab || it.type === "cabsys") {
        const look = o.cabinets && it.cab && CABINET_LOOK[style.id];
        if (look) { [it.cab.finFront, it.cab.finCarcass] = look; done.items++; }
        continue;
      }
      if (o.furniture === false) continue;
      const finishes = styleFinishes(style, it.type);
      if (!finishes) continue;
      const roles = o.rolesOf ? o.rolesOf(it) : Object.keys(finishes);
      const mine = Object.fromEntries(Object.entries(finishes).filter(([role]) => roles.includes(role)));
      if (!Object.keys(mine).length) continue;
      it.materialOverrides = { ...it.materialOverrides, ...mine };
      delete it.tex; delete it.texScale; delete it.texBump; delete it.texTint; // a whole-piece texture would cover the parts
      done.items++;
    }
  }
  return done;
}

/** Swatch colours that stand for a style on its card. */
export function styleSwatches(style) {
  const hex = (id) => materialById(id)?.color;
  return [style.walls.main, style.walls.accent, hex(style.floors.dry[1]) ?? 0xc9af8f, hex(style.finish.wood), hex(style.finish.fabric[0]), hex(style.finish.fabric[1]),
    hex(style.finish.body[0]), hex(style.finish.metal)];
}
