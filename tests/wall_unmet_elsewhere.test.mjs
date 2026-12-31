import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { settleWallGesture } from "../js/wall_edit_proposal.js";
import { conSatisfied, rememberWallSolve } from "../js/wall_constraints.js";

// Two separate corners; the angle set on the first one no longer fits.
function plan() {
  const wall = (id, a, b) => ({ id, a, b, thickness: 10, height: 270 });
  Object.assign(S, {
    nodes: [[0, 0], [400, 0], [0, 300], [1000, 0], [1400, 0], [1000, 300]].map(([x, z], i) => ({ vid: "n" + i, x, z })),
    walls: [wall(1, 0, 1), wall(2, 0, 2), wall(3, 3, 4), wall(4, 3, 5)],
    openings: [], items: [], roomCons: [], roomMeta: {}, wallEditProposal: null,
    wallCons: [{ id: 9, type: "angle", joint: { k: "node", id: "n0", wall: 1, end: "a" }, w1: 1, w2: 2, value: 80 }],
  });
  rememberWallSolve();
  return structuredClone({ nodes: S.nodes, walls: S.walls, openings: [], items: [], wallCons: S.wallCons, roomCons: [] });
}

test("a third arm at the joint cannot trigger an angle repair", () => {
  const before = plan();
  for (const state of [S,before]) {
    state.nodes[3].x = -500;
    state.walls[2].a = 0;
    state.walls[2].b = 3;
  }
  S.nodes[3].x = -501;
  assert.equal(settleWallGesture(S, before).ok, true);
  assert.equal(S.wallEditProposal, null);
  assert.equal(S.nodes[3].x, -501);
});

test("only the owners of the anchored ends trigger a corner distance repair", () => {
  for (const owner of [1,2,3]) {
    plan();
    S.wallCons = [{id:9,type:"dist",value:350,hold:"a",
      a:{k:"node",id:"n0",wall:1,end:"a"},b:{k:"node",id:"n2",wall:2,end:"b"}}];
    S.walls[2].a = 0;
    const before = structuredClone(S.spatial);
    const node = S.nodes[S.walls[owner-1].b];
    node.z++;
    assert.ok(settleWallGesture(S,before).ok);
    assert.equal(!!S.wallEditProposal,owner !== 3);
  }
});

test("an old mismatch asks only when the dragged wall belongs to it", () => {
  let before = plan();
  assert.equal(conSatisfied(S.wallCons[0]), false);
  S.nodes[5].z = 320;
  assert.equal(settleWallGesture(S, before).ok, true);
  assert.ok(!S.wallEditProposal, "a drag elsewhere is simply done");
  assert.equal(S.nodes[5].z, 320);
  assert.deepEqual([S.nodes[2].x, S.nodes[2].z], [0, 300]);

  before = plan();
  S.nodes[2].z = 320;
  assert.equal(settleWallGesture(S, before).ok, true);
  assert.ok(S.wallEditProposal, "a drag of its own wall offers the repair");
  assert.deepEqual([S.nodes[2].x, S.nodes[2].z], [0, 320]);
});
