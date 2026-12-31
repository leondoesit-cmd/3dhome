/* Kitchens, living rooms and dining for the generator and "furnish this room".
   Every function works on a Frame (js/generator/frame.js); `take` asks for the
   next-best arrangement of the main group. */
import { FURN } from "../furniture.js";
import { frontVector, frontZone, itemBox } from "../apartment_rules.js";
import { mountAtCeiling } from "../furniture_api.js";
import { roomRouteFits } from "./place.js";
import { artOnFreeWall, artOver, curtains, plantCorner, turned } from "./frame.js";
import { bedPoses, bedside, distinct, nth, placeBedHere, wardrobe } from "./furnish_private.js";

const width = type => FURN[type].w;
const grow = (b, by) => ({ x0: b.x0 - by, x1: b.x1 + by, z0: b.z0 - by, z1: b.z1 + by });
const cover = boxes => ({ x0: Math.min(...boxes.map(b => b.x0)), x1: Math.max(...boxes.map(b => b.x1)), z0: Math.min(...boxes.map(b => b.z0)), z1: Math.max(...boxes.map(b => b.z1)) });
const along = (run, it) => run.axis === "x" ? it.x : it.z;

/* ---- kitchen ---------------------------------------------------------------- */

/* Module rows that keep the order store, wash, prepare, cook. `full` rows end
   with the pieces a longer wall has room for. */
const ROWS = [
  ["tall", "fridge", "base", "sink", "dishwasher", "base", "cooktop", "oven", "base"],
  ["fridge", "base", "sink", "dishwasher", "base", "cooktop", "oven", "base"],
  ["fridge", "base", "sink", "dishwasher", "base", "cooktop", "oven"],
  ["fridge", "sink", "dishwasher", "base", "cooktop", "oven"],
  ["fridge", "sink", "dishwasher", "base", "cooktop"],
  ["fridge", "sink", "base", "cooktop"],
];
const rowWidth = row => row.reduce((n, t) => n + width(t), 0);

/* One unbroken run of units on one wall; plain cupboards stretch or shrink so
   that it meets the corner. Null when any unit does not fit. */
function layRow(frame, run, row, end, reversed, room) {
  const list = reversed ? row.slice().reverse() : row, bases = list.filter(t => t === "base").length;
  const span = room ?? run.length, slack = span - rowWidth(row);
  if (slack < -12 * bases || slack < 0 && !bases) return null;
  const flex = bases && slack < bases * 28 ? slack / bases : 0;
  const total = rowWidth(row) + flex * bases;
  // a unit's trim may stand 1-2 cm proud of its width: keep that off side walls
  let at = end === "lo" ? run.lo + 1.5 : end === "hi" ? run.hi - 1.5 - total : (run.lo + run.hi - total) / 2;
  if (total > span + 0.5) return null;
  if (total + 3 > span) at = Math.max(run.lo, Math.min(run.hi - total, at));
  const staged = [];
  for (const type of list) {
    const w = width(type) + (type === "base" ? flex : 0), it = frame.make(type, { w });
    it.configuration = { fittedKitchen: true };
    frame.against(it, run, at + w / 2);
    at += w;
    if (!frame.fits(it, { staged, stageRoutes: true, avoidWindows: it.h > 120, doorDepth: 92 })) return null;
    staged.push(it);
  }
  return roomRouteFits(frame.pts, staged) ? staged : null;
}
/* Two walls meeting in a corner: washing on one, cooking and the fridge on the
   other, with a blind cupboard filling the corner itself. */
function layCorner(frame, a, b) {
  const atLo = Math.abs((a.axis === "x" ? b.at : b.at) - a.lo) < 8, bLo = Math.abs(a.at - b.lo) < 8, dirA = atLo ? 1 : -1, dirB = bLo ? 1 : -1;
  const placeRow = (run, start, dir, types, staged, flexTo) => {
    let s = start;
    for (const type of types) {
      const w = type === "base" && flexTo ? flexTo : width(type), it = frame.make(type, { w });
      it.configuration = { fittedKitchen: true };
      frame.against(it, run, s + dir * w / 2);
      s += dir * w;
      if (!frame.fits(it, { staged, stageRoutes: true, avoidWindows: it.h > 120, doorDepth: 92 })) return false;
      staged.push(it);
    }
    return true;
  };
  for (const [first, second] of [[["base", "sink", "dishwasher", "base"], ["base", "cooktop", "oven", "base", "fridge"]], [["sink", "dishwasher", "base"], ["base", "cooktop", "base", "fridge"]], [["sink", "dishwasher"], ["base", "cooktop", "base", "fridge"]]]) {
    if (62 + rowWidth(first) > a.length || 66 + rowWidth(second) > b.length) continue;
    const corner = frame.make("base", { w: 62 }), staged = [];
    corner.configuration = { fittedKitchen: true, cornerUnit: true };
    frame.against(corner, a, (atLo ? a.lo : a.hi) + dirA * 32.5);
    if (!frame.fits(corner, { stageRoutes: true, doorDepth: 92 })) continue;
    staged.push(corner);
    if (!placeRow(a, (atLo ? a.lo : a.hi) + dirA * 63.5, dirA, first, staged)) continue;
    if (!placeRow(b, (bLo ? b.lo : b.hi) + dirB * 66, dirB, second, staged)) continue;
    if (roomRouteFits(frame.pts, staged)) return staged;
  }
  return null;
}

export function kitchenPlans(frame, { open = false } = {}) {
  const plans = [], entrance = frame.doors;
  const rate = (units, shape) => {
    const by = type => units.find(u => u.type === type), sink = by("sink"), hob = by("cooktop"), fridge = by("fridge");
    const d = (p, q) => Math.hypot(p.x - q.x, p.z - q.z), triangle = d(sink, hob) + d(hob, fridge) + d(fridge, sink);
    const window = Math.min(200, ...frame.windows.map(w => Math.hypot(w.x - sink.x, w.z - sink.z)));
    const glass = open ? frame.windows.filter(w => w.run && w.run.rot === units[0].rot).length : 0; // leave the view to the living side
    const front = units.reduce((n, u) => n + frame.inView(u), 0) / units.length;
    const worktop = units.filter(u => u.type === "base" || u.type === "dishwasher").reduce((n, u) => n + u.w, 0);
    return Math.max(0, triangle - 620) * 0.1 + Math.max(0, 300 - triangle) * 0.1 + window * 0.06 + glass * 8 + front * 6 - Math.min(260, worktop) * 0.09 - Math.min(150, frame.distance(hob, entrance)) * 0.05 - (shape === "corner" ? 7 : 0);
  };
  const limit = open ? Math.max(340, Math.min(500, frame.area * 15)) : 560;
  for (const run of frame.runs) {
    for (const end of ["lo", "hi", "mid"]) for (const reversed of [false, true]) {
      for (const row of ROWS) {
        if (rowWidth(row) - 24 > run.length || rowWidth(row) > limit) continue;
        const units = layRow(frame, run, row, end, reversed);
        if (units) { plans.push({ item: units[0], units, price: rate(units, "row") + (end === "mid" && run.length - rowWidth(row) > 70 ? 9 : 0) - (reversed ? 0 : 0.01), shape: "row" }); break; }
      }
    }
  }
  for (const a of frame.runs) for (const b of frame.runs) {
    if (a === b || a.axis === b.axis || open && frame.area < 26) continue;
    const meets = (Math.abs(b.at - a.lo) < 8 || Math.abs(b.at - a.hi) < 8) && (Math.abs(a.at - b.lo) < 8 || Math.abs(a.at - b.hi) < 8);
    const units = meets && layCorner(frame, a, b);
    if (units) plans.push({ item: { ...units[1], rot: units[1].rot + 1 }, units, price: rate(units, "corner"), shape: "corner" });
  }
  // a short wall holds sink, worktop and hob; the fridge takes another one
  if (!plans.length) for (const row of [["sink", "dishwasher", "base", "cooktop"], ["sink", "base", "cooktop"]]) for (const run of frame.runs) for (const reversed of [false, true]) for (const end of ["lo", "mid"]) {
    const units = (!plans.length || plans[0].row === row) && rowWidth(row) <= run.length ? layRow(frame, run, row, end, reversed) : null;
    if (!units) continue;
    units.forEach(u => frame.put(u));
    const hob = units.find(u => u.type === "cooktop"), fridge = frame.onWall("fridge", [{}], { runs: frame.runs.filter(r => r !== run), cost: f => Math.hypot(f.x - hob.x, f.z - hob.z) < 110 ? 60 : 0, options: { avoidWindows: true, doorDepth: 90 } });
    if (fridge) plans.push({ item: units[0], row, units: [...units, fridge], price: rate([...units, fridge], "split"), shape: "row" });
    frame.drop([...units, fridge].filter(Boolean));
  }
  return distinct(plans, 120);
}
export function placeKitchen(frame, take = 0, { open = false } = {}) {
  const plans = kitchenPlans(frame, { open }), plan = nth(plans, take);
  if (!plan) { // very small rooms: the three work centres wherever they stand
    const staged = [];
    for (const type of ["fridge", "sink", "cooktop"]) {
      const it = frame.onWall(type, [{}], { cost: q => staged.some(o => o.type === "fridge" && type === "cooktop" && Math.hypot(o.x - q.x, o.z - q.z) < 105) ? 500 : 0, options: { avoidWindows: type === "fridge", doorDepth: 80 }, props: { functionalZone: "kitchen" } });
      if (it) staged.push(it);
    }
    frame.join(staged);
    return staged.length ? { units: staged, zones: staged.map(u => grow(itemBox(u), 0)) } : null;
  }
  plan.units.forEach(u => { delete u.id; frame.put(u, { functionalZone: "kitchen" }); });
  frame.join(plan.units);
  // wall cupboards over the worktop, an extractor over the hob
  const hung = [];
  for (const u of plan.units) {
    if (u.h > 120 || u.configuration?.cornerUnit) continue;
    const run = frame.runs.find(r => r.rot === u.rot && Math.abs((r.axis === "x" ? u.z : u.x) - r.at) < 60);
    if (!run) continue;
    const it = u.type === "cooktop" ? frame.hang("hood", { w: 60 }, run, along(run, u), 155, { functionalZone: "kitchen" }) : frame.hang("upper", { w: u.w }, run, along(run, u), 145, { functionalZone: "kitchen" });
    if (it) hung.push(it);
  }
  frame.join(plan.units, hung);
  const rots = [...new Set(plan.units.map(u => u.rot))];
  // the aisle in front of each wall of units belongs to the cook
  const zones = rots.map(rot => { const boxes = plan.units.filter(u => u.rot === rot).flatMap(u => [itemBox(u), frontZone(u, 95)]); return cover(boxes); });
  return { units: plan.units, zones, shape: plan.shape };
}
/* An island opposite the longest row, with stools on the far side. */
export function placeIsland(frame, kitchen, { exclusionZones = [] } = {}) {
  if (!kitchen) return null;
  const rots = kitchen.units.map(u => u.rot), rot = rots.sort((a, b) => rots.filter(r => r === b).length - rots.filter(r => r === a).length)[0];
  const row = kitchen.units.filter(u => u.rot === rot && u.type !== "fridge");
  if (!row.length) return null;
  const box = cover(row.map(u => itemBox(u))), f = frontVector(rot);
  const cx = (box.x0 + box.x1) / 2, cz = (box.z0 + box.z1) / 2;
  for (const w of [200, 180, 160, 140, 120]) for (const gap of [115, 100]) for (const shift of [0, 30, -30, 60, -60]) {
    const island = frame.make("island", { w, d: 90 });
    const o = row[0].d / 2 + gap + island.d / 2;
    Object.assign(island, { x: cx + f.x * o + (f.x ? 0 : shift), z: cz + f.z * o + (f.z ? 0 : shift), rot: turned(rot, 180) });
    if (f.x) island.x = (f.x > 0 ? box.x1 : box.x0) + f.x * (gap + island.d / 2); else island.z = (f.z > 0 ? box.z1 : box.z0) + f.z * (gap + island.d / 2);
    if (!frame.fits(island, { doorDepth: 95, exclusionZones }) || !frame.walkAround(island, 78)) continue;
    const far = { ...island, rot }, stools = [];
    if (!frame.free(frontZone(far, 105), { exclusionZones })) continue;
    frame.put(island, { functionalZone: "kitchen" });
    const count = w >= 180 ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const s = frame.make("barstool");
      const aside = (i - (count - 1) / 2) * Math.min(62, (w - 20) / count);
      frame.relative(s, far, aside, far.d / 2 + s.d / 2 + 1, 180);
      if (frame.fits(s, { doorDepth: 80 })) stools.push(frame.put(s, { facesId: Math.abs(aside) < 38 ? island.id : undefined, functionalZone: "kitchen" }));
    }
    frame.join(kitchen.units, island, stools);
    hangPendant(frame, island);
    return island;
  }
  return null;
}
export function hangPendant(frame, table) {
  const lamp = mountAtCeiling(frame.make("pendant"), frame.room.ceilH);
  Object.assign(lamp, { x: table.x, z: table.z, rot: table.rot, supportId: table.id });
  return frame.tryPut(lamp);
}
function trackOver(frame, kitchen) {
  const row = kitchen.units.filter(u => u.rot === (kitchen.units.find(q => q.type === "cooktop") || kitchen.units[0]).rot && u.type !== "fridge" && u.type !== "tall");
  if (!row.length) return; // a studio corner that only took the fridge
  const f = frontVector(row[0].rot), box = cover(row.map(u => itemBox(u)));
  const light = mountAtCeiling(frame.make("trackLight", { w: 120 }), frame.room.ceilH), reach = row[0].d / 2 + 22;
  Object.assign(light, { rot: row[0].rot, x: f.x ? row[0].x + f.x * reach : (box.x0 + box.x1) / 2, z: f.z ? row[0].z + f.z * reach : (box.z0 + box.z1) / 2, functionalZone: "kitchen" });
  const lamp = frame.tryPut(light);
  if (lamp) frame.join(kitchen.units, lamp);
}

/* Takes 0-3 eat at a small table, the rest at an island; with a dining room
   next door every take tries the island first. */
export function furnishKitchen(frame, take = 0) {
  const wantsIsland = take > 3;
  if (wantsIsland && (frame.area <= 13 || frame.hasDiningRoom)) return false;
  const kitchen = placeKitchen(frame, wantsIsland ? take - 4 : take);
  if (!kitchen) return !wantsIsland;
  const island = frame.area > 13 && (wantsIsland || frame.hasDiningRoom) ? placeIsland(frame, kitchen) : null;
  if (wantsIsland && !island) return false;
  if (!island && frame.area > 11) placeDining(frame, { sizes: [[120, 75], [90, 75], [75, 75]], exclusionZones: kitchen.zones, least: 2, wallFirst: frame.area < 14, zone: "breakfast" });
  trackOver(frame, kitchen);
  if (!frame.find("art")) artOnFreeWall(frame, "decor");
}

/* ---- dining ------------------------------------------------------------------ */

function seatsAround(frame, table, exclusionZones) {
  const long = Math.max(1, Math.floor((table.w - 10) / 65)), spots = [];
  for (const side of [1, -1]) for (let i = 0; i < long; i++) spots.push({ u: (i - (long - 1) / 2) * Math.min(80, table.w / long), v: side * (table.d / 2 + 30), turn: side > 0 ? 180 : 0, side });
  for (const side of [1, -1]) spots.push({ u: side * (table.w / 2 + 30), v: 0, turn: side > 0 ? 90 : 270, end: side });
  const chairs = [];
  for (const spot of spots) {
    const chair = frame.make("chair");
    frame.relative(chair, table, spot.u, spot.v, spot.turn);
    const back = frontZone({ ...chair, rot: turned(chair.rot, 180) }, 40);
    if (frame.fits(chair, { stageRoutes: true, doorDepth: 85, exclusionZones, staged: [table, ...chairs] }) && frame.free(back, { exclusionZones, stageRoutes: true })) chairs.push(Object.assign(chair, { seat: spot }));
  }
  // chairs come in opposite pairs: drop a lone one across a wall
  return chairs;
}
/* The table where it seats the most with room to push a chair back. */
export function bestTable(frame, { sizes = [[180, 90], [160, 90], [140, 80], [120, 80]], exclusionZones = [], least = 2, near = null, wallFirst = false, staged = [] } = {}) {
  const { b } = frame;
  let best = null;
  for (const [w, d] of sizes) {
    for (const rot of [0, 90]) {
      const hx = (rot ? d : w) / 2, hz = (rot ? w : d) / 2, xs = new Set(), zs = new Set();
      for (let i = 0; i <= 6; i++) { xs.add(b.x0 + hx + 1 + (frame.w - 2 * hx - 2) * i / 6); zs.add(b.z0 + hz + 1 + (frame.d - 2 * hz - 2) * i / 6); }
      for (const z of exclusionZones) { xs.add(z.x0 - hx - 62); xs.add(z.x1 + hx + 62); zs.add(z.z0 - hz - 62); zs.add(z.z1 + hz + 62); }
      for (const x of xs) for (const z of zs) {
        const table = Object.assign(frame.make("table", { w, d }), { x, z, rot }), wall = Math.min(x - hx - b.x0, b.x1 - x - hx, z - hz - b.z0, b.z1 - z - hz);
        const place = w * 0.06 - Math.hypot(x - (b.x0 + b.x1) / 2, z - (b.z0 + b.z1) / 2) * 0.03 - (near ? Math.hypot(x - near.x, z - near.z) * 0.05 : 0) -
          Math.min(260, frame.distance(table, frame.windows)) * 0.02 + (wallFirst && wall < 5 ? 30 : 0) - (wall > 5 && wall < 55 ? 12 : 0);
        // not even a full table here would beat the best one so far
        if (best && place + (w >= 160 ? 6 : 4) * 22 <= best.score) continue;
        if (!frame.fits(table, { stageRoutes: true, doorDepth: 88, exclusionZones, staged, itemGap: 30 })) continue;
        const chairs = seatsAround(frame, table, exclusionZones).filter(c => !staged.some(s => overlaps(grow(itemBox(s), 4), itemBox(c))));
        if (chairs.length < least) continue;
        const pairs = chairs.filter(c => chairs.some(o => o !== c && turned(o.rot, 180) === c.rot)).length;
        const score = Math.min(chairs.length, w >= 160 ? 6 : 4) * 18 + Math.min(pairs, w >= 160 ? 6 : 4) * 4 + place;
        if (best && score <= best.score) continue;
        for (let seats = chairs; seats.length >= least; seats = seats.slice(0, -1)) if (roomRouteFits(frame.pts, [...staged, table, ...seats])) { best = { table, chairs: seats, score }; break; }
      }
    }
    if (best && best.chairs.length >= Math.min(4, least + 2)) break;
  }
  return best;
}
const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
export function placeDining(frame, options = {}) {
  const best = bestTable(frame, options);
  if (!best) return null;
  const zone = options.zone || "dining", table = frame.put(best.table, { functionalZone: zone });
  best.chairs.forEach(c => { delete c.seat; frame.put(c, { functionalZone: zone, facesId: table.id }); });
  frame.join(table, best.chairs);
  hangPendant(frame, table);
  return table;
}
export function furnishDining(frame, take = 0) {
  const table = placeDining(frame, { sizes: take % 2 ? [[140, 80], [120, 80]] : undefined });
  if (table) {
    const rug = frame.make("rug", { w: table.w + 120, d: table.d + 120 });
    Object.assign(rug, { x: table.x, z: table.z, rot: table.rot });
    frame.tryPut(rug, {}, { functionalZone: "dining" });
  }
  const board = frame.onWall("sideboard", [{ w: 180 }, { w: 160 }, { w: 120 }, { w: 90 }], { cost: (item, run, s) => frame.inView(item) * 4 + Math.abs(s - (run.lo + run.hi) / 2) * 0.05, options: { avoidWindows: true, doorDepth: 80 }, props: { functionalZone: "dining" } });
  if (board) artOver(frame, board); else artOnFreeWall(frame, "dining");
  curtains(frame);
  plantCorner(frame, "dining");
}

/* ---- living ------------------------------------------------------------------ */

const sightline = (sofa, tv) => {
  const f = frontVector(sofa.rot), half = Math.min(sofa.w, tv.w) / 2 + 5, a = itemBox(sofa), b = itemBox(tv);
  return Math.abs(f.z) > 0.5 ? { x0: sofa.x - half, x1: sofa.x + half, z0: Math.min(a.z0, b.z0), z1: Math.max(a.z1, b.z1) } : { x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), z0: sofa.z - half, z1: sofa.z + half };
};
/* Screen on its unit against a wall, sofa square in front of it: against the
   opposite wall while that is a comfortable distance, otherwise standing free
   with a way round behind it. */
export function seatingPlans(frame, { exclusionZones = [], widths = [240, 220, 200, 180], most = 6 } = {}) {
  const plans = seatingAt(frame, { exclusionZones, widths, units: [180, 140], least: 205, most });
  // walls full of doors and glass: a small unit, a closer sofa, and as the
  // last resort the screen in front of a window
  if (plans.length) return plans;
  const close = seatingAt(frame, { exclusionZones, widths: [180, 160], units: [120, 100], least: 175, glassy: true });
  // doors on every side: a two-seater, tried every few centimetres
  return close.length ? close : seatingAt(frame, { exclusionZones, widths: [150, 140], units: [100, 90], least: 165, glassy: true, step: 12 });
}
function seatingAt(frame, { exclusionZones, widths, units, least, glassy = false, most = 6, step = 45, compact = false }) {
  const plans = [];
  for (const w of widths) {
    const solid = [];
    for (const run of frame.runs) for (const unitW of units) {
      if (run.length < unitW) continue;
      for (const s of frame.stations(run, unitW, { step })) {
        const unit = frame.against(frame.make("tvunit", { w: unitW }), run, s);
        const glass = frame.windows.some(o => o.run === run && o.hi > s - 70 && o.lo < s + 70);
        if (glass && !glassy || !frame.fits(unit, { doorDepth: 60, exclusionZones, stageRoutes: true })) continue;
        const opposite = frame.runs.filter(r => r.axis === run.axis && r.inward === -run.inward && r.lo < s && r.hi > s);
        const depth = Math.min(...opposite.map(r => Math.abs(r.at - run.at)));
        if (!Number.isFinite(depth)) continue;
        const sofaD = 90, far = depth - sofaD;
        const backs = [far,385,340,300,260];
        if (glassy) backs.push(220,180);
        if (compact) for (let d = least; d <= Math.min(440,far-78); d += 15) backs.push(d);
        for (const back of new Set(backs)) {
          if (back > far + 0.1 || back < least || back > 440 || far - back > 0.5 && far - back < 78) continue;
          const sofa = frame.make("sofa", { w }), floating = far - back > 0.5;
          const o = run.at + run.inward * (back + sofaD / 2);
          Object.assign(sofa, run.axis === "x" ? { x: s, z: o } : { x: o, z: s }, { rot: turned(run.rot, 180) });
          if (!frame.fits(sofa, { doorDepth: 80, exclusionZones, staged: [unit], stageRoutes: true })) continue;
          const zone = sightline(sofa, unit);
          if (frame.items.some(it => !it.mounted && it.on == null && it.type !== "rug" && it.h > 60 && overlaps(zone, itemBox(it))) || !roomRouteFits(frame.pts, [unit, sofa])) continue;
          const view = back - 20, side = Math.min(s - run.lo, run.hi - s) - w / 2;
          const price = (glass ? 60 : 0) + Math.abs(view - 270) * 0.07 + (floating ? 5 : 0) + (side > 4 && side < 60 ? 5 : 0) + (frame.doors.some(d => overlaps(grow(zone, 0), { x0: d.x - 45, x1: d.x + 45, z0: d.z - 45, z1: d.z + 45 })) ? 14 : 0) +
            (frame.windows.some(o => o.run && o.run.rot === sofa.rot && !floating) ? 1 : 0) - w * 0.05 - unitW * 0.02 + exclusionZones.length * Math.max(0, 260 - Math.min(...exclusionZones.map(z => Math.hypot((z.x0 + z.x1) / 2 - sofa.x, (z.z0 + z.z1) / 2 - sofa.z)))) * 0.03;
          solid.push({ item: sofa, unit, price, floating, zone });
        }
      }
    }
    plans.push(...solid);
    if (solid.length > 3) break;
  }
  return distinct(plans, 70, most);
}
const coffeeSpot = (frame, plan) => { const c = frame.make("coffee", { w: 100, d: 60 }); return frame.relative(c, plan.item, 0, plan.item.d / 2 + 40 + c.d / 2); };
/* The seating group: sofa, screen, coffee table, rug, one or two armchairs, a
   lamp and a side table. */
export function placeSeating(frame, plan, { exclusionZones = [], dining = null } = {}) {
  const zone = "living", sofa = frame.put(plan.item, { functionalZone: zone }), unit = frame.put(plan.unit, { functionalZone: zone });
  const f = frontVector(sofa.rot), tall = [...exclusionZones, plan.zone];
  const tv = frame.make("tv", { w: Math.min(120, unit.w - 10) });
  frame.put(Object.assign(tv, { x: unit.x, z: unit.z, rot: unit.rot, hostId: unit.id, facesId: sofa.id, functionalZone: zone }));
  sofa.facesId = tv.id;
  let table = dining && dining();
  const view = Math.abs((unit.x - sofa.x) * f.x + (unit.z - sofa.z) * f.z) - sofa.d / 2 - unit.d / 2;
  const coffee = frame.make("coffee", { w: sofa.w > 190 ? 110 : 90, d: view < 190 ? 50 : 60 });
  frame.relative(coffee, sofa, 0, sofa.d / 2 + 40 + coffee.d / 2);
  if (view > 40 + coffee.d + 45) frame.tryPut(coffee, { doorDepth: 70, exclusionZones }, { functionalZone: zone });
  for (const size of [{ w: sofa.w + 60, d: 200 }, { w: sofa.w + 20, d: 170 }, { w: 200, d: 140 }]) {
    const rug = frame.make("rug", size);
    frame.relative(rug, sofa, 0, sofa.d / 2 - 25 + size.d / 2);
    if (sofa.d / 2 + 40 < size.d && frame.fits(rug, { exclusionZones }) && !frame.items.some(it => ["table", "chair", "tvunit"].includes(it.type) && overlaps(itemBox(it), itemBox(rug)))) { frame.put(rug, { functionalZone: zone }); break; }
  }
  if (coffee.id != null) for (const dir of [1, -1]) {
    const chair = frame.make("armchair", { w: 80, d: 82 });
    frame.relative(chair, coffee, dir * (sofa.w / 2 + 12), 0, dir > 0 ? 90 : 270);
    for (const out of [0, 22, 45]) {
      frame.relative(chair, coffee, dir * (Math.max(sofa.w / 2 - 6, coffee.w / 2 + 30 + 41) + out), 8, dir > 0 ? 90 : 270);
      if (frame.fits(chair, { exclusionZones: tall, doorDepth: 80 })) { frame.put(chair, { functionalZone: zone, facesId: undefined }); delete chair.facesId; break; }
    }
    if (chair.id != null && frame.area < 24) break;
  }
  let lamp = null;
  for (const dir of [1, -1]) {
    const it = frame.make(lamp ? "sideTable" : "floorLamp");
    frame.relative(it, sofa, dir * (sofa.w / 2 + it.w / 2 + 6), -(sofa.d - it.d) / 2 + 4);
    if (frame.tryPut(it, { exclusionZones: tall, doorDepth: 60 }, { functionalZone: zone })) { lamp = it; if (it.type === "sideTable") frame.put(Object.assign(frame.make("tableLamp"), { x: it.x, z: it.z, rot: it.rot, hostId: it.id, functionalZone: zone })); }
  }
  if (!plan.floating) artOver(frame, sofa);
  return { sofa, unit, tv, coffee, table };
}
function dressLiving(frame, { exclusionZones = [], tall }) {
  curtains(frame);
  if (!frame.find("art")) artOnFreeWall(frame, "living");
  if (frame.area > 21) frame.onWall(frame.random() < 0.5 ? "bookshelf" : "sideboard", [{ w: 160 }, { w: 120 }, { w: 80 }], {
    cost: (item, run, s) => frame.inView(item) * 8 + (frame.find("tvunit")?.rot === run.rot ? -4 : 0), options: { avoidWindows: true, doorDepth: 80, exclusionZones: tall }, props: { functionalZone: "living" },
  });
  plantCorner(frame, "living", { exclusionZones: tall });
  if (frame.area > 30) plantCorner(frame, "living", { exclusionZones: tall });
}
const TABLES = area => area > 34 ? undefined : area > 23 ? [[160, 90], [140, 80], [120, 80]] : [[140, 80], [120, 80], [110, 70], [80, 70]];

/* `withDining`: the room is also where the household eats. */
export function furnishLiving(frame, take = 0, { withDining = !frame.hasDiningRoom, exclusionZones = [], near = null } = {}) {
  const wide = frame.area > 27 ? [240, 220, 200, 180] : frame.area > 17 ? [220, 200, 180] : [200, 180, 160];
  let plans = seatingPlans(frame, { exclusionZones, widths: wide });
  if (!plans.length) {
    plans = seatingAt(frame, { exclusionZones, widths: [160, 150, 140], units: [100, 90], least: 165, glassy: true, step: 12, compact: true });
  }
  if (withDining && plans.length) { // prefer groups that leave a place to eat
    const rate = p => {
      const zones = [...exclusionZones, p.zone, grow(itemBox(p.item), 20)];
      const t = bestTable(frame, { sizes: TABLES(frame.area), exclusionZones: zones, near, staged: [p.item, p.unit, coffeeSpot(frame, p)] });
      return { ...p, seats: !!t, price: p.price - (t ? 10 + t.score * 0.25 : 0) };
    };
    let rated = plans.map(rate);
    if (!rated.some(p => p.seats)) rated = rated.concat(seatingPlans(frame, { exclusionZones, widths: [180, 160], most: 16 }).map(rate));
    plans = rated.sort((a, b) => a.price - b.price);
  }
  const plan = nth(plans, take), tall = plan ? [...exclusionZones, plan.zone] : exclusionZones;
  const dining = () => {
    const box = itemBox(plan.item);
    const where = { sizes: TABLES(frame.area), exclusionZones: [...tall, grow(box, 20)], near };
    return placeDining(frame, { ...where, staged: [coffeeSpot(frame, plan)] }) || placeDining(frame, { ...where, sizes: [[110, 70], [75, 70]], exclusionZones: [...exclusionZones, plan.zone, box] });
  };
  if (!plan) {
    // no wall long enough for a screen: a reading corner still makes a room
    if (withDining) placeDining(frame, { sizes: TABLES(frame.area), exclusionZones, near });
    const sofa = frame.onWall("sofa", [{ w: 200 }, { w: 180 }, { w: 160 }], { options: { doorDepth: 80, exclusionZones }, props: { functionalZone: "living" } });
    if (sofa) { artOver(frame, sofa); const rug = frame.relative(frame.make("rug", { w: 200, d: 140 }), sofa, 0, sofa.d / 2 + 45); frame.tryPut(rug, { exclusionZones }, { functionalZone: "living" }); }
  } else placeSeating(frame, plan, { exclusionZones, dining: withDining ? dining : null });
  dressLiving(frame, { exclusionZones, tall });
}
export function furnishLivingKitchen(frame, take = 0) {
  const wantsIsland = take > 6; // the last takes put an island in a big room
  if (wantsIsland && frame.area <= 38) return false;
  if (wantsIsland) take -= 7;
  const kitchen = placeKitchen(frame, take % 3, { open: true }), zones = kitchen ? kitchen.zones : [];
  const island = kitchen && wantsIsland ? placeIsland(frame, kitchen) : null;
  if (wantsIsland && !island) return false;
  if (island) zones.push(grow(itemBox(island), 75));
  const units = kitchen?.units, near = units && { x: units.reduce((n, u) => n + u.x, 0) / units.length, z: units.reduce((n, u) => n + u.z, 0) / units.length };
  furnishLiving(frame, Math.floor(take / 3), { exclusionZones: zones, near });
  if (kitchen && !island) trackOver(frame, kitchen);
}
/* One room to live, cook and sleep in: the bed first, in the corner farthest
   from the door, then the kitchen and what seating still fits. */
export function furnishStudio(frame, take = 0) {
  let kitchen = null, zones = [], bed = null;
  const cook = () => { kitchen = placeKitchen(frame, Math.floor(take / 3), { open: true }); zones = kitchen ? kitchen.zones : []; };
  const sleep = () => {
    const poses = bedPoses(frame, "bed", [160, 140]).filter(p => !zones.some(z => overlaps(z, itemBox(p.item))));
    poses.forEach(p => { p.price += (kitchen ? -0.06 * Math.min(400, frame.distance(p.item, kitchen.units)) : 0) - 0.05 * Math.min(400, frame.distance(p.item, frame.doors)); });
    bed = placeBedHere(frame, distinct(poses), Math.floor(take / 3) % 3);
  };
  // the longer wall usually goes to the kitchen; every third try the bed picks first
  if (take % 3 === 2) { sleep(); cook(); } else { cook(); sleep(); }
  if (bed) { bedside(frame, bed); artOver(frame, bed); wardrobe(frame, [150, 120, 100], bed); }
  const night = bed ? [grow(itemBox(bed), 55)] : [];
  const seating = nth(seatingPlans(frame, { exclusionZones: [...zones, ...night], widths: [200, 180, 160] }), take);
  const eat = () => placeDining(frame, { sizes: [[120, 75], [90, 75], [75, 75]], exclusionZones: [...zones, ...night, ...(seating ? [seating.zone, grow(itemBox(seating.item), 15)] : [])], least: 2, near: kitchen?.units[2] });
  if (seating) placeSeating(frame, seating, { exclusionZones: [...zones, ...night], dining: eat }); else eat();
  dressLiving(frame, { tall: [...zones, ...night, ...(seating ? [seating.zone] : [])] });
  if (kitchen) trackOver(frame, kitchen);
}
