import { inRoom } from "../geometry/room_boundary.js";
/* The pieces of every storey of the open project, for the shopping list. */
import { S } from "../state.js";
import { projectStoreys, sceneRooms } from "../quant/facts.js";
import { roomDisplayName } from "../generator/room_names.js";

/* Where a piece stands, as a person would say it: its room, and the floor only
   when there is more than one. */
export function placeNamer(scene, floor, several) {
  const rooms = sceneRooms(scene).map(room => ({ pts: room.pts, holes: room.holes, name: roomDisplayName(scene.roomMeta?.[room.key]) }));
  return it => {
    const room = rooms.find(r => r.name && inRoom(r, it.x, it.z))?.name || "";
    return !room ? floor : several && floor ? `${room} (${floor})` : room;
  };
}

export function planStoreys() {
  const storeys = projectStoreys(S);
  return storeys.map(({ name, scene }) => ({ name: name || "", items: scene.items || [], placeOf: placeNamer(scene, name || "", storeys.length > 1) }));
}
