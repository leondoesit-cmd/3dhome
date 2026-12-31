/* Whether a sliding door has anywhere to go. The plan's drawing and the door's
   panel both ask here, so a red mark and its explanation cannot disagree. */
const GLAZED = ["glass", "frosted"], WIDE = 140, SLACK = 10; // cm

/** A wide sliding door is built as panels that pass each other inside its frame. */
export const isWideSlider = o => !!o.isSliding && !o.isPocket && o.width >= WIDE;
/** Nobody builds one solid leaf this wide: a new wide slider is glass until told otherwise. */
export function glazeWideSlider(o) {
  if (!o.mat && isWideSlider(o)) o.mat = "glass";
}

export function slideSpace(o, s, length) {
  const need = o.width - SLACK, left = Math.max(0, s - o.width / 2), right = Math.max(0, length - (s + o.width / 2));
  const canLeft = left >= need, canRight = right >= need;
  const inFrame = isWideSlider(o) && GLAZED.includes(o.mat) && !canLeft && !canRight;
  const dir = String(o.slideDir) === "-1" ? -1 : String(o.slideDir) === "1" ? 1 : canRight || !canLeft ? 1 : -1;
  return { need, left, right, canLeft, canRight, inFrame, dir, blocked: !inFrame && !(dir === 1 ? canRight : canLeft) };
}

/** What would clear a blocked sliding door, the smallest change first. */
export function slideFixes(o, space) {
  if (!space.blocked) return [];
  if (space.canLeft || space.canRight) return [{ key: "slide_other", set: { slideDir: space.canRight ? "1" : "-1" } }];
  return isWideSlider(o) ? [{ key: "slide_glass", set: { mat: "glass", slideDir: "auto" } }]
    : o.isPocket || o.isSliding ? [{ key: "slide_hinged", set: { isSliding: false, isPocket: false } }] : [];
}
