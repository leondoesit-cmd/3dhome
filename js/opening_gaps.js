/* How far a door or window stands from the two corners of its wall, corner to
   frame along the clear wall: what a tape measures on site. Pure. */

/* wall: { ax, az, bx, bz, cutA, clear } — its ends, and the clear length that
   starts cutA after end a. rot: the plan's turn on screen, radians. */
export function openingGaps(wall, opening, rot = 0) {
  const at = opening.s - wall.cutA, half = opening.width / 2;
  const x = wall.ax - wall.bx, z = wall.az - wall.bz;
  const dx = x * Math.cos(rot) - z * Math.sin(rot), dy = x * Math.sin(rot) + z * Math.cos(rot);
  const flat = Math.abs(dx) >= Math.abs(dy);
  const a = { end: "a", gap: at - half, side: flat ? (dx < 0 ? "left" : "right") : dy < 0 ? "top" : "bottom" };
  const b = { end: "b", gap: wall.clear - at - half, side: { left: "right", right: "left", top: "bottom", bottom: "top" }[a.side] };
  return a.side === "left" || a.side === "top" ? [a, b] : [b, a];
}

/* The station that leaves `gap` at one end, kept on the wall and off the
   openings beside it. `others`: the wall's other openings. */
export function stationForGap(wall, opening, end, gap, others = []) {
  const half = opening.width / 2;
  let low = wall.cutA + half, high = wall.cutA + wall.clear - half;
  for (const o of others) {
    const reach = half + o.width / 2;
    if (o.s < opening.s) low = Math.max(low, o.s + reach);
    else high = Math.min(high, o.s - reach);
  }
  if (high < low) return opening.s;
  const s = end === "a" ? wall.cutA + gap + half : wall.cutA + wall.clear - gap - half;
  return Math.max(low, Math.min(high, s));
}
