/* An opening whose wall now runs the other way. The wall's tangent and normal
   both reverse, so the hinge side and the face it swings to, a slide's
   direction and the two leaves of a pair are renamed to stay where they are. */
const TURNED_SWING = { R_IN: "L_OUT", L_IN: "R_OUT", R_OUT: "L_IN", L_OUT: "R_IN" };

export function turnOpening(o) {
  if (o.type !== "door") return o;
  o.swingDir = TURNED_SWING[o.swingDir || "R_IN"] || o.swingDir;
  if ((o.isSliding || o.isPocket) && ["-1", "1"].includes(String(o.slideDir))) o.slideDir = String(o.slideDir) === "-1" ? "1" : "-1";
  if (o.isDouble && Number(o.leafA) > 0) { const first = o.width - Number(o.leafA); o.leafB = Number(o.leafA); o.leafA = first; }
  return o;
}
