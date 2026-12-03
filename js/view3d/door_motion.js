/* Door poses are local to their hinge or sliding track. */
const FRAME_MS = 1000 / 60;

function slideDistance(door) {
  return door.userData.slideDir * door.userData.width * 0.9;
}

function readDoorFraction(door) {
  const { type, open, leaves, maxOpen } = door.userData;
  let fraction;
  if (type === "slide") fraction = door.position.x / slideDistance(door);
  else if (type === "double") {
    const leaf = leaves?.[0];
    fraction = leaf && leaf.rotation.y / leaf.userData.maxOpen;
  } else fraction = door.rotation.y / maxOpen;
  return Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : Number(!!open);
}

function setDoorFraction(door, fraction) {
  const { type, leaves, maxOpen } = door.userData;
  if (type === "slide") door.position.x = slideDistance(door) * fraction;
  else if (type === "double") {
    for (const leaf of leaves || []) leaf.rotation.y = leaf.userData.maxOpen * fraction;
  } else if (type === "swing") door.rotation.y = maxOpen * fraction;
}

export function initializeDoorPose(door) {
  setDoorFraction(door, Number(!!door.userData.open));
}

export function restoreDoorMotion(doors, previous) {
  if (!previous.length) return;
  const byOpening = new Map();
  for (const door of previous) {
    if (door.userData?.opening) byOpening.set(door.userData.opening, door);
  }
  for (const door of doors) {
    const old = byOpening.get(door.userData.opening);
    if (old && old.userData.type === door.userData.type) setDoorFraction(door, readDoorFraction(old));
  }
}

export function advanceDoorPoses(doors, elapsedMs) {
  if (!doors?.length) return false;
  const elapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : FRAME_MS;
  const blend = 1 - Math.pow(0.9, elapsed / FRAME_MS);
  let changed = false;
  for (const door of doors) {
    if (!door.userData) continue;
    const current = readDoorFraction(door), target = Number(!!door.userData.open);
    if (current === target) continue;
    const eased = current + (target - current) * blend;
    const next = Math.abs(target - eased) < 0.0001 ? target : eased;
    if (next === current) continue;
    setDoorFraction(door, next);
    // The final snap still changes the caster and needs a shadow update.
    changed = true;
  }
  return changed;
}
