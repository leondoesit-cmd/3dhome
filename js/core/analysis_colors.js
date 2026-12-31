// Colours of the Evaluate colour maps: one table feeds both the triangles in
// the viewport and the legend beside them, so the two cannot disagree.
import { DRAFT_CLASS, THICKNESS_FLAG } from "./mesh_analysis.js";

export const ANALYSIS_COLORS = {
  good: "#4f9d86", needs: "#e3b23c", other: "#4a7fc1", bad: "#d64545", unknown: "#8f979e", contact: "#4a7fc1", mark: "#ffffff", line: "#ff8a3d",
};
/* Thin to thick. The hot end starts at the limit, so everything below it is
   one flat red and cannot be mistaken for merely thin-ish. */
export const THICKNESS_RAMP = ["#e8893a", "#e3b23c", "#8fb56a", "#4f9d86", "#4a7fc1"];
export const OVERHANG_RAMP = ["#e3b23c", "#e07b39", "#d64545"];

export const hexRgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
export function rampColor(ramp, fraction) {
  const at = Math.max(0, Math.min(1, fraction || 0)) * (ramp.length - 1), i = Math.min(ramp.length - 2, Math.floor(at)), a = hexRgb(ramp[i]), b = hexRgb(ramp[i + 1]);
  return a.map((v, k) => v + (b[k] - v) * (at - i));
}

export function thicknessRange(result, { min = 0, max } = {}) {
  const low = Math.max(min, result.min ?? 0), high = Math.max(low, Number.isFinite(max) ? max : result.max ?? low);
  return { low, high };
}

/* sRGB colour of every triangle, three numbers each. */
export function triangleColors(analysis, result, settings = {}) {
  const count = result.positions.length / 9, out = new Float32Array(count * 3), solid = Object.fromEntries(Object.entries(ANALYSIS_COLORS).map(([key, hex]) => [key, hexRgb(hex)]));
  const byClass = { [DRAFT_CLASS.positive]: solid.good, [DRAFT_CLASS.needs]: solid.needs, [DRAFT_CLASS.negative]: solid.other, [DRAFT_CLASS.undercut]: solid.bad };
  const range = analysis === "thickness" ? thicknessRange(result, settings) : null, limit = settings.limit ?? 45;
  for (let t = 0; t < count; t++) {
    const value = result.values[t]; let color;
    if (analysis === "draft") color = byClass[result.classes[t]];
    else if (analysis === "thickness") color = value < 0 ? solid.unknown : result.flags[t] === THICKNESS_FLAG.thin ? solid.bad : rampColor(THICKNESS_RAMP, range.high > range.low ? (value - range.low) / (range.high - range.low) : 1);
    else color = result.flags[t] === 2 ? solid.contact : result.flags[t] === 1 ? rampColor(OVERHANG_RAMP, (value - limit) / Math.max(1, 90 - limit)) : solid.good;
    out.set(color, t * 3);
  }
  return out;
}
