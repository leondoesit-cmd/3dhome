// Stable semantic types take precedence over editable display names. The name
// fallback is only for legacy generator records that predate typed rooms.
import { ROOM_PRESETS, roomPreset } from "./room_presets.js";
const LEGACY_TYPES = Object.freeze({
  "Living / Kitchen": "livingKitchen", "Living Room": "living", "Kitchen": "kitchen",
  "Master Bedroom": "masterBedroom", "Bedroom": "bedroom", "Bedroom 2": "kidsRoom",
  "Corridor": "corridor", "Bathroom": "bathroom",
});
export function roomTypeOf(meta) {
  if (!meta) return null;
  if (meta.roomType) return roomPreset(meta.roomType) ? meta.roomType : null;
  if (meta.preset) return roomPreset(meta.preset) ? meta.preset : null;
  return typeForName(meta.name);
}

// A room called exactly what the app calls a type is that type: older versions
// had a list of names under the name field that set no type.
const HEBREW = Object.freeze({
  living: "סלון", livingKitchen: "סלון / מטבח", kitchen: "מטבח", dining: "פינת אוכל", office: "חדר עבודה",
  bedroom: "חדר שינה", masterBedroom: "חדר הורים", kidsRoom: "חדר ילדים", halfRoom: "חדרון", safeRoom: "ממ״ד",
  closet: "חדר ארונות", bathroom: "חדר רחצה", ensuite: "רחצה צמודה", wc: "שירותים", laundry: "חדר כביסה",
  storage: "מחסן", corridor: "מסדרון", entry: "כניסה", landing: "פודסט", balcony: "מרפסת",
  serviceBalcony: "מרפסת שירות", terrace: "מרפסת גג",
});
const NAMES = new Map([
  ...ROOM_PRESETS.flatMap(p => [[p.name, p.id], [HEBREW[p.id], p.id]]),
  ["Safe room (protected space)", "safeRoom"], ...Object.entries(LEGACY_TYPES),
]);
export const typeForName = name => NAMES.get(String(name ?? "").trim()) ?? null;

// The same answer wherever the user gave it: the room type, the safe-room
// question of "Change many walls" (spaceClass), or simply the room's name.
export const SAFE_ROOM_NAME = /ממ\s*["'״׳“”]?\s*ד|מרחב מוגן|חדר מוגן|\bmamad\b|\bsafe[ _-]?room\b|\bprotected (?:room|space)\b/i;
export function isSafeRoom(meta) {
  // a chosen type decides, then the answer; a name only guesses
  const chosen = roomTypeOf({ roomType: meta?.roomType, preset: meta?.preset });
  if (chosen) return chosen === "safeRoom";
  if (meta?.spaceClass) return meta.spaceClass === "mamad";
  return [meta?.roomType, meta?.preset, meta?.name].some(label => SAFE_ROOM_NAME.test(label || ""));
}

export function setRoomName(meta, name) {
  meta.name = name;
  delete meta.sampleName;
}
