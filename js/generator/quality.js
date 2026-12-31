import { inRoom } from "../geometry/room_boundary.js";
/* How good is a furnished apartment? Twenty measured criteria, each 0..1,
   on top of the pass/fail rulebook in js/apartment_rules.js. The generator
   uses the per-room part to choose between furnishing alternatives, and
   tools/apartment_score.mjs reports the whole table over many seeds. */
import { detectRooms, wallPointAt, wallTangentAt } from "../geometry.js";
import { roomTypeOf } from "../room_types.js";
import { itemCorners } from "../measure.js";
import { itemVSpan } from "../furniture.js";
import { doorSwingPolys, polysIntersect } from "../swing_clearance.js";
import { polygonsOverlap } from "../placement_resolver.js";
import {
  HABITABLE, SLEEPING, OVERLAY, FRONT_CLEARANCE, auditApartment, bedSideZones, boxesOverlap, frontVector, frontZone,
  interiorBox, itemBox, openingSides, polyArea,
} from "../apartment_rules.js";

const WET_ROOMS = new Set(["bathroom", "ensuite", "wc", "laundry"]);
const PLUMBED = new Set([...WET_ROOMS, "kitchen", "livingKitchen"]);
const CIRCULATION = new Set(["corridor", "entry", "landing"]);
export const WEIGHTS = Object.freeze({
  proportions: 2, daylight: 2, wetGrouped: 1, privacy: 2, circulation: 1.5, entrance: 1.5, kitchenDining: 1,
  doorSwings: 1.5, windowsClear: 1, noOverlap: 2, useClearances: 2, walkways: 2, kitchenWork: 1.5, television: 1.5,
  rugGroup: 1, art: 1, lights: 1, essentials: 2, fullness: 1.5, alignment: 1,
});

const clamp01 = v => Math.max(0, Math.min(1, v));
const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
/* 1 inside [lo, hi], falling to 0 over `fall` on either side */
const band = (v, lo, hi, fall) => clamp01(1 - Math.max(lo - v, v - hi, 0) / fall);

/* What each room type cannot do without, and what makes it feel finished. */
const NEEDS = {
  living: [["sofa"], ["tv", "tvWall"], ["coffee"], ["rug"], ["floorLamp", "pendant", "chandelier"], ["plant"], ["curtain"]],
  livingKitchen: [["sofa"], ["tv", "tvWall"], ["coffee"], ["rug"], ["table", "roundTable", "island"], ["fridge"], ["sink"], ["cooktop"], ["hood"]],
  kitchen: [["fridge"], ["sink"], ["cooktop"], ["base"], ["hood"], ["upper"]],
  dining: [["table", "roundTable"], ["chair"], ["pendant", "chandelier"], ["sideboard", "console", "plant"]],
  masterBedroom: [["bed"], ["nightstand"], ["wardrobe"], ["tableLamp"], ["rug"], ["curtain"]],
  bedroom: [["bed", "crib"], ["nightstand"], ["wardrobe"], ["tableLamp"], ["curtain"]],
  kidsRoom: [["bed", "bunk", "crib"], ["wardrobe"], ["desk"], ["curtain"]],
  office: [["desk"], ["officeChair"], ["bookshelf"], ["tableLamp"]],
  bathroom: [["toilet"], ["shower", "bathtub"], ["vanity"], ["wallMirror"], ["towelRail"]],
  ensuite: [["toilet"], ["shower", "bathtub"], ["vanity"], ["wallMirror"]],
  wc: [["toilet"], ["vanity", "pedestalSink"]],
  laundry: [["washer"]],
  storage: [["bookshelf", "wardrobe", "pantry"]],
  closet: [["wardrobe"]],
  entry: [["shoeCab", "coatRack", "console", "bench", "mirror"]],
  balcony: [["plant"], ["chair", "bench", "armchair"]],
};
const HALF_WEIGHT = new Set(["curtain", "plant", "hood", "upper", "towelRail", "rug", "floorLamp"]);

function floorArea(pts) {
  const perimeter = pts.reduce((sum, p, i) => sum + Math.hypot(pts[(i + 1) % pts.length].x - p.x, pts[(i + 1) % pts.length].z - p.z), 0);
  return Math.max(0, polyArea(pts) - perimeter * 5) / 10000;
}
const standing = it => !OVERLAY.has(it.type) && it.type !== "curtain" && it.on == null && it.supportId == null && !it.mounted;

/* Every spot of the room an 80 cm wide person can get to from its doors. */
function reachable(room, doors, items, radius = 40) {
  const b = interiorBox(room), step = 10;
  const nx = Math.floor((b.x1 - b.x0) / step), nz = Math.floor((b.z1 - b.z0) / step);
  const boxes = items.filter(it => standing(it) && it.type !== "chair" && it.type !== "officeChair" && it.type !== "barstool" && it.type !== "pouf").map(it => itemBox(it));
  const state = new Uint8Array(nx * nz);
  for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
    const x = b.x0 + (ix + 0.5) * step, z = b.z0 + (iz + 0.5) * step;
    // half the traveller may brush a wall face; furniture keeps the full width
    if (!inRoom(room, x, z) || x - b.x0 < radius - 5 || b.x1 - x < radius - 5 || z - b.z0 < radius - 5 || b.z1 - z < radius - 5) { state[iz * nx + ix] = 1; continue; }
    for (const q of boxes) {
      const dx = Math.max(q.x0 - x, x - q.x1, 0), dz = Math.max(q.z0 - z, z - q.z1, 0);
      if (dx * dx + dz * dz < (radius - 5) * (radius - 5)) { state[iz * nx + ix] = 1; break; }
    }
  }
  const queue = [];
  for (const door of doors) {
    let best = -1, near = 90;
    for (let i = 0; i < state.length; i++) {
      if (state[i] === 1) continue;
      const d = Math.hypot(b.x0 + (i % nx + 0.5) * step - door.x, b.z0 + (Math.floor(i / nx) + 0.5) * step - door.z);
      if (d < near) { near = d; best = i; }
    }
    if (best >= 0 && !state[best]) { state[best] = 2; queue.push(best); }
    if (queue.length) break; // one door starts the walk; the others must be reached
  }
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i], col = at % nx;
    for (const next of [col > 0 ? at - 1 : -1, col < nx - 1 ? at + 1 : -1, at - nx, at + nx])
      if (state[next] === 0) { state[next] = 2; queue.push(next); }
  }
  return (x, z, within) => {
    for (let i = 0; i < state.length; i++) if (state[i] === 2 &&
      Math.hypot(b.x0 + (i % nx + 0.5) * step - x, b.z0 + (Math.floor(i / nx) + 0.5) * step - z) <= within) return true;
    return false;
  };
}

const VISITED = new Set(["bed", "wardrobe", "dresser", "desk", "bookshelf", "sofa", "fridge", "sink", "cooktop", "toilet", "shower", "bathtub",
  "vanity", "washer", "table", "roundTable", "sideboard", "crib", "bunk", "tvunit", "shoeCab"]);

/* The furnishing half of the score, for one room: criterion -> 0..1. */
export function scoreRoom(room, type, items, context) {
  const out = {}, here = items, floor = here.filter(standing), ib = interiorBox(room), area = floorArea(room.pts);
  const only = (...types) => here.filter(it => types.includes(it.type));
  const windows = context.windows || [], doors = context.doors || [];

  if (floor.length > 1) {
    let hits = 0;
    for (let i = 0; i < floor.length; i++) for (let j = i + 1; j < floor.length; j++)
      if (polygonsOverlap(itemCorners(floor[i]), itemCorners(floor[j]))) hits++;
    out.noOverlap = clamp01(1 - hits / 2);
  }
  if (floor.length) {
    const uses = [];
    for (const it of floor) {
      const depth = { ...FRONT_CLEARANCE, sofa: 35, bathtub: 60 }[it.type];
      if (depth) {
        const zone = frontZone(it, depth);
        const blocked = floor.some(o => o !== it && !["chair", "officeChair", "barstool", "coffee"].includes(o.type) && boxesOverlap(zone, itemBox(o))) ||
          zone.x0 < ib.x0 - 1 || zone.x1 > ib.x1 + 1 || zone.z0 < ib.z0 - 1 || zone.z1 > ib.z1 + 1;
        uses.push(blocked ? 0 : 1);
      }
      if (it.type === "bed" || it.type === "bunk") {
        const open = bedSideZones(it).filter(z => z.x0 >= ib.x0 - 1 && z.x1 <= ib.x1 + 1 && z.z0 >= ib.z0 - 1 && z.z1 <= ib.z1 + 1 &&
          !floor.some(o => o !== it && boxesOverlap(z, itemBox(o)))).length;
        const f = frontVector(it.rot), foot = f.x ? (f.x > 0 ? ib.x1 - it.x : it.x - ib.x0) : (f.z > 0 ? ib.z1 - it.z : it.z - ib.z0);
        uses.push(...(foot - it.d / 2 < 69 ? [0, 0] : [1])); // squeezing past the foot of the bed
        uses.push(it.type === "bed" && it.w >= 140 && area > 11 ? open / 2 : Math.min(1, open));
      }
      if (it.type === "chair" && it.facesId != null) {
        // 45 cm behind the seat to pull it out and sit down
        const back = frontZone({ ...it, rot: ((it.rot || 0) + 180) % 360 }, 45);
        const blocked = floor.some(o => o !== it && o.type !== "chair" && boxesOverlap(back, itemBox(o))) ||
          back.x0 < ib.x0 - 1 || back.x1 > ib.x1 + 1 || back.z0 < ib.z0 - 1 || back.z1 > ib.z1 + 1;
        uses.push(blocked ? 0.4 : 1);
      }
    }
    if (uses.length) out.useClearances = mean(uses);
    if (doors.length) {
      const can = reachable(room, doors, here), marks = [];
      for (const it of floor) if (VISITED.has(it.type)) {
        const f = frontVector(it.rot), s = { x: f.z, z: -f.x };
        const spots = it.type === "bed" || it.type === "bunk"
          ? [1, -1].map(k => ({ x: it.x + s.x * k * (it.w / 2 + 32), z: it.z + s.z * k * (it.w / 2 + 32) }))
          : it.type.endsWith("able") ? [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, c]) => ({ x: it.x + s.x * a * (it.w / 2 + 60) + f.x * c * (it.d / 2 + 60), z: it.z + s.z * a * (it.w / 2 + 60) + f.z * c * (it.d / 2 + 60) }))
          : [{ x: it.x + f.x * (it.d / 2 + 42), z: it.z + f.z * (it.d / 2 + 42) }];
        marks.push(spots.some(p => can(p.x, p.z, 38)) ? 1 : 0);
      }
      for (const d of doors) marks.push(can(d.x, d.z, 90) ? 1 : 0);
      if (marks.length) out.walkways = mean(marks);
    }
  }
  if (windows.length) {
    out.windowsClear = mean(windows.map(w => {
      const tall = floor.filter(it => (it.h || 0) > (w.sill || 0) + 5 && !["bed", "chair", "coffee", "sofa", "armchair", "plant", "sideTable", "nightstand", "bench"].includes(it.type));
      return tall.some(it => boxesOverlap(itemBox(it), w.zone)) ? 0 : 1;
    }));
  }
  const fridge = only("fridge")[0], sink = only("sink")[0], cook = only("cooktop")[0];
  if (type === "kitchen" || type === "livingKitchen") {
    if (!fridge || !sink || !cook) out.kitchenWork = 0;
    else {
      const d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z), sum = d(fridge, sink) + d(sink, cook) + d(cook, fridge);
      const prep = here.filter(it => ["base", "island", "dishwasher"].includes(it.type)).reduce((n, it) => n + it.w, 0);
      out.kitchenWork = 0.4 * band(sum, 280, 660, 250) + 0.25 * band(prep, 100, 999, 100) + 0.2 * (d(sink, cook) >= 95 ? 1 : 0) + 0.15 * (only("hood").length ? 1 : 0);
    }
  }
  const sofa = only("sofa")[0], tv = only("tv", "tvWall")[0];
  if (sofa && (type === "living" || type === "livingKitchen")) {
    if (!tv) out.television = 0;
    else {
      const f = frontVector(sofa.rot), dx = tv.x - sofa.x, dz = tv.z - sofa.z;
      const along = dx * f.x + dz * f.z, off = Math.abs(dx * f.z - dz * f.x);
      const view = along - sofa.d / 2;
      const back = Math.min(...room.pts.map((p, i) => {
        const q = room.pts[(i + 1) % room.pts.length], len = Math.hypot(q.x - p.x, q.z - p.z) || 1;
        return Math.abs((tv.x - p.x) * (q.z - p.z) - (tv.z - p.z) * (q.x - p.x)) / len;
      }));
      out.television = 0.4 * band(view, 180, 380, 120) + 0.3 * clamp01(1 - off / 60) + 0.3 * band(back - 5 - tv.d / 2, -5, 15, 100);
    }
  }
  const seat = sofa || only("bed")[0] || only("table", "roundTable")[0], rugs = only("rug");
  if (seat && rugs.length) {
    const rug = rugs[0], f = frontVector(seat.rot), dx = rug.x - seat.x, dz = rug.z - seat.z;
    const off = Math.abs(dx * f.z - dz * f.x), rb = itemBox(rug), sb = itemBox(seat);
    const touches = rb.x0 < sb.x1 && rb.x1 > sb.x0 && rb.z0 < sb.z1 && rb.z1 > sb.z0;
    const wide = seat.type === "sofa" ? clamp01((rug.w * Math.abs(Math.cos((rug.rot - seat.rot) * Math.PI / 180)) + rug.d * Math.abs(Math.sin((rug.rot - seat.rot) * Math.PI / 180))) / seat.w) : 1;
    out.rugGroup = 0.45 * (touches ? 1 : 0) + 0.35 * clamp01(1 - off / 40) + 0.2 * wide;
  } else if (sofa) out.rugGroup = 0;
  const arts = only("art");
  if (["living", "livingKitchen", "masterBedroom", "bedroom", "dining"].includes(type)) {
    out.art = arts.length ? mean(arts.map(a => {
      const eye = (a.elev || 0) + a.h / 2;
      const f = frontVector(a.rot);
      const anchor = here.filter(it => standing(it) || it.type === "tvWall").map(it => ({ it, off: Math.abs((a.x - it.x) * f.z - (a.z - it.z) * f.x), out: (it.x - a.x) * f.x + (it.z - a.z) * f.z }))
        .filter(q => q.out > 0 && q.out < 130 && q.off < q.it.w / 2 + 10).sort((p, q) => p.off - q.off)[0];
      const covered = here.some(it => it !== a && it.type !== "rug" && boxesOverlap(itemBox(a), itemBox(it)) && itemVSpan(it).hi > (a.elev || 0) + 1 && itemVSpan(it).lo < (a.elev || 0) + a.h - 1);
      return covered ? 0 : 0.5 * band(eye, 145, 175, 40) + 0.5 * (anchor ? clamp01(1 - anchor.off / 40) : 0.7);
    })) : 0.3;
  }
  {
    const hung = only("ceilingLight", "pendant", "chandelier", "trackLight", "ceilingFan");
    const cx = mean(room.pts.map(p => p.x)), cz = mean(room.pts.map(p => p.z));
    const cxi = (ib.x0 + ib.x1) / 2, czi = (ib.z0 + ib.z1) / 2, span = Math.hypot(ib.x1 - ib.x0, ib.z1 - ib.z0) || 1;
    const general = hung.filter(l => l.type !== "trackLight" && l.supportId == null);
    const host = l => here.find(it => it.id === l.supportId);
    out.lights = !hung.length ? 0 : mean([
      general.length ? clamp01(1 - 3 * Math.max(0, Math.min(...general.map(l => Math.min(Math.hypot(l.x - cx, l.z - cz), Math.hypot(l.x - cxi, l.z - czi)))) - 15) / span) : (hung.some(host) ? 0.8 : 0.4),
      ...only("table", "roundTable", "island").filter(t => t.functionalZone !== "outdoor").map(t => { const l = hung.find(q => Math.hypot(q.x - t.x, q.z - t.z) < 25); return l ? 1 : 0; }),
    ]);
  }
  const needs = NEEDS[type];
  if (needs) {
    let got = 0, all = 0;
    for (const group of needs) {
      const weight = HALF_WEIGHT.has(group[0]) ? 0.5 : 1;
      if (group[0] === "curtain" && !windows.length) continue;
      all += weight;
      if (group.some(t => here.some(it => it.type === t))) got += weight;
    }
    if (type === "masterBedroom" || type === "bedroom") { all += 0.5; if (only("nightstand").length > 1 || type === "bedroom") got += 0.5; }
    out.essentials = got / all;
  }
  if (HABITABLE.has(type) || WET_ROOMS.has(type)) {
    const used = floor.reduce((n, it) => n + it.w * it.d, 0) / 10000 / Math.max(1, area);
    out.fullness = WET_ROOMS.has(type) ? band(used, 0.14, 0.5, 0.2) : type === "kitchen" ? band(used, 0.16, 0.5, 0.15) : band(used, 0.2, 0.46, 0.14);
  }
  {
    // backs parallel to, and either on or clear of, the walls: no 4-30 cm slots
    const marks = floor.filter(it => (it.w || 0) >= 60 && !["chair", "coffee", "table", "roundTable", "island", "plant", "armchair", "pouf"].includes(it.type)).map(it => {
      const b = itemBox(it), f = frontVector(it.rot);
      const back = Math.abs(f.z) > 0.7 ? (f.z > 0 ? b.z0 - ib.z0 : ib.z1 - b.z1) : (f.x > 0 ? b.x0 - ib.x0 : ib.x1 - b.x1);
      const inner = room.pts.length > 4;
      return back < 7 || back > 75 || inner ? 1 : 0;
    });
    if (marks.length) out.alignment = mean(marks);
  }
  return out;
}

export function openingContext(state, rooms) {
  const context = new Map(rooms.map(r => [r.key, { windows: [], doors: [] }]));
  for (const op of state.openings) {
    const sides = openingSides(op, state.walls, rooms);
    if (!sides) continue;
    const { c, along, n } = sides.geo;
    for (const room of [sides.a, sides.b]) {
      const slot = room && context.get(room.key);
      if (!slot) continue;
      if (op.type === "window") {
        const hx = Math.abs(along.x) * op.width / 2 + Math.abs(n.x) * 35, hz = Math.abs(along.z) * op.width / 2 + Math.abs(n.z) * 35;
        slot.windows.push({ id: op.id, sill: op.sill || 0, zone: { x0: c.x - hx, x1: c.x + hx, z0: c.z - hz, z1: c.z + hz } });
      } else slot.doors.push({ id: op.id, x: c.x, z: c.z, width: op.width });
    }
  }
  return context;
}

/* Whole apartment: { total 0..100, parts, violations }. */
export function scoreApartment(state) {
  const rooms = detectRooms(), audit = auditApartment(state, { rooms });
  const meta = state.roomMeta || {}, typeOf = r => roomTypeOf(meta[r.key]);
  const context = openingContext(state, rooms), parts = {}, push = (key, v) => { if (v != null) (parts[key] ||= []).push(v); };
  const area = new Map(rooms.map(r => [r, floorArea(r.pts)])), total = [...area.values()].reduce((a, b) => a + b, 0) || 1;
  const failing = (...rules) => audit.violations.filter(v => rules.includes(v.rule));

  for (const room of rooms) {
    const type = typeOf(room), b = interiorBox(room), w = b.x1 - b.x0, d = b.z1 - b.z0, ratio = Math.max(w, d) / Math.max(1, Math.min(w, d));
    if (!CIRCULATION.has(type) && type !== "balcony") {
      const small = failing("room-size").some(v => v.room === room.key);
      push("proportions", small ? 0 : room.pts.length > 4 ? band(ratio, 1, 1.9, 0.9) : band(ratio, 1, type === "wc" || type === "laundry" || type === "storage" ? 2.2 : 1.7, 0.9));
    }
    if (HABITABLE.has(type)) push("daylight", failing("daylight").filter(v => v.room === room.key).reduce((s, v) => s - (v.severity === "error" ? 1 : 0.4), 1));
    const here = state.items.filter(it => inRoom(room, it.x, it.z));
    for (const [key, v] of Object.entries(scoreRoom(room, type, here, context.get(room.key)))) push(key, v);
  }
  // wet rooms and the kitchen share walls, so the risers stay together
  const boxes = rooms.map(r => { const b = interiorBox(r); return { r, type: typeOf(r), x0: b.x0 - 12, x1: b.x1 + 12, z0: b.z0 - 12, z1: b.z1 + 12 }; });
  const wet = boxes.filter(b => PLUMBED.has(b.type));
  if (wet.length > 1) push("wetGrouped", mean(wet.map(a => wet.some(b => a !== b && a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0) ? 1 : 0)));
  push("privacy", clamp01(1 - failing("privacy", "reachable").length * 0.5 - failing("wet-room-door").length * 0.3));
  const hallShare = rooms.filter(r => CIRCULATION.has(typeOf(r))).reduce((n, r) => n + area.get(r), 0) / total;
  const longest = Math.max(0, ...rooms.filter(r => typeOf(r) === "corridor").map(r => { const b = interiorBox(r); return Math.max(b.x1 - b.x0, b.z1 - b.z0); }));
  push("circulation", 0.6 * band(hallShare, 0, 0.13, 0.12) + 0.4 * band(longest, 0, 550, 400));
  push("entrance", scoreEntrance(state, rooms, typeOf, context));
  const eats = state.items.filter(it => (it.type === "table" || it.type === "roundTable" || it.type === "island") && it.functionalZone !== "outdoor");
  const cooks = state.items.filter(it => it.type === "sink" || it.type === "cooktop");
  if (cooks.length) push("kitchenDining", !eats.length ? 0 : band(Math.min(...eats.flatMap(e => cooks.map(c => Math.hypot(e.x - c.x, e.z - c.z)))), 0, 450, 350));
  const leaves = state.openings.filter(o => o.type === "door").map(o => ({ o, polys: doorSwingPolys(o) }));
  const solid = state.items.filter(it => standing(it) || it.type === "curtain").map(it => itemCorners(it));
  if (leaves.length) push("doorSwings", mean(leaves.map(l => {
    if (l.polys.some(p => solid.some(q => polysIntersect(p, q)))) return 0;
    return l.polys.some(p => leaves.some(m => m !== l && m.polys.some(q => polysIntersect(p, q)))) ? 0.4 : 1;
  })));

  const table = {};
  let sum = 0, weight = 0;
  for (const [key, w] of Object.entries(WEIGHTS)) {
    const v = mean(parts[key] || []);
    if (v == null) continue;
    table[key] = v; sum += v * w; weight += w;
  }
  return { total: weight ? 100 * sum / weight : 0, parts: table, errors: audit.errors, warnings: audit.warnings, violations: audit.violations, hallShare, rooms: rooms.length };
}

function scoreEntrance(state, rooms, typeOf, context) {
  const fronts = state.openings.filter(op => op.type === "door").map(op => ({ op, sides: openingSides(op, state.walls, rooms) }))
    .filter(e => e.sides && !e.sides.a !== !e.sides.b);
  if (!fronts.length) return 0;
  return mean(fronts.map(({ op, sides }) => {
    const room = sides.a || sides.b, type = typeOf(room), wall = state.walls.find(w => w.id === op.wall);
    if (SLEEPING.has(type) || WET_ROOMS.has(type) || type === "kitchen") return 0;
    const c = wallPointAt(wall, op.s), t = wallTangentAt(wall, op.s), sign = sides.a ? 1 : -1, n = { x: -t.z * sign, z: t.x * sign };
    let score = CIRCULATION.has(type) ? 1 : 0.75;
    // a toilet door square in front of the front door
    for (const other of state.openings) {
      if (other === op || other.type !== "door") continue;
      const os = openingSides(other, state.walls, rooms);
      if (!os || !os.a || !os.b || (os.a !== room && os.b !== room)) continue;
      const far = os.a === room ? os.b : os.a, ot = os.geo.along;
      if (!WET_ROOMS.has(typeOf(far)) || Math.abs(ot.x * t.x + ot.z * t.z) < 0.9) continue;
      const dx = os.geo.c.x - c.x, dz = os.geo.c.z - c.z;
      if (dx * n.x + dz * n.z > 20 && Math.abs(dx * t.x + dz * t.z) < (op.width + other.width) / 2 - 20) score -= 0.5;
    }
    // somewhere to put shoes and a coat near the door
    if (!state.items.some(it => ["shoeCab", "coatRack", "console", "bench", "wardrobe"].includes(it.type) && Math.hypot(it.x - c.x, it.z - c.z) < 330 && inRoom(room, it.x, it.z))) score -= 0.2;
    return clamp01(score);
  }));
}
