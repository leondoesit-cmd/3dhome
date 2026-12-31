/* Which way each generated door is hung. A leaf opens into the room it
   serves, against the nearer side wall, and never sweeps through furniture or
   another leaf when one of the four ways avoids it. */
import { S } from "../state.js";
import { detectRooms } from "../geometry.js";
import { itemCorners } from "../measure.js";
import { OVERLAY, interiorBox, openingSides } from "../apartment_rules.js";
import { doorSwingPolys, polysIntersect } from "../swing_clearance.js";
import { roomTypeOf } from "../room_types.js";

const WAYS = ["R_IN", "L_IN", "R_OUT", "L_OUT"];
const HALLS = new Set(["corridor", "entry", "landing", "living", "livingKitchen"]);

export function hangDoors(openingIds) {
  const rooms = detectRooms(), leaves = S.openings.filter(o => o.type === "door" && !o.isSliding && !o.isPocket && (!openingIds || openingIds.has(o.id)));
  const solid = S.items.filter(it => (!OVERLAY.has(it.type) || it.type === "curtain") && it.on == null && !(it.elev > 200)).map(it => ({ x: it.x, z: it.z, poly: itemCorners(it) }));
  const plans = leaves.map(door => {
    const sides = openingSides(door, S.walls, rooms), was = door.swingDir;
    if (!sides) return null;
    const { c, n, along } = sides.geo, type = r => roomTypeOf(S.roomMeta[r?.key]);
    const inside = !sides.a ? sides.b : !sides.b ? sides.a : HALLS.has(type(sides.a)) && !HALLS.has(type(sides.b)) ? sides.b : HALLS.has(type(sides.b)) && !HALLS.has(type(sides.a)) ? sides.a : null;
    const near = solid.filter(q => Math.hypot(q.x - c.x, q.z - c.z) < 330);
    const ways = WAYS.map((way, order) => {
      door.swingDir = way;
      const polys = doorSwingPolys(door);
      const mid = polys.flat().reduce((s, p, _, all) => ({ x: s.x + p.x / all.length, z: s.z + p.z / all.length }), { x: 0, z: 0 });
      const depth = (mid.x - c.x) * n.x + (mid.z - c.z) * n.z, into = depth > 0 ? sides.a : sides.b;
      let price = order * 0.1 + polys.reduce((k, p) => k + near.filter(q => polysIntersect(p, q.poly)).length, 0) * 100;
      if (inside ? into !== inside : !into) price += into ? 24 : 40;
      if (into) { // hinge side: the open leaf rests by the closer cross wall
        const b = interiorBox(into), hinge = polys[0]?.[0] || c, u = Math.sign((hinge.x - c.x) * along.x + (hinge.z - c.z) * along.z) || 1;
        const reach = dir => Math.abs(along.x) > 0.5 ? (dir * along.x > 0 ? b.x1 - c.x : c.x - b.x0) : (dir * along.z > 0 ? b.z1 - c.z : c.z - b.z0);
        if (reach(u) > reach(-u) + 15) price += 6;
      }
      return { way, polys, price };
    });
    door.swingDir = was;
    return { door, ways, pick: ways.reduce((a, b) => b.price < a.price ? b : a) };
  }).filter(Boolean);
  // settle leaves that would meet, two rounds
  for (let round = 0; round < 3; round++) for (const plan of plans) {
    const others = plans.filter(p => p !== plan).flatMap(p => p.pick.polys);
    plan.pick = plan.ways.map(w => ({ ...w, total: w.price + (w.polys.some(p => others.some(o => polysIntersect(p, o))) ? 45 : 0) })).reduce((a, b) => b.total < a.total ? b : a);
  }
  for (const { door, pick } of plans) door.swingDir = pick.way;
}
