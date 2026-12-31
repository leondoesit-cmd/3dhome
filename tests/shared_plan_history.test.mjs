import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { sourceFunctionText } from './helpers/source_function.mjs';
import {S} from "../js/state.js";
import {readPlan,diffStates} from "../js/plan_sync/changes.js";
import {applyBatch} from "../js/plan_sync/batches.js";
import {writePlan} from "../js/plan_sync/scene.js";
test('floor loading preserves dimension anchors and reserves existing IDs before upgrading legacy corners', async () => {
  const {ensureNodeIds, anchorNode} = await import('../js/wall_constraints.js');
  const {fin} = await import('../js/state.js');
  const loadNodes = sourceFunctionText(readFileSync('js/ui.js','utf8'),'loadPlanNodes');
  const d = {nodes:[{x:0,z:0},{x:400,z:0,vid:'v50'},{x:400,z:100,vid:'v51'},{x:0,z:100,vid:'v50'}]};
  S.idc = 50;
  S.nodes = runInNewContext(`(${loadNodes})(d.nodes)`,{d,fin});
  ensureNodeIds();
  assert.equal(anchorNode({k:'node',id:'v50'}),1);
  assert.equal(anchorNode({k:'node',id:'v51'}),2);
  assert.equal(new Set(S.nodes.map(n => n.vid)).size,4);
  const state = {nodes:S.nodes,workspace:{activeFloor:"g",floors:[{id:"g"}]}};
  const checkpoint = structuredClone(state);
  state.nodes[1].x = 470;
  const changes = diffStates(checkpoint,state);
  checkpoint.nodes.reverse();
  const result = applyBatch(readPlan(checkpoint),changes);
  writePlan(checkpoint,result.plan,result.changes);
  assert.equal(checkpoint.nodes.find(n => n.vid === "v50").x,470);
});

test("18.3 a shared reversal or concurrent edit cannot strand a door", () => {
  const state = {nodes:[{x:0,z:0,vid:"v1"},{x:400,z:0,vid:"v2"}],
    walls:[{id:1,a:0,b:1,thickness:10}],openings:[],workspace:{activeFloor:"g",floors:[{id:"g"}]}};
  const short = structuredClone(state);
  short.nodes[1].x = 150;
  const door = structuredClone(state);
  door.openings.push({id:2,wall:1,type:"door",s:300,width:80,height:200});
  for (const [base,edit] of [[door,short],[short,door]]) {
    const result = applyBatch(readPlan(base),diffStates(state,edit));
    assert.equal(result.plan,undefined);
  }
});

import {createHost} from "../js/plan_sync/replica.js";

function lockedDoor(station = 100) {
  return {
    nodes:[{x:0,z:0,vid:"v1"},{x:400,z:0,vid:"v2"}],
    walls:[{id:1,a:0,b:1,thickness:10}],
    openings:[{id:2,wall:1,type:"door",s:station,width:80,locked:true}],
    workspace:{activeFloor:"g",floors:[{id:"g"}]},
  };
}

for (const station of [100,200]) {
  test("20.2 shared host rotation at station " + station, () => {
    const before = lockedDoor(station);
    const after = structuredClone(before);
    Object.assign(after.nodes[0], {x:200,z:-200});
    Object.assign(after.nodes[1], {x:200,z:200});
    const plan = readPlan(before);
    assert.equal(applyBatch(plan,diffStates(before,after)).reason,"opening");
    after.openings[0].locked = false;
    assert.equal(applyBatch(plan,diffStates(before,after)).reason,"opening");
    after.nodes = structuredClone(before.nodes);
    after.openings[0].s += 5;
    assert.equal(applyBatch(plan,diffStates(before,after)).reason,"opening");
    after.openings[0].s = station;
    assert.ok(applyBatch(plan,diffStates(before,after)).plan);
    after.openings[0].locked = true;
    after.nodes[0].z = 0.0009;
    assert.ok(applyBatch(plan,diffStates(before,after)).plan);
  });
}

for (const action of ["lock","add"]) {
  test("20.2 shared Undo of " + action, () => {
    const after = lockedDoor();
    const before = structuredClone(after);
    if (action === "lock") before.openings[0].locked = false;
    else before.openings = [];
    const host = createHost(readPlan(before));
    const packet = host.accept({sequence:1,changes:diffStates(before,after)},"a");
    assert.equal(packet.reason,undefined);
    const changes = [{undo:packet.token}];
    assert.equal(host.accept({sequence:1,changes},"b").reason,"history");
    assert.equal(host.accept({sequence:2,changes},"a").reason,undefined);
    assert.deepEqual([...host.plan.get("g").get("opening").values()],before.openings);
    assert.equal(host.accept({sequence:3,changes:[{undo:packet.token,redo:true}]},"a").reason,undefined);
  });
}

for (const wrapped of [false,true]) {
  test("20.1 a legacy option patch updates the stored room and item, wrapped " + wrapped, () => {
    const state = lockedDoor();
    const scene = {items:[{id:4,type:"chair",x:3,z:20,w:40,d:40,h:80}],roomMeta:{r:{name:"Office"}}};
    state.workspace.designOption = {active:"A",order:[{id:"A"},{id:"B"}]};
    const stored = wrapped ? {spatial:scene} : scene;
    state.workspace.designOptions = [{id:"B",activeFloor:"g",floors:[{id:"g",scene:stored}]}];
    const before = readPlan(state);
    const path = [{id:"B"},"floors",{id:"g"},"scene"];
    const change = {floor:null,kind:"workspace",id:"workspace",field:"designOptions"};
    const result = applyBatch(before,[
      {...change,path:[...path,"items",{id:4},"x"],was:3,now:99},
      {...change,path:[...path,"roomMeta","r","name"],was:"Office",now:"Bedroom"},
    ]);
    assert.equal(result.reason,undefined);
    writePlan(state,result.plan,result.changes);
    const floor = state.workspace.designOptions[0].floors[0].scene;
    const saved = floor.spatial || floor;
    assert.equal(saved.instances?.[0].x,99);
    assert.equal(saved.rooms.r.name,"Bedroom");
    assert.equal(saved.items,undefined);
    assert.equal(saved.roomMeta,undefined);
    assert.deepEqual(readPlan(state),result.plan);
  });
}

test("20.2 switching options with different locked door poses keeps both places", () => {
  const state = lockedDoor();
  const other = structuredClone(state);
  other.nodes[0].z = other.nodes[1].z = 60;
  const order = [{id:"A"},{id:"B"}];
  const choose = (live, active, stored, id) => {
    live.workspace.designOption = {active,order};
    live.workspace.designOptions = [{id,activeFloor:"g",floors:[{id:"g",scene:stored}]}];
  };
  const store = ({nodes,walls,openings}) => ({nodes,walls,openings});
  choose(state,"A",store(other),"B");
  choose(other,"B",store(state),"A");
  const before = readPlan(state);
  const result = applyBatch(before,diffStates(state,other));
  assert.equal(result.reason,undefined);
  const changed = structuredClone(state);
  changed.workspace.designOptions[0].floors[0].scene.nodes[1].z += 10;
  assert.equal(applyBatch(before,diffStates(state,changed)).reason,"opening");
});

test("20.2 a later lock by another editor protects the opening from removal", () => {
  const added = lockedDoor();
  added.openings[0].locked = false;
  const before = {...added,openings:[]};
  const host = createHost(readPlan(before));
  const packet = host.accept({sequence:1,changes:diffStates(before,added)},"a");
  const locked = structuredClone(added);
  locked.openings[0].locked = true;
  assert.equal(host.accept({sequence:1,changes:diffStates(added,locked)},"b").reason,undefined);
  assert.equal(host.accept({sequence:2,changes:[{undo:packet.token}]},"a").reason,"opening");
});
