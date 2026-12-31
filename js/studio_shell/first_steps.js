/* What a beginner does next, one step at a time. Pure: the start page and the
   strip over the plan (next_step.js) draw it, tests read it. */
import { itemsInRooms } from "../style_palettes.js";
import { boundaryWallIds } from "../geometry/room_boundary.js";
import { roomTypeOf } from "../room_types.js";
import { parseLength } from "../planning_units.js";

export const ROOM_USES = ["living", "bedroom", "kitchen", "bathroom", "office"];
export const SIZE_LIMITS = { min: 100, max: 2000 }; // cm, inside the walls

/* Typed inside sizes -> { width, depth } in cm, or { bad: "width"|"depth" }. */
export function roomSize(width, depth, unit) {
  const size = { width: parseLength(width, unit), depth: parseLength(depth, unit) };
  for (const side of ["width", "depth"])
    if (!(size[side] >= SIZE_LIMITS.min && size[side] <= SIZE_LIMITS.max)) return { bad: side };
  return size;
}

// A typed rectangle is measured between its finished faces by default.
// The room command takes the distance between the wall centre lines.
export function rectangleSize(w, d, thickness, centre = false) {
  if (![w,d,thickness].every(Number.isFinite) || thickness <= 0) return null;
  const insideWidth = centre ? w - thickness : w;
  const insideDepth = centre ? d - thickness : d;
  if (insideWidth <= 0 || insideDepth <= 0) return null;
  return {
    width: insideWidth + thickness, depth: insideDepth + thickness,
    insideWidth, insideDepth,
    outsideWidth: insideWidth + 2 * thickness, outsideDepth: insideDepth + 2 * thickness,
    area: insideWidth * insideDepth / 10000
  };
}

/* How a chosen plan file is brought in. */
export function planFileKind(name, type = "") {
  const ext = String(name || "").toLowerCase().split(".").pop();
  if (ext === "json" || ext === "geojson") return "project";
  if (ext === "dxf") return "dxf";
  if (ext === "pdf" || type === "application/pdf") return "pdf";
  if (/^(png|jpe?g|webp)$/.test(ext) || /^image\/(png|jpeg|webp)$/.test(type)) return "image";
  return "";
}

// A shared wall belongs to both room keys. Furniture uses the same point
// containment rule as the room finishes and furniture inspector.
export function roomFacts(rooms, { roomMeta, openings, items }) {
  return rooms.map(room => {
    const walls = new Set(boundaryWallIds(room));
    const adjacent = openings.filter(o => walls.has(String(o.wall)));
    return {
      key: room.key,
      use: roomTypeOf(roomMeta[room.key]) || (roomMeta[room.key]?.isCorridor ? "corridor" : null) ||
        (roomMeta[room.key]?.name ? "named" : null),
      door: adjacent.some(o => o.type === "door" || o.type === "passage"),
      window: adjacent.some(o => o.type === "window"),
      furnished: itemsInRooms(items, [room]).length > 0,
    };
  });
}

export function stepKey({ id, room }) {
  return room ? id + ":" + room : id;
}

export function nextStep({ rooms, selected, seen3d, skipped = new Set(), requestedUse, imported }) {
  const step = (id, at, room = null) => ({ id, at, of: 6, room });
  if (!rooms.length) return step("room", 1);
  const target = rooms.find(r => r.key === requestedUse);
  if (target && !target.use) return step("use", 2, target.key);
  const chosen = rooms.find(r => r.key === selected);
  // a plan read from a drawing has its doors and windows: only a room picked there gets steps
  const others = imported ? [] : rooms.filter(r => r !== chosen);
  const order = chosen ? [chosen, ...others] : others;
  for (const room of order) {
    const steps = [
      ["use", room.use],
      ["door", room.door],
      ["window", room.window || ["bathroom", "corridor", "storage"].includes(room.use)],
      ["furnish", room.furnished],
    ];
    for (const [index, [id, done]] of steps.entries()) {
      const next = step(id, index + 2, room.key);
      if (!done && !skipped.has(stepKey(next))) return next;
    }
  }
  return seen3d || skipped.has("see") ? null : step("see", imported ? 0 : 6);
}
