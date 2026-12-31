import test from "node:test";
import assert from "node:assert/strict";
import { S, uid, usePlanIds, reservePlanIds, canEditPlan } from "../js/state.js";
import { createTransfers } from "../js/net.js";
import { readPlan, diffPlans, rows, fieldKey, recordKey, same } from "../js/plan_sync/changes.js";
import { applyBatch, invalidPlan } from "../js/plan_sync/batches.js";
import { createHost, createGuest, createSteps } from "../js/plan_sync/replica.js";
import { writePlan } from "../js/plan_sync/scene.js";
import { createVisit, planVersion } from "../js/plan_sync/visit.js";

const clone = value => JSON.parse(JSON.stringify(value));
const item = (id, type = "table") => ({id,type,x:id,z:15,w:10,d:10,h:10,rot:0});
function home(key = "A") {
  return {
    workspace:{id:"p",documentKey:key,activeFloor:"g",role:"editor",floors:[
      {id:"g"}, {id:"u",scene:{spatial:{instances:[],slabOpenings:[]}}}
    ]},
    nodes:[], walls:[], openings:[], items:[], roomMeta:{}, mep:{nodes:[],runs:[]}
  };
}

function add(s, id) {
  const a = s.nodes.length;
  s.nodes.push({vid:"v"+id,x:id,z:0},{vid:"v"+(id+1),x:id+100,z:0});
  s.walls.push({id,a,b:a+1,thickness:10});
  s.openings.push({id,wall:id,s:20,width:10});
  s.roomMeta[id] = {name:"room"+id};
  s.items.push(item(id,"stairs"),{...item(id+1),on:id,elev:10});
  const upper = s.workspace.floors[1].scene.spatial;
  upper.slabOpenings.push({id,stairsId:id,stairsFloorId:"g",x:id,z:15,w:10,d:10});
  const nodes = [{id,x:id,z:0,wall:id,s:0},{id:id+1,x:id+100,z:0,wall:id,s:100}];
  s.mep.nodes.push(...nodes);
  s.mep.runs.push({id,a:id,b:id+1,pts:nodes.map(({x,z})=>({x,z}))});
  s.workspace.baselines ||= [];
  s.workspace.baselines.push({id:"b"+id,floorId:"g",scene:{nodes:[],walls:[],openings:[],items:[]}});
  s.workspace.redesign ||= {};
  s.workspace.redesign.g = {baselineId:"b"+id,allowedWallIds:[String(id)]};
}
function move(s,id,n) {
  const wall = s.walls.find(w=>w.id===id);
  const run = s.mep.runs.find(r=>r.id===id);
  s.nodes[wall.a].z += n;
  wall.thickness += n;
  s.openings.find(o=>o.id===id).s += n;
  s.roomMeta[id].name += n;
  for (const it of s.items) if (it.id === id || it.on === id) it.x += n;
  s.workspace.floors[1].scene.spatial.slabOpenings.find(o=>o.id===id).x += n;
  const d = s.mep.nodes.find(v=>v.id===id);
  d.x += n;
  run.pts[0].x = d.x;
  run.pts.splice(1,run.pts.length-2,{x:20,z:n});
}
function remove(s,id) {
  const wall = s.walls.find(w=>w.id===id);
  for (const key of ["walls","openings","items"]) s[key] = s[key].filter(r=>r.id!==id && r.on!==id);
  s.nodes.splice(wall.a,2);
  for (const w of s.walls) if (w.a > wall.a) { w.a-=2; w.b-=2; }
  delete s.roomMeta[id];
  const upper = s.workspace.floors[1].scene.spatial;
  upper.slabOpenings = upper.slabOpenings.filter(r=>r.stairsId!==id);
  s.mep.nodes = s.mep.nodes.filter(r=>r.wall!==id);
  s.mep.runs = s.mep.runs.filter(r=>r.id!==id);
}

test("A late guest and the host can edit a saved home without rewriting old defects", () => {
  const scene = home();
  add(scene,10);
  scene.items.push(item(42,"chair"));
  scene.items[0].keep = [{ref:{kind:"item",id:999}}];
  scene.mep.nodes[0].itemId = 999;
  scene.workspace.floors[1].scene.spatial.slabOpenings[0].stairsId = 999;
  scene.mep.runs[0].pts[0].x += 0.0001;
  const saved = readPlan(scene);
  const host = createHost(saved);
  const network = wire(()=>1);
  const state = {workspace:{role:"editor"}};
  const visit = createVisit({
    setTimer:(fn,ms)=>network.after(ms,fn), clearTimer:network.cancel, expired:()=>assert.fail("visit expired"),
    changed(){ state.joiningPlan=visit.joining; }
  });
  const target = {projectId:"p",documentKey:"A"};
  let guest;
  const server = network.connect("host",from=>{
    server.send({k:"snapshot",...target,session:visit.session,planVersion,access:"edit",firstId:100,
      scene,model:"x".repeat(3000)},from);
  });
  const client = network.connect("guest",(_,packet)=>{
    assert.ok(visit.adopt(packet));
    guest = createGuest(readPlan(packet.scene),0,"guest");
  });
  visit.start(target,{admitted:false});
  network.after(60000,()=>{
    assert.ok(canEditPlan(state));
    visit.admit();
    assert.equal(canEditPlan(state),false);
    client.send({k:"hello"},"host");
  });
  network.pump();
  assert.ok(canEditPlan(state));
  for (const [sequence,author] of [[1,"host"],[2,"guest"]]) {
    const batch = {sequence,changes:[{floor:"g",kind:"item",id:42,field:"x",now:sequence}]};
    if (author === "guest") assert.equal(guest.submit(batch).reason,undefined);
    const packet = host.accept(batch,author);
    assert.equal(packet.reason,undefined);
    assert.ok(guest.receive(packet));
    assert.deepEqual(diffPlans(saved,host.plan),[{
      floor:"g",kind:"item",id:42,field:"x",was:42,now:sequence
    }]);
  }
  assert.deepEqual(diffPlans(host.plan,guest.live),[]);
  const change = (kind,id,field,now) => ({floor:"g",kind,id,field,now});
  for (const bad of [
    change("item",10,"keep",[{ref:{kind:"item",id:998}}]),
    change("device",10,"itemId",998),
    change("item",10,"hold",{wall:999}),
    change("device",10,"x",12),
    change("item",10,"on",11)
  ]) assert.ok(applyBatch(host.plan,[bad]).reason);
  const fixed = applyBatch(host.plan,[
    change("item",10,"keep",undefined),change("device",10,"itemId",null),
    {floor:"u",kind:"slab",id:10}
  ]);
  assert.equal(invalidPlan(fixed.plan),undefined);
  assert.equal(rows(fixed.plan,"g","run").get(10).first.x,10.0001);
});

test("Local deletes complete dependent edits before transmission, for either editor", () => {
  const scene = home();
  add(scene,10);
  scene.items.push({...item(42),hold:{wall:10},keep:[{ref:{kind:"item",id:11}}]});
  scene.mep.nodes[0].itemId = 11;
  scene.wallCons = [{id:22,type:"horizontal",wall:10}];
  const before = readPlan(scene);
  const after = clone(scene);
  after.items.splice(0,2);
  after.walls = [];
  after.openings = [];
  const changes = diffPlans(before,readPlan(after));
  const host = createHost(before), guest = createGuest(before,0,"guest");
  const batch = {sequence:1,changes};
  assert.equal(guest.submit(batch,{local:true}).reason,undefined);
  const packet = host.accept(batch,"guest");
  assert.equal(packet.reason,undefined);
  const own = createHost(before);
  assert.equal(own.accept({sequence:1,changes},"host",{local:true}).reason,undefined);
  assert.deepEqual(diffPlans(own.plan,host.plan),[]);
  assert.equal(invalidPlan(host.plan),undefined);
  assert.equal(rows(host.plan,"g","device").get(10).itemId,null);
  assert.equal(rows(host.plan,"g","device").get(10).wall,null);
  assert.equal(rows(host.plan,"g","constraint").size,0);
  assert.equal(rows(host.plan,"g","item").get(42).keep,undefined);
  assert.equal(rows(host.plan,"g","item").get(42).hold,undefined);
  assert.equal(rows(host.plan,"u","slab").size,0);
});

function wire(random) {
  let at = 0, serial = 0;
  const jobs = new Map(), peers = new Map(), clocks = new Map();
  function after(ms,fn) {
    const id = ++serial;
    jobs.set(id,{time:at+ms,fn});
    return id;
  }
  function connect(code,receive) {
    const engine = createTransfers({
      now:()=>at, setTimer:(fn,ms)=>after(ms,fn), clearTimer:id=>jobs.delete(id),
      randomId:()=>code+"-"+(++serial), admit:()=>true,
      limits:{chunkChars:1024,partIntervalMs:1,window:3,stallMs:300,maxChars:40000,maxIncoming:3},
      emit:(kind,event)=>{ if (kind==="data") receive(event.from,event.data); },
      send(data,to) {
        const remote = peers.get(to);
        if (!remote) return false;
        const key = code + "/" + to;
        const time = Math.max(at,clocks.get(key)||0)+random(8);
        clocks.set(key,time);
        after(time-at,()=>{
          if (peers.get(code)!==engine || peers.get(to)!==remote) return;
          const packet = clone(data);
          if (!remote.receive(code,packet)) remote.deliver(code,packet);
        });
        return true;
      }
    });
    engine.deliver = receive;
    peers.set(code,engine);
    return engine;
  }
  function leave(code) {
    peers.get(code).reset();
    peers.delete(code);
    for (const peer of peers.values()) peer.dropPeer(code);
  }
  function pump(max = 10000) {
    for (let i=0; jobs.size && i<max; i++) {
      let id, next;
      for (const [k,job] of jobs) if (!next || job.time < next.time) { id=k; next=job; }
      jobs.delete(id);
      at=next.time;
      next.fn();
    }
    if (max===10000) assert.equal(jobs.size,0,"wire stalled");
  }
  return {connect,pump,leave,after,cancel:id=>jobs.delete(id)};
}

function check(plan) {
  assert.equal(invalidPlan(plan),undefined);
  for (const [floor,groups] of plan) {
    for (const [kind,list] of groups) {
      for (const [id,row] of list) {
        if (kind==="item") assert.ok(row.type && row.id===id && [row.w,row.d,row.h,row.x,row.z].every(Number.isFinite));
        if (kind==="wall") assert.ok(rows(plan,floor,"node").has(row.a) && rows(plan,floor,"node").has(row.b));
        if (kind==="run") {
          assert.equal(row.first.x,rows(plan,floor,"device").get(row.a).x);
          assert.equal(row.last.x,rows(plan,floor,"device").get(row.b).x);
        }
      }
    }
  }
}

function switchFloor(scene) {
  const ws = scene.workspace;
  const active=ws.floors.find(f=>f.id===ws.activeFloor);
  const other=ws.floors.find(f=>f!==active);
  const before=readPlan(scene);
  const spatial={nodes:scene.nodes,walls:scene.walls,instances:scene.items,openings:scene.openings,
    rooms:scene.roomMeta,slabOpenings:scene.slabOpenings};
  active.scene={spatial,mep:scene.mep};
  const stored=other.scene.spatial;
  Object.assign(scene,{nodes:stored.nodes||[],walls:stored.walls||[],items:stored.instances||[],
    openings:stored.openings||[],roomMeta:stored.rooms||{},slabOpenings:stored.slabOpenings||[],
    mep:other.scene.mep||{nodes:[],runs:[]}});
  ws.activeFloor=other.id;
  assert.deepEqual(diffPlans(before,readPlan(scene)),[]);
}

function simulate(seed) {
  let state = seed;
  const random = n => (state = (Math.imul(state,1664525)+1013904223)>>>0) % n;
  const network = wire(random);
  let doc = home(), host, epoch = 0, seq = 0;
  add(doc,10);
  add(doc,20);
  host = createHost(readPlan(doc));
  const members = new Map(), edits = new Map(), results = new Map(), latest = new Map();
  const refused = new Set();
  let drop = false;
  const hostSteps = createSteps();
  function accept(author,batch) {
    const result = host.accept(batch,author);
    results.set(author+"/"+batch.sequence,result);
    if (result.reason) {
      refused.add(author+"/"+batch.sequence);
      sender.send({...result,k:"refused",epoch},author);
      return;
    }
    if (author==="host") hostSteps.add(batch.step,result);
    for (const c of result.changes) {
      if (!c.field) for (const [key,old] of latest) if (recordKey(old)===recordKey(c)) latest.delete(key);
      latest.set(fieldKey(c),c);
    }
    writePlan(doc,host.plan,result.changes);
    for (const [code,member] of members) if (member.ready) sender.send({...result,k:"batch",epoch},code);
  }
  const sender = network.connect("host",(from,d)=>{
    if (d.epoch!==epoch) return;
    if (d.k==="hello") snapshot(from);
    else accept(from,d);
  });
  function snapshot(code) {
    members.get(code).ready=true;
    sender.send({k:"snapshot",epoch,rev:host.rev,scene:clone(doc),model:"x".repeat(3000),
      history:host.snapshot(), decisions:[...results.values()].filter(r=>r.origin===code)},code);
  }
  function join(code) {
    const peer = {code, steps:createSteps(), notices:[], session:0};
    members.set(code,peer);
    const state={workspace:{role:"editor"}};
    peer.visit = createVisit({setTimer:()=>0,clearTimer(){},expired(){assert.fail()},changed(){
      state.joiningPlan=peer.visit.joining;state.sharedViewOnly=!!peer.visit.access && !peer.visit.access.edit;
    }});
    peer.visit.start({projectId:"p",documentKey:doc.workspace.documentKey});
    assert.equal(canEditPlan(state),false);
    peer.wire = network.connect(code,(_,d)=>{
      if (d.k==="document") {
        peer.visit.announce(d,{projectId:"p",documentKey:peer.scene.workspace.documentKey});
        peer.wire.send({k:"hello",epoch:d.epoch},"host");
        return;
      }
      if (d.epoch!==epoch) return;
      if (d.k==="right") {
        peer.visit.grant({...d,session:peer.visit.session});
        assert.equal(canEditPlan(state),d.access==="edit");
        return;
      }
      if (d.k==="snapshot") {
        const plan = readPlan(d.scene);
        if (!peer.guest || peer.scene.workspace.documentKey!==d.scene.workspace.documentKey) {
          peer.scene=d.scene;
          peer.guest=createGuest(plan,d.rev,code,r=>peer.notices.push(r),d.history);
          peer.steps.clear();
        } else {
          peer.guest.snapshot(plan,d.rev,d.decisions,{history:d.history});
          writePlan(peer.scene,peer.guest.live,diffPlans(readPlan(peer.scene),peer.guest.live));
        }
        peer.visit.adopt({projectId:"p",documentKey:d.scene.workspace.documentKey,session:peer.visit.session,
          access:"edit",planVersion,firstId:100});
        assert.equal(canEditPlan(state),true);
        return;
      }
      if (drop && code==="b" && d.k==="batch") { drop=false; return; }
      if (d.reason) refused.delete(d.origin+"/"+d.sequence);
      const pending=[...peer.guest.pending.keys()].filter(id=>d.origin!==code || id!==d.sequence);
      const changes = peer.guest.receive(d);
      if (changes) assert.deepEqual([...peer.guest.pending.keys()],pending);
      if (!changes) peer.wire.send({k:"hello",epoch},"host");
      else writePlan(peer.scene,peer.guest.live,changes);
    });
    peer.wire.send({k:"hello",epoch},"host");
    return peer;
  }
  function edit(peer,step,fn,large=false) {
    const author = peer?.code || "host", before = peer?.guest.live || host.plan;
    const scene = peer?.scene || doc;
    const changes = typeof fn==="function" ? diffPlans(before,readPlan(fn(clone(scene)),before)) : fn;
    if (!changes.length) return;
    const batch = {k:"request",epoch,sequence:++seq,token:author+"/"+seq,changes,step};
    if (large) batch.model="m".repeat(4300);
    edits.set(batch.token,batch);
    if (peer) {
      const result = peer.guest.submit(batch);
      assert.ok(!result.reason,result.reason);
      peer.steps.add(step,batch);
      writePlan(scene,peer.guest.live,result.changes);
      peer.wire.send(batch,"host");
    } else accept(author,batch);
  }
  function quiet() {
    network.pump();
    check(host.plan);
    assert.deepEqual(diffPlans(host.plan,readPlan(doc)),[]);
    for (const peer of members.values()) {
      assert.equal(peer.guest.rev,host.rev);
      assert.equal(peer.guest.pending.size,0,peer.code+" "+[...peer.guest.pending.keys()]+" "+[...results.keys()]);
      assert.deepEqual(diffPlans(host.plan,peer.guest.live),[]);
      assert.deepEqual(diffPlans(host.plan,readPlan(peer.scene)),[]);
      assert.equal(peer.scene.workspace.role,"editor");
      assert.equal(peer.scene.workspace.sharedViewOnly,undefined);
      assert.equal(peer.scene.workspace.joiningPlan,undefined);
      check(peer.guest.live);
    }
    assert.equal(refused.size,0);
    for (const [key, batch] of edits) {
      const result=results.get(key);
      assert.ok(result,key);
      if (result.reason || result.skipped) continue;
      for (const c of batch.changes) {
        const accepted=result.changes.find(r=>fieldKey(r)===fieldKey(c));
        if (accepted) assert.ok(same(accepted.now,c.now));
      }
    }
    for (const c of latest.values()) {
      const record = rows(host.plan,c.floor,c.kind).get(c.id);
      if (c.field) {
        let value = record?.[c.field];
        for (const key of c.path || []) {
          if (key.member !== undefined) value = value?.includes(key.member) || false;
          else value = typeof key === "object" ? value?.find(r=>r.id===key.id) : value?.[key];
        }
        assert.ok(same(value,c.now),JSON.stringify({value,change:c}));
      }
      else if (!c.now) assert.equal(record,undefined);
      else assert.ok(record);
    }
  }
  const rejected=host.accept({sequence:0,changes:[
    {floor:"g",kind:"wall",id:10,field:"thickness",now:12},
    {floor:"g",kind:"item",id:999,now:{id:999,on:10}}
  ]},"a");
  assert.ok(rejected.reason);
  assert.equal(host.rev,0);
  assert.equal(rows(host.plan,"g","wall").get(10).thickness,10);
  const peers = [join("a"),join("b")];
  if (seed%2) peers.push(join("c"));
  network.pump(5);
  edit(null,1,s=>{add(s,40);return s;},true);
  quiet();
  for (const [i,p] of peers.entries()) {
    edit(p,2,s=>{add(s,100+i*20);return s;},i===0);
    network.pump(random(5));
  }
  quiet();
  for (const [i,p] of peers.entries()) {
    edit(p,3,s=>{move(s,10,i+1);return s;});
    edit(p,4,s=>{move(s,100+i*20,i+1);return s;});
  }
  quiet();
  drop=true;
  edit(null,8,s=>{s.items[0].x+=2;return s;});
  edit(peers[1],9,s=>{s.items[0].z+=2;return s;});
  quiet();
  const p = peers[0];
  for (const peer of peers) assert.equal(peer.guest.pending.size,0);
  switchFloor(p.scene);
  switchFloor(doc);
  quiet();
  const prior = rows(host.plan,"g","item").get(100).x;
  edit(peers[1],5,s=>{s.items.find(r=>r.id===100).z=60;return s;});
  quiet();
  edit(p,4,p.steps.reverse(4));
  quiet();
  assert.equal(rows(host.plan,"g","item").get(100).x,100);
  assert.equal(rows(host.plan,"g","item").get(100).z,60);
  edit(p,4,p.steps.reverse(4));
  quiet();
  assert.equal(rows(host.plan,"g","item").get(100).x,prior);
  edit(p,10,s=>{s.workspace.floors[0].scene.spatial.instances.find(r=>r.id===100).z=57;return s;});
  quiet();
  edit(peers[1],11,s=>{s.items.find(r=>r.id===100).z=99;return s;});
  quiet();
  edit(p,10,p.steps.reverse(10));
  quiet();
  assert.equal(rows(host.plan,"g","item").get(100).z,99);
  switchFloor(p.scene);
  switchFloor(doc);
  edit(p,6,s=>{remove(s,10);return s;});
  edit(peers[1],6,s=>{remove(s,20);return s;});
  if (peers[2]) edit(peers[2],6,s=>{move(s,10,3);return s;});
  quiet();
  assert.ok(!rows(host.plan,"g","wall").has(10));
  assert.ok(!rows(host.plan,"g","wall").has(20));
  for (const [index,access] of ["view","edit"].entries()) {
    sender.send({k:"right",epoch,...{projectId:"p",documentKey:"A"},planVersion,access,firstId:300,rightVersion:index+1},"b");
    quiet();
  }
  const visit=peers[1].visit;
  visit.grant({projectId:"p",documentKey:"A",session:visit.session,planVersion:2,rightVersion:3,access:"edit",firstId:300});
  assert.equal(visit.access.edit,false);
  network.leave("a");
  members.delete("a");
  edit(null,7,s=>{move(s,40,1);return s;});
  peers[0]=join("a");
  const grant=reservePlanIds(doc);
  usePlanIds(grant,"host");
  const first=uid();
  usePlanIds();
  usePlanIds(grant,"host");
  assert.ok(uid()>first);
  usePlanIds();
  quiet();
  for (const key of ["B","C"]) {
    epoch++;
    doc=home(key);
    add(doc,50);
    host=createHost(readPlan(doc));
    results.clear(); edits.clear(); latest.clear();
    for (const code of members.keys()) sender.send({k:"document",epoch,projectId:"p",documentKey:key},code);
    network.pump(random(4));
  }
  quiet();
  for (const peer of members.values()) assert.equal(peer.scene.workspace.documentKey,"C");
}

test("300 seeds, 2–3 guests, ordered multipart transfers and interleaved edits",()=>{
  for (let seed=1;seed<=300;seed++) {
    try { simulate(seed); }
    catch (err) { console.error("Failing seed",seed); throw err; }
  }
});
