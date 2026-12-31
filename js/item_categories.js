// Interior sub-layers follow the item types in furniture_meta.js's CATALOG.
import { S } from "./state.js";

export const ITEM_CATEGORIES = Object.freeze(["furniture", "kitchen", "bath", "lighting", "appliances", "decor", "other"]);

const TYPES_BY_CATEGORY = {
  furniture: [
    "sofa", "armchair", "recliner", "pouf", "bench", "stool", "barstool", "table", "roundTable",
    "coffee", "sideTable", "console", "tvunit", "sideboard", "bed", "bunk", "crib", "wardrobe",
    "dresser", "nightstand", "dressTable", "desk", "officeChair", "chair", "bookshelf", "filingCab", "whiteboard",
    "displayCabinet", "nestingTables", "barCart", "rockingChair", "beanBag", "daybed", "roomDivider", "standingDesk",
  ],
  kitchen: [
    "base", "tall", "upper", "island", "pantry", "cabsys", "fridge", "oven", "cooktop",
    "microwave", "dishwasher", "hood", "wineFridge", "coffeeMachine", "toaster", "kettle",
  ],
  bath: ["sink", "pedestalSink", "toilet", "bidet", "bathtub", "shower", "vanity", "towelRail", "washer", "dryer"],
  lighting: ["ceilingLight", "pendant", "chandelier", "ceilingFan", "trackLight", "floorLamp", "wallLamp", "tableLamp", "lightStrip"],
  appliances: [
    "ac", "acCassette", "acDucted", "acDiffuser", "acReturn", "acOutdoor", "radiator", "waterHeater",
    "tv", "tvWall", "soundbar", "speaker", "motionSensor", "contactSensor", "tempSensor", "smokeDetector",
    "smartLock", "vacuum", "smartPlug", "desktop_pc", "laptop", "printer", "monitor",
  ],
  decor: [
    "rug", "plant", "mirror", "wallMirror", "floorMirror", "art", "clock", "curtain", "wallShelf", "piano",
    "aquarium", "fireplace", "shoeCab", "coatRack", "car", "tree", "hedge", "patioSet",
    "ladderShelf", "wineRack", "wallHooks", "umbrellaStand", "floorVase", "oliveTree", "sunLounger", "parasol",
  ],
};
// Miscellaneous, hydroponics, custom models and characters use the fallback.
const CATEGORY_BY_TYPE = new Map(Object.entries(TYPES_BY_CATEGORY).flatMap(
  ([category, types]) => types.map(type => [type, category]),
));

export function itemCategory(it) {
  return CATEGORY_BY_TYPE.get(it?.type) ?? "other";
}

function categoryRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function categoryState(id) {
  const defaults = { vis: "show", locked: false };
  const parent = S.layers?.furniture;
  if (!ITEM_CATEGORIES.includes(id) || !categoryRecord(parent)) return defaults;
  if (categoryRecord(parent.sub) && categoryRecord(parent.sub[id])) return parent.sub[id];
  try {
    if (!categoryRecord(parent.sub)) parent.sub = {};
    parent.sub[id] = defaults;
  } catch {
    // A malformed, read-only layer table can still be read at the defaults.
  }
  return defaults;
}

function categoryVis(state) {
  const vis = state?.vis;
  return vis === "hide" || vis === "ghost" ? vis : "show";
}

export function itemCategoryVis(it) {
  return categoryVis(S.layers?.furniture?.sub?.[itemCategory(it)]);
}

export function itemCategoryLocked(it, state = S) {
  return state.layers?.furniture?.sub?.[itemCategory(it)]?.locked === true;
}

export function categoryKey() {
  const sub = S.layers?.furniture?.sub;
  let key = "";
  ITEM_CATEGORIES.forEach((id, index) => {
    const vis = categoryVis(sub?.[id]), locked = sub?.[id]?.locked === true;
    if (vis !== "show" || locked) key += index + vis[0] + (locked ? "l" : "") + ",";
  });
  return key;
}

export function categoryCounts(items = S.items) {
  const counts = Object.fromEntries(ITEM_CATEGORIES.map(id => [id, 0]));
  for (const it of items || []) if (it) counts[itemCategory(it)]++;
  return counts;
}

export function categoryRowState(counts, states) {
  const rows = [];
  let hasOverrides = false;
  for (const id of ITEM_CATEGORIES) {
    const count = counts[id] ?? 0;
    const vis = categoryVis(states?.[id]);
    const locked = states?.[id]?.locked === true;
    const overridden = vis !== "show" || locked;
    if (overridden) hasOverrides = true;
    if (count || overridden) rows.push({ id, count, vis, locked });
  }
  return { rows, hasOverrides };
}

export function soloCategoryVis(states, id) {
  const solo = ITEM_CATEGORIES.every(other => categoryVis(states?.[other]) === (other === id ? "show" : "hide"));
  return Object.fromEntries(ITEM_CATEGORIES.map(other => [other, solo || other === id ? "show" : "hide"]));
}
