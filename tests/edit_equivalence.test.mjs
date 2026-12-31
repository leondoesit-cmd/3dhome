import test from "node:test";
import assert from "node:assert/strict";
import golden from "./data/edit_golden.json" with {type:"json"};
import { cases, comparable, exercise, harness } from "./helpers/edit_cases.mjs";

const stages = ["apply","undo","redo","reopen"];
// The protected host is untouched only for a whole-side reuse, a free
// landing, or an edit confined to the neighbouring room.
const reused = new Set(["free","corner","offset-free","typed","drag-rect","doorway","drag-room"]);
const corrected = new Set(["same-wall","offset","drag-rect"]);

function checkCrossing({i,key}, plain) {
  const x = 180 + i * 10, z = 200 + i * 10;
  for (const stage of [0,2,3]) {
    const {nodes,walls,rooms,openings} = JSON.parse(plain.phases[stage]);
    assert.deepEqual(nodes.map(n=>[n.x,n.z]), [[0,0],[2*x,0],[x,-z],[x,z],[x,0]], key);
    assert.deepEqual(walls.map(w=>[w.a,w.b,w.clearL,w.lockL]),
      [[0,4,x,x],[2,4,z,z],[4,1,x,x],[4,3,z,z]], key);
    assert.deepEqual(rooms, []);
    assert.deepEqual(openings, []);
  }
  assert.equal(plain.hashes[1],golden[key][1],key+" undo");
}

function checkCorrected(scenario,phases) {
  assert.equal(golden[scenario.key],undefined);
  for (const i of [0,2,3]) {
    const {nodes,walls,rooms} = JSON.parse(phases[i]);
    if (scenario.kind === "drag-rect") {
      assert.equal(walls.length,4);
      assert.equal(rooms.length,1);
      continue;
    }
    const sections = walls.filter(w=>nodes[w.a].z===0 && nodes[w.b].z===0)
      .map(w=>[nodes[w.a].x,nodes[w.b].x]).sort((a,b)=>a[0]-b[0]);
    const length = 360+scenario.i*20;
    const end = scenario.kind === "same-wall" ? 100+(length-200)*Math.cos(4*Math.PI/180) : length-100;
    assert.deepEqual(sections,[[0,100],[100,sections[1][1]],[sections[1][1],length]]);
    assert.ok(Math.abs(sections[1][1]-end)<1e-6);
    assert.equal(walls.length,scenario.kind==="offset"?4:3);
  }
  const undone = JSON.parse(phases[1]);
  assert.equal(undone.walls.length,scenario.kind==="offset"?2:1);
}

// A typed corner 5 cm short of the host end now cuts a short tail.
// The previous endpoint snap widened the room by 5 cm.
function checkNear({i,key},plain) {
  const length = 360 + i*20, end = length-5, height = 200+i*10;
  for (const stage of [0,2,3]) {
    const {nodes,walls,rooms,openings} = JSON.parse(plain.phases[stage]);
    assert.deepEqual(nodes.map(n=>[n.x,n.z]),[[0,0],[length,0],[end,0],[end,height],[0,height]],key);
    assert.deepEqual(walls.map(w=>[w.a,w.b]),[[0,2],[2,1],[2,3],[3,4],[4,0]],key);
    assert.deepEqual(walls.slice(0,2).map(w=>w.lockL),[end,5],key);
    assert.equal(rooms.length,1);
    assert.deepEqual(openings,[]);
  }
  assert.equal(plain.hashes[1],golden[key][1],key+" undo");
}

test("planner edits agree with 373a7755 through Undo, Redo and reopening",async t=>{
  const app = await harness();
  t.after(()=>app.close());
  assert.ok(Object.keys(golden).length>=150);
  let refused = 0, accepted = 0;
  for (const scenario of cases) {
    const {key,kind} = scenario;
    const plain = await exercise(app,scenario);
    assert.ok(!plain.refused,key);
    if (kind === "cross") checkCrossing(scenario,plain);
    else if (kind === "near") checkNear(scenario,plain);
    else if (corrected.has(kind)) checkCorrected(scenario,plain.phases);
    else {
      assert.ok(golden[key],key);
      for (const [i,stage] of stages.entries())
        assert.equal(plain.hashes[i],golden[key][i],key+" "+stage);
    }
    for (const mode of ["unrelated","host"]) {
      const result = await exercise(app,scenario,mode);
      assert.equal(result.refused === true,mode === "host" && !reused.has(kind),key+" "+mode+" lock decision");
      if (result.refused) {
        assert.equal(mode,"host",key+" refused an unrelated lock");
        assert.equal(result.final,result.initial,key+" rollback");
        if (kind === "near") {
          assert.deepEqual(result.adjustment,{wall:1,width:350+20*scenario.i,depth:190+10*scenario.i});
        } else assert.ok(result.reason || result.notices.length || ["gap","scan"].includes(kind),key+" refusal");
        refused++;
        continue;
      }
      for (const [i,stage] of stages.entries())
        assert.equal(comparable(result.phases[i]),plain.phases[i],key+" "+mode+" "+stage);
      if (mode === "host") accepted++;
    }
  }
  assert.ok(accepted && refused);
  t.diagnostic(`${cases.length} edits, ${accepted} protected hosts reused, ${refused} refused`);
});
