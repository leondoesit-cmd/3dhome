import test from "node:test";
import assert from "node:assert/strict";
import { editApp } from "./helpers/edit_app.mjs";

await editApp();
const { S } = await import("../js/state.js");
const { detectRooms } = await import("../js/geometry.js");
const { putPaint, roomOfItem, scopeItems } = await import("../js/finish_actions.js");
const { applyStyle, STYLES } = await import("../js/style_palettes.js");
const { paintCoats } = await import("../js/room_finishes.js");
const { faceSheen } = await import("../js/wall_face_finish.js");
const { savedWallFinish } = await import("../js/item_finishes.js");
const { transformScene, planIsometry } = await import("../js/plan_transform.js");
const { roomFacts } = await import("../js/studio_shell/first_steps.js");

const box = (x, z, w, d, first) => [[x, z], [x + w, z], [x + w, z + d], [x, z + d]].map(([px, pz], i) => ({ node: { x: px, z: pz }, wall: { id: first + i + 1, a: first + i, b: first + (i + 1) % 4, thickness: 10, height: 250 } }));
/* Hall 800 x 600 around Studio 400 x 300. */
function plan() {
  const all = [...box(0, 0, 800, 600, 0), ...box(200, 150, 400, 300, 4)];
  Object.assign(S, { nodes: all.map(p => p.node), walls: all.map(p => p.wall), openings: [], items: [], roomMeta: {}, wallColor: 0xffffff, wallCons: [], roomCons: [] });
  const rooms = detectRooms(), hall = rooms.find(r => r.holes?.length), studio = rooms.find(r => r !== hall);
  assert.equal(rooms.length, 2);
  return { hall, studio };
}
const inner = () => S.walls.filter(w => w.id > 4);
const coats = (w, side) => paintCoats(w, S.wallColor, key => S.roomMeta[key]?.wall ?? S.wallColor).filter(c => c.side === side);
const sideOf = (w, room) => room.nidx.some((n, i) => n === w.a && room.nidx[(i + 1) % room.nidx.length] === w.b) ? 1 : -1;

test("matching furniture and a style stop at the room inside", () => {
  const { hall, studio } = plan();
  const chairs = [[50, 50], [400, 300]].map(([x, z], i) => ({ id: 50 + i, type: "chair", x, z, w: 45, d: 45, h: 80, rot: 0 }));
  S.items = [...chairs, { id: 60, type: "cabsys", x: 420, z: 320, cab: { finFront: "own", finCarcass: "own" } }];
  assert.equal(roomOfItem(chairs[1]).key, studio.key);
  assert.deepEqual(scopeItems(chairs[1], "type_room"), [chairs[1]]);
  assert.deepEqual(scopeItems(chairs[0], "type_room"), [chairs[0]]);
  applyStyle(S, STYLES.find(s => s.id === "scandinavian") || STYLES[0], { rooms: [hall], cabinets: true, furniture: true });
  assert.deepEqual([S.items[2].cab.finFront, S.items[2].cab.finCarcass], ["own", "own"]);
  assert.equal(S.items[1].materialOverrides, undefined);
  assert.ok(S.items[0].materialOverrides, "the hall's own chair is styled");
});

test("the guide sees the door and the furniture of each room", () => {
  const { hall, studio } = plan();
  S.items = [{ id: 1, type: "chair", x: 400, z: 300 }];
  S.openings = [{ id: 2, wall: 5, type: "door", s: 100, width: 90 }];
  const facts = Object.fromEntries(roomFacts([hall, studio], S).map(f => [f.key, f]));
  assert.deepEqual([facts[hall.key].furnished, facts[hall.key].door], [false, true]);
  assert.deepEqual([facts[studio.key].furnished, facts[studio.key].door], [true, true]);
});

test("painting one room keeps the texture and sheen on the other face", () => {
  const { hall, studio } = plan(), wall = inner()[0], side = sideOf(wall, studio);
  Object.assign(wall, { tex: "mat:oak", texScale: 120, sheen: "satin" });
  assert.equal(putPaint(0xf0f0f0, "matt", hall.key), true);
  assert.deepEqual([wall.tex, wall.texSide, faceSheen(wall, side), faceSheen(wall, -side)], ["mat:oak", side, "satin", "matt"]);
  assert.deepEqual(coats(wall, side).map(c => [c.tex, c.scale]), [["mat:oak", 120]]);
  assert.deepEqual(coats(wall, -side).map(c => [c.color, c.sheen]), [[0xf0f0f0, "matt"]]);
  // saved, opened and mirrored it is the same
  assert.deepEqual(savedWallFinish(JSON.parse(JSON.stringify(wall))), { texScale: 120, sheen: "satin", texSide: side, faceSheen: "matt", faceSheenSide: -side });
  // the hall again: nothing more to lose; then the studio's own face
  putPaint(0x808080, "gloss", hall.key);
  assert.deepEqual([wall.tex, faceSheen(wall, side), faceSheen(wall, -side)], ["mat:oak", "satin", "gloss"]);
  putPaint(0x336699, "gloss", studio.key);
  assert.deepEqual([wall.tex, wall.texSide, wall.sheen, wall.faceSheen], [undefined, undefined, "gloss", undefined]);
  assert.deepEqual([coats(wall, side)[0].color, coats(wall, -side)[0].color], [0x336699, 0x808080]);
});

test("the sheen alone changes on one face; the whole home covers everything", () => {
  const { hall, studio } = plan(), wall = inner()[1], side = sideOf(wall, studio);
  Object.assign(wall, { tex: "mat:oak" });
  putPaint(null, "gloss", hall.key);
  assert.deepEqual([wall.tex, wall.texSide, faceSheen(wall, side), faceSheen(wall, -side)], ["mat:oak", undefined, "matt", "gloss"]);
  putPaint(0xffffff, "eggshell");
  assert.deepEqual([wall.tex, wall.sheen, wall.faceSheen], [undefined, "eggshell", undefined]);
});

test("a wall of one room is painted as before", () => {
  const { hall } = plan(), outer = S.walls[0];
  Object.assign(outer, { tex: "mat:oak", sheen: "gloss" });
  putPaint(0xf0f0f0, "matt", hall.key);
  assert.deepEqual([outer.tex, outer.texSide, outer.sheen, outer.faceSheen], [undefined, undefined, undefined, undefined]);
});

test("a mirrored plan keeps each finish in its room", () => {
  const { hall } = plan(), wall = inner()[0];
  Object.assign(wall, { tex: "mat:oak", sheen: "satin" });
  putPaint(0xf0f0f0, "matt", hall.key);
  const before = wall.texSide;
  transformScene(S, planIsometry("flipH", { x0: 0, z0: 0, x1: 800, z1: 600 }), { north: false });
  const rooms = detectRooms(), studio = rooms.find(r => !r.holes?.length);
  assert.equal(wall.texSide, -before);
  assert.equal(wall.texSide, sideOf(wall, studio));
});
