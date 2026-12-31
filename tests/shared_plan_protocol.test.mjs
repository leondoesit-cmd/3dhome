import { settleBeforeRead } from "../js/wall_protection.js";
import test from "node:test";
import assert from "node:assert/strict";
import {readPlan, diffPlans, rows} from "../js/plan_sync/changes.js";
import {createHost, createGuest, createSteps} from "../js/plan_sync/replica.js";
import {writePlan} from "../js/plan_sync/scene.js";
import {createVisit, planVersion} from "../js/plan_sync/visit.js";
import {createTransfers, acceptRemote} from "../js/net.js";
import {rebuildItem} from "../js/core/project.js";
import {readFileSync} from "node:fs";

test("5. A repeated geometry array has one content transfer", async()=>{
  const {createBlobChannel}=await import("../js/plan_sync/blobs.js");
  const channel=createBlobChannel(), receiver=createBlobChannel();
  const vertices=Array.from({length:16000},(_,i)=>i/10);
  const first=await channel.encode({vertices});
  const second=await channel.encode({vertices,revision:2});
  assert.equal(Object.keys(first.blobs).length,1);
  assert.equal(Object.keys(second.blobs).length,0);
  assert.deepEqual((await receiver.decode(first)).vertices,vertices);
  assert.deepEqual((await receiver.decode(second)).vertices,vertices);
});
test("14. A rebuild timestamp on a committed definition is not a new write",()=>{
  const s=state();
  s.parametric.definitions.a={id:"a",revision:2,lastRebuild:{rebuiltAt:11}};
  const before=readPlan(s);
  s.parametric.definitions.a.lastRebuild.rebuiltAt++;
  assert.deepEqual(diffPlans(before,readPlan(s,before)),[]);
});
test("18. The journal preserves per-author order through a snapshot",()=>{
  const host=createHost(readPlan(state()));
  for (let i=1;i<=80;i++) write(host,"a",i,[i%2 ? item(i) : {...item(i),field:"z"}]);
  const guest=createGuest(host.plan,host.rev,"a",undefined,host.snapshot());
  guest.receive(write(host,"a",81,[item(81)]));
  const undo={sequence:82,changes:[{undo:"a/2"}]};
  assert.equal(guest.submit(undo).reason,undefined);
});

test("J8 expired writes behind a reversible edit stay bounded and preserve undo",()=>{
  const host=createHost(readPlan(state()));
  write(host,"a",1,[item(1)]);
  for (let i=1;i<=1000;i++) write(host,"b",i,[item(i+1)]);
  const saved=host.snapshot();
  assert.ok(saved[0].writes.length<=82,saved[0].writes.length);
  const guest=createGuest(host.plan,host.rev,"b",undefined,saved);
  for (let i=1000;i>920;i--) {
    const packet=write(host,"b",2001-i,[{undo:"b/"+i}]);
    guest.receive(packet);
    assert.equal(x(host),i);
    assert.equal(rows(guest.live,"g","item").get(1).x,i);
  }
  write(host,"a",2,[{undo:"a/1"}]);
  assert.equal(x(host),921);
});

test("J8 alternating authors keep only the reversible tail and its baseline",()=>{
  const host=createHost(readPlan(state()));
  const author=i=>i%2 ? "a" : "b";
  for(let i=1;i<=1000;i++) write(host,author(i),i,[item(i)]);
  assert.ok(host.snapshot()[0].writes.length<=160);
  for(let i=1000;i>840;i--) {
    write(host,author(i),2001-i,[{undo:author(i)+"/"+i}]);
    assert.equal(x(host),i-1);
  }
});

test("1. A same-value concurrent write survives the first author undo",()=>{
  const initial=readPlan(state()),host=createHost(initial),guest=createGuest(initial,0,"a");
  const a=write(host,"a",1,[item(7)]);
  const b=write(host,"b",1,[item(7)]);
  guest.receive(a);
  guest.receive(b);
  guest.receive(write(host,"a",2,[{undo:"a/1"}]));
  assert.equal(x(host),7);
  assert.equal(rows(guest.live,"g","item").get(1).x,7);
});
test("8. A peer cannot submit an inverse value or use someone else's token",()=>{
  const host=createHost(readPlan(state()));
  write(host,"a",1,[item(7)]);
  assert.ok(write(host,"a",2,[{undo:"a/1",now:99}]).reason);
  assert.ok(write(host,"b",1,[{undo:"a/1"}]).reason);
  assert.equal(x(host),7);
});
test("16. A rejected record addition cannot redirect a dependent move",()=>{
  const host=createHost(readPlan(state()));
  const rejected=write(host,"a",1,[{floor:"g",kind:"item",id:1,now:{...chair,x:9}}]);
  assert.equal(rejected.reason,"duplicate");
  assert.equal(host.accept({sequence:2,pending:[1],changes:[item(20)]},"a").reason,"dependency");
  assert.equal(x(host),0);
});
test("5. Undoing an added list member leaves another editor's independent member",()=>{
  const s=state(), before=readPlan(s), host=createHost(before), steps=createSteps();
  for(const id of ["a","b"]) {
    const changed=structuredClone(s);
    changed.workspace.survey={observations:[{id,value:5}]};
    const packet=write(host,id,1,diffPlans(before,readPlan(changed)));
    if(id==="a") steps.add(1,packet);
  }
  write(host,"a",2,steps.reverse(1));
  assert.deepEqual(rows(host.plan,null,"workspace").get("workspace").survey.observations,[{id:"b",value:5}]);
});

test("6. Redesign scope on the same floor merges independent wall permissions",()=>{
  const s=state();
  s.workspace.baselines=[{id:"b",floorId:"g",scene:{}}];
  s.workspace.redesign={g:{baselineId:"b",allowedWallIds:[]}};
  const before=readPlan(s),host=createHost(before);
  for(const wall of ["1","2","3"]) {
    const changed=structuredClone(s);
    changed.workspace.redesign.g.allowedWallIds.push(wall);
    assert.equal(write(host,wall,1,diffPlans(before,readPlan(changed))).reason,undefined);
  }
  assert.deepEqual(rows(host.plan,null,"redesign").get("redesign").g.allowedWallIds,["1","2","3"]);
});
test("14. A real configuration edit after receiving a bare chair is shared",()=>{
  const s=state(),before=readPlan(s);
  rebuildItem(s,s.items[0]);
  readPlan(s,before);
  s.items[0].configuration.finish="red";
  const changes=diffPlans(before,readPlan(s,before));
  assert.ok(changes.some(c=>c.field==="configuration"));
});
test("18. Coalesced steps may contain more than eighty writes",()=>{
  const host=createHost(readPlan(state())),steps=createSteps();
  for(let i=1;i<=96;i++) steps.add(1,host.accept({sequence:i,group:1,changes:[item(i)]},"a"));
  write(host,"a",97,steps.reverse(1));
  assert.equal(x(host),0);
});
test("5. Concurrent keys on the same saved record merge",()=>{
  const s=state();
  s.items[0].smart={brightness:0,on:false};
  const before=readPlan(s), host=createHost(before);
  for(const [key,value] of [["brightness",50],["on",true]]) {
    const copy=structuredClone(s);
    copy.items[0].smart[key]=value;
    write(host,key,1,diffPlans(before,readPlan(copy)));
  }
  assert.deepEqual(rows(host.plan,"g","item").get(1).smart,{brightness:50,on:true});
});
test("5. Definition edits send the definition, including unchanged geometry",()=>{
  const s=state();
  s.parametric.definitions.a={id:"a",revision:1,parts:[{color:1,positions:[1,2,3]}]};
  const before=readPlan(s);
  s.parametric.definitions.a.revision++;
  const edits=diffPlans(before,readPlan(s));
  assert.deepEqual(edits[0].now,s.parametric.definitions.a);
});

test("5. Large payloads use one content id per connection",async()=>{
  const {createBlobChannel}=await import("../js/plan_sync/blobs.js");
  const channel=createBlobChannel(), other=createBlobChannel();
  const data="y".repeat(50000);
  const first=await channel.encode({a:data,b:data});
  const next=await channel.encode({a:data});
  assert.equal(Object.keys(first.blobs).length,1);
  assert.equal(Object.keys(next.blobs).length,0);
  assert.deepEqual(await other.decode(first),{a:data,b:data});
  assert.deepEqual(await other.decode(next),{a:data});
  await assert.rejects(createBlobChannel().decode(next));
});
test("5. Saved project keys have an explicit policy",async()=>{
  const {shared,personal}=await import("../js/plan_sync/changes.js");
  const {exportSpatialProject}=await import("../js/core/spatial_project.js");
  const {exportParametricProject}=await import("../js/core/project.js");
  const {sourceFunctionText}=await import("./helpers/source_function.mjs");
  const {runInNewContext}=await import("node:vm");
  const {S}=await import("../js/state.js");
  const {snapshotSmart,ensureSmartHome}=await import("../js/smarthome.js");
  const {attachMeshModels}=await import("../js/mesh_models.js");
  const {usedCustomModels}=await import("../js/model_catalog.js");
  const {projectBoards}=await import("../js/cabinet/custom_boards.js");
  const save=runInNewContext("("+sourceFunctionText(readFileSync("js/ui.js","utf8"),"sceneObject")+")",
    {settleBeforeRead,S,exportSpatialProject,exportParametricProject,snapshotSmart,ensureSmartHome,attachMeshModels,
      usedCustomModels,projectBoards,CLEAR_RULE:1});
  S.mep={nodes:[],runs:[],circuits:[],branches:[]};
  S.workspace={...S.workspace,activeFloor:"g",floors:[{id:"g",name:"G",elevation:0}]};
  const document=save(true);
  function check(value,section) {
    for(const key of Object.keys(value)) {
      assert.ok(shared[section]?.includes(key) || personal[section]?.includes(key),section+"."+key);
      if(["workspace","spatial","mep","parametric"].includes(key)) check(value[key],key);
      if(key==="floors") for(const floor of value[key]) check(floor,"floor");
      if(key==="scene") check(value.scene,"root");
    }
  }
  check(document,"root");
  assert.throws(()=>check({...document,newDesignData:1},"root"),/newDesignData/);
});

const chair = {id:1,type:"chair",x:0,z:0,w:40,d:40,h:80};
const state = () => ({workspace:{id:"p",documentKey:"d",activeFloor:"g",floors:[{id:"g"},{id:"u",scene:{items:[]}}]},
  items:[{...chair}],mep:{nodes:[],runs:[]},parametric:{definitions:{}}});
const item = (x) => ({floor:"g",kind:"item",id:1,field:"x",now:x});
const x = host => rows(host.plan,"g","item").get(1)?.x;
const write = (host,author,sequence,changes) => host.accept({sequence,changes},author);
test("1. Pending undo is token only and restores B's accepted move",()=>{
  const host = createHost(readPlan(state())), guest = createGuest(host.plan,0,"a"), steps = createSteps();
  const batch = {sequence:1,token:"a/1",changes:[item(20)]};
  guest.submit(batch,{local:true});
  steps.add(1,batch);
  const undo = {sequence:2,changes:steps.reverse(1)};
  guest.submit(undo);
  assert.equal(rows(guest.live,"g","item").get(1).x,0);
  for (const packet of [write(host,"b",1,[item(10)]),host.accept(batch,"a"),host.accept(undo,"a")]) guest.receive(packet);
  assert.equal(x(host),10);
  assert.equal(rows(guest.live,"g","item").get(1).x,10);
  assert.deepEqual(undo.changes,[{undo:"a/1"}]);
});
test("3. A different host start can announce a lower epoch",()=>{
  const visit = createVisit({changed(){},expired(){}});
  const doc = {projectId:"p",documentKey:"d"};
  visit.start(doc);
  visit.announce({...doc,start:"old",epoch:9},doc);
  assert.ok(visit.announce({...doc,start:"new",epoch:0},doc));
  assert.ok(!visit.matches({...doc,start:"old",session:visit.session,planVersion}));
  visit.stop();
});
test("4. Removing the visible floor leaves a usable surviving scene",()=>{
  const s=state(), before=readPlan(s), next=state();
  next.workspace.floors.shift();
  next.workspace.activeFloor="u";
  next.items=[];
  const plan=readPlan(next);
  writePlan(s,plan,diffPlans(before,plan));
  assert.equal(s.workspace.activeFloor,"u");
  assert.deepEqual(s.items,[]);
});
test("6. Concurrent observations and nested guidance keys survive",()=>{
  const s=state(), host=createHost(readPlan(s));
  for (const id of ["a","b","c"]) {
    const copy=state();
    copy.workspace.survey={observations:[{id,note:id}]};
    copy.workspace.guidance={rooms:{[id]:{size:10}}};
    write(host,id,1,diffPlans(readPlan(s),readPlan(copy)));
  }
  writePlan(s,host.plan,diffPlans(readPlan(s),host.plan));
  assert.equal(s.workspace.survey.observations.length,3);
  assert.equal(Object.keys(s.workspace.guidance.rooms).length,3);
});
test("7. Deep undo and redo across a deletion",()=>{
  const host=createHost(readPlan(state())), steps=createSteps();
  for(let i=1;i<=3;i++) steps.add(i,write(host,"a",i,[item(i)]));
  steps.add(4,write(host,"a",4,[{floor:"g",kind:"item",id:1}]));
  let seq=4;
  for(const i of [4,3,2,1,1,2,3,4]) {
    write(host,"a",++seq,steps.reverse(i));
    assert.equal(x(host),[3,2,1,0,1,2,3,undefined][seq-5]);
  }
});
test("8. Undo of a coalesced step exposes the intervening write",()=>{
  const host=createHost(readPlan(state())), steps=createSteps();
  steps.add(1,write(host,"a",1,[item(10)]));
  write(host,"b",1,[item(30)]);
  steps.add(1,write(host,"a",2,[item(20)]));
  write(host,"a",3,steps.reverse(1));
  assert.equal(x(host),30);
});
test("9. Legacy scene data cannot enter the visit",()=>{
  assert.equal(acceptRemote("scene","h",{code:"a",owner:"h",joined:true,members:{h:{}},admissions:{}}),false);
});
test("11, 19. Stored definitions survive a bulk inactive floor update",()=>{
  const s=state(), scene=s.workspace.floors[1].scene;
  scene.customModels=[{key:"custom",color:1}];
  scene.items=[{...chair,type:"custom"}];
  const before=readPlan(s);
  assert.ok(rows(before,"u","customModel").has("custom"));
  const changed=structuredClone(s);
  changed.workspace.floors[1].scene.items.push(...Array.from({length:4000},(_,i)=>({...chair,id:i+2})));
  const plan=readPlan(changed);
  writePlan(s,plan,diffPlans(before,plan));
  assert.equal(s.workspace.floors[1].scene.customModels.length,1);
  assert.equal(s.workspace.floors[1].scene.instances.length,4001);
});
test("12. Definition-only changes travel",()=>{
  const s=state();
  s.parametric.definitions.a={id:"a",parts:[{color:1}]};
  const before=readPlan(s);
  s.parametric.definitions.a.parts[0].color=2;
  const plan=readPlan(s);
  const target=state();
  writePlan(target,plan,diffPlans(readPlan(target),plan));
  assert.equal(target.parametric.definitions.a.parts[0].color,2);
  assert.ok(diffPlans(before,plan).length);
});
test("13. Undo retains the archive",()=>{
  const s=state(),host=createHost(readPlan(s)),steps=createSteps();
  s.workspace.baselines=[{id:"b",floorId:"g",scene:{}}];
  s.workspace.redesign={g:{baselineId:"b"}};
  steps.add(1,write(host,"a",1,diffPlans(host.plan,readPlan(s))));
  write(host,"a",2,steps.reverse(1));
  assert.ok(rows(host.plan,null,"baseline").has("b"));
  assert.deepEqual(rows(host.plan,null,"redesign").get("redesign"),{});
});
test("14. Rebuilding a bare item does not create an edit",()=>{
  const s=state(),before=readPlan(s);
  rebuildItem(s,s.items[0]);
  assert.deepEqual(diffPlans(before,readPlan(s,before)),[]);
});
test("15. A pending edit survives readmission and can be replayed",()=>{
  const guest=createGuest(readPlan(state()),0,"a");
  guest.submit({sequence:1,changes:[item(44)]});
  assert.equal(guest.pending.size,1);
  assert.ok(guest.snapshot(readPlan(state()),0,[],{restart:true}));
  assert.equal(rows(guest.live,"g","item").get(1).x,44);
  assert.ok(guest.pending.get(1).token);
});
test("16. Old grant and edits depending on refused records are rejected",()=>{
  const host=createHost(readPlan(state()));
  const first=host.accept({sequence:1,rightVersion:1,changes:[item(3)]},"a",{rightVersion:3});
  assert.equal(first.reason,"access");
  assert.ok(host.accept({sequence:2,rightVersion:3,pending:[1],changes:[item(5)]},"a",{rightVersion:3}).reason);
  assert.equal(x(host),0);
});
test("17. Duplicate decisions do not overwrite a later writer",()=>{
  const host=createHost(readPlan(state()));
  const original=write(host,"a",1,[item(5)]);
  write(host,"b",1,[item(25)]);
  assert.deepEqual(write(host,"a",1,[item(5)]),original);
  assert.equal(x(host),25);
  assert.equal(host.rev,2);
});
test("18. History and transfer queues are bounded",async()=>{
  const host=createHost(readPlan(state())), steps=createSteps();
  for(let i=1;i<=320;i++) steps.add(i,write(host,"a",i,[item(i)]));
  assert.deepEqual(steps.reverse(1),[]);
  assert.ok(write(host,"a",321,[{undo:"a/1"}]).reason);
  const wire=createTransfers({send:()=>true,limits:{chunkChars:10,maxChars:200,maxQueuedChars:200}});
  wire.send({k:"big",data:"x".repeat(100)},"a");
  const overflow=wire.send({k:"big",data:"x".repeat(100)},"a");
  wire.reset();
  assert.equal(await overflow,false);
});
test("5. Saved design settings and lists round trip",()=>{
  const s=state(),target=state();
  s.markers=[{id:1,binding:3}];
  s.annotations=[{id:2,text:"note"}];
  s.roof={pitch:12};
  s.mep.circuits=[{id:1}];
  s.workspace.estimate={labor:25};
  s.site={lat:10};
  s.blueprintTrace={dataUrl:"x"};
  const plan=readPlan(s);
  writePlan(target,plan,diffPlans(readPlan(target),plan));
  for(const key of ["markers","annotations","roof","mep","workspace","site","blueprintTrace"])
    assert.deepEqual(target[key],s[key]);
});
