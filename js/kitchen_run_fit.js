import { roomBoundaries } from "./geometry/room_boundary.js";
/* Where a kitchen run fits along a wall: the face of the wall inside a room,
   less the doors in it. Pure (everything comes from the state passed in), so
   the dialog in js/pro_actions.js can start with an answer instead of asking
   which side of the drawing direction the room is on. */
import { detectRooms, wallGeom } from "./geometry.js";
import { innerOutline } from "./quant/facts.js";

const SPARE = 5; // cm left at the start of a run where there is room, for a filler
const EDGE = 2; // cm a run always keeps from a corner or a door frame at each end

/* What stands in a base cabinet's way: a door or passage, or a window whose
   sill is lower than the worktop. */
function blocks(opening, height) {
  return opening.type !== "window" || (Number(opening.sill) || 0) < height;
}

/* The free stretches of one side of a wall, from the wall's start:
   [{ from, to }]. The wall's +1 side is the
   one its normal (-uz, ux) points to. */
export function freeStretches(state, wall, span, height = 90) {
  const holes = (state.openings || []).filter(o => String(o.wall) === String(wall.id) && blocks(o, height))
    .map(o => ({ from: o.s - o.width / 2, to: o.s + o.width / 2 })).sort((a, b) => a.from - b.from);
  const out = []; let at = span.from;
  for (const hole of holes) {
    if (hole.from > at) out.push({ from: at, to: Math.min(hole.from, span.to) });
    at = Math.max(at, hole.to);
  }
  if (span.to > at) out.push({ from: at, to: span.to });
  return out.filter(s => s.to - s.from > 1);
}

/* The rooms a wall faces: [{ room, side, from, to }], where from..to is the
   part of the wall inside that room, the larger room first. */
export function wallSides(state, wall, rooms = detectRooms()) {
  const g = wallGeom(wall), out = [];
  for (const room of rooms) {
    const loops = roomBoundaries(room).filter(loop => loop.ids.includes(String(wall.id)));
    if (!loops.length) continue;
    let from = Infinity, to = -Infinity, side = 0;
    for (const edge of loops.flatMap(loop => innerOutline(state, loop).edges)) {
      if (edge.wall !== wall) continue;
      for (const p of [edge.a, edge.b]) {
        const s = (p.x - g.a.x) * g.ux + (p.z - g.a.z) * g.uz;
        from = Math.min(from, s); to = Math.max(to, s);
      }
      side = Math.sign(edge.nx * -g.uz + edge.nz * g.ux) || side;
    }
    if (side && to - from > 1) out.push({ room, side, from, to });
  }
  return out.sort((a, b) => b.room.area - a.room.area);
}

/* The run to propose: the longest free stretch, filled with whole units. */
export function proposeRun(state, wall, place, width = 60, height = 90) {
  const free = freeStretches(state, wall, place, height).sort((a, b) => (b.to - b.from) - (a.to - a.from))[0];
  if (!free) return null;
  const room = free.to - free.from, count = Math.min(12, Math.floor((room - 2 * EDGE) / width + 1e-6));
  if (count < 1) return null;
  return { count, start: Math.round((free.from + Math.min(SPARE, (room - count * width) / 2)) * 10) / 10 };
}

/* Whether a run from `start` stands clear of the corners and the doors. */
export function runFits(state, wall, place, start, length, height = 90) {
  return freeStretches(state, wall, place, height).some(s => start >= s.from - 0.5 && start + length <= s.to + 0.5);
}

export function runSpace(state, wall, place, start, length, height) {
  const stretch = freeStretches(state, wall, place, height)
    .find(s => start >= s.from - 0.5 && start + length <= s.to + 0.5);
  if (!stretch) return null;
  const reverse = place.side < 0;
  const windows = (state.openings || []).filter(o => String(o.wall) === String(wall.id) && o.type === "window")
    .map(o => {
      const center = reverse ? start + length - o.s : o.s - start;
      return { from: center - o.width / 2, to: center + o.width / 2 };
    }).filter(a => a.to > 0 && a.from < length);
  const first = start - stretch.from >= 30;
  const last = stretch.to - start - length >= 30;
  return { windows, free: { left: reverse ? last : first, right: reverse ? first : last } };
}
