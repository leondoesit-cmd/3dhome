/* The key the room caches in js/geometry.js are held under. Every wall length
   on the plan asks for it, and formatting a few thousand numbers into a string
   each time cost far more than the answer: the string is rebuilt only when one
   of the values going into it has changed. */
import { wallPhase } from "./wall_types.js";

let seen = [], at = 0, last = "";

function put(value) {
  if (seen[at] !== value) { seen[at] = value; last = ""; }
  at++;
}

export function topologySignature(nodes, walls, wallOffset) {
  const before = seen.length;
  at = 0;
  put(nodes.length);
  put(walls.length);
  for (let i = 0; i < nodes.length; i++) { put(nodes[i].x); put(nodes[i].z); }
  for (let i = 0; i < walls.length; i++) {
    const wall = walls[i], curve = wall.geometry || wall.curve;
    put(wall.id);
    put(wall.a);
    put(wall.b);
    put(wall.height);
    put(wallPhase(wall) === "demolition" ? "demolition" : wall.kind || "normal");
    put(wallOffset(wall));
    // a curve is edited in place, so it is compared by its text
    put(curve ? JSON.stringify(curve) : null);
  }
  if (last && at === before) return last;
  seen.length = at;
  // Typed dimensions can differ by less than a hundredth of a centimetre.
  // Cache the actual coordinates so a successful edit cannot show stale faces.
  let text = seen[0] + "|" + seen[1], k = 2;
  for (let i = 0; i < nodes.length; i++) {
    text += ";" + seen[k++] + "," + seen[k++];
  }
  for (let i = 0; i < walls.length; i++) {
    text += ";" + [seen[k], seen[k + 1], seen[k + 2], seen[k + 3], seen[k + 4], seen[k + 5]].join(",");
    if (seen[k + 6] !== null) text += "," + seen[k + 6];
    k += 7;
  }
  return (last = text);
}
