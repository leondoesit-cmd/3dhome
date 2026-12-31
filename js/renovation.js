/* A renovation plan marks each wall existing, to demolish or new (wall.phase,
   js/phase_view.js draws them). The two moves a renovator makes, on plain wall
   arrays: tests/renovation.test.mjs. The commands are js/ui_renovation.js. */
import { setWallPhase, wallPhase } from "./wall_types.js";
import { roomDisplayName } from "./generator/room_names.js";
import { pointInPoly, roomCyclesOf, roomDeclined } from "./geometry.js";
import { effectivePhaseView, phaseWallShown } from "./phase_view.js";
import { S } from "./state.js";
import { hasStandingOverlap } from "./geometry/room_cycles.js";

export function cannotKeepWall(wall, phase) {
  return wallPhase(wall) === "demolition" && phase !== "demolition" &&
    hasStandingOverlap(wall, S.walls, S.nodes);
}

/* The home as it stands: every wall is existing, so what is drawn from here on
   (drawn walls are new) is the renovation. A plan already marked stays as it is. */
export function markExisting(walls) {
  if (!walls.length || walls.some(wall => wallPhase(wall) !== "new")) return false;
  for (const wall of walls) setWallPhase(wall, "existing");
  return true;
}

/* The chosen walls come down, or, when all of them already do, stay. A new wall
   is not demolished: it is not built yet. */
export function toggleDemolition(walls, chosen) {
  const started = markExisting(walls), standing = chosen.filter(wall => wallPhase(wall) !== "new");
  if (!standing.length) return { started, count: 0, demolish: false };
  const demolish = standing.some(wall => wallPhase(wall) !== "demolition");
  for (const wall of standing) setWallPhase(wall, demolish ? "demolition" : "existing");
  return { started, count: standing.length, demolish };
}

// A merge exists only on the drawing. Identify the source rooms across a removed
// partition and ignore stale metadata left at the new boundary's key.
export function mergedRoomName(room, liveRooms, walls, meta) {
  const removed = new Set(walls.filter(w => wallPhase(w) === "demolition").map(w => String(w.id)));
  const sources = liveRooms.filter(r => pointInPoly(r.cx, r.cz, room.pts));
  const joined = sources.filter(r => r.key.split(",").some(id => removed.has(id) &&
    sources.some(other => other !== r && other.key.split(",").includes(id))));
  const names = joined.map(r => roomDisplayName(meta[r.key]).trim()).filter(Boolean);
  return names.length > 1 ? names.join(" + ") : "";
}

export function planLabelRooms(rooms, state = S) {
  const view = effectivePhaseView(state.phaseView, state.walls);
  const demolition = state.walls.some(w => wallPhase(w) === "demolition");
  if (!demolition) return { rooms };
  if (view !== "new") return { rooms, wallPool:state.walls };
  const wallPool = state.walls.filter(w => phaseWallShown(wallPhase(w), view));
  const keys = new Set(rooms.map(r => r.key));
  const visible = roomCyclesOf(wallPool).filter(r => !roomDeclined(r.key)).map(r =>
    keys.has(r.key) ? r : { ...r, displayName:mergedRoomName(r, rooms, state.walls, state.roomMeta) });
  return { rooms:visible, wallPool };
}

export function phaseCounts(walls) {
  const counts = { existing: 0, demolition: 0, new: 0 };
  for (const wall of walls) counts[wallPhase(wall)]++;
  return counts;
}
