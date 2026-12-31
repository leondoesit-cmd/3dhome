/* What the room finishes add to the quantities: skirting and cornice lengths,
   finish zones on the walls and designed ceilings, per room of one storey, in
   metres and square metres. The figures come from the same geometry the 3D
   view draws (js/room_finishes.js, js/wall_finish_zones.js,
   js/room_ceiling.js); js/quant/finishes.js folds them into a room's
   quantities and js/quant/estimate.js prices them. */
import { withFloorScene } from "../floor_stack.js";
import { detectRooms } from "../geometry.js";
import { triangulatePolygon } from "../core/part_tessellate.js";
import { ceilingQuantities, ceilingOf } from "../room_ceiling.js";
import { corniceOf, skirtingOf, trimQuantities, wallRoomFaces } from "../room_finishes.js";
import { WALL_H } from "../state.js";
import { bareArea, zoneQuantities } from "../wall_finish_zones.js";
import { materialFromRef } from "../material_library.js";

const outlineTriangles = (pts) => triangulatePolygon(pts.map((p, index) => ({ u: p.x, v: p.z, index }))).map((t) => t.map((p) => p.index));

/* Which trade lays it: the painter, the tiler, or somebody fixing panels,
   paper, plaster or stone. */
export function finishTrade(tex) {
  if (!tex) return "paint";
  const m = materialFromRef(tex);
  return m && (m.cat === "tiles" || /\btiles?\b|mosaic|zellige/i.test(m.id.replace(/_/g, " ") + " " + (m.subject || ""))) ? "tile" : "cladding";
}

const trim = (row) => row && { profile: row.profile, height: row.height, m: row.length / 100 };

function ceilingFigures(rows) {
  const sum = (roles, key) => rows.filter((r) => roles.includes(r.role)).reduce((s, r) => s + r[key], 0);
  const face = rows.find((r) => r.role === "drop" || r.role === "panel");
  return {
    type: rows[0]?.type ?? null, tex: face?.tex ?? null, drop: (sum(["drop"], "down") + sum(["drop"], "side")) / 1e4,
    dropDown: sum(["drop"], "down") / 1e4, panel: sum(["panel"], "down") / 1e4,
    slats: sum(["slats"], "cover") / 1e4, slatsM: sum(["slats"], "length") / 100, beamsM: sum(["beams"], "length") / 100,
    ledM: sum(["led"], "length") / 100, lumens: sum(["led"], "lumens"),
  };
}

/* bare: [{wallId, m2}], what the walls with zones still show of their own
   finish in the room.
   {rooms: Map(room key → {skirting, cornice, zones, bare, ceiling}), outside: [zones
   on faces no room looks at]}. A part a room leaves on automatic is undefined;
   one it does without is null. */
export function storeyFinishes(state, scene) {
  const read = () => {
    const rooms = detectRooms(), out = { rooms: new Map(), outside: [] }, trims = trimQuantities(rooms), ceilings = ceilingQuantities(outlineTriangles, rooms);
    for (const room of rooms) {
      const meta = state.roomMeta?.[room.key], entry = { zones: [], bare: [] };
      if (skirtingOf(meta)) entry.skirting = trim(trims.find((r) => r.roomKey === room.key && r.kind === "skirting")) || null;
      if (corniceOf(meta)) entry.cornice = trim(trims.find((r) => r.roomKey === room.key && r.kind === "cornice")) || null;
      if (ceilingOf(meta)) entry.ceiling = ceilingFigures(ceilings.filter((r) => r.roomKey === room.key));
      out.rooms.set(room.key, entry);
    }
    for (const wall of state.walls) {
      if (["demolition", "demolish"].includes(wall.phase)) continue;
      const rows = zoneQuantities([wall]);
      if (!rows.length) continue;
      const faces = wallRoomFaces(wall, rooms);
      for (const face of faces) out.rooms.get(face.room.key).bare.push({ wallId: wall.id, m2: bareArea(wall, face.side, face.room.ceilH || WALL_H) / 1e4 });
      for (const row of rows) {
        const zone = { trade: finishTrade(row.tex), tex: row.tex, color: row.color, kind: row.kind, m2: row.area / 1e4 }, face = faces.find((f) => f.side === row.side);
        (face ? out.rooms.get(face.room.key).zones : out.outside).push(zone);
      }
    }
    return out;
  };
  return scene === state ? read() : withFloorScene(state, scene, read);
}
