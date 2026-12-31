import { floorList } from "./floor_scene.js";
// A legacy stairwell takes its flight from the closest lower storey with
// that stair id. During deletion the live list may already lack the flight.
export function stairSourceFloor(hole, state, hostId = state.workspace?.activeFloor, editing = null) {
  if (hole.stairsFloorId != null) return hole.stairsFloorId;
  const floors = state.workspace?.floors || [], active = state.workspace?.activeFloor;
  const host = floors.find(f => f.id === hostId);
  let below = null;
  for (const f of floors) {
    if (!(f.elevation < host?.elevation) || (below && f.elevation <= below.elevation)) continue;
    const items = f.id === active ? state.items : floorList(f.scene, "instances");
    if ((f.id === active && editing?.id === hole.stairsId) ||
        items?.some(it => it?.type === "stairs" && it.id === hole.stairsId)) below = f;
  }
  return below?.id ?? hostId;
}

export function boundToFlight(hole, flight, state, hostId, sourceId = state.workspace?.activeFloor) {
  return hole?.stairsId != null && hole.stairsId === flight.id &&
    stairSourceFloor(hole, state, hostId, sourceId === state.workspace?.activeFloor ? flight : null) === sourceId;
}
