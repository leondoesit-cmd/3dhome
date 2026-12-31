/* What must hold before a recognised photo replaces a floor (js/ui_blueprint.js):
   nothing on it is protected, and it is still the floor the user was looking
   at. In a shared plan somebody else may have worked on it meanwhile. */
import { S, planPlace } from "./state.js";
import { BP_ENDPOINT, BP_MODELS } from "./blueprint.js";
import { layerOf } from "./layers.js";
import { itemUserLocked } from "./user_layers.js";

export function floorProtected() {
  // a padlock set by hand; the others follow the layer being worked on
  const handLocked = id => { const layer = S.layers?.[id]; return !!layer?.locked && !layer.autoLock; };
  const padlock = kind => handLocked(layerOf(kind)), sheet = S.blueprintTrace;
  const some = (list, test = () => true) => (list || []).some(test);
  return !!(S.structLocked || S.layers?.structure?.locked ||
    some(S.walls, w => w.locked || itemUserLocked(w)) || some(S.items, i => padlock("item") || i.locked || itemUserLocked(i)) ||
    some(S.openings, o => padlock("opening") || o.locked || itemUserLocked(o)) || some(Object.values(S.roomMeta || {}), m => m?.locked) ||
    (handLocked("annotations") && some(S.annotations)) || (handLocked("underlay") && !!(sheet?.dataUrl || sheet?.vector)) ||
    some(S.wallCons) || some(S.roomCons) || some(S.slabOpenings) || some(S.markers) ||
    some(S.mep?.nodes) || some(S.mep?.runs));
}

/* Everything the import would replace, and where. How strongly the sheet
   underneath is shown is each person's own choice, not a change to the plan. */
export function floorSeen() {
  const { visible, opacity, ...sheet } = S.blueprintTrace || {};
  return JSON.stringify([planPlace(S), S.nodes, S.walls, S.openings, S.items, S.annotations, S.roomMeta, sheet]);
}

/* Where the picture is read, following js/blueprint.js: Automatic and the
   Basalt model go through the server that runs the app, OpenCV always to a
   program on this computer, a model of one's own to its address. So the dialog can say so before it is sent.
   → { key, host } for the texts bp3_at_*. */
export function readingPlace(engine, endpoint, here = location.hostname) {
  const local = host => ["localhost", "127.0.0.1", "[::1]", "::1"].includes(host) || host.endsWith(".localhost");
  if (engine === "browser" || engine === "qwen3.5-0.8b") return { key: "browser" };
  if (engine === "cv" || engine.startsWith("cv+")) return { key: "computer" };
  const relay = engine === "auto" || !!BP_MODELS.find(m => m.id === engine && m.engine === "basalt");
  let host = here;
  if (!relay) {
    const address = endpoint || BP_ENDPOINT; // what js/blueprint.js falls back to
    try { host = new URL(address, "http://" + here).hostname; } catch { host = address; }
  }
  if (local(host)) return { key: "computer" };
  return { key: engine === "auto" ? "either" : "sent", host };
}
