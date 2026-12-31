/* Reverberation time per room by Sabine, RT60 = 0.161 V / A, with typical
   mid-frequency (500 Hz) absorption coefficients. A screening estimate. */
import { floorFamily } from "./settings.js";

export const ALPHA = Object.freeze({
  floor: { tile: 0.02, stone: 0.02, wood: 0.07, resilient: 0.04, concrete: 0.02, carpet: 0.3 },
  paint: 0.04, tile: 0.02, ceiling: 0.05, glass: 0.1, door: 0.08, open: 1,
});

/* Equivalent absorption area (m²) one piece of furniture adds. */
export function itemAbsorption(item) {
  const type = String(item.type || ""), w = (Number(item.w) || 0) / 100, d = (Number(item.d) || 0) / 100, h = (Number(item.h) || 0) / 100;
  if (/light|lamp|mirror|tv$|^art$|hood|^ac$/i.test(type)) return 0;
  if (/curtain|drape/i.test(type)) return 0.5 * w * h;
  if (/rug|carpet/i.test(type)) return 0.3 * w * d;
  if (/sofa|couch|armchair|^bed|bunk|crib|pouf|mattress|ottoman|beanbag/i.test(type)) return 0.75 * w * d;
  if (/bookshelf|bookcase|wardrobe|coatRack|shoe/i.test(type)) return 0.15 * w * h;
  if (/chair|stool|bench/i.test(type)) return 0.2;
  return 0.05 * w * d;
}

export function rt60Target(type) {
  if (["bedroom", "masterBedroom", "kidsRoom", "halfRoom", "safeRoom", "office"].includes(type)) return 0.6;
  if (["living", "dining", "livingKitchen"].includes(type)) return 0.7;
  return 0.9;
}

export function roomAcoustics(room) {
  const floorM2 = room.areaM2, volume = room.volumeM3;
  const family = floorFamily(room.floor);
  const floorAlpha = /^carpet/.test(room.floor) ? ALPHA.floor.carpet : ALPHA.floor[family];
  let absorption = floorM2 * floorAlpha + floorM2 * ALPHA.ceiling;
  let wall = room.edges.reduce((sum, e) => sum + e.length * e.height, 0) / 10000;
  // an edge with no wall face (room divider, railing) lets sound out
  absorption += room.edges.filter((e) => !e.height).reduce((sum, e) => sum + e.length * room.heightCm, 0) / 10000 * ALPHA.open;
  for (const o of room.openings) {
    const area = Math.min(wall, o.width * Math.min(o.height, Math.max(0, room.heightCm - o.sill)) / 10000);
    wall -= area;
    absorption += area * (o.type === "window" ? ALPHA.glass : o.type === "door" ? ALPHA.door : ALPHA.open);
  }
  absorption += wall * (room.wallFinish === "tile" ? ALPHA.tile : ALPHA.paint);
  absorption += room.items.reduce((sum, item) => sum + itemAbsorption(item), 0);
  const rt60 = absorption > 0 ? 0.161 * volume / absorption : 0;
  const target = rt60Target(room.type);
  const verdict = rt60 < 0.25 ? "damped" : rt60 <= target ? "good" : rt60 <= target * 1.5 ? "lively" : "echoey";
  return { rt60, target, verdict, volume, absorption, extraNeeded: rt60 > target ? 0.161 * volume / target - absorption : 0 };
}
