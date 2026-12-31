// From the in-browser model's choices ("place", "sofa", "left wall") to the
// app's own preview tools. The model never gives a position: distances come from
// request_numbers.js and places from the placement solver. Pure: the caller
// passes the placement scene, the catalogue sizes and the names.
import { resolvePlacementIntent, placementBatchFitsScene } from "../placement_resolver.js";

/* The model's furniture words → catalogue pieces. */
export const DECISION_TYPES = Object.freeze({
  sofa: "sofa", armchair: "armchair", chair: "chair", dining_table: "table", coffee_table: "coffee", desk: "desk", double_bed: "bed", single_bed: "bed",
  wardrobe: "wardrobe", nightstand: "nightstand", bookshelf: "bookshelf", tv_stand: "tvunit", rug: "rug", floor_lamp: "floorLamp", plant: "plant", fridge: "fridge",
  crib: "crib", mirror: "mirror", bar_stool: "barstool", dresser: "dresser", office_chair: "officeChair", cabinet: "sideboard", oven: "oven", bathtub: "bathtub",
  toilet: "toilet", sink: "sink", bench: "bench", shoe_rack: "shoeCab",
});
const SINGLE_BED = Object.freeze({ w: 90, d: 200 });
const NAMES = {
  sofa: "Sofa / ספה", armchair: "Armchair / כורסה", chair: "Chair / כיסא", table: "Dining table / שולחן אוכל", coffee: "Coffee table / שולחן סלון", desk: "Desk / שולחן כתיבה",
  bed: "Double bed / מיטה זוגית", wardrobe: "Wardrobe / ארון בגדים", nightstand: "Nightstand / שידת לילה", bookshelf: "Bookshelf / כוננית ספרים", tvunit: "TV stand / מזנון טלוויזיה",
  rug: "Rug / שטיח", floorLamp: "Floor lamp / מנורת עמידה", plant: "Plant / עציץ", fridge: "Fridge / מקרר", crib: "Crib / מיטת תינוק", mirror: "Mirror / מראה", barstool: "Bar stool / כיסא בר",
  dresser: "Dresser / קומודה", officeChair: "Office chair / כיסא משרדי", sideboard: "Cabinet / ארונית", oven: "Oven / תנור", bathtub: "Bathtub / אמבטיה", toilet: "Toilet / אסלה",
  sink: "Sink / כיור", bench: "Bench / ספסל", shoeCab: "Shoe rack / ארון נעליים",
};
/** The name a piece carries in the model's prompt: the wording it was trained on. */
export function decisionName(item, label) {
  if (item.type === "bed" && item.w < 125) return "Single bed / מיטת יחיד";
  return NAMES[item.type] || label || item.type;
}

/** The request as the model reads it, and the end mark of every choice in it.
 *  The last two choices are "the selected piece" and "no piece". */
export function decisionPrompt(text, names, selected = -1) {
  let prompt = "Request: " + String(text).replace(/\s+/g, " ").trim() + "\nSelected: " + (names[selected] || "nothing") + "\nPieces:";
  const marks = [];
  for (const name of [...names, "this / the selected piece", "no piece"]) { prompt += "\n- " + name; marks.push(prompt.length); }
  return { prompt: prompt + "\nCommand:", marks };
}

const DIRECTION = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
const call = (name, args) => ({ name, args });
const command = (commandId, params) => call("preview_model_command", { commandId, params });
const say = (key, values) => ({ say: key, ...(values && { values }) });
/* The room a new piece belongs in when the request names none. */
const BELONGS = { bed: "bed", nightstand: "bed", wardrobe: "bed", dresser: "bed", crib: "bed", fridge: "kitchen", oven: "kitchen", sink: "kitchen", toilet: "bath", bathtub: "bath", sofa: "living", armchair: "living", coffee: "living", tvunit: "living" };
const inside = (x, z, pts) => pts.reduce((hit, a, i) => {
  const b = pts[(i + pts.length - 1) % pts.length];
  return (a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x ? !hit : hit;
}, false);

function homeRoom(scene, at, o = {}, type) {
  const rooms = [...(scene.rooms || [])].sort((a, b) => b.area - a.area);
  if (o.room) return rooms.find(r => r.key === o.room) || null;
  const kind = BELONGS[type], typed = kind && rooms.find(r => String(o.roomTypes?.[r.key] || "").toLowerCase().includes(kind));
  return (at && rooms.filter(r => inside(at.x, at.z, r.pts)).at(-1)) || typed || rooms[0] || null;
}
/** Where a new piece can stand: against the asked wall, beside the asked piece, or the free spot nearest the room's middle. */
function newPiecePoses(scene, room, piece, d) {
  const ghost = { id: "new", rot: 0, elev: 0, h: 80, blocksPlacement: piece.type !== "rug", ...piece, x: room.cx, z: room.cz };
  const withGhost = { ...scene, items: [...scene.items, ghost] };
  const intent = d.wall ? { wall: d.wall, face: "into-room" } : d.side && d.ref != null ? { beside: { itemId: d.ref, side: d.side } } : null;
  if (intent) {
    const found = resolvePlacementIntent({ itemId: "new", ...intent }, withGhost);
    if (found.ok) return found.moves;
    if (!d.wall) return [];
  }
  const xs = room.pts.map(p => p.x), zs = room.pts.map(p => p.z), spots = [];
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)], step = Math.max(20, Math.max(x1 - x0, z1 - z0) / 24);
  const reach = d.wall && { left: p => p.x - x0, right: p => x1 - p.x, top: p => p.z - z0, bottom: p => z1 - p.z }[d.wall];
  for (let x = x0 + step / 2; x < x1; x += step) for (let z = z0 + step / 2; z < z1; z += step) if (inside(x, z, room.pts)) spots.push({ x, z });
  if (d.wall) { // the wall's middle is taken: try along it
    for (const s of spots.filter(p => reach(p) < step * 1.5).sort((a, b) => Math.hypot(a.x - room.cx, a.z - room.cz) - Math.hypot(b.x - room.cx, b.z - room.cz))) {
      const at = { ...ghost, x: s.x, z: s.z }, found = resolvePlacementIntent({ itemId: "new", ...intent }, { ...scene, items: [...scene.items, at] });
      if (found.ok) return found.moves;
    }
    return [];
  }
  const far = p => Math.hypot(p.x - room.cx, p.z - room.cz);
  for (const s of spots.sort((a, b) => far(a) - far(b))) for (const rot of [0, 90]) {
    if (placementBatchFitsScene(withGhost, [{ itemId: "new", x: s.x, z: s.z, rot }])) return [{ ...s, rot }];
  }
  return [];
}
/** The room's wall on one side: the one whose middle lies furthest that way, then the longest. */
function sideWalls(scene, room, side) {
  const bounds = id => (scene.rooms || []).filter(r => (r.wallIds || []).map(String).includes(String(id))).length;
  const ids = new Set((room?.wallIds || []).map(String)), [dx, dz] = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }[side] || [0, 0];
  return (scene.walls || []).filter(w => w.physical !== false && ids.has(String(w.id)) && w.points?.length > 1).map(w => {
    const a = w.points[0], b = w.points.at(-1), length = Math.hypot(b.x - a.x, b.z - a.z);
    const out = ((a.x + b.x) / 2 - room.cx) * dx + ((a.z + b.z) / 2 - room.cz) * dz, across = Math.abs((b.x - a.x) * dx + (b.z - a.z) * dz) / (length || 1);
    return { id: w.id, length, out, across, outer: bounds(w.id) < 2 };
  }).filter(w => !side || (w.out > 0 && w.across < 0.5)).sort((a, b) => (side ? b.out - a.out : 0) || b.length - a.length);
}
/** Walls an opening may go in, best first. A window goes in an outside wall when there is one. */
function openingWalls(scene, room, d, o) {
  const outside = walls => (d.open === "window" && walls.some(w => w.outer) ? walls.filter(w => w.outer) : walls);
  if (o.between) {
    const [a, b] = o.between.map(key => (scene.rooms || []).find(r => r.key === key)), shared = new Set((b?.wallIds || []).map(String));
    return a ? sideWalls(scene, a, null).filter(w => shared.has(String(w.id))) : [];
  }
  const own = outside(sideWalls(scene, room, d.wall));
  if (o.room || d.open !== "window" || !d.wall || own[0]?.outer) return own;
  // "a window on the north wall" with no room named: the home's own north wall
  const facade = (scene.rooms || []).flatMap(r => sideWalls(scene, r, d.wall)).filter(w => w.outer).sort((a, b) => b.length - a.length);
  return facade.length ? facade : own;
}
const OPENING_WIDTH = 120; // room to look for when the request gives no width
/** The place clear of the wall's other openings nearest its middle, then the nearest one on the other half. */
function freeSpots(scene, wall, width) {
  const taken = (scene.openings || []).filter(o => String(o.wallId ?? o.wall) === String(wall.id));
  const mid = Math.round(wall.length / 2), clear = s => s > width / 2 && s < wall.length - width / 2 && taken.every(o => Math.abs(o.s - s) > (o.width || 90) / 2 + width / 2 + 1);
  const from = way => { for (let s = mid; s > 0 && s < wall.length; s += way * 10) if (clear(s)) return [s]; return []; };
  return [...new Set([...from(-1), ...from(1)])].sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
}
const newRoomRect = (scene, [w, d]) => {
  const pts = (scene.walls || []).flatMap(wall => wall.points || []), gap = pts.length ? 100 : 0;
  const x = pts.length ? Math.max(...pts.map(p => p.x)) + gap : 0, z = pts.length ? Math.min(...pts.map(p => p.z)) : 0;
  return { from: { x, z }, to: { x: x + w, z: z + d } };
};

function intoRoom(item, o) {
  const room = homeRoom(o.scene, null, o), scene = { ...o.scene, items: o.scene.items.filter(it => it !== item) };
  const pose = room && newPiecePoses(scene, room, { type: item.type, w: item.w, d: item.d, h: item.h }, {})[0];
  return pose ? { tries: [[command("item.move", { itemId: item.id, x: pose.x, z: pose.z, rot: pose.rot })]] } : say("local_no_fit");
}
/** What to do about one request.
 *  d: { command, item, ref (a piece id, null, or "?" when two fit), wall, side, face, dir, type, open }
 *  n: requestNumbers(text) · o: { scene, sizes: {type:{w,d}}, focus: selected piece id }
 *  o.room: the named room's key · o.between: two keys · o.roomTypes: { key: type } · o.saysWall / o.saysTurn: the text speaks of a wall / of facing
 *  → { tries: [[tool calls], …] } the first set the app accepts is shown, or { say, values }. */
export function decisionStep(d, n, o) {
  if (d.command === "room.resize") return { tries: [[command(d.command, d.params)]] };
  const { scene } = o, items = scene.items || [], find = id => items.find(it => String(it.id) === String(id));
  if (d.command === "plan/act:rotR") { d = { ...d, command: "item.move" }; n = { deg: 90, ...n }; } // the button's job, done on the named piece
  if (d.command === "plan/act:dupSel") d = { ...d, command: "item.duplicate" };
  const c = d.command, unclear = id => id == null || id === "?";
  if (c === "__chat" || c === "__none") return say(c === "__chat" ? "local_chat" : "local_cannot");
  if (["item.snap", "item.move", "item.duplicate", "item.replace"].includes(c) && unclear(d.item)) return say(items.length ? "local_which_piece" : "local_no_piece");
  const item = find(d.item), at = item || find(o.focus);
  if (c === "item.snap") {
    if (!d.wall && !d.side && !d.face) return o.room ? intoRoom(item, o) : say("local_where");
    if (!d.side && o.saysWall === false && (d.wall || o.saysTurn === false)) return say("local_how_far"); // "move it left": how far, or to the wall?
    if (d.side && unclear(d.ref)) return say("local_beside_what");
    return { tries: [[call("preview_item_snap", { itemId: item.id, ...(d.side ? { beside: { itemId: d.ref, side: d.side } } : d.wall && { wall: d.wall }), ...(d.face && { face: d.face }) })]] };
  }
  if (c === "item.move") {
    if (n.deg != null) return { tries: [[command("item.move", { itemId: item.id, rot: (((item.rot || 0) + n.deg) % 360 + 360) % 360 })]] };
    if (!d.dir) return o.room ? intoRoom(item, o) : say("local_where");
    if (n.cm == null) return say("local_how_far");
    const [x, z] = DIRECTION[d.dir];
    return { tries: [[command("item.move", { itemId: item.id, deltaX: x * n.cm, deltaZ: z * n.cm })]] };
  }
  if (c === "item.duplicate") {
    const count = Math.max(1, Math.min(10, n.n || 1)), turned = Math.abs(Math.sin((item.rot || 0) * Math.PI / 180)) > 0.7;
    const w = (turned ? item.d : item.w) + 10, dp = (turned ? item.w : item.d) + 10;
    return { tries: [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, z]) => Array.from({ length: count }, (_, k) =>
      command("item.duplicate", { sourceIds: [item.id], offsetX: x * w * (k + 1), offsetZ: z * dp * (k + 1) }))) };
  }
  if (c === "item.replace") return say("local_replace");
  if (c === "item.place") {
    const type = DECISION_TYPES[d.type];
    if (!type) return say("local_what_piece");
    if (d.side && unclear(d.ref)) return say("local_beside_what");
    const room = homeRoom(scene, find(d.ref) || at, o, type);
    if (!room) return say("local_no_room");
    const single = d.type === "single_bed" && SINGLE_BED, size = { ...o.sizes[type], ...(single || {}) };
    const poses = newPiecePoses(scene, room, { type, ...size }, d);
    if (!poses.length) return say("local_no_fit");
    return { tries: poses.slice(0, 3).map(p => [command("item.place", { type, x: Math.round(p.x * 10) / 10, z: Math.round(p.z * 10) / 10, rot: p.rot, ...(single && { size: SINGLE_BED }) })]) };
  }
  if (c === "opening.place") {
    if (!d.open) return say("local_which_opening");
    const room = homeRoom(scene, at, o);
    if (room && !o.room && !o.between && !d.wall && !at && scene.rooms.length > 1) return say("local_which_room");
    const walls = room ? openingWalls(scene, room, d, o) : [];
    if (!walls.length) return say(room ? "local_no_wall" : "local_no_room");
    const width = n.cm ?? OPENING_WIDTH, spots = walls.slice(0, 4).flatMap(w => freeSpots(scene, w, width).map(s => ({ id: w.id, s })));
    if (!spots.length) return say("local_no_fit");
    return { tries: spots.slice(0, 5).map(p => [command("opening.place", { wallId: p.id, type: d.open, s: p.s, ...(n.cm != null && { width: n.cm }) })]) };
  }
  if (c === "room.create") return n.size ? { tries: [[command("room.create", newRoomRect(scene, n.size))]] } : say("local_room_size");
  return { guide: c };
}
