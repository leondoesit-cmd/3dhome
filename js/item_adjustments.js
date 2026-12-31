import { LAMP_KELVIN, kelvinHex } from "./color_temperature.js";

// Mechanical settings are in degrees, in the item's own frame.
export const TRACK_HEADS = 3;
export const TRACK_HEAD_TILT = 0.35;
export const TRACK_BEAM = { min: 5, max: 179, initial: 72 };
const RAD = Math.PI / 180;

const yaw = { label: "part_azimuth", min: -180, max: 180, initial: 0 };
const trackTilt = { label: "part_tilt", min: 0, max: 90, initial: TRACK_HEAD_TILT / RAD };
const trackAxes = Array.from({ length: TRACK_HEADS }, (_, i) => [
  { ...yaw, key: "yaw" + i }, { ...trackTilt, key: "tilt" + i },
]);
const spout = [{ key: "spout", label: "part_spout", min: -60, max: 60, initial: 0 }];
const bathScreen = [{ key: "bathScreen", label: "part_bathScreen", min: 0, max: 90, initial: 0 }];
const parts = {
  ceilingFan: [{ key: "blades", label: "part_blades", min: 0, max: 360, initial: 0 }],
  ac: [{ key: "louver", label: "part_louver", min: 0, max: 65, initial: 0.28 / RAD }],
  laptop: [{ key: "lid", label: "part_lid", min: 0, max: 150, initial: 90 + 0.2 / RAD }],
  monitor: [{ key: "screen", label: "part_screen", min: -10, max: 25, initial: 0 }],
  sink: spout,
  vanity: spout,
  toilet: [{ key: "lid", label: "part_toiletLid", min: 0, max: 95, initial: 0 }],
  officeChair: [
    { ...yaw, key: "seat", label: "part_seat" },
    { key: "backrest", label: "part_backrest", min: 0, max: 25, initial: 0 },
  ],
};

function bounded(value, min, max, fallback) {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

export function itemPartAxes(item, head = 0) {
  const { type, variant } = item;
  if (type === "trackLight") return trackAxes[head] || [];
  if (type === "bathtub") {
    if (variant === "screen") return bathScreen;
    if (variant === "freestanding" || variant === "blackFree") return spout;
  }
  return Object.hasOwn(parts, type) ? parts[type] : [];
}

export function itemPartAngle(item, axis) {
  let initial = axis.initial;
  // Older track fixtures could aim all lights with a shared signed pitch.
  if (item.type === "trackLight" && item.spot) {
    const pitch = bounded(item.pitch, -90, 90, 0);
    initial = axis.key.startsWith("yaw") ? (pitch > 0 ? 180 : 0) : Math.abs(pitch);
  }
  return bounded(item.configuration?.partAngles?.[axis.key], axis.min, axis.max, initial);
}

export function trackHeadAngles(item, index) {
  return itemPartAxes(item, index).map(axis => itemPartAngle(item, axis) * RAD);
}

export function partRotation(item, key) {
  const axis = itemPartAxes(item).find(entry => entry.key === key);
  return axis ? itemPartAngle(item, axis) * RAD : 0;
}

export function partBoundsKey(item) {
  const axes = item.type === "trackLight" ? trackAxes.flat() : itemPartAxes(item);
  const angles = axes.map(axis => itemPartAngle(item, axis));
  return angles.some((value, i) => value !== axes[i].initial) ? angles.join(",") : "";
}

const fixedColors = { warm: 0xffd3a1, neutral: 0xffeedb, cool: 0xe1ecff };
export const BULB_TYPES = ["original", "white", "warm", "neutral", "cool", "fixed", "smart", "smartIndividual"];

// Real bulbs as sold: light output in lumens and colour temperature in kelvin.
export const BULB_LUMENS = { min: 10, max: 20000 };
export const BULB_PRESETS = [
  { id: "candle", lumens: 250, kelvin: 2700 },
  { id: "filament", lumens: 470, kelvin: 2200 },
  { id: "led40", lumens: 470, kelvin: 2700 },
  { id: "led60", lumens: 806, kelvin: 2700 },
  { id: "led75", lumens: 1055, kelvin: 3000 },
  { id: "led100", lumens: 1521, kelvin: 4000 },
  { id: "halogen", lumens: 700, kelvin: 3000 },
  { id: "spot", lumens: 345, kelvin: 3000 },
  { id: "panel", lumens: 3600, kelvin: 4000 },
  { id: "daylight", lumens: 806, kelvin: 6500 },
];
export const bulbPreset = ({ type, lumens, kelvin }) =>
  type === "white" ? BULB_PRESETS.find(p => p.lumens === lumens && p.kelvin === kelvin) : undefined;

export function bulbCount(type) {
  if (type === "trackLight") return TRACK_HEADS;
  if (type === "chandelier") return 6;
  return type === "hood" ? 2 : 1;
}

export function bulbSettings(item, index) {
  const bulb = item.configuration?.bulbs?.[index];
  return {
    type: BULB_TYPES.includes(bulb?.type) ? bulb.type : "original",
    color: Number.isInteger(bulb?.color) ? bounded(bulb.color, 0, 0xffffff) : undefined,
    kelvin: Number.isFinite(bulb?.kelvin) ? Math.round(bounded(bulb.kelvin, LAMP_KELVIN.min, LAMP_KELVIN.max)) : 2700,
    lumens: Number.isFinite(bulb?.lumens) ? Math.round(bounded(bulb.lumens, BULB_LUMENS.min, BULB_LUMENS.max)) : undefined,
    beam: Number.isFinite(bulb?.beam) ? bounded(bulb.beam, TRACK_BEAM.min, TRACK_BEAM.max) : undefined,
  };
}

export function trackBeamAngle(item, index) {
  const legacy = item.spot ? bounded((item.cone ?? 45) * 2, TRACK_BEAM.min, TRACK_BEAM.max, 90) : TRACK_BEAM.initial;
  return bulbSettings(item, index).beam ?? legacy;
}

/* Light one bulb gives at full power: what was entered for it, or its share of
   the fixture's catalogue rating (undefined for a lamp without one). */
export function ratedBulbLumens(item, lamp) {
  if (!(lamp.lumens > 0)) return undefined;
  return lamp.lumens * (lamp.ratedLength ? Math.max(0, item.w ?? lamp.ratedLength) / lamp.ratedLength : 1) / bulbCount(item.type);
}

// The temperature of a white bulb set by its kelvin, or null.
export function bulbKelvin(item, index) {
  const { type, kelvin } = bulbSettings(item, index);
  return type === "white" ? kelvin : null;
}

export function bulbColor(item, index, fixtureColor, catalogueColor) {
  const { type, color, kelvin } = bulbSettings(item, index);
  if (type === "white") return kelvinHex(kelvin);
  if (Object.hasOwn(fixedColors, type)) return fixedColors[type];
  if (type === "fixed") return color ?? catalogueColor;
  if (type === "smartIndividual") return color ?? fixtureColor;
  return fixtureColor;
}

export function fixtureUsesSharedColor(item) {
  for (let index = 0; index < bulbCount(item.type); index++) {
    const { type, color } = bulbSettings(item, index);
    if (type === "original" || type === "smart" || (type === "smartIndividual" && color == null)) return true;
  }
  return false;
}
