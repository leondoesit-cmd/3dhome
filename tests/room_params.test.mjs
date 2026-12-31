import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import {
  addRoomArea, addRoomMinDim, addRoomRect, roomAreaM2, roomMinDim,
  roomConError, roomConSatisfied, roomIssues, solveRoomCons, pruneRoomCons,
  roomCons,
} from "../js/room_cons.js";
import {
  addPlanVar, setPlanVar, resolvePlanParams, setConExpr, planVars, nameFree,
} from "../js/plan_params.js";
import { addDistance, nodeAnchor, solveWallCons, conSatisfied } from "../js/wall_constraints.js";
import { detectRooms } from "../js/geometry.js";

/* A closed 400 x 300 room: 12 m². */
function roomPlan() {
  S.nodes = [
    { x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 300 }, { x: 0, z: 300 },
  ];
  S.walls = [
    { id: 1, a: 0, b: 1, thickness: 10, height: 270 },
    { id: 2, a: 1, b: 2, thickness: 10, height: 270 },
    { id: 3, a: 2, b: 3, thickness: 10, height: 270 },
    { id: 4, a: 3, b: 0, thickness: 10, height: 270 },
  ];
  S.openings = []; S.items = []; S.markers = [];
  S.wallCons = []; S.roomCons = []; S.planVars = []; S.roomMeta = {};
  return detectRooms()[0];
}

test("a room's area and narrowest span are measured in brief-friendly units", () => {
  const r = roomPlan();
  assert.equal(Math.round(roomAreaM2(r.key) * 100) / 100, 11.31, "square metres, between the faces: 390 x 290");
  assert.equal(Math.round(roomMinDim(r.key)), 290, "centimetres");
});

test("an area requirement is a MINIMUM by default, so bigger passes", () => {
  const r = roomPlan();
  const c = addRoomArea(r.key, 11);
  assert.equal(c.mode, "min");
  assert.ok(roomConSatisfied(c), "11.31 m² meets a minimum of 11");
  c.value = 15;
  assert.equal(roomConSatisfied(c), false);
  assert.equal(Math.round(roomConError(c) * 100) / 100, 3.69);
});

test("an area check never moves anything", () => {
  const r = roomPlan();
  addRoomArea(r.key, 40); // wildly unmet
  const before = JSON.stringify(S.nodes);
  solveRoomCons();
  assert.equal(JSON.stringify(S.nodes), before,
    "the plan was reported on, not rearranged");
  assert.equal(roomIssues().length, 1);
});

test("minimum dimension catches a pinch a bounding box would miss", () => {
  const r = roomPlan();
  const c = addRoomMinDim(r.key, 240);
  assert.ok(roomConSatisfied(c));
  // squeeze one wall in so the room is 80 cm between the faces at its narrowest
  S.nodes[3].z = 90; S.nodes[2].z = 90;
  assert.equal(roomConSatisfied(c), false);
  assert.equal(Math.round(roomConError(c)), 160);
});

test("squaring up a four-corner room drives its corners", () => {
  const r = roomPlan();
  S.nodes[2].x = 445; S.nodes[2].z = 330; // knock one corner out
  const c = addRoomRect(r.key);
  assert.ok(c);
  assert.ok(roomConError(c) > 1, "it starts out of square");
  solveRoomCons();
  assert.ok(roomConSatisfied(c), "and is square afterwards");
});

test("a stored out-of-square room stays put on an automatic settle", async () => {
  const {rememberWallSolve} = await import("../js/wall_constraints.js");
  const r = roomPlan();
  S.nodes[2].x = 445;
  const c = addRoomRect(r.key);
  rememberWallSolve();
  assert.equal(solveRoomCons().moved,0);
  assert.equal(S.nodes[2].x,445);
  assert.equal(roomConSatisfied(c),false);
});

test("a straight junction keeps four corners but a real fifth corner prevents squaring", () => {
  roomPlan();
  // First split the wall without changing its line.
  S.nodes.push({ x: 200, z: 300 });
  S.walls[2].b = 4;
  S.walls.push({ id: 5, a: 4, b: 3, thickness: 10, height: 270 });
  const key = detectRooms()[0].key;
  const rule = addRoomRect(key);
  assert.ok(rule);
  assert.equal(roomConError(rule),0);
  S.nodes[4].z += 1;
  assert.ok(roomConError(rule)>0);
  S.roomCons = [];
  assert.equal(addRoomRect(key), null);
});

test("a requirement about a room that is gone is pruned", () => {
  const r = roomPlan();
  addRoomArea(r.key, 11);
  assert.equal(roomCons().length, 1);
  S.walls = S.walls.filter((w) => w.id !== 3); // open the loop
  assert.equal(pruneRoomCons(), 1);
  assert.equal(roomCons().length, 0);
});

/* ---- named parameters --------------------------------------------------- */

test("a named parameter drives a dimension, and one edit moves everything", () => {
  roomPlan();
  addPlanVar("corridor", "120");
  const a = addDistance(nodeAnchor(0, 1, "a"), nodeAnchor(1, 1, "b"), 400, "a");
  setConExpr(a.id, "corridor * 2");
  resolvePlanParams();
  assert.equal(a.value, 240);
  solveWallCons();
  assert.ok(conSatisfied(a));

  setPlanVar(planVars()[0].id, null, "150");
  resolvePlanParams();
  assert.equal(a.value, 300);
});

test("parameters can be written in terms of each other", () => {
  roomPlan();
  addPlanVar("w", "300");
  addPlanVar("halfW", "w / 2");
  const r = resolvePlanParams();
  assert.equal(r.named.find((v) => v.name === "halfW").value, 150);
  assert.equal(r.errors.length, 0);
});

test("a circular reference is reported, not thrown, and nothing is corrupted", () => {
  roomPlan();
  addPlanVar("a", "b + 1");
  addPlanVar("b", "a + 1");
  const r = resolvePlanParams();
  assert.ok(r.errors.length, "the cycle was reported");
  assert.ok(r.errors.some((e) => /circular/i.test(e.message)));
});

test("a typo leaves the last good value in place instead of stopping the plan", () => {
  roomPlan();
  addPlanVar("w", "300");
  const c = addDistance(nodeAnchor(0, 1, "a"), nodeAnchor(1, 1, "b"), 400, "a");
  setConExpr(c.id, "w");
  resolvePlanParams();
  assert.equal(c.value, 300);
  setConExpr(c.id, "w +");           // mid-typing
  const r = resolvePlanParams();
  assert.ok(r.errors.length);
  assert.equal(c.value, 300, "the dimension kept the number it had");
});

test("expressions never reach eval", () => {
  roomPlan();
  addPlanVar("w", "300");
  const c = addDistance(nodeAnchor(0, 1, "a"), nodeAnchor(1, 1, "b"), 400, "a");
  // anything that is not arithmetic must be refused by the parser, not run
  setConExpr(c.id, "globalThis.__pwned = 1");
  const r = resolvePlanParams();
  assert.ok(r.errors.length, "refused");
  assert.equal(globalThis.__pwned, undefined, "and did not execute");
  assert.equal(c.value, 400, "the dimension is untouched");
});

test("a duplicate parameter name is refused", () => {
  roomPlan();
  addPlanVar("w", "300");
  assert.equal(nameFree("w"), false);
  assert.equal(addPlanVar("w", "400"), null);
  assert.equal(planVars().length, 1);
});

test('minimum room width is invariant under straight boundary subdivisions',()=>{
 roomPlan();S.nodes.push({x:100,z:0},{x:250,z:0});
 S.walls[0].b=4;S.walls.push({id:5,a:4,b:5,thickness:10,height:270},{id:6,a:5,b:1,thickness:10,height:270});
 const before=JSON.stringify([S.nodes,S.walls]),room=detectRooms()[0];
 assert.equal(roomMinDim(room.key),290);assert.equal(roomAreaM2(room.key),11.31);assert.equal(JSON.stringify([S.nodes,S.walls]),before);
});

test('minimum room width retains an irregular room pinch after removing straight junctions',()=>{
 roomPlan();S.nodes=[{x:0,z:0},{x:50,z:0},{x:400,z:0},{x:400,z:100},{x:100,z:100},{x:100,z:300},{x:0,z:300}];
 S.walls=S.nodes.map((_,i)=>({id:i+1,a:i,b:(i+1)%S.nodes.length,height:270,thickness:10}));
 const before=JSON.stringify(S.nodes);assert.equal(roomMinDim(detectRooms()[0].key),90);assert.equal(JSON.stringify(S.nodes),before);
});
