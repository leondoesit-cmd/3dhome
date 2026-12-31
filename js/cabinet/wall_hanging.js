/* Planning aid for hanging a loaded cabinet: what it weighs full, how many
   fixings the wall type needs, and what pulls on the top ones. Pure; kg, cm.
   The ratings are cautious working loads for typical fixings, not a product
   certificate; the wall's real condition decides. */

export const WALL_TYPES = {
  concrete: { rating: 50, fixing: "plug8" },
  brick: { rating: 35, fixing: "plug8" },
  block: { rating: 20, fixing: "hollow" },
  studs: { rating: 40, fixing: "woodScrew" },
  drywall: { rating: 10, fixing: "toggle" },
};
export const RAIL_KG_PER_M = 25; // clothes on a rail
export const DRAWER_KG = 15; // contents of one drawer
export const SAFETY = 2;

/* o: {boards (kg), hardware (kg), shelfArea (m²), load (kg/m²), drawers,
   rail (m), height (cm), depth (cm), wall, rating, safety} */
export function hangingLoad(o) {
  const contents = (o.shelfArea || 0) * (o.load || 0) + (o.drawers || 0) * DRAWER_KG + (o.rail || 0) * RAIL_KG_PER_M;
  const empty = (o.boards || 0) + (o.hardware || 0);
  const total = empty + contents;
  const wall = WALL_TYPES[o.wall] || WALL_TYPES.block;
  const rating = o.rating > 0 ? o.rating : wall.rating;
  const safety = o.safety > 0 ? o.safety : SAFETY;
  /* The load acts about half the depth out from the wall; the top fixings
     resist that about the bottom edge. */
  const lever = Math.max(10, (o.height || 60) - 5);
  const tension = total * ((o.depth || 30) / 2) / lever;
  const demand = Math.hypot(total, tension);
  const count = Math.max(2, Math.ceil(demand * safety / rating - 1e-9));
  return { empty, contents, total, tension, rating, safety, count, perFixing: total / count, fixing: wall.fixing, heavy: count > 6 };
}
