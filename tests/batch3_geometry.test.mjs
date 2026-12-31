import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { moduleFunctionTexts } from "./helpers/module_function_lookup.mjs";
import { S } from "../js/state.js";
import { wallGeom, wallPointAt, wallProject } from "../js/geometry.js";
import { wallCurveGeom } from "../js/wall_curves.js";
import { detachRoomSeam } from "../js/room_graph.js";
import { clipTrianglesBelowY } from "../js/wall_cut.js";
import { readPlan, diffPlans } from "../js/plan_sync/changes.js";
import { scanReconciliation } from "../js/survey_alignment.js";
import { conResiduals, planDof } from "../js/wall_dof.js";
import { insetScan } from "../js/room_scan.js";

const [drawCachedRoomsSource] = moduleFunctionTexts("js/plan2d.js", ["drawCachedRooms"]);
const [openingDragStationSource] = moduleFunctionTexts("js/interaction.js", ["openingDragStation"]);

test("rectangular room bitmap paints in the rotated screen frame and blits once at DPR", () => {
  const rotated = { a: 0, b: 2, c: -2, d: 0, e: 600, f: -200 };
  const raster = { setTransform(...m) { this.transform = m; }, clearRect() {} };
  const canvas = { getContext: () => raster };
  const painted = [], draws = [];
  const pc = {
    getTransform: () => rotated, save() {}, restore() {},
    setTransform(...m) { this.transform = m; }, drawImage() { draws.push(this.transform); },
  };
  const env = vm.createContext({
    pc, S: { planRot: 90, CW: 400, CH: 200, OX: 0, OY: 0, SC: 1 },
    plan: { width: 800, height: 400 }, roomsTopologyKey: () => "", detectRooms: () => [],
    roomLayer: {}, set_roomLayer: value => { env.roomLayer = value; },
    planStyle: () => "", userLayerKey: () => "", hiddenSets: () => ({}),
    document: { createElement: () => canvas }, paintRooms: () => painted.push(raster.transform), tracingPicture: () => null,
  });
  vm.runInContext(drawCachedRoomsSource, env);
  env.drawCachedRooms();
  env.drawCachedRooms();
  assert.deepEqual(painted, [[rotated]]);
  assert.deepEqual(draws, Array(2).fill([2, 0, 0, 2, 0, 0]));
  env.S.planRot = 0;
  env.drawCachedRooms();
  assert.deepEqual(painted[1], [2, 0, 0, 2, 0, 0]);
});

test("a room detaches every borrowed corner and independently owns the copied arc data", () => {
  for (const shared of [[1, 2], [1, 2, 3, 4]]) {
    const state = { nodes: [{x:0,z:0},{x:100,z:0},{x:100,z:100},{x:0,z:100}], idc: 20,
      walls: Array.from({length:4}, (_, i) => ({ id:i+1, a:i, b:(i+1)%4 })) };
    Object.assign(state.walls[0], { bulge:0.2, curve:{bulge:0.2}, geometry:{bulge:0.2} });
    const original = structuredClone(state);
    const rooms = [{key:"1,2,3,4"}, ...shared.map(id => ({key:id + ",8,9"}))];
    const carry = detachRoomSeam(state, rooms[0].key, rooms);
    assert.equal(carry.length, 4);
    for (const id of shared) {
      const wall = original.walls[id-1];
      assert.ok(!carry.includes(wall.a) && !carry.includes(wall.b));
      assert.deepEqual(state.walls[id-1], wall);
    }
    const copy = state.walls[4];
    assert.equal(copy.bulge, 0.2);
    for (const key of ["curve", "geometry"]) {
      assert.deepEqual(copy[key], state.walls[0][key]);
      assert.notEqual(copy[key], state.walls[0][key]);
    }
  }
});

test("moving detached endpoints carries a centre-defined party wall arc", () => {
  const state = {nodes:[{x:0,z:0},{x:100,z:0},{x:50,z:100}],idc:10,
    walls:[{id:1,a:0,b:1,geometry:{center:{x:50,z:0},radius:50}},{id:2,a:1,b:2},{id:3,a:2,b:0}]};
  const original = wallCurveGeom(state.walls[0],state.nodes);
  const carry = detachRoomSeam(state,"1,2,3",[{key:"1,2,3"},{key:"1,4,5"}]);
  carry.forEach(i => { state.nodes[i].z += 80; });
  const moved = wallCurveGeom(state.walls.at(-1),state.nodes);
  assert.equal(moved.kind,"arc");
  assert.equal(moved.center.z,original.center.z+80);
  assert.equal(moved.radius,original.radius);
});

test("wall cut epsilon never extrapolates a vertex or its UV outside the edge", () => {
  const out = clipTrianglesBelowY([0,60.0000009,0, 10,60.0000011,0, 5,59,6], null, [0,0,1,0,0.5,1], 60);
  assert.ok(out.pos.length >= 9);
  assert.ok(out.pos.filter((_,i) => i%3 === 0).every(x => x >= 0 && x <= 10));
  assert.ok(out.uv.every(v => v >= 0 && v <= 1));
});

test("opening drag preserves the grabbed arc station and straight wall overrun", () => {
  S.nodes = [{ x:0,z:0 },{ x:200,z:0 }];
  const w = {id:1,a:0,b:1,bulge:1};
  S.walls = [w];
  const env = vm.createContext({wallProject});
  vm.runInContext(openingDragStationSource, env);
  const g = wallGeom(w), press = wallPointAt(w, 20), move = wallPointAt(w, 60);
  const grab = env.openingDragStation(w, press.x, press.z, g) - 15;
  assert.ok(Math.abs(env.openingDragStation(w, move.x, move.z, g) - grab - 55) < 1e-8);
  delete w.bulge;
  assert.equal(env.openingDragStation(w, -5, 0, wallGeom(w)), -5);
});

test("connected inspector field edits trigger exactly one structure update", () => {
  S.nodes = [{x:0,z:0},{x:200,z:0}];
  S.walls = [{id:1,a:0,b:1,layers:[{thickness:5}]}];
  S.openings = [{id:2,wall:1,s:80,width:60,slideDir:"1"}];
  S.roomMeta = { room: {floorTex:"data:abc"} };
  S.nodes.forEach((n,i) => n.vid = "v"+i);
  let before = readPlan(S);
    for (const edit of [
      () => { S.walls[0].layers[0].thickness++; },
      () => { S.openings[0].slideDir = "-1"; },
      () => { S.roomMeta.room.floorTex = "data:def"; },
    ]) {
      edit();
      const after = readPlan(S,before);
      assert.equal(diffPlans(before,after).length,1);
      assert.deepEqual(diffPlans(after,readPlan(S,after)),[]);
      before = after;
    }
});

test("reconciling a reversed sliding door flips explicit strings and preserves automatic operation", () => {
  const nodes = [{x:0,z:0},{x:400,z:0}];
  const existing = {nodes,walls:[{id:1,a:0,b:1,thickness:10,height:270}],openings:[]};
  for (const [before,after] of [["-1","1"],["1","-1"],["auto","auto"],[undefined,undefined]]) {
    const source = {nodes,walls:[{...existing.walls[0],id:2,a:1,b:0}],openings:[
      {id:3,wall:2,type:"door",s:100,width:80,height:205,isSliding:true,slideDir:before},
    ]};
    existing.openings = [];
    const opening = scanReconciliation(source,existing).converted.openings[0];
    assert.equal(opening.slideDir,after);
    existing.openings = [{...opening,id:4,slideDir:after==="1"?"-1":"1"}];
    assert.equal(scanReconciliation(source,existing).conflicts[0].reason,"opening-operation");
  }
});

test("equal spacing uses the first surviving wall when an imported reference is missing", () => {
  S.nodes = [0,20,40].flatMap(z => [{x:0,z},{x:100,z}]);
  S.walls = [1,2,3].map((id,i) => ({id,a:i*2,b:i*2+1}));
  S.wallCons = [{id:10,type:"equalSpacing",walls:[99,1,2,3]}];
  assert.deepEqual(conResiduals(S.wallCons[0]), [0]);
  assert.equal(planDof().rank,1);
});

test("nearly parallel scan faces of unequal thickness meet at a bounded common corner", () => {
  const pts = [{x:0,z:0},{x:100,z:0},{x:200,z:0.1},{x:200,z:100},{x:0,z:100}];
  for (const sign of [-1,1]) {
    const lines = pts.map((p,i) => ({a:{...p},b:{...pts[(i+1)%pts.length]},thickness:i===1?20:10}));
    insetScan({cad:{lines}}, sign);
    for (const [i,line] of lines.entries()) {
      assert.deepEqual(line.b,lines[(i+1)%lines.length].a);
      assert.ok(Math.hypot(line.a.x-pts[i].x,line.a.z-pts[i].z)<40);
    }
  }
});
