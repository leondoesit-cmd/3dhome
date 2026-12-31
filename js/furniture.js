// Furniture & light-fixture catalog + scene-data helpers.
// Local frame is x=width, z=depth, front=+z. A catalogue entry's embed
// record sets wall, ceiling and floor independently to "none", "full" or
// {mode:"partial", depth:cm}. A saved item's embed can override one surface.
//
// Implementation is split for maintainability:
//   furniture_helpers.js  — shared procedural shapes
//   furniture_models.js   — core FURN catalog + variant accessors
//   furniture_extra.js    — computers, humans, extended models
//   furniture_variants.js — finish/shape variant tables
//   furniture_meta.js     — labels, prices, CATALOG tree
//   furniture_api.js      — buildItem, spans, mkItem, defaultScene
// This file is the stable public entry used by the rest of the app.

export { FURN, variantList, variantOf, vspec, vlabel } from "./furniture_models.js";
export {
  buildItem,
  fcolor,
  clearCabinetVSpanCache,
  clearVSpanCache,
  invalidateItemVSpan,
  elevOffset,
  itemVSpan,
  knownVSpan,
  measureVSpanSoon,
  isLamp,
  lampColor,
  mkItem,
  defaultScene,
  emptyScene,
} from "./furniture_api.js";
export { flabel, flabels, clabel, PRICE, itemPrice, CATALOG } from "./furniture_meta.js";

// Register extended models and variant tables (side effects).
import "./furniture_extra.js";
import "./furniture_variants.js";
