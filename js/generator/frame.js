import { inRoom } from "../geometry/room_boundary.js";
/* The room as furniture sees it: finished wall runs with their doors and
   windows, a place to try pieces without committing them, and the finish
   style they are chosen in. Used by js/generator/furnish*.js. */
import { S, WALL_T, uid } from "../state.js";
import { FURN } from "../furniture.js";
import { wallGeom, pointInPoly } from "../geometry.js";
import { itemBox, frontZone, frontVector, boxesOverlap } from "../apartment_rules.js";
import { itemVSpan } from "../furniture_api.js";
import { layoutSetId, setLayoutSetId } from "../group_frame.js";
import { CEILING_DROPS, canPlace, finishedBounds, floorZoneFree, roomRouteFits } from "./place.js";

const T = WALL_T / 2;
export const SIDES = ["north", "east", "south", "west"];
const ROT = { north: 0, east: 90, south: 180, west: 270 };
export const turned = (rot, by) => (((rot || 0) + by) % 360 + 360) % 360;

/* Finish families: one wood, one metal, one textile mood through the home. */
export const FINISH_STYLES = Object.freeze({
  scandi: { sofa: "scandi", armchair: "scandi", bed: "scandi", table: "wood", chair: "scandi", rug: "stripes", bigRug: "shag", desk: "oak", nightstand: "oak", dresser: "oak", coffee: "wood", sideTable: "birch",
    tvunit: "wood", sideboard: "oak", wardrobe: "white", base: "white", island: "oak", cooktop: "white", sink: "single", upper: "white", tall: "white", pantry: "white", fridge: "white", oven: "white", dishwasher: "white", hood: "white", vanity: "oak", shoeCab: "oak", coatRack: "wood",
    mirror: "wood", floorMirror: "wood", console: "oak", bench: "oak", barstool: "wood", pendant: "dome", floorLamp: "tripod", tableLamp: "white", trackLight: "white", ceilingLight: "white", curtain: "linen", art: "abstract", shower: "square", toilet: "floor", towelRail: "chrome", officeChair: "grey", pouf: "grey", roundTable: "birch", plant: "whitePot", bookshelf: "wood", laptop: "silver", bunk: "birch", crib: "natural", laundryBasket: "wicker", stool: "oak", washer: "white", dryer: "white" },
  modern: { sofa: "modern", armchair: "tub", bed: "platform", table: "marble", chair: "metal", rug: "grey", bigRug: "grey", desk: "graphite", nightstand: "graphite", dresser: "graphite", coffee: "marble", sideTable: "black",
    tvunit: "black", sideboard: "graphite", wardrobe: "sliding", base: "graphite", island: "graniteTop", cooktop: "graphite", sink: "granite", upper: "white", tall: "graphite", pantry: "graphite", fridge: "black", oven: "black", dishwasher: "black", hood: "black", vanity: "graphite", shoeCab: "white", coatRack: "black",
    mirror: "black", floorMirror: "black", console: "black", bench: "black", barstool: "black", pendant: "cage", floorLamp: "arc", tableLamp: "dark", trackLight: "dark", ceilingLight: "blackTrim", curtain: "grey", art: "mono", shower: "walkIn", toilet: "wallHung", towelRail: "black", officeChair: "black", pouf: "grey", roundTable: "black", plant: "dark", bookshelf: "cube", laptop: "space", bunk: "black", crib: "grey", laundryBasket: "grey", stool: "black", washer: "graphite", dryer: "graphite" },
  warm: { sofa: "classic", armchair: "lounge", bed: "upholstered", table: "trestle", chair: "padded", rug: "medallion", bigRug: "medallion", desk: "walnut", nightstand: "walnut", dresser: "walnut", coffee: "walnut", sideTable: "walnut",
    tvunit: "walnut", sideboard: "walnut", wardrobe: "walnut", base: "walnut", island: "walnut", cooktop: "walnut", sink: "vessel", upper: "walnut", tall: "walnut", pantry: "walnut", fridge: "steel", oven: "steel", dishwasher: "steel", hood: "copper", vanity: "walnut", shoeCab: "walnut", coatRack: "brass",
    mirror: "brass", floorMirror: "brass", console: "walnut", bench: "walnut", barstool: "brass", pendant: "brass", floorLamp: "brass", tableLamp: "brass", trackLight: "brass", ceilingLight: "warm", curtain: "linen", art: "warm", shower: "square", toilet: "floor", towelRail: "brass", officeChair: "mesh", pouf: "mustard", roundTable: "walnut", plant: "green", bookshelf: "wood", laptop: "silver", bunk: "walnut", crib: "natural", laundryBasket: "wicker", stool: "walnut", washer: "white", dryer: "white" },
  classic: { sofa: "chesterfield", armchair: "wing", bed: "classic", table: "pedestal", chair: "slat", rug: "blue", bigRug: "blue", desk: "navy", nightstand: "navy", dresser: "navy", coffee: "wood", sideTable: "oak",
    tvunit: "wood", sideboard: "navy", wardrobe: "hinged", base: "oak", island: "butcher", cooktop: "oak", sink: "farmhouse", upper: "oak", tall: "oak", pantry: "oak", fridge: "steel", oven: "steel", dishwasher: "steel", hood: "steel", vanity: "white", shoeCab: "navy", coatRack: "wood",
    mirror: "wood", floorMirror: "wood", console: "oak", bench: "oak", barstool: "wood", pendant: "cone", floorLamp: "column", tableLamp: "chrome", trackLight: "chrome", ceilingLight: "warm", curtain: "navy", art: "abstract", shower: "quadrant", toilet: "floor", towelRail: "chrome", officeChair: "mesh", pouf: "navy", roundTable: "oak", plant: "green", bookshelf: "tall", laptop: "silver", bunk: "oak", crib: "white", laundryBasket: "white", stool: "oak", washer: "white", dryer: "white" },
});
const FLOORING = {
  scandi: { living: "laminate", night: "laminate", wet: "hexTile", kitchen: "tiles" }, modern: { living: "wood", night: "wood", wet: "porcelain", kitchen: "porcelain" },
  warm: { living: "parquet", night: "wood", wet: "tiles", kitchen: "terrazzo" }, classic: { living: "parquet", night: "carpet", wet: "mosaic", kitchen: "checker" },
};
/* One floor through the day rooms and halls; wet rooms in tile. */
export function floorFor(style, type, fallback) {
  const set = FLOORING[style];
  if (!set) return fallback;
  if (["bathroom", "ensuite", "wc", "laundry"].includes(type)) return set.wet;
  if (type === "kitchen") return set.kitchen;
  if (["masterBedroom", "bedroom", "kidsRoom", "closet"].includes(type)) return set.night;
  return ["living", "livingKitchen", "dining", "corridor", "entry", "office"].includes(type) ? set.living : fallback;
}
export function applyFinish(item, style) {
  const id = FINISH_STYLES[style]?.[item.type === "rug" && item.w >= 230 ? "bigRug" : item.type];
  if (id && FURN[item.type]?.variants?.some(v => v.id === id)) item.variant = id;
  return item;
}

/* Finished wall faces of an orthogonal room, clockwise names by where the wall
   stands. T-junctions from neighbouring rooms are merged into one run. */
export function wallRuns(room) {
  const pts = room.pts, runs = [];
  let area = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; area += p.x * q.z - q.x * p.z; }
  const turn = area > 0 ? 1 : -1;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length], dx = q.x - p.x, dz = q.z - p.z, len = Math.hypot(dx, dz);
    if (len < 1) continue;
    const ux = dx / len, uz = dz / len;
    if (Math.abs(ux) > 0.01 && Math.abs(uz) > 0.01) return null; // not a square-cornered room
    const nx = -uz * turn, nz = ux * turn; // into the room
    const side = nz > 0.5 ? "north" : nz < -0.5 ? "south" : nx > 0.5 ? "west" : "east", axis = Math.abs(ux) > 0.5 ? "x" : "z";
    const at = axis === "x" ? p.z + nz * T : p.x + nx * T, a = axis === "x" ? p.x : p.z, b = axis === "x" ? q.x : q.z;
    const last = runs[runs.length - 1];
    if (last && last.side === side && Math.abs(last.at - at) < 1) { last.lo = Math.min(last.lo, a, b); last.hi = Math.max(last.hi, a, b); }
    else runs.push({ side, axis, at, lo: Math.min(a, b), hi: Math.max(a, b), rot: ROT[side], inward: axis === "x" ? Math.sign(nz) : Math.sign(nx) });
  }
  if (runs.length > 1 && runs[0].side === runs.at(-1).side && Math.abs(runs[0].at - runs.at(-1).at) < 1) {
    const tail = runs.pop(); runs[0].lo = Math.min(runs[0].lo, tail.lo); runs[0].hi = Math.max(runs[0].hi, tail.hi);
  }
  for (const run of runs) { // the faces of the walls at both ends
    const probe = end => { const s = end < 0 ? run.lo - 3 : run.hi + 3, o = run.at + run.inward * 12; return pointInPoly(run.axis === "x" ? s : o, run.axis === "x" ? o : s, pts); };
    run.lo += probe(-1) ? -T : T; run.hi -= probe(1) ? -T : T;
    run.length = run.hi - run.lo;
  }
  return runs;
}

export class Frame {
  constructor(room, type, { random, style, name } = {}) {
    Object.assign(this, { room, type, random, style, name, pts: room.pts });
    this.runs = wallRuns(room);
    this.b = finishedBounds(room.pts);
    this.w = this.b.x1 - this.b.x0; this.d = this.b.z1 - this.b.z0;
    this.area = this.w * this.d / 10000;
    this.doors = []; this.windows = [];
    const ids = new Set(room.key.split(","));
    for (const op of S.openings) {
      if (!ids.has(String(op.wall))) continue;
      const g = wallGeom(S.walls.find(w => w.id === op.wall)), x = g.a.x + g.ux * op.s, z = g.a.z + g.uz * op.s;
      const run = this.runs && this.runs.find(r => (r.axis === "x") === Math.abs(g.ux) > 0.5 && Math.abs((r.axis === "x" ? z : x) - r.at) < WALL_T + 1);
      const s = run ? (run.axis === "x" ? x : z) : 0;
      const entry = { op, x, z, run, lo: s - op.width / 2, hi: s + op.width / 2, s, sill: op.sill || 0, head: (op.sill || 0) + op.height };
      (op.type === "window" ? this.windows : this.doors).push(entry);
    }
    this.base = S.items.length;
    this.present = S.items.filter(it => inRoom(room, it.x, it.z)); // kept pieces of a furnished room
  }
  get items() { return S.items.slice(this.base); }
  find(type) { return this.items.find(it => it.type === type); }
  runOf(side) { return this.runs.filter(r => r.side === side); }

  make(type, size = {}) {
    const f = FURN[type];
    if (!f) return null;
    return applyFinish({ type, x: 0, z: 0, w: size.w || f.w || 50, d: size.d || f.d || 50, h: size.h || f.h || 50, rot: 0 }, this.style);
  }
  /* Back on the run's face, centred at station `s`, `off` cm out from it. */
  against(item, run, s, off = 0) {
    const o = run.at + run.inward * (off + item.d / 2);
    item.rot = run.rot;
    if (run.axis === "x") { item.x = s; item.z = o; } else { item.x = o; item.z = s; }
    return item;
  }
  /* Beside another piece, in its own frame: `u` along its width, `v` forward. */
  relative(item, host, u, v, turn = 0) {
    const f = frontVector(host.rot), r = { x: f.z, z: -f.x };
    item.x = host.x + r.x * u + f.x * v; item.z = host.z + r.z * u + f.z * v;
    item.rot = turned(host.rot, turn);
    return item;
  }
  fits(item, options = {}) {
    if (item.mounted) return this.hangs(item);
    return canPlace(item, this.pts, 0, { itemGap: -0.4, ...options });
  }
  free(zone, options) { return floorZoneFree(zone, this.pts, { itemGap: -0.4, ...options }); }
  /* `gap` cm of floor on every side of a free-standing piece. The use zone in
     front of a kitchen row counts as floor here: the cook stands in the aisle. */
  walkAround(item, gap) {
    const ring = itemBox(item, gap), b = this.b;
    if (ring.x0 < b.x0 - 0.5 || ring.x1 > b.x1 + 0.5 || ring.z0 < b.z0 - 0.5 || ring.z1 > b.z1 + 0.5) return false;
    if ([[ring.x0, ring.z0], [ring.x1, ring.z0], [ring.x1, ring.z1], [ring.x0, ring.z1]].some(([x, z]) => !pointInPoly(x + Math.sign(item.x - x) * 0.5, z + Math.sign(item.z - z) * 0.5, this.pts))) return false;
    return !this.present.concat(this.items).some(it => !it.mounted && it.on == null && it.hostId == null && it.type !== "rug" && !CEILING_DROPS[it.type] && boxesOverlap(ring, itemBox(it)));
  }
  put(item, props) {
    if (!item) return null;
    if (props) Object.assign(item, props);
    if (item.id == null) item.id = uid();
    S.items.push(item);
    return item;
  }
  tryPut(item, options, props) { return item && this.fits(item, options) ? this.put(item, props) : null; }
  drop(items) { for (const it of [].concat(items)) { const i = S.items.indexOf(it); if (i >= this.base) S.items.splice(i, 1); } }
  join(...items) {
    const list = items.flat().filter(Boolean);
    if (list.length < 2) return;
    const id = list.map(layoutSetId).find(v => v != null) ?? uid();
    list.forEach(it => setLayoutSetId(it, id));
  }
  /* A piece on the wall: clear of openings, of what stands or hangs there. */
  hangs(item) {
    const box = itemBox(item), lo = item.elev, hi = item.elev + item.h;
    if (box.x0 < this.b.x0 - 0.5 || box.x1 > this.b.x1 + 0.5 || box.z0 < this.b.z0 - 0.5 || box.z1 > this.b.z1 + 0.5 || hi > 265) return false;
    for (const o of [...this.windows, ...this.doors]) {
      if (!o.run || o.head <= lo || o.sill >= hi) continue;
      const alongX = o.run.axis === "x", near = alongX ? Math.abs(item.z - o.run.at) : Math.abs(item.x - o.run.at);
      if (near > 45) continue;
      const a = alongX ? box.x0 : box.z0, c = alongX ? box.x1 : box.z1;
      if (a < o.hi + 8 && c > o.lo - 8 && item.type !== "curtain") return false;
    }
    return !this.present.concat(this.items).some(it => {
      if (it.type === "rug" || !boxesOverlap(box, itemBox(it))) return false;
      const span = it.type === "tv" ? { lo: 40, hi: 146 } : it.elev != null ? { lo: it.elev, hi: it.elev + it.h } : itemVSpan(it);
      return span.lo < hi - 0.5 && span.hi > lo + 0.5;
    });
  }
  hang(type, size, run, s, elev, props) {
    const item = this.make(type, size);
    if (!item) return null;
    this.against(item, run, s);
    item.mounted = true; item.elev = elev;
    return this.tryPut(item, {}, props);
  }
  runBehind(item) {
    const f = frontVector(item.rot);
    return this.runs.find(r => r.rot === turned(item.rot, 0) && (r.axis === "x" ? item.x : item.z) > r.lo && (r.axis === "x" ? item.x : item.z) < r.hi &&
      Math.abs((r.axis === "x" ? item.z - f.z * item.d / 2 : item.x - f.x * item.d / 2) - r.at) < 8) || null;
  }
  /* Sensible stations for something `w` wide on a run: flush in either corner,
     centred on the run and on each clear stretch, and beside what stands there. */
  stations(run, w, { corners = true, step = 0, windows = false } = {}) {
    const lo = run.lo + w / 2, hi = run.hi - w / 2, list = [];
    if (hi < lo - 0.01) return list;
    const add = s => { const v = Math.max(lo, Math.min(hi, s)); if (!list.some(q => Math.abs(q - v) < 1)) list.push(v); };
    if (corners) { add(lo); add(hi); }
    add((lo + hi) / 2);
    const cuts = [run.lo];
    for (const o of [...this.doors, ...this.windows].filter(o => o.run === run).sort((a, b) => a.lo - b.lo)) {
      cuts.push(o.lo - 6, o.hi + 6);
      if (windows && o.op.type === "window") add(o.s);
    }
    cuts.push(run.hi);
    for (let i = 0; i < cuts.length; i += 2) if (cuts[i + 1] - cuts[i] >= w) { add((cuts[i] + cuts[i + 1]) / 2); add(cuts[i] + w / 2); add(cuts[i + 1] - w / 2); }
    for (const it of this.items) {
      if (it.mounted || it.type === "rug" || it.on != null) continue;
      const b = itemBox(it), near = run.axis === "x" ? (run.inward > 0 ? b.z0 - run.at : run.at - b.z1) : (run.inward > 0 ? b.x0 - run.at : run.at - b.x1);
      if (near > 60) continue;
      const a = run.axis === "x" ? b.x0 : b.z0, c = run.axis === "x" ? b.x1 : b.z1;
      add(a - w / 2 - 3); add(c + w / 2 + 3);
    }
    if (step) for (let s = lo; s <= hi; s += step) add(s);
    return list;
  }
  /* The best spot for a piece against a wall, by the caller's `cost`. */
  onWall(type, sizes, { cost = () => 0, runs = this.runs, options = { avoidWindows: true }, stations, props, off = 0 } = {}) {
    let best = null;
    for (const size of [].concat(sizes)) {
      for (const run of runs) for (const s of this.stations(run, size.w || FURN[type].w, stations)) {
        const item = this.against(this.make(type, size), run, s, off), price = cost(item, run, s) + this.slotCost(item, run);
        if (best && price >= best.price) continue;
        if (this.fits(item, options)) best = { item, price };
      }
      if (best) break; // sizes come largest first
    }
    return best ? this.put(best.item, props) : null;
  }
  /* A 4-45 cm slot beside a wall or a tall piece is dust, not floor. */
  slotCost(item, run) {
    const s = run.axis === "x" ? item.x : item.z, a = s - item.w / 2 - run.lo, b = run.hi - s - item.w / 2;
    return [a, b].reduce((n, gap) => n + (gap > 4 && gap < 45 ? 25 : 0), 0);
  }
  distance(item, points) { return Math.min(999, ...points.map(p => Math.hypot(p.x - item.x, p.z - item.z))); }
  /* Is `item` straight ahead of someone walking in? 0..1 per door. */
  inView(item) {
    return this.doors.reduce((n, d) => {
      if (!d.run) return n;
      const ahead = d.run.axis === "x" ? (item.z - d.z) * d.run.inward : (item.x - d.x) * d.run.inward, off = d.run.axis === "x" ? Math.abs(item.x - d.x) : Math.abs(item.z - d.z);
      return n + (ahead > 0 && off < 60 ? 1 - off / 60 : 0);
    }, 0);
  }
  ends(item) { return [frontZone(item, 60)]; }
}
export const DECOR = new Set(["art", "clock", "wallMirror", "curtain", "wallShelf"]);

/* ---- shared dressing: what any finished room gets --------------------------- */

/* Art centred over the piece below it, its middle near eye height. */
export function artOver(frame, item, run = frame.runBehind(item)) {
  if (!run) return null;
  const top = item.type === "tv" || item.type === "bed" || item.type === "bunk" ? 100 : itemVSpan(item).hi;
  const s = run.axis === "x" ? item.x : item.z;
  for (const w of [Math.min(120, item.w * 0.6), 80, 60]) {
    const h = Math.round(w * 0.7), elev = Math.max(top + 14, 158 - h / 2), art = elev + h < 225 && frame.hang("art", { w: Math.round(w), h }, run, s, elev, { anchorId: item.id, functionalZone: item.functionalZone });
    if (art) return art;
  }
  return null;
}
/* Art on the emptiest free stretch of wall, facing the room. */
export function artOnFreeWall(frame, zone) {
  let best = null;
  for (const run of frame.runs) {
    const edges = [run.lo, run.hi];
    for (const o of [...frame.doors, ...frame.windows]) if (o.run === run) edges.push(o.lo, o.hi);
    for (const it of frame.items) if (it.type !== "rug" && frame.runBehind(it) === run && (it.mounted || (it.h || 0) > 115)) { const b = itemBox(it); edges.push(run.axis === "x" ? b.x0 : b.z0, run.axis === "x" ? b.x1 : b.z1); }
    edges.sort((a, b) => a - b);
    for (let i = 0; i + 1 < edges.length; i++) { const gap = edges[i + 1] - edges[i]; if (gap > 130 && (!best || gap > best.gap)) best = { run, gap, s: (edges[i] + edges[i + 1]) / 2 }; }
  }
  if (!best) return null;
  const w = Math.min(110, Math.round(best.gap * 0.45)), h = Math.round(w * 0.7);
  return frame.hang("art", { w, h }, best.run, best.s, Math.max(110, 158 - h / 2), { functionalZone: zone });
}
/* A curtain hangs where nothing taller than the sill stands below it. */
export function curtains(frame) {
  for (const o of frame.windows) if (o.run) {
    const width = Math.min(o.op.width + 50, 2 * (o.s - o.run.lo) - 14, 2 * (o.run.hi - o.s) - 14);
    if (width < o.op.width + 10) continue;
    // the pole reaches 8 cm past the cloth at both ends
    const pole = Object.assign(frame.against(frame.make("curtain", { w: width + 20, d: 20, h: 245 }), o.run, o.s), { mounted: true, elev: 0 });
    if (frame.items.concat(frame.present).some(it => !it.mounted && it.type !== "rug" && boxesOverlap(itemBox(pole), itemBox(it)))) continue;
    const curtain = frame.hang("curtain", { w: Math.round(width), h: 245 }, o.run, o.s, 0, { windowId: o.op.id });
    if (curtain && !roomRouteFits(frame.pts, [])) frame.drop(curtain); // its folds take 14 cm of the way past
  }
}
/* A plant takes a free corner, by the window when there is one. */
export function plantCorner(frame, zone, options = {}) {
  let best = null;
  for (const run of frame.runs) for (const s of [run.lo + 24, run.hi - 24]) {
    const item = frame.against(frame.make("plant"), run, s, 4), price = frame.distance(item, frame.windows) - 0.4 * Math.min(200, frame.distance(item, frame.doors));
    if ((!best || price < best.price) && frame.fits(item, options)) best = { item, price };
  }
  return best && frame.put(best.item, { functionalZone: zone });
}
