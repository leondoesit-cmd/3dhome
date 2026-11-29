// The drawing scale from fixtures and furniture of standard size, detected
// by the in-browser symbol detector (js/ml/window_pipeline.js): washing
// machines, hobs and toilets are about 60 cm, beds about 2 m long, bathtubs
// 1.6 m, wardrobes 57 cm deep. Measured on the gold set at the true scale
// (2026-11-29): the middle half of each class lies within about ±8% of these.
// A second opinion for sheets whose own scale is weak — door swings (doors
// run 70–100 cm), a stated area (gross, with balconies), nothing at all — and
// for dimension or room-label readings that miss it by far (labels paired
// with the wrong lines). Pure: boxes in sheet units in, a decision out.

export const FIXTURE_PRIORS = {
  washer: { side: "long", cm: 58 },
  hob: { side: "long", cm: 59 },
  toilet: { side: "long", cm: 59 },
  bed: { side: "long", cm: 197 },
  bathtub: { side: "long", cm: 160 },
  wardrobe: { side: "short", cm: 57 },
};

const WEAK = new Set(["door-swings", "none", "stated-area"]);
const LABELLED = new Set(["dimensions", "room-labels"]);

/**
 * { cmPerUnit, support, spread } from detected boxes ({ cls, score, x0, y0,
 * x1, y1 } in sheet units), or null with fewer than `min` fixtures. spread is
 * the interquartile range of the per-fixture readings over their median: a
 * shower read as a bathtub, or a sheet whose furniture is drawn to no scale,
 * shows up as a wide spread.
 */
export function fixtureScale(boxes, { minScore = 0.4, min = 3 } = {}) {
  const ks = [];
  for (const b of boxes) {
    const p = FIXTURE_PRIORS[b.cls];
    if (!p || (b.score ?? 1) < minScore) continue;
    const w = b.x1 - b.x0, h = b.y1 - b.y0, size = p.side === "long" ? Math.max(w, h) : Math.min(w, h);
    if (size > 0) ks.push(p.cm / size);
  }
  if (ks.length < min) return null;
  ks.sort((a, b) => a - b);
  const median = ks.length % 2 ? ks[(ks.length - 1) / 2] : (ks[ks.length / 2 - 1] + ks[ks.length / 2]) / 2;
  const spread = (ks[Math.floor((3 * ks.length) / 4)] - ks[Math.floor(ks.length / 4)]) / median;
  return { cmPerUnit: median, support: ks.length, spread };
}

/**
 * Should a recognized plan be read again at the fixtures' scale? Only when
 * the fixtures agree among themselves (spread ≤ 0.25), and then: a weak
 * scale source that misses them by over 5%, or a dimension / room-label
 * reading that misses them by over 20%. A printed scale the dimensions
 * confirmed, or one the user gave, is never overruled.
 */
export function shouldRescale(scale, est) {
  if (!est || !scale || est.spread > 0.25) return false;
  const off = Math.abs(est.cmPerUnit / scale.cmPerUnit - 1);
  if (WEAK.has(scale.source)) return off > 0.05;
  if (LABELLED.has(scale.source)) return off > 0.2;
  return false;
}
