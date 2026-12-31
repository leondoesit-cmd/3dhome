import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { FURN, mkItem } from "../js/furniture.js";
import { executeCommand, itemPlaceCommand } from "../js/commands/index.js";
import { seatInRoom } from "../js/smart_place.js";
import { itemBox } from "../js/apartment_rules.js";

/* A 6 x 5 m room (centre lines) with a window in the north wall. */
function room() {
  S.nodes = [{ x: 0, z: 0 }, { x: 600, z: 0 }, { x: 600, z: 500 }, { x: 0, z: 500 }];
  S.walls = [[0, 1], [1, 2], [2, 3], [3, 0]].map(([a, b], i) => ({ id: 10 + i, a, b, thickness: 10, height: 270 }));
  S.openings = [{ id: 20, type: "window", wall: 10, s: 220, width: 120, height: 120, sill: 90 }];
  S.items = []; S.roomMeta = {}; S.idc = 100; S.snapObj = true; S.orientHold = false;
}
function drop(type, x, z) {
  const result = executeCommand(itemPlaceCommand, { type, x, z }, { domain: "planner", state: S, itemCatalog: FURN,
    services: { createItem: mkItem, applyAutoFace: (it, px, pz) => { seatInRoom(it, px, pz, {}); } } }, { history: false });
  assert.ok(result.ok, type + ": " + result.reason);
  return S.items.find(it => it.id === result.created[0].id);
}
const overlap = (a, b) => { const p = itemBox(a), q = itemBox(b); return p.x0 < q.x1 - 0.1 && p.x1 > q.x0 + 0.1 && p.z0 < q.z1 - 0.1 && p.z1 > q.z0 + 0.1; };

test("a dropped curtain centres on its window and takes its width", () => {
  room();
  const curtain = drop("curtain", 250, 14);
  assert.ok(Math.abs(curtain.x - 220) < 1, "centre " + curtain.x);
  assert.equal(curtain.w, 170);
  S.openings[0].width = 180;
  S.items = [];
  assert.equal(drop("curtain", 200, 14).w, 230);
});

test("art hangs centred over the sofa, clear of its back and at eye height", () => {
  room();
  const sofa = drop("sofa", 300, 440), art = drop("art", 322, 488);
  assert.equal(sofa.rot, 180);
  assert.ok(Math.abs(art.x - sofa.x) < 1);
  assert.ok(art.elev >= sofa.h && Math.abs(art.elev + art.h / 2 - 150) < 12, "elevation " + art.elev);
});

test("rug, coffee table, bedside table and pendant compose with their partner", () => {
  room();
  const sofa = drop("sofa", 300, 440), rug = drop("rug", 280, 330), coffee = drop("coffee", 330, 340);
  assert.ok(Math.abs(rug.x - sofa.x) < 1 && itemBox(rug).z1 > itemBox(sofa).z0, "the rug runs under the sofa's front");
  assert.ok(Math.abs(coffee.x - sofa.x) < 1.1);
  assert.ok(Math.abs(itemBox(sofa).z0 - itemBox(coffee).z1 - 40) < 2.1);
  const table = drop("table", 130, 200), lamp = drop("pendant", 140, 212);
  assert.deepEqual([lamp.x, lamp.z], [table.x, table.z]);
  const bed = drop("bed", 480, 105), stand = drop("nightstand", 385, 40);
  assert.equal(stand.rot, bed.rot);
  assert.ok(!overlap(stand, bed));
});

test("a piece dropped on another one stands beside it, still on its wall", () => {
  room();
  const first = drop("wardrobe", 300, 460), second = drop("wardrobe", 320, 460);
  assert.ok(!overlap(first, second));
  assert.equal(second.z, first.z);
  assert.equal(second.rot, first.rot);
  const table = drop("table", 300, 200), arm = drop("armchair", 310, 210);
  assert.ok(!overlap(table, arm));
  assert.ok(Math.hypot(arm.x - 310, arm.z - 210) < 140, "it stays near the click");
});

test("with object snapping off a piece stays where it is dropped", () => {
  room();
  S.snapObj = false;
  const table = drop("table", 300, 200), lamp = drop("pendant", 316, 212);
  assert.deepEqual([lamp.x, lamp.z], [316, 212]);
  assert.equal(table.x, 300);
});
