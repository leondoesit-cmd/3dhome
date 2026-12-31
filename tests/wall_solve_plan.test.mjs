import { ownerHome, withOwnerHome } from "./helpers/owner_home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { splitWallAtNode } from "../js/room_graph.js";
import { planWallEdit, commitWallEdit, planWallBreak } from "../js/wall_solve_plan.js";
import { faceGap, planAlignWall } from "../js/wall_face_measure.js";
import { settleWallGesture, offerWallEdit } from "../js/wall_edit_proposal.js";
import { addDistance, addJointAngle, addFixed, nodeAnchor, solveWallCons, setConReport,
  setConSuppressed, angleConflicts } from "../js/wall_constraints.js";
import { syncLocks, syncClears, jointWarnings } from "../js/constraint_engine.js";
import { wallGeom, jointInfo, wallClearLength } from "../js/geometry.js";
import { angleSectorAtNode, sectorAngle, conError, rememberWallSolve } from "../js/wall_constraints.js";

const real = () => ownerHome("BE_real");
const wall = (id, a, b) => ({ id, a, b, thickness: 10, height: 270 });
const node = ([x, z]) => ({ x, z });
function load(nodes, walls) {
  Object.assign(S, { nodes: nodes.map(node), walls, items: [], openings: [], markers: [], roomMeta: {},
    wallCons: [], roomCons: [], planVars: [], idc: 100, interiorDims: true });
  syncClears();
  syncLocks();
}
function traced() {
  const nodes = [[0,0],[402,2],[801,-1],[1203,3],[1200,398],[1204,702],[803,699],[798,401],
    [401,403],[399,701],[1,698],[-2,399]];
  const edges = [[0,1],[1,2],[2,3],[3,4],[4,5],[5,6],[6,9],[9,10],[10,11],[11,0],
    [11,8],[8,7],[7,4],[1,8],[8,9],[2,7],[7,6]];
  load(nodes, edges.map(([a,b], i) => ({ ...wall(i+1,a,b), thickness: i < 10 ? 20 : 10 })));
}

test("C37. Exact Break names the opening centre rule that the cut would break",()=>{
  load([[0,0],[300,0]],[wall(1,0,1)]);
  S.openings.push({id:2,wall:1,type:"door",width:80,s:150});
  S.wallCons.push({id:3,type:"openCentre",opening:2});
  const plan = planWallBreak(S,{wall:1,end:"a",distance:60});
  assert.equal(plan.ok,false);
  assert.equal(plan.relation?.type,"openCentre");
});

test("C37. Graph split reports the rule and restores the wall",()=>{
  load([[0,0],[300,0],[60,0]],[wall(1,0,1)]);
  S.openings.push({id:2,wall:1,type:"door",width:80,s:150});
  S.wallCons.push({id:3,type:"openCentre",opening:2});
  const before = JSON.stringify(S.spatial);
  const result = splitWallAtNode(S,S.walls[0],2);
  assert.equal(result?.relation?.type,"openCentre");
  assert.equal(JSON.stringify(S.spatial),before);
});

test("M44. A locked door can transfer to the locked tail at the same world station",()=>{
  load([[0,0],[300,0],[60,0]],[{...wall(1,0,1),locked:true}]);
  const door = {id:2,wall:1,type:"door",width:80,s:150,locked:true};
  S.openings.push(door);
  const tail = splitWallAtNode(S,S.walls[0],2);
  assert.ok(tail?.locked && S.walls[0].locked);
  assert.equal(door.wall,tail.id);
  assert.equal(door.s,90);
  assert.equal(door.width,80);
  assert.equal(door.locked,true);
});

for (const [width,cut] of [[80,60],[120,90]]) {
  test(`M44. Graph split restores locked opening width ${width} at cut ${cut}`,()=>{
    load([[0,0],[300,0],[cut,0]],[wall(1,0,1)]);
    S.openings.push({id:2,wall:1,type:"door",width,s:80,locked:true});
    const before = JSON.stringify(S.spatial);
    assert.equal(splitWallAtNode(S,S.walls[0],2),null);
    assert.equal(JSON.stringify(S.spatial),before);
  });
}
function nudge(state, id, dx, dz) {
  const w = state.walls.find(w => w.id === id);
  return { activeWalls: [id], move: [w.a, w.b].map(node => ({
    node, x: state.nodes[node].x + dx, z: state.nodes[node].z + dz,
  })) };
}

for (const kind of ["angles", "dims", "both"]) {
  for (const [dx,dz] of [[0,6],[-6,0],[0,-6],[6,0]]) {
    test(`traced room ${kind} ${dx},${dz} stays local and joined`, () => {
      traced();
      if (kind !== "angles") for (const id of [11,12,13,16])
        addDistance({ k: "wall", id, end: "a" }, { k: "wall", id, end: "b" }, null, "a");
      if (kind !== "dims") for (const [n,a,b] of [[7,17,13],[7,12,16],[8,14,11],[4,4,13],[6,6,17],[5,5,6],[9,15,7]])
        addJointAngle(nodeAnchor(n), a, b, null);
      solveWallCons();
      const before = JSON.stringify(S.spatial);
      const edit = nudge(S, 6, dx, dz);
      const plan = planWallEdit(S, edit);
      assert.equal(JSON.stringify(S.spatial), before);
      assert.equal(plan.ok,kind === "dims");
      assert.deepEqual(plan.walls.filter(w=>w.moved).map(w => w.id), [5,6,7,17]);
      assert.deepEqual(plan.nodes.map(n => n.index), [5,6]);
      assert.equal(plan.splitJoints.length, 0);
      if (!plan.ok) {
        assert.equal(commitWallEdit(plan),false);
        assert.ok(plan.broken.every(h=>h.kind==="wall"));
        assert.ok(commitWallEdit(planWallEdit(S,edit,{releases:plan.broken})));
      } else assert.ok(commitWallEdit(plan));
      const drawn = JSON.stringify(S.spatial);
      assert.equal(S.nodes.length, 12);
      assert.equal(solveWallCons({ nodes: [5,6] }).moved, 0);
      assert.equal(solveWallCons().moved, 0);
      assert.equal(JSON.stringify(S.spatial), drawn);
      assert.equal(plan.newlyUnresolved.length > 0, kind !== "dims");
    });
  }
}

test("200 seeded plans keep every untouched record byte-identical", () => {
  let seed = 652;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2**32;
  for (let k = 0; k < 200; k++) {
    const count = 5 + Math.floor(rnd() * 10);
    const nodes = Array.from({length: count}, (_, i) => ({ x: i*90, z: rnd()*100 }));
    const walls = nodes.slice(1).map((_,i) => wall(i+1,i,i+1));
    const state = { nodes, walls, wallCons: [], items: [], openings: [] };
    const id = 1 + Math.floor(rnd() * walls.length);
    const edit = nudge(state, id, rnd()*10 - 5, rnd()*10 - 5);
    const old = structuredClone(state);
    const plan = planWallEdit(state, edit);
    assert.deepEqual(state, old);
    assert.ok(commitWallEdit(plan));
    assert.equal(nodes.length, count);
    for (const [i,w] of walls.entries()) {
      if (Math.abs(w.id-id) > 1) assert.equal(JSON.stringify(w), JSON.stringify(old.walls[i]));
      assert.deepEqual([w.a,w.b], [i,i+1]);
    }
    for (const [i,n] of nodes.entries()) if (i !== id && i !== id-1) assert.deepEqual(n, old.nodes[i]);
  }
});

test("T joint, curve, pinned and explicitly anchored endpoints, disconnected flat and door", () => {
  load([[0,0],[100,0],[200,0],[100,150],[500,0],[600,0]], [
    wall(1,0,1), wall(2,1,2), { ...wall(3,1,3), geometry: { type: "arc", bulge: 0.2 } }, wall(4,4,5)]);
  S.openings = [{ id: 6, type: "door", wall: 2, s: 80, width: 40 }];
  addDistance(nodeAnchor(4), nodeAnchor(5), 130);
  const edit = { move: [{node:1,x:115,z:0}], activeWalls:[1] };
  assert.equal(planWallEdit(S, edit, { anchored: [3] }).ok, false);
  const original = JSON.stringify(S.walls[3]);
  const p = planWallEdit(S, edit, { mode: "whole" });
  assert.deepEqual(p.walls.map(w=>w.id), [1,2,3]);
  assert.deepEqual(p.unresolved.before, p.unresolved.after);
  assert.deepEqual(p.newlyUnresolved, []);
  assert.equal(p.openings[0].to.s, 65);
  assert.ok(commitWallEdit(p));
  assert.equal(JSON.stringify(S.walls[3]), original);
  assert.equal(S.walls[2].geometry.bulge, 0.2);
  assert.equal(S.nodes.length, 6);
  assert.equal(planWallEdit(S, { move: [{node:1,x:170,z:0}] }).reason, "openingTooWide");
  addFixed(nodeAnchor(1));
  assert.equal(planWallEdit(S, { move: [{node:1,x:120,z:0}] }).reason, "pinned");
});

test("a held item follows in the preview, and a neighbour door is clamped only on commit", () => {
  load([[0,0],[300,0],[300,200]], [wall(1,0,1), wall(2,1,2)]);
  S.items = [{id:3, type:"box", x:100,z:25, w:40,d:40,h:80,rot:0,hold:{wall:1,side:1,gap:0}}];
  S.openings = [{id:4, type:"door", wall:2, s:160, width:80}];
  const before = JSON.stringify(S.spatial);
  const p = planWallEdit(S,nudge(S,1,0,10));
  assert.equal(JSON.stringify(S.spatial),before);
  assert.equal(p.items[0].to.z,35);
  assert.equal(p.openings[0].to.s,150);
  assert.ok(commitWallEdit(p));
  assert.equal(S.items[0].z,35);
  assert.equal(S.openings[0].s,150);
});

test("stale and reused proposals cannot overwrite another edit", () => {
  traced();
  const edit = nudge(S, 6, 0, 6);
  const stale = planWallEdit(S, edit);
  S.walls[0].color = 42;
  assert.equal(commitWallEdit(stale), false);
  const p = planWallEdit(S, edit);
  p.nodes[0].to.z = 33;
  assert.ok(commitWallEdit(p));
  assert.equal(S.nodes[5].z, 708);
  assert.equal(commitWallEdit(p), false);
});

test("square preview, numeric inspector inputs and rejected wider proposals", () => {
  load([[0,0],[200,0],[-7,50],[-120,50]], [wall(1,0,1),wall(2,0,2),wall(3,2,3)]);
  const before = JSON.stringify(S.spatial);
  const preview = planWallEdit(S, { square: {node:0, walls:[1,2]} });
  assert.ok(preview.ok);
  assert.deepEqual(preview.walls.filter(w=>w.moved).map(w => w.id),[2,3]);
  assert.equal(JSON.stringify(S.spatial), before);
  assert.ok(commitWallEdit(preview));
  assert.equal(S.nodes.length, 4);
  assert.ok(Math.abs(S.nodes[2].x) < 1e-7);
  for (const input of [{angle:10},{length:230},{thickness:18}]) {
    const edit = planWallEdit(S, { input: { id:1, end:"b", ...input } });
    if (input.thickness) {
      assert.equal(edit.ok,false);
      assert.ok(commitWallEdit(planWallEdit(S,{input:{id:1,end:"b",...input}},{releases:edit.broken})));
    } else assert.ok(commitWallEdit(edit),edit.reason);
    assert.equal(S.nodes.length,4);
  }
  assert.equal(S.walls[0].thickness,18);
});

test("a later edit invalidates every pending decision", withOwnerHome, () => {
  const original = real();
  Object.assign(S, structuredClone(original));
  S.nodes[10].z += 10;
  S.nodes[23].z += 10;
  const local = settleWallGesture(S,original);
  const proposal = offerWallEdit(S,local);
  assert.ok(proposal);
  S.walls[0].height++;
  assert.equal(proposal.accept(),false);
  assert.equal(S.wallEditProposal,null);
  assert.equal(proposal.cancel(),false);
});

test("BE_real idle solves are byte-identical, including the slightly different bearings of W647", withOwnerHome, () => {
  Object.assign(S, real());
  const saved = JSON.stringify(S.spatial);
  for (let i = 0; i < 30; i++) {
    assert.equal(solveWallCons().moved, 0);
    assert.equal(JSON.stringify(S.spatial), saved);
  }
  S.wallCons[0].value += 1;
  assert.deepEqual(angleConflicts(), [{ wall: 647, ids: [697,698] }]);
  assert.equal(solveWallCons().moved, 0);
  setConReport(697, true);
  assert.deepEqual(angleConflicts(), []);
  setConSuppressed(698, true);
  assert.equal(S.nodes.length, 37);
});

test("W652 10 cm, driving and reference, with a separate wider decision", withOwnerHome, () => {
  for (const report of [false,true]) {
    const original = real();
    Object.assign(S, structuredClone(original));
    if (report) for (const c of S.wallCons) setConReport(c.id, true);
    const edit = nudge(S, 652, 0, 10);
    for (const m of edit.move) Object.assign(S.nodes[m.node], {x:m.x,z:m.z});
    const p = settleWallGesture(S, original);
    assert.deepEqual(p.walls.map(w => w.id), [625,627,652,654]);
    assert.deepEqual(p.newlyUnresolved, report ? [] : [700]);
    assert.equal(S.nodes.length, 37);
    if (report) assert.equal(S.wallEditProposal, null);
    else {
      assert.equal(p.ok,false);
      assert.equal(S.nodes[23].z,original.nodes[23].z);
      assert.ok(commitWallEdit(planWallEdit(S,edit,{releases:p.broken})));
      assert.equal(S.nodes[23].z, original.nodes[23].z+10);
    }
  }
});

test("a diagonal reference measures without driving, and the corner stays a note, not a warning", () => {
  load([[0,0],[100,0],[100,100]], [wall(1,0,1),wall(2,0,2)]);
  const c = addJointAngle(nodeAnchor(0),1,2,90,{report:true});
  assert.equal(c.value,45);
  assert.deepEqual(jointWarnings().filter(w => w.kind === "angle").map(w => w.class), ["oblique"]);
  S.nodes[2].z = 200;
  const nodes = JSON.stringify(S.nodes);
  solveWallCons();
  assert.equal(JSON.stringify(S.nodes),nodes);
  assert.ok(c.value > 60);
});

test("face gap accounts for layer stack, opposing normals, a taper and missing overlap", () => {
  const state = { nodes: [[0,0],[100,0],[100,100],[0,100]].map(node),
    walls: [{ ...wall(1,0,1), loc:"face", dimSide:1, layers:[{thickness:4},{thickness:12,main:true}] },
      wall(2,2,3)] };
  const before = JSON.stringify(state);
  assert.equal(faceGap(state,1,2),95);
  assert.equal(JSON.stringify(state),before);
  state.nodes[2].z = 110;
  const range = faceGap(state,1,2);
  assert.ok(range.max > range.min);
  assert.ok(faceGap(state,1,2,50) > range.min);
  state.nodes[2].x += 200;
  state.nodes[3].x += 200;
  assert.equal(faceGap(state,1,2),null);
});

test("face alignment of W652 leaves the three adjoining walls untouched", withOwnerHome, () => {
  Object.assign(S,real());
  const plan = planAlignWall(S,652,625,{by:"face",side:-1});
  assert.deepEqual(plan.walls.map(w=>w.id),[652]);
  assert.equal(plan.nodes.length,0);
  assert.ok(commitWallEdit(plan));
  assert.ok(Math.abs(wallGeom(S.walls.find(w=>w.id===652)).a.z - 395) < 0.1);
});

test("only the explicit split option adds a joint and previews its new segment", () => {
  load([[0,0],[200,0]], [wall(1,0,1)]);
  const target = { x:0,z:15 };
  assert.equal(planAlignWall(S,1,target).splitJoints.length,0);
  const p = planAlignWall(S,1,target,{split:{at:90}});
  assert.equal(p.splitJoints.length,1);
  assert.equal(S.nodes.length,2);
  assert.ok(commitWallEdit(p));
  assert.equal(S.nodes.length,3);
  assert.equal(S.walls[0].b,S.walls[1].a);
  assert.equal(S.nodes[1].z,0);
  assert.equal(wallGeom(S.walls[0]).a.z - S.walls[0].thickness / 2,15);
});

test("18.1 endpoint and midpoint edits retain the original dimension anchors and node objects", async () => {
  const {fitWallClearLength, setWallThicknessPreservingClear} = await import("../js/constraint_engine.js");
  for (const end of ["b", "mid"]) {
    load([[0,0],[150,0]], [wall(1,0,1)]);
    const ref = addDistance(nodeAnchor(0), nodeAnchor(1), null, "a");
    setConReport(ref.id, true);
    const corners = S.nodes.slice();
    const ids = corners.map(n => n.vid);
    const edit = planWallEdit(S, {input:{id:1, length:180, end}});
    assert.ok(commitWallEdit(edit));
    assert.deepEqual(S.nodes.map(n => n.vid), ids);
    assert.equal(ref.value, 180);
    fitWallClearLength(S.walls[0], 190, end);
    setWallThicknessPreservingClear(S.walls[0], 20, end);
    corners.forEach((n,i) => assert.equal(S.nodes[i], n));
    assert.deepEqual(S.nodes.map(n => n.vid), ids);
  }
});

test("18.4 a driving dimension cannot rewrite an explicit neighbouring lock", () => {
  load([[0,0],[100,0],[100,100]], [wall(1,0,1), {...wall(2,1,2), lock:true}]);
  const c = addDistance(nodeAnchor(0), nodeAnchor(1), 100, "a");
  const before = structuredClone(S.walls[1]);
  const plan = planWallEdit(S, {dimension:{id:c.id,value:200}}, {mode:"whole"});
  assert.equal(commitWallEdit(plan), false);
  assert.deepEqual(S.walls[1], before);
});

test("18.4 a driving length updates a neighbour's automatic hold", () => {
  load([[0,0],[100,0],[100,100]], [wall(1,0,1),wall(2,1,2)]);
  const c = addDistance(nodeAnchor(0),nodeAnchor(1),100,"a");
  const edit = {dimension:{id:c.id,value:200}};
  assert.equal(planWallEdit(S,edit,{mode:"whole"}).ok,true);
  assert.equal(S.walls[1].lock,undefined);
  assert.ok(commitWallEdit(planWallEdit(S,edit,{mode:"whole"})));
  assert.equal(S.walls[0].lockL,200);
});

test("18.1 welding preserves the kept vertex and transfers protections", async () => {
  const {mergeAnchorNodes} = await import("../js/wall_constraints.js");
  load([[0,0],[100,0],[100,0],[200,0]],[wall(1,0,1),wall(2,2,3)]);
  const ref = addDistance(nodeAnchor(2),nodeAnchor(3),100,"a");
  const keep = S.nodes[1];
  Object.assign(S.nodes[2],{locked:true,pinned:true,fixed:true});
  mergeAnchorNodes(1,2);
  assert.equal(ref.a.id,keep.vid);
  assert.equal(keep.locked,true);
  assert.equal(keep.pinned,true);
  assert.equal(keep.fixed,true);
});

test("18.13 clamping cannot introduce a door overlap, but stacked windows fit", withOwnerHome, () => {
  load([[0,0],[400,0]], [wall(1,0,1)]);
  S.openings = [100,300].map((s,i)=>({id:i+2,wall:1,type:"door",s,width:80,height:200}));
  const edit = {input:{id:1,end:"b",length:150}};
  assert.equal(planWallEdit(S,edit).ok,false);
  Object.assign(S.openings[1],{type:"window",sill:200,height:40});
  assert.ok(planWallEdit(S,edit).ok);
});

for (const accept of [true,false]) test(accept ? "18.2 accepting a saved gesture" : "18.8 keeping a gesture", withOwnerHome, async () => {
  const {markSaved,isDirty} = await import("../js/persist.js");
  {
    const original = real();
    Object.assign(S, structuredClone(original));
    S.nodes[10].z += 10;
    S.nodes[23].z += 10;
    const local = settleWallGesture(S,original);
    const edit = nudge(S,652,0,10);
    offerWallEdit(S,planWallEdit(S,edit,{releases:local.broken}),{local});
    markSaved();
    if (accept) {
      assert.ok(S.wallEditProposal.accept());
      assert.ok(isDirty());
    } else {
      assert.ok(S.wallEditProposal.keepLocal());
      const saved = JSON.stringify(S.spatial);
      assert.equal(solveWallCons().moved,0);
      assert.equal(JSON.stringify(S.spatial),saved);
    }
  }
});

import { addOpeningFromCorner } from "../js/wall_constraints.js";
import { addRoomArea, roomAreaM2 } from "../js/room_cons.js";
import { detectRooms } from "../js/geometry.js";

for (const locked of [false, true]) {
  test(`opening distance refuses ${locked ? "locked motion" : "new overlap"}`, () => {
    load([[0,0],[400,0]], [wall(1,0,1)]);
    S.openings = [100,300].map((s,i) => ({id:i+2, wall:1, s, type:"door", width:80}));
    S.openings[0].locked = locked;
    const c = addOpeningFromCorner(2, "a", 100);
    const plan = planWallEdit(S, {dimension:{id:c.id, value:300}});
    assert.equal(plan.reason, locked ? "lockedOpening" : "openingOverlap");
    assert.equal(commitWallEdit(plan), false);
    assert.equal(S.openings[0].s, 100);
  });
}

for (const layer of ["structure","user","neighbour"]) {
  test(`numeric wall edits respect ${layer} locks`, () => {
    const state = {
      nodes: [[0,0],[400,0],[400,300]].map(node),
      walls: [wall(1,0,1),{...wall(2,1,2),lock:false}],
      layers: {structure:{locked:layer === "structure"}},
      workspace: {userLayers:[{id:"private", locked:true}]},
    };
    if (layer === "user") state.walls[0].ulayer = "private";
    if (layer === "neighbour") state.walls[1].ulayer = "private";
    const plan = planWallEdit(state, {input:{id:1, length:500, end:"b"}});
    assert.equal(plan.reason, layer === "structure" ? "layerLocked" : "wallLocked");
    assert.equal(commitWallEdit(plan), false);
    assert.equal(state.nodes[1].x, 400);
  });
}

test("square preview reports a swinging door and the broken room requirement", () => {
  load([[0,0],[400,0],[440,300],[0,300]], [wall(1,0,1),wall(2,1,2),wall(3,2,3),wall(4,3,0)]);
  const key = detectRooms()[0].key;
  const c = addRoomArea(key, roomAreaM2(key), "exact");
  S.openings = [{id:9,wall:2,s:150,width:80,type:"door"}];
  const plan = planWallEdit(S, {square:{node:1,walls:[1,2]}});
  assert.equal(plan.ok,false);
  assert.equal(commitWallEdit(plan),false);
  assert.deepEqual(plan.newlyUnresolved, [c.id]);
  assert.deepEqual(plan.newlyUnresolvedRequirements, [{id:c.id,kind:"room",room:key,type:"roomArea"}]);
  assert.equal(plan.openings[0].id, 9);
  assert.ok(Math.abs(plan.openings[0].moved - 19.87) < 0.1);
});

test("a rotation about the door centre reports its direction change", () => {
  load([[0,0],[400,0]], [wall(1,0,1)]);
  S.openings = [{id:9,wall:1,s:200,width:80,type:"door"}];
  const plan = planWallEdit(S, {input:{id:1,angle:90,end:"mid"}});
  assert.ok(plan.ok);
  assert.equal(plan.openings[0].id,9);
  assert.ok(plan.openings[0].moved < 1e-8);
  assert.equal(plan.openings[0].turned,true);
});

import {wallEditCurrent} from "../js/wall_solve_plan.js";
import {wallTangentAt} from "../js/geometry.js";

for (const s of [100,200]) {
  test("20.2 locked door cannot rotate at station " + s, () => {
    load([[0,0],[400,0]], [wall(1,0,1)]);
    S.openings = [{id:9,wall:1,s,width:80,type:"door",locked:true}];
    const plan = planWallEdit(S, {input:{id:1,angle:90,end:"mid"}});
    assert.equal(plan.reason,"lockedOpening");
    assert.equal(commitWallEdit(plan),false);
  });
}

test("20.4 wall preview expires across identical options", () => {
  const state = {
    nodes:[[0,0],[400,0]].map(node), walls:[wall(1,0,1)],
    workspace:{documentKey:"home",activeFloor:"g",designOption:{active:"A"}},
  };
  const plan = planWallEdit(state,{input:{id:1,length:420,end:"b"}});
  assert.ok(wallEditCurrent(plan));
  state.workspace.designOption.active = "B";
  assert.equal(wallEditCurrent(plan),false);
});

function trapezoid() {
  load([[0,0],[400,0],[440,300],[0,300]], [wall(1,0,1),wall(2,1,2),wall(3,2,3),wall(4,3,0)]);
}

test("Square, Set Angle and warnings measure the same outgoing tangents", () => {
  for (const reverse of [false,true]) {
    const arc = reverse ? {...wall(2,2,1),bulge:0.2} : {...wall(2,1,2),bulge:-0.2};
    const reset = () => load([[0,0],[400,0],[440,300]],[
      {...wall(1,0,1),lock:false}, {...arc,lock:false}
    ]);
    reset();
    const square = planWallEdit(S,{square:{node:1,walls:[1,2]}});
    assert.ok(commitWallEdit(square));
    const sector = angleSectorAtNode(1);
    assert.ok(Math.abs(sectorAngle(sector)-90)<1e-7,sectorAngle(sector));
    assert.equal(jointWarnings().some(w => w.kind === "angle"),false);
    reset();
    const set = planWallEdit(S,{jointAngle:{sector:angleSectorAtNode(1),value:90}}, {mode:"whole"});
    assert.ok(commitWallEdit(set),set.reason);
    const gap = jointInfo(1).gaps[0].deg;
    assert.ok(Math.abs(gap-90)<1e-7,gap);
    assert.ok(Math.abs(sectorAngle(angleSectorAtNode(1))-90)<1e-7);
  }
});

test("remembering a saved chord dimension reports the difference without moving nodes", () => {
  load([[0,0],[400,0],[400,300]],[wall(1,0,1),{...wall(2,1,2),bulge:-0.2}]);
  const dimension = addJointAngle(nodeAnchor(1),2,1,90);
  const before = structuredClone(S.nodes);
  rememberWallSolve();
  assert.deepEqual(S.nodes,before);
  assert.equal(dimension.value,90);
  assert.equal(solveWallCons().passes,0);
  assert.deepEqual(S.nodes,before);
  assert.ok(Math.abs(conError(dimension)-22.619864948)<1e-7);
});

test("20.6 square reports usable area in square centimetres", () => {
  trapezoid();
  const key = detectRooms()[0].key;
  const before = roomAreaM2(key);
  const plan = planWallEdit(S, {square:{node:1,walls:[1,2]}});
  assert.ok(commitWallEdit(plan));
  assert.equal(plan.rooms[0].areaFrom, before * 10000);
  assert.equal(plan.rooms[0].areaTo, roomAreaM2(key) * 10000);
});

test("20.6 an already broken wall requirement cannot hide a room requirement", () => {
  trapezoid();
  const key = detectRooms()[0].key;
  const c = addRoomArea(key,roomAreaM2(key),"exact");
  const dim = addDistance(nodeAnchor(0),nodeAnchor(1),null,"a");
  dim.id = c.id;
  dim.value = 900;
  const plan = planWallEdit(S, {square:{node:1,walls:[1,2]}});
  assert.deepEqual(plan.unresolved.before,[c.id]);
  assert.deepEqual(plan.unresolved.after,[c.id,c.id]);
  assert.deepEqual(plan.newlyUnresolvedRequirements,[{id:c.id,kind:"room",room:key,type:"roomArea"}]);
});

test("20.6 widening a gesture compares the original and final requirements by kind", () => {
  trapezoid();
  const key = detectRooms()[0].key;
  const c = addRoomArea(key,roomAreaM2(key),"exact");
  const dim = addDistance(nodeAnchor(0),nodeAnchor(1),null,"a");
  dim.id = c.id;
  dim.value = 900;
  const original = {nodes:structuredClone(S.nodes)};
  S.nodes[2].x = 400;
  const local = settleWallGesture(S,original);
  assert.equal(local.ok,false);
  assert.deepEqual(local.newlyUnresolved,[c.id]);
  assert.deepEqual(local.broken,[{id:c.id,kind:"room",room:key,type:"roomArea"}]);
  S.wallEditProposal = null;
});

test("a saved tangent mismatch requires consent even on the dragged wall", () => {
  load([[0,0],[400,0],[0,300]], [wall(1,0,1),wall(2,0,2)]);
  S.walls[0].bulge = 0.2;
  const c = addJointAngle(nodeAnchor(0),1,2,90);
  const original = structuredClone(S.spatial);
  S.nodes[2].z = 301;
  const local = settleWallGesture(S,original);
  assert.equal(S.nodes[2].x,0);
  assert.equal(S.nodes[2].z,301);
  assert.deepEqual(local.unresolved.after,[c.id]);
  assert.deepEqual(S.wallEditProposal.whole.unresolved.after,[]);
  assert.ok(S.wallEditProposal.accept());
  assert.ok(Math.abs(conError(c)) < 1e-6);
});

test("a saved equal-angle mismatch cannot drive the second corner", async () => {
  const {addEqualAngle} = await import("../js/wall_constraints.js");
  load([[0,0],[400,0],[0,300],[500,0],[900,0],[500,300]],
    [wall(1,0,1),wall(2,0,2),wall(3,3,4),wall(4,3,5)]);
  S.walls[0].bulge = 0.2;
  const c = addEqualAngle({joint:nodeAnchor(0),w1:1,w2:2},{joint:nodeAnchor(3),w1:3,w2:4});
  rememberWallSolve();
  const original = structuredClone(S.spatial);
  S.nodes[5].z = 301;
  settleWallGesture(S,original);
  assert.equal(S.nodes[5].x,500);
  assert.equal(S.nodes[5].z,301);
  assert.ok(S.wallEditProposal.keepLocal());
  assert.equal(solveWallCons({nodes:[3,4,5]}).moved,0);
  assert.ok(conError(c)>20);
});

test("a met angle within tolerance still drives a whole solve", () => {
  load([[0,0],[400,0],[0,300]], [wall(1,0,1),wall(2,0,2)]);
  S.walls[1].lock = false;
  const c = addJointAngle(nodeAnchor(0),1,2,90.1);
  const plan = planWallEdit(S,{move:[{node:2,x:20,z:300}]},{mode:"whole"});
  assert.ok(commitWallEdit(plan),plan.reason);
  assert.ok(conError(c)<1e-7);
});

test("old distances stay reported across typed lengths and subsequent scoped solves", () => {
  load([[0,0],[400,0]], [wall(1,0,1)]);
  S.walls[0].lock = false;
  const c = addDistance(nodeAnchor(0),nodeAnchor(1),500,"a");
  rememberWallSolve();
  const plan = planWallEdit(S,{input:{id:1,length:420,end:"b"}},{mode:"whole"});
  assert.ok(commitWallEdit(plan),plan.reason);
  assert.equal(S.nodes[1].x,420);
  assert.deepEqual(plan.unresolved.after,[c.id]);
  assert.equal(solveWallCons({nodes:[0,1]}).moved,0);
  const edit = {dimension:{id:c.id,value:510}};
  assert.ok(commitWallEdit(planWallEdit(S,edit,{mode:"whole"})));
  assert.equal(S.nodes[1].x,510);
});

test("Set Angle preserves a CAD quarter arc", () => {
  load([[0,-400],[0,0],[200,200]], [wall(1,0,1),wall(2,1,2)]);
  S.walls[1].geometry = {type:"arc",center:{x:0,z:200},radius:200,clockwise:false};
  S.walls[1].lock = false;
  const sector = {joint:nodeAnchor(1),w1:1,w2:2};
  const plan = planWallEdit(S,{jointAngle:{sector,value:120}}, {mode:"whole"});
  assert.ok(commitWallEdit(plan),plan.reason);
  assert.ok(Math.abs(wallGeom(S.walls[1]).curve.sweep-Math.PI/2)<1e-8);
  assert.ok(Math.abs(sectorAngle(sector)-120)<1e-7);
});

test("a connected direct angle solve keeps the imported arc length and sweep", async () => {
  const {setJointAngleTarget} = await import("../js/wall_constraints.js");
  load([[0,-400],[0,0],[200,200]], [wall(1,0,1),wall(2,1,2)]);
  const w = S.walls[1];
  w.geometry = {type:"arc",center:{x:0,z:200},radius:200,clockwise:false};
  w.lock = false;
  w.clearL = wallClearLength(w);
  const sector = {joint:nodeAnchor(1),w1:1,w2:2};
  const c = setJointAngleTarget(sector,120);
  solveWallCons();
  assert.ok(conError(c)<1e-7);
  assert.ok(Math.abs(wallGeom(w).curve.sweep-Math.PI/2)<1e-8);
  assert.ok(Math.abs(wallClearLength(w)-w.clearL)<0.3);
});

test("an explicit angle does not also impose an old wrong length", async () => {
  const {setJointAngleTarget} = await import("../js/wall_constraints.js");
  load([[0,0],[400,0],[0,300]], [wall(1,0,1),wall(2,0,2)]);
  const w = S.walls[1];
  w.lock = false;
  w.clearL = 500;
  rememberWallSolve();
  const c = setJointAngleTarget({joint:nodeAnchor(0),w1:1,w2:2},120);
  solveWallCons();
  assert.ok(conError(c)<1e-7);
  assert.ok(wallGeom(w).L<320);
  assert.equal(w.clearL,500);
});

test("a typed length can move a neighbour with an old bad lock without repairing it", () => {
  load([[0,0],[400,0],[400,300]], [wall(1,0,1),wall(2,1,2)]);
  const w = S.walls[1];
  w.lock = true;
  w.lockAng = 70;
  w.lockL = 500;
  w.lockClearL = 500;
  w.clearL = 500;
  const plan = planWallEdit(S,{input:{id:1,length:420,end:"b"}});
  assert.ok(commitWallEdit(plan),plan.reason);
  assert.ok(Math.abs(wallClearLength(S.walls[0])-420)<0.3);
  assert.equal(S.nodes[2].x,400);
  assert.equal(w.lockL,500);
  assert.equal(w.lockAng,70);
});

test("a direct solve refuses a coincident end of a centre arc atomically", async () => {
  const {addCoincident} = await import("../js/wall_constraints.js");
  load([[0,0],[200,200]], [wall(1,0,1)]);
  S.walls[0].geometry = {type:"arc",center:{x:0,z:200},radius:200,clockwise:false};
  addCoincident(nodeAnchor(0),nodeAnchor(1),"a");
  const before = structuredClone(S.spatial);
  const result = solveWallCons();
  assert.equal(result.reason,"squareBlocked");
  assert.deepEqual(S.spatial,before);
});

test("a centre-defined arc follows an equal angle and a drag", async () => {
  const {addEqualAngle} = await import("../js/wall_constraints.js");
  load([[0,0],[400,0],[0,300],[500,0],[900,0],[700,200]],
    [wall(1,0,1),wall(2,0,2),wall(3,3,4),wall(4,3,5)]);
  const w = S.walls[3];
  w.geometry = {type:"arc",center:{x:500,z:200},radius:200,clockwise:false};
  w.lock = false;
  const c = addEqualAngle({joint:nodeAnchor(0),w1:1,w2:2},{joint:nodeAnchor(3),w1:3,w2:4});
  assert.ok(commitWallEdit(planWallEdit(S,{constraintId:c.id},{mode:"whole"})));
  assert.ok(conError(c)<1e-7);
  assert.ok(Math.abs(wallGeom(w).curve.sweep-Math.PI/2)<1e-8);
  S.wallCons = [];
  const original = structuredClone(S.spatial);
  S.nodes[5].z += 5;
  assert.ok(settleWallGesture(S,original).ok);
  assert.ok(Math.abs(wallGeom(w).curve.sweep-Math.PI/2)<1e-8);
});

test("a typed length and a rigid translation retain a centre arc", () => {
  load([[0,0],[200,200]], [wall(1,0,1)]);
  const w = S.walls[0];
  w.geometry = {type:"arc",center:{x:0,z:200},radius:200,clockwise:false};
  w.lock = false;
  const length = planWallEdit(S,{input:{id:1,length:350,end:"b"}});
  assert.ok(commitWallEdit(length),length.reason);
  assert.ok(Math.abs(wallGeom(w).L-350)<0.3);
  assert.ok(Math.abs(wallGeom(w).curve.sweep-Math.PI/2)<1e-8);
  const center = {...w.geometry.center};
  assert.ok(commitWallEdit(planWallEdit(S,nudge(S,1,5,12))));
  assert.ok(Math.abs(w.geometry.center.x-center.x-5)<1e-8);
  assert.ok(Math.abs(w.geometry.center.z-center.z-12)<1e-8);
  const lost = planWallEdit(S,{move:[{node:1,x:S.nodes[0].x,z:S.nodes[0].z}]});
  assert.equal(lost.reason,"squareBlocked");
  assert.equal(commitWallEdit(lost),false);
});

test("Square rotates a centre-defined arm about its joint", () => {
  trapezoid();
  S.walls[1].geometry = {type:"arc",center:{x:1170,z:50},clockwise:true};
  const sweep = wallGeom(S.walls[1]).curve.sweep;
  const plan = planWallEdit(S,{square:{node:1,walls:[1,2]}});
  assert.ok(commitWallEdit(plan),plan.reason);
  assert.ok(Math.abs(plan.angleTo-90)<1e-7);
  assert.ok(Math.abs(wallGeom(S.walls[1]).curve.sweep-sweep)<1e-8);
});

for (const index of [0,1]) {
  test("20.6 true tangent square with curved arm " + index, () => {
    trapezoid();
    S.walls[index].bulge = -0.2;
    const angle = () => {
      const a = wallTangentAt(S.walls[0],wallGeom(S.walls[0]).L);
      const b = wallTangentAt(S.walls[1],0);
      return Math.acos(-a.x*b.x-a.z*b.z) * 180/Math.PI;
    };
    const before = angle();
    const plan = planWallEdit(S,{square:{node:1,walls:[1,2]}});
    assert.ok(commitWallEdit(plan),plan.reason);
    assert.ok(Math.abs(angle()-90)<1e-7, String(angle()));
    assert.ok(Math.abs(plan.angleFrom-before)<1e-7);
    assert.ok(Math.abs(plan.angleTo-angle())<1e-7);
  });
}

test("M13. A pending break cannot strand a new switch or marker on its shortened host", async () => {
  const {planWallBreak, wallEditCurrent} = await import("../js/wall_solve_plan.js");
  for (const attach of [
    () => { S.mep.nodes.push({id:50,wall:1,s:400}); },
    () => { S.markers.push({id:51,wall:1,x:400,z:0,surface:"wall"}); },
  ]) {
    load([[0,0],[600,0]], [wall(1,0,1)]);
    S.mep = {nodes:[],runs:[]};
    const cut = () => planWallBreak(S,{wall:1,end:"a",distance:200});
    const plan = cut();
    assert.ok(plan.ok);
    attach();
    assert.equal(wallEditCurrent(plan),false);
    assert.equal(commitWallEdit(plan),false);
    assert.equal(cut().ok,false);
    assert.equal(wallGeom(S.walls[0]).L,600);
  }
});

function unlockedRectangle() {
  load([[0,0],[400,0],[400,300],[0,300]], [wall(1,0,1),wall(2,1,2),wall(3,2,3),wall(4,3,0)]);
  S.mep = {nodes:[],runs:[]};
  for (const w of S.walls) w.lock = false;
}

test("M25. A break asks for no release: the wall stays as long, each piece keeps its own length", async () => {
  const {planWallBreak} = await import("../js/wall_solve_plan.js");
  for (const prop of [{lock:true},{dimUser:1},{}]) {
    load([[0,0],[400,0]],[{...wall(1,0,1),...prop}]);
    const spec = {wall:1,end:"a",distance:140};
    assert.ok(commitWallEdit(planWallBreak(S,spec)));
    assert.equal(S.wallCons.length,0);
    assert.equal(S.walls.length,2);
    assert.equal(S.nodes[1].x,400);
    for (const w of S.walls) {
      assert.equal(w.lock,prop.lock);
      assert.equal(w.dimUser,prop.dimUser);
      assert.equal(w.lockClearL,wallClearLength(w));
    }
  }
});

test("M25. Typing a new length on a wall whose length was fixed is answer enough", () => {
  for (const prop of [{lock:true},{dimUser:1}]) {
    unlockedRectangle();
    Object.assign(S.walls[0],{lock:undefined},prop);
    assert.ok(commitWallEdit(planWallEdit(S,{input:{id:1,length:340,end:"b"}})));
    assert.ok(S.walls[0].lock === true || S.walls[0].dimUser); // still fixed, at the new length
    assert.ok(Math.abs(S.walls[0].lockClearL-340)<0.001);
    // the opposite one, fixed on purpose, still has to be asked
    unlockedRectangle();
    Object.assign(S.walls[2],{lock:undefined},prop);
    assert.equal(planWallEdit(S,{slide:{id:1,length:340,end:"b"}}).ok,false);
  }
});

test("M25. Automatic holds follow both Length and Distance, with the new clear size", () => {
  for (const edit of [{slide:{id:1,length:340,end:"b"}}, {offset:{wall:1,ref:3,wallFace:-1,refFace:1,value:190}}]) {
    unlockedRectangle();
    for (const w of S.walls) delete w.lock;
    const id = edit.slide ? 3 : 2;
    const plan = planWallEdit(S,edit);
    assert.ok(plan.ok,plan.reason);
    const follow = plan.walls.find(w=>w.id===id);
    assert.equal(follow.follows,true);
    assert.ok(commitWallEdit(plan));
    const w = S.walls[id-1];
    assert.equal(w.lock,undefined);
    assert.equal(w.lockClearL,wallClearLength(w));
    assert.equal(follow.clearTo,w.lockClearL);
  }
});

test("M26. Releasing a room lock alone cannot break a distance and area rule", () => {
  unlockedRectangle();
  const {key} = detectRooms()[0];
  S.roomMeta[key] = {locked:true};
  const dim = addDistance(nodeAnchor(1),nodeAnchor(2),300,"a");
  const area = addRoomArea(key,roomAreaM2(key),"exact");
  const edit = nudge(S,1,0,50);
  const releases = [{kind:"roomLocked",id:key}];
  const plan = planWallEdit(S,edit,{releases});
  assert.equal(plan.ok,false);
  assert.equal(commitWallEdit(plan),false);
  assert.deepEqual(plan.broken.map(h=>h.id),[dim.id,area.id]);
  assert.ok(commitWallEdit(planWallEdit(S,edit,{releases:[...releases,...plan.broken]})));
});

test("C21. Both Length and Distance show a stationary door's changed gap", () => {
  for (const edit of [{slide:{id:1,length:330,end:"b"}}, {offset:{wall:2,ref:4,wallFace:-1,refFace:1,value:330}}]) {
    unlockedRectangle();
    S.openings.push({id:10,wall:1,s:100,width:80,type:"door"});
    const plan = planWallEdit(S,edit);
    assert.ok(plan.ok,plan.reason);
    const [door] = plan.openings;
    assert.equal(door.moved,0);
    assert.deepEqual(door.gapsFrom,[60,260]);
    assert.deepEqual(door.gapsTo,[60,200]);
  }
});

test("C11. A room lock refuses both ends and the direct length edit", async () => {
  const {detectRooms} = await import("../js/geometry.js");
  unlockedRectangle();
  S.roomMeta[detectRooms()[0].key] = {locked:true};
  for (const edit of [{slide:{id:1,length:450}}, {input:{id:1,length:450,end:"b"}}]) {
    const plan = planWallEdit(S,edit);
    assert.equal(plan.reason,"roomLocked");
    assert.equal(commitWallEdit(plan),false);
    assert.equal(wallClearLength(S.walls[0]),390);
  }
});

test("M16. A shortening side keeps the door in world space or moves it to the closest fitting station", () => {
  for (const [s, expected] of [[240,240],[100,145]]) {
    unlockedRectangle();
    S.openings.push({id:10,wall:2,s,width:90,height:205,type:"door"});
    const plan = planWallEdit(S,{offset:{wall:1,ref:3,wallFace:-1,refFace:1,value:190}});
    assert.ok(plan.ok,plan.reason);
    assert.equal(plan.openings[0].moved,expected-s);
    assert.ok(commitWallEdit(plan));
    assert.equal(S.nodes[1].z+S.openings[0].s,expected);
  }
});

test("M21. All boundary moves require an explicit release, including an existing offset", async () => {
  const {detectRooms} = await import("../js/geometry.js");
  const offset = {wall:1,ref:3,wallFace:-1,refFace:1};
  for (const edit of [
    {offset:{...offset,value:190}}, {dimension:{value:190}},
    {slide:{id:1,length:450}}, {input:{id:1,length:450,end:"b"}}, {fit:{id:1,length:450,end:"b"}},
    {jointAngle:{value:120}},
    {move:[{node:0,x:20,z:0}]}, {square:{node:1,walls:[1,2]}}
  ]) {
    unlockedRectangle();
    if (edit.jointAngle) edit.jointAngle.sector = angleSectorAtNode(1);
    if (edit.square) S.nodes[2].x = 430;
    const {key} = detectRooms()[0];
    S.roomMeta[key] = {locked:true,name:"Library"};
    if (edit.dimension) {
      assert.ok(commitWallEdit(planWallEdit(S,{offset})));
      edit.dimension.id = S.wallCons[0].id;
    }
    const plan = planWallEdit(S,edit,{mode:"whole"});
    assert.equal(plan.reason,"roomLocked",JSON.stringify(edit));
    assert.equal(commitWallEdit(plan),false);
    const hold = plan.broken.find(h=>h.kind==="roomLocked");
    assert.equal(hold.id,key);
    const released = planWallEdit(S,edit,{mode:"whole",releases:[hold]});
    assert.ok(released.ok,released.reason);
    assert.ok(released.maxMove>0);
    assert.equal(S.roomMeta[key].locked,true);
    assert.ok(commitWallEdit(released));
    assert.equal(S.roomMeta[key].locked,false);
  }
});

test("C14. Distance refuses to strand a locked item on its wall hold", () => {
  unlockedRectangle();
  S.items.push({id:11,type:"sofa",x:200,z:30,w:100,d:50,locked:true,hold:{wall:1,side:1,gap:0}});
  const plan = planWallEdit(S,{offset:{wall:1,ref:3,wallFace:-1,refFace:1,value:200}});
  assert.equal(plan.reason,"itemLocked");
  assert.equal(commitWallEdit(plan),false);
  assert.equal(S.nodes[0].z,0);
  assert.equal(S.items[0].z,30);
});

test("C23. Exact Break keeps a satisfied area rule on the new boundary", async () => {
  const {planWallBreak} = await import("../js/wall_solve_plan.js");
  unlockedRectangle();
  S.nodes[1].x = S.nodes[2].x = 410;
  S.nodes[2].z = S.nodes[3].z = 310;
  const key = detectRooms()[0].key;
  S.roomMeta[key] = {name:"Study"};
  assert.equal(roomAreaM2(key),12);
  const area = addRoomArea(key,roomAreaM2(key),"exact");
  const plan = planWallBreak(S,{wall:1,end:"a",distance:190});
  assert.ok(plan.ok,plan.reason);
  assert.ok(commitWallEdit(plan));
  assert.equal(area.room,detectRooms()[0].key);
  assert.equal(area.value,roomAreaM2(area.room));
});

test("C27. A sloping boundary cannot compare usable and reference areas", () => {
  unlockedRectangle();
  const plan = planWallEdit(S,{move:[{node:1,x:200,z:290}]});
  assert.ok(plan.ok,plan.reason);
  assert.equal(plan.rooms[0].areaFrom,390*290);
  assert.equal(plan.rooms[0].areaTo,null);
});
