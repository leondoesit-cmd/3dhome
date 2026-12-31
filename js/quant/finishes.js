/* Finish quantities per room from js/quant/facts.js room facts: floor area
   with waste, tile count, wall faces net of openings, paint litres, wall tiles
   and skirting net of doors. room.finishes (js/quant/room_finishes.js), where
   the room has any, replaces the automatic skirting and moves the faces under
   zones and the designed ceiling to what covers them. */
import { floorFamily } from "./settings.js";

const LOW_SILL_CM = 15;   // an opening starting below this breaks the skirting

export function roomQuantities(room, settings) {
  const family = floorFamily(room.floor);
  const floorNet = room.areaM2;
  const estimated = floorNet != null && !!(room.estimated || room.reference);
  const floorWithWaste = floorNet == null ? null : floorNet * (1 + settings.waste[family] / 100);
  const tiles = floorNet == null ? null : family === "tile" || family === "stone"
    ? Math.max(0, Math.ceil(floorWithWaste * 10000 / (settings.tileW * settings.tileD) - 1e-9)) : 0;
  const faces = room.edges.filter((e) => e.height > 0);
  const areaOf = (e) => e.area ?? e.length * e.height; // a sloped top has less than its height says
  const gross = faces.reduce((sum, e) => sum + areaOf(e), 0);
  let openingArea = 0, doorWidth = 0;
  const cut = new Map(); // wall → what its openings take
  for (const o of room.openings) {
    const wallHeight = Math.max(0, ...faces.filter((e) => e.wallId === o.wallId).map((e) => e.height));
    if (!wallHeight) continue;
    const area = o.width * Math.max(0, Math.min(wallHeight, o.sill + o.height) - Math.max(0, o.sill));
    openingArea += area;
    cut.set(o.wallId, (cut.get(o.wallId) || 0) + area);
    if (o.sill < LOW_SILL_CM) doorWidth += o.width;
  }
  const length = faces.reduce((sum, e) => sum + e.length, 0);
  const wallNet = room.outdoor ? 0 : Math.max(0, gross - openingArea) / 10000;
  const finish = room.outdoor ? "none" : room.wallFinish;
  const own = room.finishes || {}, zones = own.zones || [], over = own.ceiling;
  const zoned = (trade) => zones.reduce((sum, z) => sum + (!trade || z.trade === trade ? z.m2 : 0), 0);
  // the wall's own finish shows on the rest; a wall with zones is measured as built
  const measured = new Set((own.bare || []).map((b) => b.wallId));
  const plain = faces.filter((e) => !measured.has(e.wallId)).reduce((sum, e) => sum + areaOf(e), 0) - [...cut].reduce((sum, [id, area]) => sum + (measured.has(id) ? 0 : area), 0);
  const bare = room.outdoor ? 0 : Math.max(0, plain) / 10000 + (own.bare || []).reduce((sum, b) => sum + b.m2, 0);
  let ceilingPaint = floorNet, ceilingFinish = 0;
  if (over?.tex) {
    ceilingFinish = over.panel + over.drop;
    ceilingPaint = Math.max(0, floorNet - over.panel - over.dropDown);
  } else if (over) ceilingPaint = floorNet + Math.max(0, over.drop - over.dropDown); // the sides of the drop
  const ceiling = floorNet != null && !room.outdoor && settings.paintCeiling ? ceilingPaint : 0;
  const paintArea = (finish === "paint" ? bare : 0) + zoned("paint") + ceiling;
  const wallTile = (finish === "tile" ? bare : 0) + zoned("tile");
  return {
    family, floorNet, floorWithWaste, tiles, estimated, paintEstimated: estimated && ceiling > 0, wallNet, wallFinish: finish,
    openingArea: openingArea / 10000, paintArea, paintLitres: paintArea * settings.coats / settings.coverage,
    wallTileNet: wallTile, wallTileWithWaste: wallTile * (1 + settings.waste.wallTile / 100),
    skirtingM: own.skirting !== undefined ? own.skirting?.m || 0 : room.outdoor || finish === "tile" ? 0 : Math.max(0, length - doorWidth) / 100,
    corniceM: own.cornice?.m || 0, claddingWithWaste: zoned("cladding") * (1 + settings.waste.wallTile / 100),
    dropCeiling: over?.drop || 0, ceilingFinish, slats: over?.slats || 0, beamsM: over?.beamsM || 0, ledM: over?.ledM || 0,
  };
}
