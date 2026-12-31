/* Floor plans for whole apartments, from a brief and a seed.

   A plan is a circulation spine with rooms hung on it: a strip of rooms above
   the spine, a strip below, and day rooms that run the full depth at an end or
   in the middle. Changing which rooms go where, how deep each strip is and
   where the front door sits gives the archetypes in ARCHETYPES; the outline
   becomes L- or T-shaped wherever the strips differ in length. Each draw is
   checked against hard limits and scored, and the best of several draws of the
   chosen archetype wins, so one seed always gives one plan.

   Coordinates are wall centre lines in centimetres. Returns the layout format
   buildLayout() reads: { w, d, rooms, doors, windows }. No DOM, no state. */
import { roomPreset } from "../room_presets.js";

export const KITCHEN_KINDS = Object.freeze(["any", "open", "closed"]);
export const PLAN_STYLES = Object.freeze(["any", "scandi", "modern", "warm", "classic"]);
export const AREA_RANGE = Object.freeze([[26, 48], [40, 75], [58, 105], [82, 140], [108, 165]]);

const LIMITS = { // clear centre-line sizes: smallest side, largest length/width ratio, area bounds (m²)
  living: [330, 1.75, 15, 44], livingKitchen: [370, 1.95, 21, 62], kitchen: [235, 1.95, 7, 21], dining: [280, 1.6, 9, 20], office: [230, 1.8, 6.5, 14],
  masterBedroom: [310, 1.6, 11.8, 24], bedroom: [270, 1.7, 8.6, 17], kidsRoom: [260, 1.75, 8.2, 16], bathroom: [170, 2, 3.6, 8.5], ensuite: [170, 2, 3.4, 8],
  wc: [105, 2.1, 1.6, 3.4], laundry: [150, 2.1, 2.6, 6.5], storage: [105, 2.4, 1.3, 6], closet: [150, 2.4, 2.4, 9], entry: [115, 2.9, 2.2, 13], corridor: [110, 7.2, 0, 14],
  balcony: [140, 6, 3, 18], terrace: [220, 2.6, 7, 40],
};
const TARGET = { living: 23, livingKitchen: 33, kitchen: 11.5, dining: 12, office: 9, masterBedroom: 15, bedroom: 12, kidsRoom: 11, bathroom: 5, ensuite: 4.6, wc: 2.1, laundry: 3.8, storage: 2.4, closet: 4 };
const PRIVATE = new Set(["masterBedroom", "bedroom", "kidsRoom", "bathroom", "ensuite", "wc", "closet", "laundry"]);
const DAY = new Set(["living", "livingKitchen", "dining", "kitchen", "office"]);
const DAYLIT = new Set(["living", "livingKitchen", "kitchen", "dining", "office", "masterBedroom", "bedroom", "kidsRoom"]);
const SLEEP = new Set(["masterBedroom", "bedroom", "kidsRoom"]);
const WET = new Set(["bathroom", "ensuite", "wc", "laundry"]);
const OUT = new Set(["balcony", "terrace"]);

/* A small well-mixed generator (mulberry32): neighbouring seeds must not give
   neighbouring first draws, or "another variation" would look the same. */
export function planRandom(seed) {
  let a = (Math.floor(Number(seed) || 0) ^ 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const between = (r, a, b) => a + r() * (b - a);
const pick = (r, list) => list[Math.floor(r() * list.length) % list.length];
const round5 = v => Math.round(v / 5) * 5;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* The brief: missing answers are drawn from the seed, contradictory ones are
   brought into range. `area` is the net floor area in m². */
export function normalizeBrief(params = {}, random = planRandom(1)) {
  const given = v => v != null && v !== "" && v !== "any" && Number.isFinite(Number(v));
  let bedrooms = given(params.bedrooms) ? clamp(Math.round(Number(params.bedrooms)), 0, 4) : null;
  const wanted = given(params.area) ? clamp(Number(params.area), 24, 180) : null;
  if (bedrooms == null) {
    const fits = [0, 1, 2, 3, 4].filter(n => wanted == null || (wanted >= AREA_RANGE[n][0] && wanted <= AREA_RANGE[n][1]));
    bedrooms = wanted == null ? pick(random, [0, 1, 1, 2, 2, 2, 3, 3, 3, 4]) : fits.length ? pick(random, fits) : wanted < 45 ? 0 : 4;
  }
  // rooms asked for by name are extra floor, not a squeeze on the others
  const extra = bedrooms ? (params.office === true ? 9 : 0) + (params.laundry === true ? 4 : 0) + (params.storage === true ? 2.5 : 0) + (params.guestWc === true ? 2.5 : 0) + (Number(params.bathrooms) > 2 ? 5 : 0) : 0;
  const lo = AREA_RANGE[bedrooms][0], hi = AREA_RANGE[bedrooms][1] + extra;
  const area = clamp(wanted ?? between(random, lo + (hi - extra - lo) * 0.2, lo + (hi - extra - lo) * 0.8) + extra, lo, hi);
  const roomy = (area - lo) / (hi - lo);
  const baths = given(params.bathrooms) ? clamp(Math.round(Number(params.bathrooms)), 1, 3)
    : bedrooms >= 4 ? 2 + (roomy > 0.45) : bedrooms === 3 ? 2 : bedrooms === 2 ? 1 + (roomy > 0.35 || random() < 0.35) : 1;
  const flag = (value, chance) => { const r = random(); return typeof value === "boolean" ? value : r < chance; };
  const bathrooms = Math.min(baths, Math.max(1, bedrooms));
  return {
    bedrooms, area, bathrooms,
    ensuite: bedrooms > 0 && bathrooms > 1,
    // the third wet room is a guest WC; one-bath homes get one only when asked
    guestWc: flag(params.guestWc, bedrooms >= 3 ? 0.5 : bedrooms === 2 && roomy > 0.6 ? 0.25 : 0) && bedrooms > 0,
    kitchen: params.kitchen === "open" || params.kitchen === "closed" ? (bedrooms === 0 ? "open" : params.kitchen) : bedrooms < 2 ? "open" : random() < 0.62 ? "open" : "closed",
    balcony: flag(params.balcony, 0.55), office: flag(params.office, bedrooms > 1 && roomy > 0.65 ? 0.4 : 0) && bedrooms > 0,
    laundry: flag(params.laundry, bedrooms >= 3 ? 0.6 : bedrooms === 2 ? 0.35 : 0) && bedrooms > 0,
    storage: flag(params.storage, bedrooms >= 2 ? 0.45 : 0.15) && bedrooms > 0,
  };
}

const NAMES = {
  living: "Living Room", livingKitchen: "Living / Kitchen", kitchen: "Kitchen", dining: "Dining", office: "Study", masterBedroom: "Master Bedroom",
  bathroom: "Bathroom", ensuite: "En-suite", wc: "Guest WC", laundry: "Laundry", storage: "Storage", closet: "Walk-in Closet", entry: "Entrance Hall", corridor: "Corridor", balcony: "Balcony", terrace: "Terrace",
};
const FLOORS = { bathroom: "tiles", ensuite: "tiles", wc: "tiles", laundry: "tiles", storage: "tiles", kitchen: "tiles", balcony: "balcony", terrace: "deck" };

class Draft {
  constructor() { this.rooms = []; this.links = []; }
  add(type, x0, z0, x1, z1, extra) {
    const same = this.rooms.filter(r => r.roomType === type).length;
    const base = type === "bedroom" || type === "kidsRoom" ? "Bedroom " + (this.rooms.filter(r => SLEEP.has(r.roomType)).length + 1) : NAMES[type];
    const room = { name: same && !/\d$/.test(base) ? base + " " + (same + 1) : base, roomType: type, x0, z0, x1, z1, floor: FLOORS[type] || "wood", ...extra };
    this.rooms.push(room);
    return room;
  }
  link(a, b, kind = "door", width) { if (b) this.links.push({ a, b, kind, width }); }
}
const sizeOf = r => ({ w: r.x1 - r.x0, d: r.z1 - r.z0 });
/* The stretch of wall two rooms share, or null. */
export function sharedEdge(a, b) {
  const x0 = Math.max(a.x0, b.x0), x1 = Math.min(a.x1, b.x1), z0 = Math.max(a.z0, b.z0), z1 = Math.min(a.z1, b.z1);
  if (Math.abs(x0 - x1) < 1 && z1 - z0 > 20) return { axis: "z", at: x0, lo: z0, hi: z1 };
  if (Math.abs(z0 - z1) < 1 && x1 - x0 > 20) return { axis: "x", at: z0, lo: x0, hi: x1 };
  return null;
}
/* Parts of a room's outline no other room touches, longest first. */
export function facades(room, rooms, through = () => false) {
  const out = [];
  for (const [axis, at, side] of [["x", room.z0, "top"], ["x", room.z1, "bottom"], ["z", room.x0, "left"], ["z", room.x1, "right"]]) {
    let spans = [axis === "x" ? [room.x0, room.x1] : [room.z0, room.z1]];
    for (const other of rooms) {
      if (other === room || through(other)) continue;
      const e = sharedEdge(room, other);
      if (!e || e.axis !== axis || Math.abs(e.at - at) > 1) continue;
      spans = spans.flatMap(([a, b]) => [[a, Math.min(b, e.lo)], [Math.max(a, e.hi), b]]).filter(([a, b]) => b - a > 20);
    }
    for (const [lo, hi] of spans) out.push({ axis, at, side, lo, hi, length: hi - lo });
  }
  return out.sort((a, b) => b.length - a.length);
}

/* One strip of rooms along the spine. A slot is one room, or a near row of
   small rooms on the spine with a far room on the facade behind them, which is
   entered from the bedroom next door (an en-suite or a walk-in closet). */
const single = type => ({ near: [type] });
const isSoft = slot => !slot.width && !slot.far && slot.near.length === 1 && !WET.has(slot.near[0]) && slot.near[0] !== "storage";
function slotWidth(slot, depth, k) {
  if (slot.width) return slot.width;
  const inner = slot.near[0], limit = LIMITS[inner];
  if (!isSoft(slot)) {
    const least = slot.near.reduce((n, t) => n + LIMITS[t][0], 0);
    const need = [...slot.near, ...(slot.far ? [slot.far] : [])].reduce((n, t) => n + TARGET[t], 0) * 10000 / depth;
    return round5(clamp(need, Math.max(least, 175), Math.max(least, 260)));
  }
  return round5(clamp(TARGET[inner] * k * 10000 / depth, limit[0], Math.max(limit[0], depth * limit[1])));
}
function layStrip(draft, slots, x, zSpine, zOut, widths, reach = {}) {
  const made = [], up = zOut < zSpine, away = up ? -1 : 1, full = Math.abs(zOut - zSpine);
  const put = (type, a, b, from, to) => draft.add(type, a, Math.min(from, to), b, Math.max(from, to));
  slots.forEach((slot, i) => {
    const x1 = x + widths[i];
    // an end room may also take the spine's own width, which shortens the spine
    const inner = reach[i] != null ? reach[i] : zSpine;
    let depth = slot.depth || full, far = null; // a shallow slot leaves a step in the facade
    if (slot.far) {
      const nearArea = slot.near.reduce((n, t) => n + TARGET[t], 0) * 10000 / widths[i];
      depth = round5(clamp(nearArea, Math.max(...slot.near.map(t => t === "wc" ? 140 : LIMITS[t][0])), full - LIMITS[slot.far][0]));
      far = put(slot.far, x, x1, zSpine + away * depth, zOut);
    }
    const sum = slot.near.reduce((n, t) => n + LIMITS[t][0], 0), near = [];
    let at = x;
    slot.near.forEach((type, n) => {
      const next = n === slot.near.length - 1 ? x1 : at + round5(widths[i] * LIMITS[type][0] / sum);
      near.push(put(type, at, next, inner, zSpine + away * depth));
      at = next;
    });
    made.push({ slot, near, far, x0: x, x1 });
    x = x1;
  });
  return made;
}

/* Which rooms the brief asks for, day and night. */
function programme(brief, random) {
  const night = [], service = [];
  if (brief.bedrooms) night.push("masterBedroom");
  for (let i = 1; i < brief.bedrooms; i++) night.push(i === 1 && random() < 0.45 || i === 3 ? "bedroom" : "kidsRoom");
  if (brief.guestWc) service.push("wc");
  if (brief.laundry) service.push("laundry");
  if (brief.storage) service.push("storage");
  return { night, service };
}

/* Wet and service rooms, packed so a strip keeps a straight facade: small
   rooms on the spine, a suite or closet behind them. */
function serviceSlots(brief, service, random) {
  const small = service.slice(), slots = [];
  if (brief.ensuite) {
    if (small.length > 1) slots.push({ near: small.splice(0, 2), far: "ensuite" }, { near: ["bathroom"], far: "closet" });
    else slots.push({ near: ["bathroom"], far: "ensuite" });
  } else slots.push({ near: ["bathroom"], far: "closet" });
  if (small.length) slots.push({ near: small.splice(0, 2), far: "closet" });
  if (small.length) slots[slots.length - 1].near.push(small.pop());
  if (brief.bathrooms > 2) {
    const free = slots.find(s => s.far === "closet" && !s.near.includes("bathroom"));
    if (free) free.near = ["bathroom"], slots.push({ near: service.slice(-1), far: "closet" }); else slots.push({ near: ["bathroom"], far: "closet" });
  }
  // the suite belongs to the master, the rest may serve any bedroom
  return { suite: slots[0], others: random() < 0.5 ? slots.slice(1) : slots.slice(1).reverse() };
}

function dayRooms(brief, area) {
  if (brief.kitchen === "open") return ["livingKitchen"];
  return area > 118 ? ["living", "dining", "kitchen"] : ["living", "kitchen"];
}

/* ---- archetypes ------------------------------------------------------------
   Each returns a Draft, or null when the brief does not suit it. */

function studio(brief, random) {
  const draft = new Draft(), area = brief.area * 10000, bathW = round5(between(random, 195, 225));
  const coreD = round5(between(random, 210, 245));
  if (random() < 0.5 && brief.area > 31) {
    // a sleeping alcove behind the core, open to the room
    const depth = round5(clamp(between(random, 330, 380), 330, 400)), nook = round5(between(random, 290, 330)), w = round5(clamp(area / (depth + coreD), 520, 900));
    const bath = draft.add("bathroom", 0, 0, bathW, coreD), entry = draft.add("entry", bathW, 0, round5(bathW + between(random, 140, 170)), coreD);
    const main = draft.add("livingKitchen", entry.x1, 0, Math.max(entry.x1 + 380, w), coreD + depth);
    const bed = draft.add("bedroom", 0, coreD, entry.x1, coreD + depth);
    bed.name = "Sleeping Alcove";
    if (nook > entry.x1) return null;
    draft.link(null, entry); draft.entrance = entry;
    draft.link(entry, bath); draft.link(entry, main, "passage", 110); draft.link(main, bed, "passage", 170);
    return draft;
  }
  const w = round5(clamp(Math.sqrt(area) * between(random, 0.82, 1), 470, 640)), d = round5(Math.max(370, (area - w * coreD) / w));
  const bath = draft.add("bathroom", 0, 0, bathW, coreD), hall = draft.add("entry", bathW, 0, round5(bathW + between(random, 135, 175)), coreD);
  const spare = w - hall.x1;
  const main = draft.add("livingKitchen", 0, coreD, w, coreD + d, { sleeps: true });
  main.name = "Studio";
  if (spare >= 100) {
    const store = draft.add(spare > 165 && spare < 260 ? "closet" : spare >= 260 ? "office" : "storage", hall.x1, 0, w, coreD);
    draft.link(store.roomType === "storage" ? hall : main, store);
  } else if (spare > 5) hall.x1 = w;
  draft.entrance = hall;
  draft.link(null, hall); draft.link(hall, bath); draft.link(hall, main, "passage", 110);
  return draft;
}

/* A closet needs a bedroom beside it that has none yet. Where there is none,
   the small rooms stand alone and the facade steps in behind them. */
function settleClosets(strip, depth) {
  const served = new Set();
  strip.forEach((slot, i) => {
    if (!slot.far) return;
    const beside = [strip[i - 1], strip[i + 1]].filter(s => s && SLEEP.has(s.near[0]) && !served.has(s));
    if (slot.far === "ensuite") { const own = beside.find(s => s.near[0] === "masterBedroom") || beside[0]; served.add(own); return; }
    if (beside.length) { served.add(beside[0]); return; }
    slot.far = null;
    const least = slot.near.reduce((n, t) => n + LIMITS[t][0], 0), need = slot.near.reduce((n, t) => n + TARGET[t], 0) * 10000;
    slot.width = round5(clamp(Math.sqrt(need * 0.95), Math.max(least, 170), 320));
    slot.depth = round5(clamp(need / slot.width, 170, Math.min(depth, 290)));
  });
}

/* Rooms on both sides of a spine, with optional full-depth day rooms. */
function spinePlan(brief, random, options) {
  const draft = new Draft(), { night, service } = programme(brief, random), { suite, others: wet } = serviceSlots(brief, service, random);
  const k0 = Math.sqrt(brief.area / [38, 56, 80, 108, 138][brief.bedrooms]), day = dayRooms(brief, brief.area), capped = options.cap;
  const lone = options.single && (options.wing ? day.length === 1 : true);
  const spine = round5(between(random, 115, 130) + (brief.area > 110 ? 10 : 0));
  const dUp = round5(clamp(between(random, 355, 400) * Math.sqrt(k0), 345, 450));
  const dDown = round5(clamp((capped ? between(random, 345, 395) : between(random, 400, 460)) * Math.sqrt(k0), 340, 500));
  const beds = night.slice(1).map(single);
  if (brief.office) beds.push(single("office"));
  const master = single("masterBedroom");

  // ---- who goes where: wet slots stand between bedrooms, so that the room
  // behind each of them has a bedroom to open into
  let up, down;
  const night1 = [master, suite];
  const rest = [];
  beds.forEach((bed, i) => { rest.push(bed); if (wet[i]) rest.push(wet[i]); });
  for (let i = beds.length; i < wet.length; i++) rest.push(wet[i]);
  if (!capped) {
    const keep = options.long ? 3 : brief.bedrooms > 2 && random() < 0.4 ? 2 : 1; // bedrooms sharing the day side
    let moved = 0;
    up = night1; down = day.map(single);
    for (const slot of rest) {
      const isBed = isSoft(slot);
      if (isBed && ++moved > keep) down.push(slot); else up.push(slot);
    }
    if (options.flip) down.reverse();
  } else if (lone) up = [...night1, ...rest].reverse(), down = [];
  else {
    up = night1.slice().reverse(); down = [];
    for (const slot of rest) (down.length <= up.length - 1 ? down : up).push(slot);
    if (up[up.length - 1].far && down.length > 1 && isSoft(down[down.length - 1])) up.push(down.pop());
  }
  // the front door: an entrance hall in the lower strip, or the spine's own end
  const wantHall = options.entry === "hall" && !lone;
  if (wantHall) {
    const hallSlot = { near: ["entry"], width: round5(between(random, 170, 215)), depth: round5(clamp(between(random, 190, 250), 180, dDown)) };
    if (capped) down.unshift(hallSlot);
    else if (down.length > 1) down.splice(Math.floor(down.length / 2) || 1, 0, hallSlot);
    else if (options.flip) down.unshift(hallSlot); else down.push(hallSlot);
  }
  if (!up.length || !lone && !down.length) return null;
  settleClosets(up, dUp); settleClosets(down, dDown);

  // ---- areas: grow or shrink the living rooms until the total matches
  const length = list => list.reduce((a, b) => a + b, 0);
  let best = null;
  for (let k = 0.75; k <= 1.5; k += 0.05) {
    const wUp = up.map(s => slotWidth(s, dUp, k)), wDown = down.map(s => slotWidth(s, dDown, k));
    const lu = length(wUp), ld = length(wDown), capArea = capped ? day.reduce((n, t) => n + TARGET[t], 0) * k * 10000 : 0;
    const total = (Math.max(lu, ld) * (dUp + spine + (lone ? 0 : dDown)) + capArea) / 10000 * 0.93;
    if (!best || Math.abs(total - brief.area) < Math.abs(best.total - brief.area)) best = { total, wUp, wDown, k, capArea };
  }
  const { wUp, wDown, k, capArea } = best;
  // strips of nearly the same length are made equal; a clear difference stays
  // and gives the outline a step
  const stretch = (widths, slots, extra) => {
    const soft = slots.map((s, i) => isSoft(s) ? i : -1).filter(i => i >= 0), sum = soft.reduce((n, i) => n + widths[i], 0);
    if (!soft.length) return;
    let left = extra;
    soft.forEach((i, n) => { const add = n === soft.length - 1 ? left : round5(extra * widths[i] / sum); widths[i] += add; left -= add; });
  };
  let lu = length(wUp), ld = length(wDown);
  if (!lone && Math.abs(lu - ld) < (options.step ? 120 : 340)) {
    if (lu > ld) stretch(wDown, down, lu - ld); else stretch(wUp, up, ld - lu);
    lu = length(wUp); ld = length(wDown);
  }
  const zs = dUp, ze = zs + spine, z1 = lone ? ze : ze + dDown, cap = [];
  let x = 0;
  if (capped) {
    const shape = Math.sqrt(capArea * (day.length === 1 ? 1.75 : 2.4)); // deepest day block that keeps its proportions
    const extra = options.wing ? round5(between(random, 170, 330)) : 0;
    const capDepth = lone && !options.wing ? round5(clamp(shape * between(random, 0.8, 1), ze, 800)) : z1 + extra;
    if (capDepth > shape * 1.12) return null;
    x = round5(clamp(capArea / capDepth, 380, 640));
    if (day.length === 1) cap.push(draft.add(day[0], 0, 0, x, capDepth));
    else {
      const kitchenD = round5(clamp(TARGET.kitchen * k * 10000 / x, 240, capDepth * 0.42)), dining = day.includes("dining");
      const diningD = dining ? round5(clamp(TARGET.dining * k * 10000 / x, 285, capDepth * 0.33)) : 0;
      cap.push(draft.add("kitchen", 0, 0, x, kitchenD));
      if (dining) cap.push(draft.add("dining", 0, kitchenD, x, kitchenD + diningD));
      cap.push(draft.add("living", 0, kitchenD + diningD, x, capDepth));
      if (dining) { draft.link(cap[0], cap[1], "passage", 140); draft.link(cap[1], cap[2], "passage", 240); }
      else draft.link(cap[0], cap[1], options.semi ? "passage" : "door", options.semi ? 180 : 90);
    }
  }
  // ---- an end room may take the end of the spine, which shortens it
  const reachUp = {}, reachDown = {}, equal = Math.abs(lu - ld) < 2 || lone;
  let spine0 = x, spine1 = x + Math.max(lu, ld);
  const absorb = atEnd => {
    for (const [strip, widths, reach, depth, target] of [[up, wUp, reachUp, dUp, ze], [down, wDown, reachDown, dDown, zs]]) {
      const i = atEnd ? strip.length - 1 : 0, slot = strip[i];
      if (!slot || !isSoft(slot) || slot.near[0] === "office") continue;
      const limit = LIMITS[slot.near[0]], full = depth + spine;
      if (full / widths[i] > limit[1] || widths[i] * full > limit[3] * 10000) continue;
      if (spine1 - spine0 - widths[i] < 200) continue;
      reach[i] = target;
      return widths[i];
    }
    return 0;
  };
  if (options.absorb && equal && (wantHall || capped)) spine1 -= absorb(true);
  if (options.absorb && equal && wantHall && !capped) spine0 += absorb(false);
  const above = layStrip(draft, up, x, zs, 0, wUp, reachUp), below = lone ? [] : layStrip(draft, down, x, ze, z1, wDown, reachDown);
  if (!equal) { // the spine only runs as far as the last door it serves
    const longer = lu > ld ? above : below;
    spine1 = Math.max(x + Math.min(lu, ld), Math.min(spine1, longer[longer.length - 1].x0 + 125));
    if (longer[longer.length - 1].far && x + Math.min(lu, ld) < longer[longer.length - 1].x1) spine1 = x + Math.max(lu, ld);
  }
  if (spine1 - spine0 < 125) return null;
  const hall = draft.add((spine1 - spine0) / spine > 2.6 || wantHall ? "corridor" : "entry", spine0, zs, spine1, ze);
  const reaches = room => { const e = sharedEdge(room, hall); return !!e && e.hi - e.lo > 95; };

  // ---- doors
  if (wantHall) {
    const entry = below.find(b => b.near[0].roomType === "entry").near[0], lounge = cap[cap.length - 1];
    if (!reaches(entry)) return null;
    draft.entrance = entry;
    draft.link(null, entry);
    draft.link(entry, hall, "passage", 110);
    const e = lounge && sharedEdge(lounge, entry);
    if (e && e.hi - e.lo > 150 && random() < 0.7) draft.link(entry, lounge, "passage", 130);
  } else { draft.entrance = hall; draft.link(null, hall); }
  const joined = new Set(), strips = [above, below];
  for (const c of cap.filter(reaches).sort((a, b) => (a.roomType === "kitchen") - (b.roomType === "kitchen")).slice(0, 1)) draft.link(hall, c, c.roomType === "kitchen" ? "door" : "passage", c.roomType === "kitchen" ? 85 : 120);
  for (const strip of strips) for (const { near } of strip) for (const room of near) {
    const type = room.roomType;
    if (type === "entry") continue;
    if (!reaches(room)) return null;
    if (type === "living" || type === "livingKitchen") draft.link(hall, room, "passage", 140);
    else if (type === "dining") { if (!day.includes("living")) draft.link(hall, room, "passage", 110); else joined.add(room); }
    else draft.link(hall, room, type === "kitchen" && options.semi ? "passage" : "door");
  }
  for (const strip of strips) strip.forEach((entry, i) => {
    if (!entry.far) return;
    const beside = [strip[i - 1], strip[i + 1]].filter(Boolean).map(s => s.near[0]).filter(r => SLEEP.has(r.roomType));
    beside.sort((a, b) => (b.roomType === "masterBedroom") - (a.roomType === "masterBedroom") || draft.links.filter(l => l.a === a).length - draft.links.filter(l => l.a === b).length);
    if (beside.length) draft.link(beside[0], entry.far);
  });
  for (const strip of strips) for (let i = 0; i + 1 < strip.length; i++) {
    const a = strip[i].near.at(-1), b = strip[i + 1].near[0], pair = [a.roomType, b.roomType], has = type => pair.includes(type);
    if (has("dining") && has("living")) draft.link(a, b, "passage", 240);
    else if (has("dining") && has("kitchen")) draft.link(a, b, "passage", 140);
    else if (has("living") && has("kitchen") && options.semi) draft.link(a, b, "passage", 180);
    else if (has("entry") && has("living") && random() < 0.5) draft.link(a, b, "passage", 120);
  }
  return draft;
}

/* Bedrooms on two sides of a day room that runs front to back. */
function splitPlan(brief, random) {
  if (brief.bedrooms < 2) return null;
  const draft = new Draft(), k = Math.sqrt(brief.area / [0, 0, 80, 110, 140][brief.bedrooms]);
  const day = dayRooms(brief, 0), depth = round5(clamp(between(random, 720, 800) * Math.sqrt(k), 690, 880));
  const masterW = round5(clamp(370 * k * between(random, 0.95, 1.08), 330, 470)), suiteD = round5(between(random, 190, 215)), entryD = round5(between(random, 155, 185));
  // master suite on the left: bedroom, then bath and closet side by side
  const master = draft.add("masterBedroom", 0, 0, masterW, depth - suiteD - entryD);
  let z = master.z1;
  const ownBath = brief.ensuite ? "ensuite" : "bathroom", bathW = round5(clamp(masterW * 0.54, 175, 230));
  const bath = draft.add(ownBath, 0, z, bathW, z + suiteD);
  const closet = masterW - bathW >= 150 ? draft.add(brief.ensuite && masterW - bathW >= 165 ? "closet" : "storage", bathW, z, masterW, z + suiteD) : null;
  if (!closet) bath.x1 = masterW;
  z += suiteD;
  const midW = round5(clamp((day.length === 1 ? 335000 : 350000) * k * between(random, 0.95, 1.1) / depth, 410, 560)), x1 = masterW, x2 = x1 + midW;
  let front;
  if (day.length === 1) front = draft.add("livingKitchen", x1, 0, x2, depth);
  else {
    const kd = round5(clamp(120000 * k / midW, 245, 330));
    const kitchen = draft.add("kitchen", x1, 0, x2, kd);
    front = draft.add("living", x1, kd, x2, depth);
    draft.link(kitchen, front, "passage", 170);
  }
  if (depth - z >= 165) { // the entrance fills the corner under the suite
    const entry = draft.add("entry", masterW - round5(clamp(between(random, 185, 260), 180, masterW)), z, masterW, depth);
    draft.entrance = entry; draft.link(null, entry); draft.link(entry, front, "passage", 130);
  } else return null;
  if (sharedEdge(front, master)?.hi - sharedEdge(front, master)?.lo > 110) draft.link(front, master); else return null;
  if (brief.ensuite) { draft.link(master, bath); if (closet) draft.link(master, closet); }
  else return null;
  // the other bedrooms on the right, around a short hall
  const rest = programme(brief, random).night.slice(1), hall = 120;
  const sideW = round5(clamp(335 * k * between(random, 0.95, 1.08), 300, 420));
  if (rest.length <= 2) {
    const bathD = round5(between(random, 175, 200)), first = round5((depth - (rest.length === 2 ? bathD : 0)) / 2);
    if (rest.length === 1) {
      const bed = draft.add(rest[0], x2, 0, x2 + sideW, round5(clamp(120000 * k / sideW, 330, 440)));
      const b2 = draft.add("bathroom", x2, bed.z1, x2 + round5(clamp(sideW, 220, 300)), bed.z1 + bathD);
      draft.link(front, bed); draft.link(front, b2);
    } else {
      const a = draft.add(rest[0], x2, 0, x2 + sideW, first), corr = draft.add("corridor", x2, first, x2 + hall, first + bathD);
      const b2 = draft.add("bathroom", x2 + hall, first, x2 + sideW, first + bathD), c = draft.add(rest[1], x2, first + bathD, x2 + sideW, depth);
      draft.link(front, corr, "passage", 100); draft.link(corr, a); draft.link(corr, b2); draft.link(corr, c);
    }
  } else return null;
  return draft;
}

/* id, the bedrooms it can take, and its builder */
export const ARCHETYPES = Object.freeze([
  { id: "studio", beds: [0, 0], build: studio },
  { id: "gallery", beds: [1, 4], build: (b, r) => spinePlan(b, r, { entry: "end", long: b.bedrooms > 3, semi: r() < 0.5, flip: r() < 0.5 }) },
  { id: "hall", beds: [1, 4], build: (b, r) => spinePlan(b, r, { entry: "hall", long: b.bedrooms > 3, absorb: true, semi: r() < 0.5, flip: r() < 0.5 }) },
  { id: "stepped", beds: [2, 4], build: (b, r) => spinePlan(b, r, { entry: "hall", step: true, semi: r() < 0.5, flip: r() < 0.5 }) },
  { id: "dual", beds: [2, 4], build: (b, r) => spinePlan(b, r, { cap: true, entry: "hall", absorb: true, semi: r() < 0.5 }) },
  { id: "dualEnd", beds: [2, 4], build: (b, r) => spinePlan(b, r, { cap: true, entry: "end", semi: r() < 0.5 }) },
  { id: "wing", beds: [1, 3], build: (b, r) => spinePlan(b, r, { cap: true, entry: r() < 0.6 ? "hall" : "end", wing: true, single: true, step: true, absorb: true, semi: r() < 0.5 }) },
  { id: "bar", beds: [1, 2], build: (b, r) => spinePlan(b, r, { cap: true, entry: "end", single: true, semi: r() < 0.5 }) },
  { id: "split", beds: [2, 3], build: splitPlan },
]);

/* ---- openings -------------------------------------------------------------- */

const doorWidth = (a, b) => Math.max(70, Math.min(...[a, b].filter(Boolean).map(r => roomPreset(r.roomType)?.door || 80), 90)); // 70 cm lets a 60 cm wide person through square

function linkDoors(draft) {
  const doors = [];
  for (const { a, b, kind, width } of draft.links) {
    if (!a || !b) {
      const room = a || b, wall = facades(room, draft.rooms).filter(f => f.length >= 125);
      if (!wall.length) return null;
      // short end walls suit a front door better than the long facade
      const best = wall.slice().sort((p, q) => p.length - q.length)[0];
      doors.push({ from: "Outside", to: room.name, width: 95, wall: best.side, at: point(best, (best.lo + best.hi) / 2) });
      continue;
    }
    const edge = sharedEdge(a, b);
    if (!edge) return null;
    const length = edge.hi - edge.lo;
    let w = kind === "passage" ? Math.min(width || 120, length - 36) : Math.min(width || doorWidth(a, b), length - 26);
    if (w < 65) return null;
    if (kind === "passage") { doors.push({ from: a.name, to: b.name, width: round5(w - 2), isPassage: true, at: point(edge, (edge.lo + edge.hi) / 2) }); continue; }
    // a leaf hung near a corner opens against the wall and frees the room
    const inset = 14 + w / 2, ends = [edge.lo + inset, edge.hi - inset];
    const taken = doors.filter(d => d.at && (d.from === a.name || d.to === a.name || d.from === b.name || d.to === b.name)).map(d => d.at);
    const centre = roomCentre(a.roomType === "corridor" || a.roomType === "entry" ? a : b);
    ends.sort((p, q) => cost(p) - cost(q));
    function cost(s) {
      const at = point(edge, s), near = Math.min(400, ...taken.map(t => Math.hypot(t.x - at.x, t.z - at.z)));
      return (near < 95 ? 400 : near < 140 ? 60 : 0) + Math.hypot(at.x - centre.x, at.z - centre.z) * 0.2;
    }
    doors.push({ from: a.name, to: b.name, width: w, at: point(edge, ends[0]) });
  }
  return doors;
}
const point = (edge, s) => edge.axis === "x" ? { x: s, z: edge.at } : { x: edge.at, z: s };
const roomCentre = r => ({ x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2 });

function planWindows(draft, style) {
  const windows = [];
  for (const room of draft.rooms) {
    const type = room.roomType, spec = roomPreset(type)?.window;
    if (OUT.has(type) || !spec) continue;
    const walls = facades(room, draft.rooms, r => OUT.has(r.roomType)).filter(f => f.length >= spec.width + 60 || f.length >= 120);
    if (!walls.length) continue;
    const low = type === "living" || type === "livingKitchen", tall = low && style !== "classic";
    // a studio or an open plan keeps wall for the kitchen: its glass is lower than the units need
    windows.push({ room: room.name, width: Math.min(spec.width, walls[0].length - 60), height: tall ? 200 : low ? 160 : spec.height, sill: tall ? 20 : low ? 60 : spec.sill });
  }
  return windows;
}

/* Outdoor space on a facade of the living room, or in the notch of an L. */
function addOutdoor(draft, random) {
  const main = draft.rooms.find(r => r.roomType === "living" || r.roomType === "livingKitchen");
  const blocked = (x0, z0, x1, z1) => draft.rooms.some(r => Math.min(x1, r.x1) - Math.max(x0, r.x0) > 1 && Math.min(z1, r.z1) - Math.max(z0, r.z0) > 1);
  const options = [];
  for (const f of facades(main, draft.rooms)) {
    if (f.length < 240) continue;
    const length = round5(Math.min(f.length, between(random, 260, 460))), depth = round5(between(random, 150, 190));
    const lo = random() < 0.5 ? f.lo : f.hi - length, hi = lo + length;
    const box = f.side === "top" ? [lo, f.at - depth, hi, f.at] : f.side === "bottom" ? [lo, f.at, hi, f.at + depth] : f.side === "left" ? [f.at - depth, lo, f.at, hi] : [f.at, lo, f.at + depth, hi];
    const e = sharedEdge({ x0: box[0], z0: box[1], x1: box[2], z1: box[3] }, draft.entrance);
    if (!e && !blocked(...box)) options.push({ box, f, notch: false });
  }
  if (!options.length) return false;
  // one full facade must stay free for the living room's own window
  const chosen = pick(random, options), room = draft.add("balcony", ...chosen.box);
  const s = clamp((Math.max(chosen.f.lo, chosen.f.axis === "x" ? chosen.box[0] : chosen.box[1]) + Math.min(chosen.f.hi, chosen.f.axis === "x" ? chosen.box[2] : chosen.box[3])) / 2, chosen.f.lo + 100, chosen.f.hi - 100);
  draft.balcony = { from: main.name, to: room.name, width: Math.min(180, chosen.f.length - 60), isSliding: true, at: point(chosen.f, s) };
  return true;
}

/* ---- scoring --------------------------------------------------------------- */

const WISHES = [["guestWc", "wc"], ["laundry", "laundry"], ["storage", "storage"], ["office", "office"], ["balcony", "balcony"]];
export function scorePlan(draft, brief) {
  let score = 100;
  const indoor = draft.rooms.filter(r => !OUT.has(r.roomType)), names = new Set();
  let area = 0, hall = 0;
  for (const room of draft.rooms) {
    const { w, d } = sizeOf(room), limit = LIMITS[room.roomType], short = Math.min(w, d) , ratio = Math.max(w, d) / short, m2 = (w - 10) * (d - 10) / 10000;
    if (!limit || names.has(room.name) || short < limit[0] - 0.1 || ratio > limit[1] * 1.18 || m2 < limit[2] * 0.93) return -1;
    names.add(room.name);
    if (OUT.has(room.roomType)) continue;
    score -= Math.max(0, ratio - 1.55) * (room.roomType === "corridor" || room.roomType === "entry" ? 0.5 : 9) + Math.max(0, m2 - limit[3]) * 3;
    area += m2;
    if (room.roomType === "corridor" || room.roomType === "entry") { hall += m2; score -= Math.max(0, Math.max(w, d) - 620) * 0.03; }
    if (DAYLIT.has(room.roomType)) {
      const glass = facades(room, draft.rooms, r => OUT.has(r.roomType)).filter(f => f.length >= 130);
      if (!glass.length) return -1;
      if (m2 > 9 && glass[0].length < 190) score -= 8;
      if ((room.roomType === "living" || room.roomType === "livingKitchen") && facades(room, draft.rooms).reduce((n, f) => n + (f.length > 130 ? f.length : 0), 0) < 260) return -1;
    }
  }
  for (let i = 0; i < indoor.length; i++) for (let j = i + 1; j < indoor.length; j++) {
    const a = indoor[i], b = indoor[j];
    if (Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1 && Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) > 1) return -1;
  }
  const sleeping = indoor.filter(r => SLEEP.has(r.roomType)).length;
  if (sleeping < brief.bedrooms) return -1;
  const master = indoor.find(r => r.roomType === "masterBedroom"), other = indoor.filter(r => r.roomType !== "masterBedroom" && SLEEP.has(r.roomType));
  const m2 = r => sizeOf(r).w * sizeOf(r).d;
  if (master && other.some(r => m2(r) > m2(master) * 1.05)) score -= 10;
  for (const [key, type] of WISHES) if (key !== "balcony" && brief[key] && !indoor.some(r => r.roomType === type)) score -= 14;
  if (indoor.filter(r => r.roomType === "bathroom" || r.roomType === "ensuite").length < brief.bathrooms) score -= 14;
  score -= Math.max(0, hall / area - 0.11) * 260;
  score -= Math.abs(area - brief.area) / brief.area * 90;
  // plumbing: each wet room and the kitchen beside another one
  const wet = indoor.filter(r => WET.has(r.roomType) || r.roomType === "kitchen" || r.roomType === "livingKitchen");
  score -= wet.filter(a => !wet.some(b => a !== b && sharedEdge(a, b))).length * 9;
  const width = Math.max(...indoor.map(r => r.x1)) - Math.min(...indoor.map(r => r.x0)), depth = Math.max(...indoor.map(r => r.z1)) - Math.min(...indoor.map(r => r.z0));
  score -= Math.max(0, Math.max(width, depth) / Math.min(width, depth) - 1.8) * 14;
  // everything reachable, and nothing through a bedroom but its own suite
  const next = new Map(draft.rooms.map(r => [r, new Set()]));
  for (const { a, b } of draft.links) if (a && b) { next.get(a).add(b); next.get(b).add(a); }
  if (!draft.entrance) return -1;
  const seen = new Set([draft.entrance]), queue = [draft.entrance];
  while (queue.length) for (const r of next.get(queue.shift())) if (!seen.has(r)) { seen.add(r); if (!SLEEP.has(r.roomType) && !WET.has(r.roomType)) queue.push(r); }
  for (const r of draft.rooms) if (!seen.has(r) && !(["ensuite", "closet"].includes(r.roomType) && [...next.get(r)].some(q => SLEEP.has(q.roomType) && seen.has(q))) && r.roomType !== "balcony") return -1;
  return score;
}

/* Mirror and quarter turns: eight outlines from one plan. */
export function turnLayout(layout, turn) {
  const { w, d } = layout, swap = turn & 4, fx = turn & 1, fz = turn & 2;
  const at = p => { let x = fx ? w - p.x : p.x, z = fz ? d - p.z : p.z; return swap ? { x: z, z: x } : { x, z }; };
  const side = s => { if (fx) s = { left: "right", right: "left" }[s] || s; if (fz) s = { top: "bottom", bottom: "top" }[s] || s; return swap ? { left: "top", top: "left", right: "bottom", bottom: "right" }[s] : s; };
  const rooms = layout.rooms.map(r => { const p = at({ x: r.x0, z: r.z0 }), q = at({ x: r.x1, z: r.z1 }); return { ...r, x0: Math.min(p.x, q.x), x1: Math.max(p.x, q.x), z0: Math.min(p.z, q.z), z1: Math.max(p.z, q.z) }; });
  return { ...layout, w: swap ? d : w, d: swap ? w : d, rooms, doors: layout.doors.map(o => ({ ...o, ...(o.wall && { wall: side(o.wall) }), ...(o.at && { at: at(o.at) }) })) };
}

function bestDraft(order, brief, random, pinned) {
  let runnerUp = null;
  for (const archetype of order) {
    let best = null;
    for (let draw = 0; draw < 14; draw++) {
      const draft = archetype.build(brief, random);
      if (!draft) continue;
      const score = scorePlan(draft, brief);
      if (score < 0 || best && score <= best.score) continue;
      const doors = linkDoors(draft);
      if (doors) best = { draft, doors, score, archetype: archetype.id };
    }
    // a plan type that only just works for this brief gives way to the next
    if (best && best.score >= (archetype.id === pinned ? 45 : 68)) return best;
    if (best && (!runnerUp || best.score > runnerUp.score)) runnerUp = best;
  }
  return runnerUp;
}

/* The plan for a brief and a seed. `params.archetype` pins the plan type. */
export function planApartment(params, seed) {
  const random = planRandom(seed), brief = normalizeBrief(params, random);
  const style = PLAN_STYLES.includes(params?.style) && params.style !== "any" ? params.style : pick(random, PLAN_STYLES.slice(1));
  const suitable = ARCHETYPES.filter(a => brief.bedrooms >= a.beds[0] && brief.bedrooms <= a.beds[1]);
  const order = suitable.map(a => ({ a, r: a.id === params?.archetype ? -1 : random() })).sort((p, q) => p.r - q.r).map(p => p.a);
  let best = null;
  // when nothing fits, the optional rooms go first, then the exact area
  for (const relaxed of [{}, { area: 1.12 }, { storage: false }, { laundry: false }, { office: false }, { guestWc: false, area: 0.9 }, { area: 1.15 }, { kitchen: "open", bathrooms: 1, ensuite: false }]) {
    const { area, ...rest } = relaxed;
    Object.assign(brief, rest, area && { area: brief.area * area });
    best = bestDraft(order, brief, random, params?.archetype);
    if (best) break;
  }
  if (!best) return null;
  const { draft, doors } = best;
  if (brief.balcony && addOutdoor(draft, random)) doors.push(draft.balcony);
  // rooms the person asked for that this outline has no place for
  const missing = WISHES.filter(([key, type]) => params?.[key] === true && !draft.rooms.some(r => r.roomType === type)).map(([, type]) => type);
  const minX = Math.min(...draft.rooms.map(r => r.x0)), minZ = Math.min(...draft.rooms.map(r => r.z0));
  const move = p => ({ x: p.x - minX, z: p.z - minZ });
  const rooms = draft.rooms.map(r => ({ ...r, x0: r.x0 - minX, x1: r.x1 - minX, z0: r.z0 - minZ, z1: r.z1 - minZ }));
  const layout = {
    w: Math.max(...rooms.map(r => r.x1)), d: Math.max(...rooms.map(r => r.z1)), rooms, doors: doors.map(o => ({ ...o, at: move(o.at) })),
    windows: planWindows(draft, style), archetype: best.archetype, style, brief, missing, planScore: Math.round(best.score),
  };
  return turnLayout(layout, Math.floor(random() * 8));
}
