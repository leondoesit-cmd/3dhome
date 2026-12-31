/* Furnish one detected room: several arrangements are tried off the record,
   measured with the same criteria tools/apartment_score.mjs reports
   (js/generator/quality.js), and the chosen one is committed through the
   ordinary item command. */
import { S, uid } from "../state.js";
import { itemVSpan, mountAtCeiling } from "../furniture_api.js";
import { attach } from "../stack.js";
import { roomTypeOf } from "../room_types.js";
import { Frame } from "./frame.js";
import { commitGeneratedItem, positionCeilingLight, prepareRoomWalkGrid, releaseRoom, roomRouteFits } from "./place.js";
import { WEIGHTS, openingContext, scoreRoom } from "./quality.js";
import { planRandom } from "./plans.js";
import { furnishDining, furnishKitchen, furnishLiving, furnishLivingKitchen, furnishStudio } from "./furnish_day.js";
import { furnishBathroom, furnishBedroom, furnishCloset, furnishCorridor, furnishEntry, furnishKids, furnishLaundry, furnishOffice, furnishOutdoor, furnishStorage, furnishWc } from "./furnish_private.js";

/* builder, and how many arrangements are worth comparing */
const ROOMS = {
  living: [furnishLiving, 4], livingKitchen: [furnishLivingKitchen, 9], studio: [furnishStudio, 9], kitchen: [furnishKitchen, 6], dining: [furnishDining, 2],
  masterBedroom: [furnishBedroom, 4], bedroom: [furnishBedroom, 4], kidsRoom: [furnishKids, 4], halfRoom: [furnishKids, 3], safeRoom: [furnishKids, 3], office: [furnishOffice, 3],
  bathroom: [furnishBathroom, 4], ensuite: [furnishBathroom, 4], wc: [furnishWc, 2], entry: [furnishEntry, 3], landing: [furnishCorridor, 1], corridor: [furnishCorridor, 1],
  laundry: [furnishLaundry, 1], storage: [furnishStorage, 1], closet: [furnishCloset, 1], balcony: [furnishOutdoor, 1], serviceBalcony: [furnishLaundry, 1], terrace: [furnishOutdoor, 1],
};
const CORE = {
  studio: [["bed"], ["table"], ["fridge"], ["wardrobe"]], living: [["sofa"], ["tv"]], livingKitchen: [["sofa"], ["tv"], ["table"], ["fridge"]], kitchen: [["fridge"], ["sink"], ["cooktop"]],
  masterBedroom: [["bed"], ["wardrobe"]], bedroom: [["bed"], ["wardrobe"]], kidsRoom: [["bed", "bunk"], ["wardrobe"]], bathroom: [["toilet"], ["shower", "bathtub"], ["vanity"]], ensuite: [["toilet"], ["shower", "bathtub"], ["vanity"]], office: [["desk"]], dining: [["table"]],
};
const OPEN_AIR = new Set(["balcony", "serviceBalcony", "terrace"]);
export const furnishable = type => !!ROOMS[type];

/* Build one arrangement and take it off the plan again. */
function tryArrangement(room, type, take, context, options) {
  const base = S.items.length, frame = new Frame(room, type, { ...options, random: planRandom((options.seed || 1) * 31 + take) });
  if (!frame.runs || !frame.runs.length) return null;
  Object.assign(frame, options.frame);
  const light = OPEN_AIR.has(type) ? null : mountAtCeiling(frame.make("ceilingLight"), room.ceilH);
  if (light) light.id = uid();
  try {
    // false: this take has nothing to offer in this room
    if (ROOMS[options.studio ? "studio" : type][0](frame, take) === false) return null;
    if (light && positionCeilingLight(light, room)) S.items.splice(base, 0, light);
    // wall cupboards come before the units below them: a click on the plan
    // picks the later piece, and that should be the unit on the floor
    const order = it => it === light ? 0 : it.type === "upper" || it.type === "hood" ? 1 : 2;
    const items = S.items.slice(base).map((it, i) => ({ it, i })).sort((a, b) => order(a.it) - order(b.it) || a.i - b.i).map(q => q.it), scored = items.map(it => it.hostId != null ? { ...it, on: it.hostId } : it);
    const parts = scoreRoom(room, type, scored, context);
    // a room without its main pieces loses to any arrangement that has them
    const lacking = (CORE[options.studio ? "studio" : type] || []).filter(group => !group.some(t => items.some(it => it.type === t))).length;
    let sum = 0, weight = 0;
    for (const [key, v] of Object.entries(parts)) { sum += v * WEIGHTS[key]; weight += WEIGHTS[key]; }
    return { take, items, score: (weight ? 100 * sum / weight : 0) - lacking * 12, parts };
  } finally { S.items.length = base; }
}

/* Every distinct arrangement of a room, best first. */
export function roomArrangements(room, type, options = {}) {
  const spec = ROOMS[options.studio ? "studio" : type];
  if (!spec) return [];
  prepareRoomWalkGrid(room);
  const context = openingContext(S, [room]).get(room.key), seen = new Set(), list = [];
  for (let take = 0; take < (options.count || spec[1]); take++) {
    const made = tryArrangement(room, type, take, context, options);
    if (!made || !made.items.length) continue;
    const key = made.items.filter(it => it.type !== "plant").map(it => [it.type, Math.round(it.x / 15), Math.round(it.z / 15), it.rot].join()).sort().join(";");
    if (seen.has(key)) continue;
    seen.add(key); list.push(made);
  }
  releaseRoom(room);
  const needsTV = !options.studio && (type === "living" || type === "livingKitchen");
  const hasTV = plan => plan.items.some(it=>it.type === "tv");
  return list.sort((a, b) => (needsTV ? Number(hasTV(b))-Number(hasTV(a)) : 0) || b.score - a.score || a.take - b.take);
}

/* Put an arrangement on the plan. A piece the full placement check refuses is
   left out together with what stood on it. */
export function commitArrangement(arrangement) {
  const placed = new Map(), refused = [];
  for (const source of arrangement.items) {
    const { hostId, seat, ...item } = source;
    if (hostId != null) {
      const host = placed.get(hostId);
      if (!host) { refused.push(item.type); continue; }
      item.x += host.x - arrangement.items.find(it => it.id === hostId).x;
      item.z += host.z - arrangement.items.find(it => it.id === hostId).z;
      attach(item, host);
      item.elev = itemVSpan(host).hi;
    }
    if (item.supportId != null && !placed.has(item.supportId)) delete item.supportId;
    try { placed.set(source.id, commitGeneratedItem(item)); }
    catch { refused.push(item.type); }
  }
  for (const it of placed.values()) if (it.facesId != null && !placed.has(it.facesId)) delete it.facesId;
  return { items: [...placed.values()], refused };
}
export function furnishDetectedRoom(room, meta, options = {}) {
  const type = roomTypeOf(meta);
  if (!type || !ROOMS[type]) return null;
  const list = roomArrangements(room, type, options);
  if (!list.length) return null;
  // Committing moves a piece by the few millimetres its trim needs, which can
  // close a passage that was just wide enough: then the next best one is used.
  const base = S.items.length, pick = options.pick || 0;
  const needsTV = !options.studio && (type === "living" || type === "livingKitchen");
  let withoutTV;
  for (let i = 0; i < list.length; i++) {
    const made = commitArrangement(list[(pick + i) % list.length]);
    prepareRoomWalkGrid(room);
    const clear = roomRouteFits(room.pts, []);
    releaseRoom(room);
    if (clear && (!needsTV || made.items.some(it=>it.type==="tv"))) return made;
    if (clear && !withoutTV) withoutTV = list[(pick+i)%list.length];
    S.items.length = base;
  }
  return commitArrangement(withoutTV || list[pick % list.length]);
}
