import test from "node:test";
import assert from "node:assert/strict";
import { endChoices, joinEnd, joinTouching, openEnd, prepareGapOpening } from "../js/import_review.js";
import { prepareOpeningPlace } from "../js/commands/opening_place.js";

const plan = (points, walls, openings = []) => ({
  nodes: points.map(([x, z]) => ({ x, z })), idc: 100, openings,
  walls: walls.map(([a, b], i) => ({ id: i + 1, a, b, thickness: 10, height: 270 })),
});
const at = (s, n) => [Math.round(s.nodes[n].x), Math.round(s.nodes[n].z)];

test("a wall that stops short is carried on to the wall ahead and splits it", () => {
  const s = plan([[0, 0], [380, 0], [400, -200], [400, 200]], [[0, 1], [2, 3]], [{ id: 9, wall: 1, s: 100, width: 80 }]);
  const c = endChoices(s, 1, 1);
  assert.deepEqual([c.join.gap, c.join.doorway, c.remove], [20, false, false]);
  joinEnd(s, 1, 1, c.join.to);
  assert.equal(s.walls.length, 3, "the wall it meets is cut there, no extra stub");
  assert.deepEqual(at(s, s.walls[0].b), [400, 0]);
  assert.equal(s.openings[0].s, 100);
  assert.equal(openEnd(s, 1, s.walls[0].b), null);
});

test("growing a wall at its start keeps its door where it stands", () => {
  const s = plan([[20, 0], [400, 0], [0, -200], [0, 200]], [[0, 1], [2, 3]], [{ id: 9, wall: 1, s: 100, width: 80 }]);
  joinEnd(s, 1, 0, endChoices(s, 1, 0).join.to);
  assert.equal(s.openings[0].s, 120);
});

test("a gap in one line, as wide as a door, is offered as a doorway", () => {
  const s = plan([[0, 0], [200, 0], [290, 0], [500, 0]], [[0, 1], [2, 3]]);
  const { join } = endChoices(s, 1, 1);
  assert.deepEqual([join.gap, join.doorway], [90, true]);
  joinEnd(s, 1, 1, join.to);
  assert.equal(s.walls[0].b, 2);
  assert.equal(openEnd(s, 2, 2), null);
});

test("a wall running a little past the one it meets is trimmed to it", () => {
  const s = plan([[0, 0], [408, 0], [400, -200], [400, 200]], [[0, 1], [2, 3]]);
  joinEnd(s, 1, 1, endChoices(s, 1, 1).join.to);
  assert.deepEqual(at(s, s.walls[0].b), [400, 0]);
  assert.equal(s.walls.length, 3);
});

test("a turn needs a new piece of wall like its own", () => {
  const s = plan([[0, 0], [200, 0], [200, 150], [400, 150]], [[0, 1], [2, 3]]);
  s.walls[0].thickness = 20;
  const { wall } = joinEnd(s, 1, 1, { x: 200, z: 150 });
  assert.deepEqual([wall.a, wall.b, wall.thickness], [1, 2, 20]);
});

test("nothing ahead: no join; a stray line can go", () => {
  const s = plan([[0, 0], [20, 0], [0, 300]], [[0, 1], [0, 2]]);
  const c = endChoices(s, 1, 1);
  assert.equal(c.join, null);
  assert.equal(c.remove, true);
  assert.equal(endChoices(s, 1, 0), null, "a joined corner is not an open end");
});

test("ends that touch a wall are joined without asking, the others wait", () => {
  const s = plan([[0, 0], [398, 0], [400, -200], [400, 200], [0, 100], [340, 100]], [[0, 1], [2, 3], [4, 5]]);
  assert.equal(joinTouching(s, [[1, 1], [3, 5]]), 1);
  assert.ok(openEnd(s, 3, 5));
  assert.equal(openEnd(s, 1, s.walls[0].b), null);
});

test("a wall is not offered to run into the middle of a door", () => {
  const s = plan([[0, 0], [380, 0], [400, -200], [400, 200]], [[0, 1], [2, 3]], [{ id: 9, wall: 2, s: 200, width: 80 }]);
  assert.equal(endChoices(s, 1, 1).join, null);
});

test("a join that would only lay a wall over its neighbour is not offered", () => {
  // a stub leaving a corner of a wall it then runs along
  const s = plan([[0, 0], [30, 0.5], [30, 0], [0, -200]], [[0, 1], [0, 2], [0, 3]]);
  const c = endChoices(s, 1, 1);
  assert.equal(c.join, null);
  assert.equal(c.remove, true);
});

test("the second face of a wall is offered for removal, not joined", () => {
  const s = plan([[0, 0], [400, 0], [40, 6], [140, 6], [400, 300]], [[0, 1], [2, 3], [1, 4]]);
  assert.deepEqual(endChoices(s, 2, 3), { join: null, remove: true, doubled: true });
  s.openings.push({ id: 1, wall: 2, s: 50, width: 80 });
  assert.equal(endChoices(s, 2, 3).doubled, false, "a window sits in it");
});

test("a join keeps the wall in its own line", () => {
  const s = plan([[0, 0], [380, 0], [400, 10], [400, 300]], [[0, 1], [2, 3]]);
  assert.equal(endChoices(s, 1, 1).join, null);
});

const crossing = (x, openings) => plan([[0, 0], [x, 0], [400, -200], [400, 200]], [[0, 1], [2, 3]], openings);

test("automatic joins stay within imported geometry and respect locks on both sides", () => {
  const s = crossing(398);
  const options = { imported: new Set([1]) };
  const original = structuredClone(s);
  assert.equal(joinTouching(s, [[1, 1]], options), 0);
  assert.deepEqual(s, original);
  options.imported.add(2);
  for (const wall of s.walls) {
    wall.locked = true;
    assert.equal(endChoices(s, 1, 1).locked, true);
    assert.equal(joinTouching(s, [[1, 1]], options), 0);
    assert.equal(joinEnd(s, 1, 1, { x: 400, z: 0 }), null);
    delete wall.locked;
  }
  s.layers = { structure: { locked: true } };
  assert.equal(endChoices(s, 1, 1).locked, true);
  assert.equal(joinTouching(s, [[1, 1]], options), 0);
  delete s.layers;
  assert.deepEqual(s, original);
  assert.equal(joinTouching(s, [[1, 1]], options), 1);
});

test("automatic tolerance is five cm in either direction, larger overruns require a trim", () => {
  for (const gap of [-20, -15, -5.1, -5, 5, 5.1]) {
    const s = crossing(400 - gap);
    assert.ok(Math.abs(endChoices(s, 1, 1).join.gap - gap) < 1e-6);
    assert.equal(joinTouching(s, [[1, 1]]), Math.abs(gap) <= 5 ? 1 : 0);
  }
  assert.equal(endChoices(crossing(421), 1, 1).join, null);
  const s = crossing(415, [{ wall: 1, s: 370, width: 80 }]);
  assert.equal(endChoices(s, 1, 1).join, null);
  assert.equal(joinEnd(s, 1, 1, { x: 400, z: 0 }), null);
  assert.equal(s.walls.length, 2);
});

test("a doorway in the first wall blocks a connection to a wall behind it", () => {
  const s = crossing(380, [{ wall: 2, s: 200, width: 80 }]);
  s.nodes.push({ x: 500, z: -100 }, { x: 500, z: 100 });
  s.walls.push({ id: 3, a: 4, b: 5, thickness: 10 });
  assert.equal(endChoices(s, 1, 1).join, null);
});

test("doors and windows fit the gap midpoint from either end with wall clearance", () => {
  for (const [id, node] of [[1,1],[2,2]]) {
    for (const kind of ["door", "window"]) {
      const s = plan([[0, 0], [200, 0], [290, 0], [500, 0]], [[0, 1], [2, 3]]);
      const { join } = endChoices(s, id, node);
      const before = structuredClone(s);
      const params = prepareGapOpening(s, id, node, join, kind);
      assert.deepEqual(s, before);
      assert.equal(params.width,80);
      assert.equal(params.s, id===1 ? 245 : 45);
      joinEnd(s,id,node,join.to);
      assert.deepEqual(prepareOpeningPlace(params,{state:s}).plan.params,params);
    }
  }
});

function wiredGap() {
  const state = plan([[0,0],[200,0],[290,0],[500,0]],[[0,1],[2,3]]);
  state.mep = {nodes:[{id:7,wall:2,layer:"wall",s:50,x:340,z:0}],
    runs:[{id:8,a:7,pts:[{x:340,z:0},{x:450,z:0}]}]};
  return state;
}

test("extending the start rebases a wired outlet and preserves its world position", () => {
  const state = wiredGap();
  assert.ok(joinEnd(state,2,2,endChoices(state,2,2).join.to));
  const device = state.mep.nodes[0];
  assert.equal(device.s,140);
  assert.equal(state.nodes[state.walls[1].a].x + device.s,340);
  assert.deepEqual(state.mep.runs[0].pts[0],{x:340,z:0});
});

test("locked attachments and trimmed outlets refuse a join before any edit", () => {
  const source = wiredGap();
  source.mep.nodes[0].locked = true;
  const trimmed = crossing(408);
  trimmed.mep = {nodes:[{id:7,wall:1,layer:"wall",s:405,x:405,z:0}]};
  const wire = crossing(408);
  wire.mep = {nodes:[{id:7,wall:1,layer:"wall",s:390,x:390,z:0}],
    runs:[{id:8,a:7,layer:"wall",pts:[{x:390,z:0},{x:405,z:0}]}]};
  for (const [state,id,node,to] of [[source,2,2,{x:200,z:0}],[trimmed,1,1,{x:400,z:0}],[wire,1,1,{x:400,z:0}]]) {
    const before = structuredClone(state);
    assert.equal(endChoices(state,id,node).join,null);
    assert.equal(joinEnd(state,id,node,to),null);
    assert.deepEqual(state,before);
  }
});

test("a slightly angled join moves connected endpoints together or refuses a locked run", () => {
  const state = wiredGap();
  state.nodes[1].z = 0.5;
  state.mep.runs[0].locked = true;
  const to = state.nodes[1];
  assert.equal(joinEnd(state,2,2,to),null);
  state.mep.runs[0].locked = false;
  assert.ok(joinEnd(state,2,2,to));
  const {x,z} = state.mep.nodes[0];
  assert.ok(z > 0);
  assert.deepEqual(state.mep.runs[0].pts[0],{x,z});
});

test("gap preflight checks height and thickness independently for each opening", () => {
  const s = plan([[0, 0], [200, 0], [310, 0], [500, 0]], [[0, 1], [2, 3]]);
  const { join } = endChoices(s, 1, 1);
  Object.assign(s.walls[0], {height:207, thickness:20});
  assert.equal(prepareGapOpening(s, 1, 1, join, "door").width,90);
  assert.equal(prepareGapOpening(s, 1, 1, join, "window"),null);
  s.walls[0].thickness=110;
  assert.equal(prepareGapOpening(s, 1, 1, join, "door"),null);
});

import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { sourceFunctionText } from './helpers/source_function.mjs';
import { readPlan, diffPlans } from "../js/plan_sync/changes.js";
import { createHost, createSteps } from "../js/plan_sync/replica.js";
import { writePlan } from "../js/plan_sync/scene.js";
import { S } from '../js/state.js';

test("shared import join and its undo and redo keep the wire on its outlet", t => {
  Object.assign(S,wiredGap(),{items:[],roomMeta:{},workspace:{activeFloor:"a",documentKey:"home",floors:[{id:"a"}]}});
  S.nodes.forEach((n,i)=>n.vid="v"+i);
  const peer = structuredClone({walls:S.walls,nodes:S.nodes,mep:S.mep,workspace:S.workspace});
  const host = createHost(readPlan(S)), steps = createSteps();
  const join = sourceFunctionText(readFileSync('js/studio_shell/import_check.js','utf8'),'join');
  const noOp = () => {};
  runInNewContext(`(${join})({walls:[2],node:2},choice)`, {
    S, choice:endChoices(S,2,2).join, joinEnd, options:{}, review:{joined:new Set()},
    beginHistoryTransaction:noOp, commitHistoryTransaction:noOp, nameRooms:noOp,
    refreshTree:noOp, show:noOp
  });
  for (const [index,station] of [140,50,140].entries()) {
    const changes = index ? steps.reverse(1) : diffPlans(host.plan,readPlan(S));
    const packet = host.accept({sequence:index,changes},"a");
    assert.ok(!packet.reason, packet.reason);
    steps.add(1,packet);
    writePlan(peer,host.plan,packet.changes);
    const outlet = peer.mep.nodes[0];
    assert.equal(outlet.s,station);
    assert.equal(peer.nodes[peer.walls[1].a].x + outlet.s,peer.mep.runs[0].pts[0].x);
  }

});

test("each option keeps its own check through deleting the other one, Undo and Redo", () => {
  const source = readFileSync(new URL("../js/studio_shell/import_check.js", import.meta.url), "utf8");
  const body = sourceFunctionText(source, "followOption");
  const S = { workspace: { documentKey: "doc", activeFloor: "g" } }, reviews = new Map();
  const optionNow = () => S.workspace.designOption?.active ?? "option-1";
  const placeKey = (floor = S.workspace.activeFloor) => JSON.stringify([optionNow(), floor]);
  const follow = new Function("S", "reviews", "optionNow", "placeKey",
    `let lastOption = null, beforeDelete = null;\n${body}\nreturn followOption;`)(S, reviews, optionNow, placeKey);
  const both = active => ({ active, main: "option-1", order: [{ id: "option-1", name: "A" }, { id: "option-2", name: "B" }] });
  const found = () => { follow(); return reviews.get(placeKey())?.name; };
  for (const [name, option] of [["A", "option-1"], ["B", "option-2"]]) {
    S.workspace.designOption = both(option);
    reviews.set(placeKey("g"), { name, doc: "doc", option, floor: "g" });
  }
  assert.equal(found(), "B");
  for (let round = 0; round < 2; round++) {
    delete S.workspace.designOption;
    assert.equal(found(), "B", "after deleting A");
    S.workspace.designOption = both("option-2");
    assert.equal(found(), "B", "after Undo");
    S.workspace.designOption = both("option-1");
    assert.equal(found(), "A", "the restored option");
    S.workspace.designOption = both("option-2");
    assert.equal(found(), "B", "back again");
  }
});
