import { partCode } from "../part_codes.js";

const wallName = id => partCode("wall", id);
const sameHold = (a, b) => a.kind === b.kind && a.id === b.id;

// Read the final write set, not the intermediate position after the first axis.
function describeHold({ kind, id }, edit, before) {
  if (kind === "length") {
    const change = edit.walls.find(w => w.id === id);
    const wall = before.walls.find(w => w.id === id);
    if (!change || !wall) return null;
    return { kind: "wall", id, name: wallName(id), type: kind,
      from: wall.lockClearL ?? wall.clearL ?? change.clearFrom, to: change.clearTo, angle: false };
  }
  const change = edit.dimensions.find(c => c.id === id);
  if (kind !== "offset" || !change) return null;
  const { wall, ref, value } = change.from;
  return { kind: "dimension", id, name: [wall, ref].map(wallName).join(" / "),
    type: kind, from: value, to: change.to.value, angle: false };
}

// Retry the complete move, including both axes and all post-slide checks.
// The solver can expose another hold only after the preceding slide succeeds.
export function probeResize(before, moves, side, failure, attempt) {
  const updates = [];
  for (let round = 0; round < 4 && failure.reason === "RESIZE_HELD"; round++) {
    const count = updates.length;
    for (const { kind, id } of failure.broken) {
      if (kind !== "length" && kind !== "offset") return null;
      if (!updates.some(h => sameHold(h, { kind, id }))) updates.push({ kind, id });
    }
    if (updates.length === count) return null;
    const trial = attempt(moves, updates);
    if (!trial.ok) {
      failure = trial;
      continue;
    }
    const holds = updates.map(h => describeHold(h, trial.edit, before));
    if (holds.some(h => !h || !Number.isFinite(h.from) || !Number.isFinite(h.to) ||
        h.from === h.to || h.type === "length" && h.to <= 0)) return null;
    trial.preview.holds = holds;
    return { ...trial, side: side ?? moves[0].side, holds };
  }
  return null;
}

export function compareResizes(a, b) {
  return (a.holds?.length || 0) - (b.holds?.length || 0) ||
    a.niches - b.niches || a.safe - b.safe || a.outer - b.outer ||
    a.preview.otherRooms.length - b.preview.otherRooms.length;
}

export function rankedResizes(trials) {
  const choices = [];
  for (const trial of trials.sort(compareResizes)) {
    if (choices.some(other => other.side === trial.side &&
        other.holds.every(h => trial.holds.some(t => sameHold(h, t))))) continue;
    choices.push(trial);
    if (choices.length === 3) break;
  }
  return choices;
}

export function matchesUpdates(holds, updates) {
  if (!Array.isArray(updates) || updates.length !== holds.length) return false;
  return holds.every(h => updates.some(u => u && Object.keys(u).length === 3 &&
    sameHold(h, u) && h.to === u.to));
}
