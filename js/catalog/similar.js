/* Real products for a piece that already stands in the plan: the closest ones
   by size and colour, and what the piece becomes when one takes its place. */
const HEX = /^#[0-9a-f]{6}$/i;
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const colourGap = (a, b) => (HEX.test(a || "") && HEX.test(b || "") ? Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i])) / Math.sqrt(3) : 0.25);
/* pieces that do one job, so either may stand for the other */
const KIN = [["table", "roundTable"], ["sideboard", "tvunit", "dresser"], ["bookshelf", "ladderShelf", "displayCabinet"], ["nightstand", "sideTable"], ["armchair", "recliner", "rockingChair"], ["stool", "pouf"], ["wallMirror", "floorMirror"], ["pendant", "chandelier", "ceilingLight"]];
const related = (a, b) => KIN.some((set) => set.includes(a) && set.includes(b));

/** piece { type, w, d, h, colour } + catalogues -> [{ product, catalog, gap, over: ["w"] }], closest first.
 *  `near` leaves out what would never stand in for the piece: far wider, deeper or smaller.
 *  `over` names the sides that need more room than the piece has now. */
export function similarProducts(piece, catalogs, { max = 60, near = false } = {}) {
  const out = [];
  for (const catalog of catalogs) for (const product of catalog.products) {
    if (!product.type || product.gone || product.issues?.includes("part")) continue;
    const kin = product.type !== piece.type;
    if (kin && !related(product.type, piece.type)) continue;
    let gap = 0, known = 0;
    const over = [];
    for (const [k, weight] of [["w", 1], ["d", 0.6], ["h", 0.5]]) {
      if (!(product[k] > 0) || !(piece[k] > 0)) continue;
      known++;
      const change = (product[k] - piece[k]) / piece[k];
      gap += Math.abs(change) * weight * (change > 0 ? 1.4 : 1); // too large is worse than too small
      if (product[k] - piece[k] > 2 && k !== "h") over.push(k);
    }
    if (near && ["w", "d"].some((k) => product[k] > 0 && piece[k] > 0 && (product[k] > piece[k] * 1.6 || product[k] < piece[k] * 0.55))) continue;
    // a product of unknown size comes after every one that is known to be near
    gap += (3 - known) * 0.35 + colourGap(piece.colour, product.color) * 0.5 + (kin ? 0.4 : 0) + (product.stock === "out" ? 0.6 : 0);
    out.push({ product, catalog, gap, over });
  }
  return out.sort((a, b) => a.gap - b.gap || (a.product.price ?? Infinity) - (b.product.price ?? Infinity)).slice(0, max);
}

/** Pieces of one kind, size and colour together, the most numerous kinds first. */
export function alikePieces(items) {
  const groups = new Map();
  for (const it of items) {
    const key = [it.type, Math.round(it.w), Math.round(it.d), Math.round(it.h), it.finishColor || "", it.variant || ""].join("|");
    if (groups.has(key)) groups.get(key).push(it); else groups.set(key, [it]);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length);
}

/** The fields a placed piece takes from a product's preset (js/catalog/placing.js presetFor).
 *  Its back stays where it was: a deeper sofa grows into the room, not into the wall. */
export function swapFields(item, preset) {
  const size = preset.size || {}, d = size.d ?? item.d, grow = (d - item.d) / 2, rot = ((Number(item.rot) || 0) * Math.PI) / 180;
  return { type: preset.type, w: size.w ?? item.w, d, h: size.h ?? item.h, x: item.x - Math.sin(rot) * grow, z: item.z + Math.cos(rot) * grow,
    product: preset.traits?.product, finishColor: preset.traits?.finishColor, variant: preset.traits?.variant };
}
