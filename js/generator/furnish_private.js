/* Bedrooms, studies, bathrooms and small service rooms for the apartment
   generator and "furnish this room". Each function furnishes one Frame; the
   `take` argument (0, 1, 2 ...) asks for the next-best main arrangement, so a
   caller can compare or cycle through real alternatives. */
import { FURN } from "../furniture.js";
import { itemVSpan } from "../furniture_api.js";
import { bedSideZones, frontVector, frontZone, itemBox } from "../apartment_rules.js";
import { artOnFreeWall, artOver, curtains, plantCorner, turned } from "./frame.js";

const within = (z, b) => z.x0 >= b.x0 - 0.5 && z.x1 <= b.x1 + 0.5 && z.z0 >= b.z0 - 0.5 && z.z1 <= b.z1 + 0.5;
export const nth = (list, take) => list.length ? list[take % list.length] : null;

/* Distinct poses, cheapest first: neighbours of a chosen pose are skipped so
   that the next alternative looks different. */
export function distinct(candidates, spread = 90, most = 6) {
  const out = [];
  for (const c of candidates.sort((a, b) => a.price - b.price)) {
    if (!out.some(o => o.item.rot === c.item.rot && Math.hypot(o.item.x - c.item.x, o.item.z - c.item.z) < spread)) out.push(c);
    if (out.length >= most) break;
  }
  return out;
}

/* Headboard on a solid wall, 60 cm to step in from (both sides of a double
   when it fits), the foot clear, and the door in view but not in line. */
export function bedPoses(frame, type, widths, options = {}) {
  const strict = bedPosesAt(frame, type, widths, options);
  // a small room with two doors: the bed may stand under a window, its foot
  // near a wall, as long as one long side is free
  return strict.length ? strict : bedPosesAt(frame, type, [...new Set([...widths, 90])], { ...options, relaxed: true });
}
function bedPosesAt(frame, type, widths, { twin = false, relaxed: easy = false }) {
  const { b } = frame, order = ["west", "east", "north", "south"];
  let relaxed = [];
  for (const w of widths) {
    const list = [];
    for (const run of frame.runs) for (const s of [...frame.stations(run, w), ...[0.3, 0.4, 0.6, 0.7].map(f => run.lo + w / 2 + (run.length - w) * f)]) {
      const bed = frame.make(type, { w });
      if (run.length < w) continue;
      frame.against(bed, run, s);
      const box = itemBox(bed), sides = bedSideZones(bed).filter(z => within(z, b) && frame.free(z));
      const gaps = run.axis === "x" ? [box.x0 - b.x0, b.x1 - box.x1] : [box.z0 - b.z0, b.z1 - box.z1], tight = Math.min(...gaps);
      if (!sides.length || tight > 3 && tight < 50) continue;
      if (!frame.fits(bed, { avoidWindows: !easy, doorDepth: easy ? 0 : 72 }) || !easy && !frame.free(frontZone(bed, 60))) continue;
      const foot = (run.axis === "x" ? b.z1 - b.z0 : b.x1 - b.x0) - bed.d, doorWall = frame.doors.some(d => d.run === run) ? 1 : 0;
      const price = order.indexOf(run.side) * 4 + doorWall * 18 + frame.inView(bed) * 14 + Math.abs(gaps[0] - gaps[1]) * (twin ? 0 : 0.05) +
        (sides.length < 2 ? (w >= 140 ? 90 : 0) : w < 120 ? 25 : 0) + (foot < 70 ? 140 : foot < 85 ? 12 : 0) - Math.min(120, frame.distance(bed, frame.doors)) * 0.05 + (w < 120 && tight > 3 ? 20 : 0);
      list.push({ item: bed, price, both: sides.length > 1 });
    }
    if (list.some(c => c.both || w < 140)) return distinct(list);
    relaxed = relaxed.concat(list);
  }
  return distinct(relaxed);
}
export function placeBedHere(frame, poses, take, zone = "sleeping") {
  const chosen = nth(poses, take);
  if (!chosen) return null;
  const bed = frame.put(chosen.item, { functionalZone: zone });
  bed.keepClear = [frontZone(bed, 60), ...bedSideZones(bed).filter(z => within(z, frame.b))];
  return bed;
}
export function bedside(frame, bed) {
  const stands = [];
  for (const dir of [1, -1]) for (const w of [bed.w >= 150 ? 50 : 45, 40]) {
    const stand = frame.make("nightstand", { w });
    frame.relative(stand, bed, dir * (bed.w / 2 + w / 2 + 6), -(bed.d - stand.d) / 2);
    if (frame.tryPut(stand, { doorDepth: 60 }, { functionalZone: "sleeping" })) {
      stands.push(stand);
      const lamp = frame.make("tableLamp");
      frame.put(Object.assign(lamp, { x: stand.x, z: stand.z, rot: stand.rot, hostId: stand.id, functionalZone: "sleeping" }));
      break;
    }
  }
  frame.join(bed, stands);
  return stands;
}
function rugUnder(frame, bed) {
  const across = bed.w >= 140, rug = frame.make("rug", across ? { w: bed.w + 100, d: 170 } : { w: 150, d: 100 });
  frame.relative(rug, bed, across ? 0 : (frame.free(bedSideZones(bed)[0]) ? -1 : 1) * (bed.w / 2 + 40), across ? bed.d / 2 - 45 : 0, across ? 0 : 90);
  if (frame.fits(rug)) return frame.put(rug, { functionalZone: "sleeping" });
  Object.assign(rug, { w: bed.w + 50, d: 140 });
  return across ? frame.tryPut(rug, {}, { functionalZone: "sleeping" }) : null;
}
/* Wardrobes: as wide as the room carries, in a corner, off the headboard. */
export function wardrobe(frame, widths, bed) {
  const share = frame.type === "masterBedroom" ? 0.62 : 0.55;
  return frame.onWall("wardrobe", widths.filter(w => frame.runs.some(r => r.length * share >= w || r.length - w < 5)).map(w => ({ w })), {
    cost: (item, run, s) => (bed && run.rot === bed.rot ? 12 : 0) + Math.min(s - item.w / 2 - run.lo, run.hi - s - item.w / 2) * 0.12 + frame.inView(item) * 10 - Math.min(150, frame.distance(item, frame.windows)) * 0.04,
    options: { avoidWindows: true, doorDepth: 70 }, props: { functionalZone: "storage" },
  });
}
export function deskSet(frame, widths = [140, 120, 100], zone = "work") {
  const desk = frame.onWall("desk", widths.map(w => ({ w })), {
    cost: (item, run) => {
      const window = frame.windows.filter(o => o.run).sort((a, b) => Math.hypot(a.x - item.x, a.z - item.z) - Math.hypot(b.x - item.x, b.z - item.z))[0];
      // daylight from the side beats glare from the front or the back
      const light = !window ? 0 : Math.hypot(window.x - item.x, window.z - item.z) * 0.08 + (window.run === run ? 6 : window.run.axis === run.axis ? 14 : 0);
      return light + frame.inView(item) * 8;
    },
    options: { doorDepth: 80 }, stations: { windows: true }, props: { functionalZone: zone },
  });
  if (!desk) return null;
  const chair = frame.make("officeChair");
  for (const u of [0, 10, -10]) for (const gap of [6]) {
    frame.relative(chair, desk, u, desk.d / 2 + chair.d / 2 + gap, 180);
    if (chair.id == null && frame.tryPut(chair, { doorDepth: 80 }, { facesId: desk.id, functionalZone: zone })) break;
  }
  const f = frontVector(desk.rot), r = { x: f.z, z: -f.x }, on = (type, u, v, props) => {
    const it = frame.make(type);
    frame.put(Object.assign(it, { x: desk.x + r.x * u + f.x * v, z: desk.z + r.z * u + f.z * v, rot: desk.rot, hostId: desk.id, functionalZone: zone, ...props }));
  };
  on("laptop", 0, 4);
  on("tableLamp", -(desk.w / 2 - 18), -(desk.d / 2 - 18));
  frame.join(desk, chair.id != null && chair);
  return desk;
}

export function furnishBedroom(frame, take = 0) {
  const master = frame.type === "masterBedroom", short = Math.min(frame.w, frame.d);
  const widths = master ? [short >= 330 && frame.area > 13.5 ? 180 : 160, 160, 140] : frame.area > 8.6 ? [160, 140] : [140, 160];
  const poses = bedPoses(frame, "bed", [...new Set(widths)]);
  const bed = placeBedHere(frame, poses, take);
  if (!bed) {
    const single = placeBedHere(frame, bedPoses(frame, "bed", [90], { twin: true }), take);
    if (single) bedside(frame, single);
    wardrobe(frame, [150, 120, 100, 80], single);
    curtains(frame);
    return;
  }
  bedside(frame, bed);
  artOver(frame, bed);
  const closet = wardrobe(frame, frame.suiteCloset ? [120, 100] : master ? [240, 200, 180, 150, 120, 100] : [200, 180, 150, 120, 100], bed);
  // the wall at the foot of the bed, or whatever is left, takes one more piece
  const second = take % 2 && frame.area > 12 ? deskSet(frame, [120, 100]) : null;
  if (!second && frame.area > 9.5) {
    const dresser = frame.onWall("dresser", frame.area > 14 ? [{ w: 130 }, { w: 100 }, { w: 80 }] : [{ w: 100 }, { w: 80 }], {
      cost: (item, run, s) => (run.rot === turned(bed.rot, 180) ? Math.abs((run.axis === "x" ? bed.x : bed.z) - s) * 0.1 : 20) + (closet && closet.rot === run.rot ? 6 : 0),
      options: { avoidWindows: true, doorDepth: 70 }, props: { functionalZone: "storage" },
    });
    const run = dresser && frame.runBehind(dresser);
    if (run) frame.hang("wallMirror", { w: 60, h: 85 }, run, run.axis === "x" ? dresser.x : dresser.z, 105, { anchorId: dresser.id });
  }
  rugUnder(frame, bed);
  curtains(frame);
  if (frame.area > 14.5) {
    const seat = frame.make("armchair", { w: 80, d: 80 });
    let best = null;
    for (const o of frame.windows) if (o.run) for (const s of [o.lo - 30, o.hi + 30, o.run.lo + 46, o.run.hi - 46]) {
      frame.against(seat, o.run, s, 22);
      if (frame.fits(seat, { doorDepth: 80 }) && (!best || Math.abs(s - o.s) < best.off)) best = { off: Math.abs(s - o.s), x: seat.x, z: seat.z, rot: seat.rot };
    }
    if (best) frame.put(Object.assign(seat, { x: best.x, z: best.z, rot: best.rot }), { functionalZone: "reading" });
  }
  if (frame.area > 11) plantCorner(frame, "sleeping");
}

export function furnishKids(frame, take = 0) {
  const bunk = frame.area > 9 && (take % 3 === 2 || frame.name && /shared|kids/i.test(frame.name));
  const bed = placeBedHere(frame, bedPoses(frame, bunk ? "bunk" : "bed", bunk ? [100] : frame.area > 12.5 && take % 3 === 1 ? [120, 90] : [90, 100], { twin: true }), take);
  if (bed) { bedside(frame, bed); }
  wardrobe(frame, [180, 150, 120, 100, 80], bed);
  const desk = deskSet(frame, [120, 100, 90]);
  if (bed) { const run = frame.runBehind(bed); if (run && !bunk) artOver(frame, bed, run); }
  const shelf = frame.onWall("bookshelf", [{ w: 100 }, { w: 80 }, { w: 60 }], {
    cost: (item, run) => (desk ? Math.hypot(item.x - desk.x, item.z - desk.z) * 0.05 : 0) + frame.inView(item) * 10, options: { avoidWindows: true, doorDepth: 70 }, props: { functionalZone: "storage" },
  });
  if (frame.area > 9) {
    const rug = frame.make("rug", { w: 160, d: 110 }), spots = [];
    for (let x = frame.b.x0 + 90; x <= frame.b.x1 - 90; x += 20) for (let z = frame.b.z0 + 65; z <= frame.b.z1 - 65; z += 20) {
      Object.assign(rug, { x, z });
      if (!frame.items.some(it => !it.mounted && it.type !== "ceilingLight" && overlapBox(itemBox(rug), itemBox(it)))) spots.push({ x, z, off: Math.hypot(x - (frame.b.x0 + frame.b.x1) / 2, z - (frame.b.z0 + frame.b.z1) / 2) });
    }
    const spot = spots.sort((a, b) => a.off - b.off)[0];
    if (spot) frame.put(Object.assign(rug, { x: spot.x, z: spot.z }), { functionalZone: "play" });
  }
  curtains(frame);
  return shelf;
}
const overlapBox = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;

export function furnishOffice(frame, take = 0) {
  const desk = deskSet(frame, take % 2 ? [120, 100] : [160, 140, 120, 100]);
  const shelf = frame.onWall("bookshelf", [{ w: 160 }, { w: 120 }, { w: 80 }], { cost: (item, run) => (desk && run.rot === desk.rot ? 8 : 0) + frame.inView(item) * 10, options: { avoidWindows: true, doorDepth: 70 }, props: { functionalZone: "storage" } });
  let seat = null;
  if (frame.area > 7) {
    seat = frame.area > 11 && take % 2 === 0
      ? frame.onWall("sofa", [{ w: 180, d: 85 }, { w: 160, d: 85 }], { options: { doorDepth: 80 }, props: { functionalZone: "reading" } })
      : frame.onWall("armchair", [{ w: 80, d: 80 }], { cost: (item) => frame.distance(item, frame.windows) * 0.05, off: 8, options: { doorDepth: 80 }, props: { functionalZone: "reading" } });
  }
  if (seat) { const run = frame.runBehind(seat); if (run) artOver(frame, seat, run); }
  if (!frame.find("art")) artOnFreeWall(frame, "work");
  curtains(frame);
  plantCorner(frame, "work");
  return shelf;
}

/* ---- wet rooms --------------------------------------------------------------- */

const APPROACH = { shower: [60, 90], bathtub: [60, 100], toilet: [53, 76], vanity: [53, 76] };
function fixture(frame, type, size, run, s) {
  const item = frame.against(frame.make(type, size), run, s), [depth, width] = APPROACH[type];
  const useZone = frontZone(item, depth, Math.min(0, (width - item.w) / 2));
  if (type === "toilet" && (s - run.lo < 38 || run.hi - s < 38)) return null;
  if (!frame.fits(item, { avoidWindows: type === "shower", doorDepth: 48, useZone })) return null;
  item.useZone = useZone; item.functionalZone = "bathroom";
  return item;
}
/* The bath or shower fills a corner, the basin and the toilet line up on as
   few walls as possible, and the toilet is not the first thing the door shows. */
export function furnishBathroom(frame, take = 0) {
  const long = Math.max(frame.w, frame.d), roomy = frame.area > 5.4, tubs = [];
  const tub = long >= 172 && frame.area > 3.9 && (frame.type === "ensuite" && frame.homeHasShower ? take % 2 === 0 : roomy && take % 2 === 1);
  if (tub) tubs.push({ type: "bathtub", size: { w: 170, d: 75 } });
  const showers = [...(roomy ? [{ type: "shower", size: { w: 120, d: 90 } }] : []), { type: "shower", size: { w: 90, d: 90 } }, { type: "shower", size: { w: 80, d: 80 } }];
  const plans = [];
  const add = first => {
    const base = frame.put(first), wall = r => r.rot;
    const best = (type, sizes, cost) => {
      for (const size of sizes) {
        const list = [];
        for (const run of frame.runs) for (const s of frame.stations(run, size.w, { step: 20 })) {
          const extra = type === "toilet" ? [run.lo + 40, run.hi - 40] : [];
          for (const at of [s, ...extra]) { const it = fixture(frame, type, size, run, at); if (it) list.push({ it, price: cost(it, run) }); }
        }
        if (list.length) return list.sort((a, b) => a.price - b.price)[0];
      }
      return null;
    };
    const toilet = best("toilet", [{ w: 40, d: 65 }], it => (wall(it) === base.rot ? 0 : 6) + frame.inView(it) * 16 + Math.min(80, Math.hypot(it.x - base.x, it.z - base.z)) * 0 - Math.min(160, frame.distance(it, frame.doors)) * 0.04);
    if (toilet) frame.put(toilet.it);
    const vanity = best("vanity", roomy ? [{ w: 120, d: 48 }, { w: 90, d: 46 }, { w: 70, d: 45 }, { w: 60, d: 45 }, { w: 50, d: 38 }] : [{ w: 80, d: 45 }, { w: 60, d: 45 }, { w: 50, d: 38 }, { w: 45, d: 32 }],
      it => frame.slotCost(it, frame.runBehind(it) || frame.runs[0]) * 0.3 + (toilet && wall(it) === toilet.it.rot ? 0 : 5) - frame.inView(it) * 5 + frame.windows.some(w => w.run && w.run.rot === it.rot && Math.abs((w.run.axis === "x" ? it.x : it.z) - w.s) < 40) * 12);
    if (vanity) frame.put(vanity.it);
    const price = (toilet ? toilet.price : 400) + (vanity ? vanity.price - vanity.it.w * 0.05 : 150) + frame.inView(base) * 4 + (first.type === "bathtub" ? 0 : -first.w * 0.05);
    plans.push({ item: first, price, set: [first, toilet?.it, vanity?.it].filter(Boolean) });
    frame.drop([first, toilet?.it, vanity?.it].filter(Boolean));
  };
  for (const spec of [...tubs, ...showers]) {
    for (const run of frame.runs) for (const s of frame.stations(run, spec.size.w)) {
      if (Math.min(s - spec.size.w / 2 - run.lo, run.hi - s - spec.size.w / 2) > 1) continue; // corners only
      const it = fixture(frame, spec.type, spec.size, run, s);
      if (it) add(it);
    }
    if (plans.some(p => p.set.length === 3)) break;
  }
  const complete = plans.filter(p => p.set.some(i => i.type === "toilet")), choice = nth(distinct(complete.length ? complete : plans, 50), Math.floor(take / 2));
  if (!choice) return;
  for (const it of choice.set) { delete it.id; frame.put(it); }
  const vanity = choice.set.find(i => i.type === "vanity"), run = vanity && frame.runBehind(vanity);
  if (run) for (const w of [Math.min(90, vanity.w), 50, 40]) if (frame.hang("wallMirror", { w, h: 80 }, run, run.axis === "x" ? vanity.x : vanity.z, 118, { anchorId: vanity.id })) break;
  // a towel within reach of the shower
  let rail = null;
  for (const r of frame.runs) for (const s of frame.stations(r, 50)) {
    const near = r.axis === "x" ? Math.hypot(s - choice.item.x, r.at - choice.item.z) : Math.hypot(r.at - choice.item.x, s - choice.item.z);
    if (!rail || near < rail.near) {
      const it = Object.assign(frame.against(frame.make("towelRail", { w: 50 }), r, s), { mounted: true, elev: 0, h: 151 });
      if (frame.fits(it)) rail = { near, it };
    }
  }
  if (rail) { rail.it.h = FURN.towelRail.h; delete rail.it.elev; frame.put(rail.it, { functionalZone: "bathroom" }); }
  if (roomy) frame.onWall("laundryBasket", [{}], { cost: it => -frame.distance(it, frame.doors) * 0.02, options: { doorDepth: 60 }, props: { functionalZone: "bathroom" } });
}
export function furnishWc(frame, take = 0) {
  let best = null;
  for (const run of frame.runs) for (const s of [(run.lo + run.hi) / 2, run.lo + 40, run.hi - 40]) {
    const toilet = fixture(frame, "toilet", { w: 38, d: run.length < 110 ? 58 : 62 }, run, s);
    if (!toilet) continue;
    frame.put(toilet);
    for (const size of [{ w: 50, d: 35 }, { w: 40, d: 28 }, { w: 36, d: 25 }]) {
      let basin = null;
      for (const r of frame.runs) for (const q of frame.stations(r, size.w, { step: 15 })) {
        const it = frame.against(frame.make("vanity", size), r, q), useZone = frontZone(it, 45);
        const price = -frame.distance(it, [toilet]) * 0.02 - size.w * 0.3 + frame.inView(toilet) * 5 + frame.slotCost(it, r) * 0.1 + (take % 2 && r.rot === toilet.rot ? 12 : 0);
        if ((!best || price < best.price) && (!basin || price < basin.price) && frame.fits(it, { doorDepth: 48, useZone })) basin = { it: Object.assign(it, { functionalZone: "bathroom" }), price };
      }
      if (basin) { best = { ...basin, toilet }; break; }
    }
    if (!best) best = { toilet, price: 50 };
    frame.drop(toilet);
  }
  if (!best) return;
  delete best.toilet.id;
  frame.put(best.toilet);
  if (!best.it) return;
  frame.put(best.it);
  const run = frame.runBehind(best.it);
  if (run) frame.hang("wallMirror", { w: Math.min(50, best.it.w), h: 70 }, run, run.axis === "x" ? best.it.x : best.it.z, 125, { anchorId: best.it.id });
}

/* ---- halls, stores, laundry, outdoors ------------------------------------------ */

export function furnishEntry(frame, take = 0) {
  const front = frame.doors.find(d => d.op.type === "door" && frame.frontDoorId === d.op.id) || frame.doors[0];
  const near = item => (front ? Math.hypot(item.x - front.x, item.z - front.z) * 0.05 : 0);
  const deep = d => Math.min(frame.w, frame.d) - d >= 78, pieces = [];
  const main = [["shoeCab", 90, 32], ["bench", 100, 38], ["console", 100, 32]];
  for (const [type, w, d] of [...main.slice(take % 3), ...main.slice(0, take % 3)]) {
    if (!deep(d - 4)) continue;
    const it = frame.onWall(type, [{ w, d }, { w: 70, d: d - 4 }, { w: 60, d: d - 6 }], { cost: near, options: { doorDepth: 45, avoidWindows: true }, props: { functionalZone: "entry" } });
    if (it) { pieces.push(it); break; }
  }
  const main0 = pieces[0], run = main0 && frame.runBehind(main0);
  if (run) frame.hang("wallMirror", { w: 60, h: 85 }, run, run.axis === "x" ? main0.x : main0.z, Math.max(108, itemVSpan(main0).hi + 10), { anchorId: main0.id });
  if (deep(45)) {
    const rack = frame.onWall("coatRack", [{ w: 45, d: 45 }], { cost: it => near(it) + (main0 ? Math.hypot(it.x - main0.x, it.z - main0.z) * 0.05 : 0), options: { doorDepth: 45, avoidWindows: true }, props: { functionalZone: "entry" } });
    if (rack) pieces.push(rack);
  }
  if (!main0) artOnFreeWall(frame, "entry");
  frame.join(pieces);
}
export function furnishCorridor(frame) {
  if (frame.isEntrance) furnishEntry(frame);
  if (!frame.find("art") && frame.area > 3) artOnFreeWall(frame, "hall");
}
export function furnishLaundry(frame) {
  const washer = frame.onWall("washer", [{}], { cost: it => frame.inView(it) * -2, options: { doorDepth: 60, avoidWindows: false }, props: { functionalZone: "laundry" } });
  if (washer) {
    const run = frame.runBehind(washer), dryer = frame.make("dryer");
    for (const dir of [1, -1]) if (run && dryer.id == null) {
      const s = (run.axis === "x" ? washer.x : washer.z) + dir * 62;
      if (s - 30 >= run.lo - 0.5 && s + 30 <= run.hi + 0.5) frame.tryPut(frame.against(dryer, run, s), { doorDepth: 60 }, { functionalZone: "laundry" });
    }
    frame.join(washer, dryer.id != null && dryer);
    if (run) frame.hang("wallShelf", { w: dryer.id != null ? 120 : 60 }, run, dryer.id != null ? ((run.axis === "x" ? washer.x + dryer.x : washer.z + dryer.z) / 2) : (run.axis === "x" ? washer.x : washer.z), 150, { functionalZone: "laundry" });
  }
  frame.onWall("laundryBasket", [{}], { options: { doorDepth: 60 }, props: { functionalZone: "laundry" } });
}
export function furnishStorage(frame) {
  const wide = Math.min(frame.w, frame.d) >= 130;
  for (const [n, type] of ["bookshelf", wide ? "pantry" : "bookshelf"].entries()) frame.onWall(type, [160, 120, 100, 80, 60].map(w => ({ w, d: type === "pantry" ? 45 : 32 })), { cost: it => frame.inView(it) * (n ? 0 : 3), options: { doorDepth: 60, avoidWindows: true }, props: { functionalZone: "storage" } });
}
export function furnishCloset(frame) {
  const deep = Math.min(frame.w, frame.d) >= 205 ? 2 : 1;
  for (let n = 0; n < deep; n++) frame.onWall("wardrobe", [300, 260, 240, 200, 180, 150, 120, 100, 80].map(w => ({ w, d: 58 })), { cost: it => frame.inView(it) * 4, options: { doorDepth: 60, avoidWindows: true }, props: { functionalZone: "storage" } });
  for (const run of frame.runs) if (run.length > 60 && !frame.find("wallMirror")) for (const s of frame.stations(run, 50)) if (!frame.find("wallMirror")) frame.hang("wallMirror", { w: 50, h: 120 }, run, s, 70);
}
export function furnishOutdoor(frame) {
  // a small table between two chairs, seen from the door but out of its way
  const door = frame.doors[0], table = frame.make("roundTable", { w: 60, d: 60 }), alongX = frame.w >= frame.d, spots = [];
  const length = alongX ? frame.w : frame.d, mid = alongX ? (frame.b.z0 + frame.b.z1) / 2 : (frame.b.x0 + frame.b.x1) / 2;
  for (let u = 90; u <= length - 90; u += 15) {
    const x = alongX ? frame.b.x0 + u : mid, z = alongX ? mid : frame.b.z0 + u;
    spots.push({ x, z, off: door ? -Math.hypot(x - door.x, z - door.z) : 0 });
  }
  // the row stands along the railing, clear of the way through the door
  const half = (alongX ? frame.d : frame.w) / 2 - 32, row = spots.flatMap(s => [half, -half, 0].map(o => alongX ? { ...s, z: s.z + o } : { ...s, x: s.x + o }));
  for (const spot of row.map(s => ({ ...s, off: door ? -Math.hypot(s.x - door.x, s.z - door.z) : 0 })).sort((a, b) => a.off - b.off)) {
    Object.assign(table, { x: spot.x, z: spot.z, rot: 0 });
    if (!frame.fits(table, { doorDepth: 60 })) continue;
    const chairs = [1, -1].map(dir => {
      const c = frame.make("chair");
      Object.assign(c, alongX ? { x: spot.x + dir * 58, z: spot.z, rot: dir > 0 ? 90 : 270 } : { x: spot.x, z: spot.z + dir * 58, rot: dir > 0 ? 180 : 0 });
      return c;
    });
    if (!chairs.every(c => frame.fits(c, { doorDepth: 60 }))) continue;
    frame.put(table, { functionalZone: "outdoor" });
    chairs.forEach(c => frame.put(c, { facesId: table.id, functionalZone: "outdoor" }));
    frame.join(table, chairs);
    break;
  }
  plantCorner(frame, "outdoor"); plantCorner(frame, "outdoor");
}
