import test from "node:test";
import assert from "node:assert/strict";
import {createVisit,planVersion} from "../js/plan_sync/visit.js";
import {createGuest,createHost,createSteps} from "../js/plan_sync/replica.js";
import {readPlan,rows} from "../js/plan_sync/changes.js";
import {canEditPlan} from "../js/state.js";
import {createTransfers} from "../js/net.js";
import {registerHooks} from "node:module";
import {markDirty} from "../js/persist.js";
import {S} from "../js/state.js";
import * as net from "../js/net.js";
import {registerEditor} from "../js/pro_shell.js";

const doc = key => ({projectId:"p",documentKey:key});

test("A knock leaves the local home editable for a minute, then admission starts the snapshot clock", t=>{
  const {state,packet}=connection();
  t.mock.timers.enable({apis:["setTimeout"]});
  const waiting = createVisit({expired:()=>assert.fail(),changed(){state.joiningPlan=waiting.joining;}});
  waiting.start(doc("A"),{admitted:false});
  assert.equal(canEditPlan(state),true);
  t.mock.timers.tick(60000);
  assert.equal(waiting.target.documentKey,"A");
  waiting.admit();
  assert.equal(canEditPlan(state),false);
  t.mock.timers.tick(29000);
  assert.ok(waiting.adopt({...packet(),session:waiting.session}));
  t.mock.timers.tick(30000);
  assert.equal(canEditPlan(state),true);
});

test("Dirty-only edits publish once without paint and revocation closes a live cabinet edit",async t=>{
  const sent = [];
  const notices = [];
  globalThis.document={body:{dataset:{}},getElementById:()=>null};
  t.after(()=>{delete globalThis.document;});
  globalThis.planNotices=notices;
  t.after(()=>{delete globalThis.planNotices;});
  const hooks = registerHooks({load(url,context,next){
    if (url.endsWith("/js/ui.js")) return {format:"module",shortCircuit:true,
      source:'import {S} from "./state.js"; export const sceneObject=()=>structuredClone(S.workspace), flash=msg=>planNotices.push(msg), applyData=async()=>true;'};
    if (url.endsWith("/js/plan2d.js")) return {format:"module",shortCircuit:true,source:"export const render2D=()=>{};"};
    if (url.endsWith("/js/history.js")) return {format:"module",shortCircuit:true,
      source:`let hooks;
        export const currentHistoryId=()=>0, setSharedHistoryHooks=value=>{ hooks=value; };
        export function resetSharedDocumentHistory(){ hooks.reset(); }`};
    return next(url,context);
  }});
  t.after(()=>hooks.deregister());
  t.mock.method(globalThis,"setInterval",()=>0);
  globalThis.location={protocol:"http:",host:"localhost"};
  t.after(()=>{delete globalThis.location;});
  const original=globalThis.WebSocket;
  t.after(()=>{globalThis.WebSocket=original;});
  globalThis.WebSocket=class {
    readyState=1;
    send(text){sent.push(JSON.parse(text).data);}
  };
  const {initPlanSync}=await import("../js/plan_sync.js");
  S.workspace={id:"p",documentKey:"A",role:"editor",activeFloor:"g",floors:[{id:"g"}]};
  S.items=[{id:1,type:"chair",x:10,z:10,w:10,h:10,d:10}];
  net.NET.code="host";
  net.connect();
  const ws=net.NET.ws;
  ws.onopen();
  initPlanSync();
  const deliver = data=>ws.onmessage({data:JSON.stringify(data)});
  deliver({t:"admitted",room:"apt:host"});
  deliver({t:"joined",room:"apt:host",code:"guest"});
  net.NET.admissions.guest="edit";
  const turn=()=>new Promise(resolve=>setImmediate(resolve));
  await turn();
  deliver({t:"msg",from:"guest",data:{k:"plan_hello",...doc("A"),session:1,planVersion}});
  await turn();
  assert.ok(sent.some(d=>d?.k==="plan_sync"));
  S.items[0].color=123;
  markDirty();
  S.items[0].elev=20;
  markDirty();
  await turn();
  const packets=sent.filter(d=>d?.k==="plan_op");
  assert.equal(packets.length,1);
  assert.deepEqual(packets[0].changes.map(c=>c.field),["color","elev"]);
  const room="apt:owner";
  net.joinRoom(room);
  deliver({t:"pending",room});
  assert.ok(canEditPlan());
  deliver({t:"admitted",room});
  deliver({t:"joined",room,code:"owner"});
  const hello=sent.findLast(d=>d?.k==="plan_hello");
  const fromOwner=data=>deliver({t:"msg",from:"owner",data:{...hello,...data}});
  fromOwner({k:"plan_sync",scene:{workspace:S.workspace},access:"edit",firstId:100,rev:0});
  await turn();
  assert.ok(canEditPlan());
  let open=true;
  registerEditor("cab",{isOpen:()=>open,leave:()=>{open=false;}});
  S.items[0].cab={open:1};
  markDirty();
  fromOwner({k:"plan_right",access:"view",rightVersion:1});
  await turn();
  assert.equal(open,false);
  assert.equal(canEditPlan(),false);
  assert.equal(S.items[0].cab,undefined);
  assert.match(notices.at(-1),/cabinet|ארון/i);
  assert.ok(!sent.some(d=>d?.k==="plan_op_req"));
});
function connection() {
  const state = {workspace:{role:"editor"}};
  let timer, failed = 0;
  const visit=createVisit({setTimer:fn=>timer=fn,clearTimer:()=>timer=undefined,
    expired:()=>failed++,changed(){
      state.joiningPlan=visit.joining;
      state.sharedViewOnly=!!visit.access && !visit.access.edit;
    }});
  function packet(key="A",extra={}) {
    return {...doc(key),session:visit.session,planVersion,access:"edit",firstId:100,...extra};
  }
  return {state,visit,packet,timeout:()=>timer(),failed:()=>failed};
}

test("2. Admission locks the matching plan until snapshot and right, a different document stays editable",()=>{
  const {state,visit,packet}=connection();
  visit.start(doc("A"));
  assert.equal(canEditPlan(state),false);
  visit.grant(packet());
  assert.equal(canEditPlan(state),false);
  visit.adopt(packet());
  assert.equal(canEditPlan(state),true);
  visit.start(doc("A"));
  assert.equal(visit.announce({...doc("B"),epoch:1},doc("A")),false);
  assert.equal(canEditPlan(state),true);
  assert.equal(visit.adopt(packet("B")),false);
});

test("3. A model and a small batch wait for the multipart snapshot",async()=>{
  let id=0, now=0;
  const queue=[], received=[], jobs=new Map();
  const config={limits:{chunkChars:100,window:1,partIntervalMs:1},admit:()=>true,
    now:()=>now, setTimer:(fn,ms)=>{jobs.set(++id,{fn,ms});return id;},clearTimer:i=>jobs.delete(i),
    randomId:()=>String(++id),emit:(type,ev)=>{if(type==="data")received.push(ev.data.k);}};
  const host=createTransfers({...config,send:data=>queue.push(()=>guest.receive("h",data)||received.push(data.k))});
  const guest=createTransfers({...config,send:data=>queue.push(()=>host.receive("g",data))});
  const snapshot=host.send({k:"plan_sync",scene:"x".repeat(600)},"g");
  const model=host.send({k:"plan_op",model:"m".repeat(600)},"g");
  const move=host.send({k:"move"},"g");
  for (let i=0;i<100 && (jobs.size||queue.length);i++) {
    if (queue.length) queue.shift()();
    else {
      const [id, job]=[...jobs].sort((a,b)=>a[1].ms-b[1].ms)[0];
      jobs.delete(id);now+=job.ms;job.fn();
    }
  }
  assert.deepEqual(received,["plan_sync","plan_op","move"]);
  assert.deepEqual(await Promise.all([snapshot,model,move]),[true,true,true]);
});

test("9. A to B to C keeps the visit locked until C arrives",()=>{
  const {visit,packet,state}=connection();
  visit.start(doc("A"));
  visit.adopt(packet());
  visit.announce({...doc("B"),epoch:1},doc("A"));
  const stale=packet("B");
  visit.announce({...doc("C"),epoch:2},doc("A"));
  assert.equal(visit.adopt(stale),false);
  assert.equal(canEditPlan(state),false);
  assert.equal(visit.adopt(packet("C")),true);
  assert.equal(visit.target.documentKey,"C");
});

test("10. A failed or oversized snapshot unlocks the local document and invalidates late replies",async()=>{
  const {visit,packet,state,timeout,failed}=connection();
  visit.start(doc("A"));
  const stale=packet();
  const engine=createTransfers({limits:{maxChars:100},send:()=>assert.fail()});
  assert.equal(await engine.send({k:"plan_sync",scene:"x".repeat(100)},"g"),false);
  timeout();
  assert.equal(failed(),1);
  assert.equal(canEditPlan(state),true);
  assert.equal(visit.adopt(stale),false);
});

test("A newer right received during snapshot transfer survives the stale grant",()=>{
  const {visit,state,packet}=connection();
  visit.start(doc("A"));
  visit.grant(packet("A",{rightVersion:2,access:"view"}));
  visit.adopt(packet("A",{rightVersion:1}));
  assert.equal(visit.joining,false);
  assert.equal(canEditPlan(state),false);
});

test("Rights change immediately, older grants and old protocol versions cannot enable editing",()=>{
  const {visit,packet,state}=connection();
  visit.start(doc("A"));
  visit.adopt(packet("A",{planVersion:9}));
  assert.equal(canEditPlan(state),false);
  visit.grant(packet("A",{rightVersion:1}));
  assert.equal(canEditPlan(state),true);
  visit.grant(packet("A",{access:"view",rightVersion:2}));
  visit.grant(packet("A",{rightVersion:1}));
  assert.equal(canEditPlan(state),false);
  assert.deepEqual(state.workspace,{role:"editor"});
});

const initial = () => readPlan({items:[{id:1,type:"chair",x:0,z:0,w:1,d:1,h:1}]});
const change = (field,now) => ({floor:"floor-1",kind:"item",id:1,field,now});
const chair = plan => rows(plan,"floor-1","item").get(1);
test("A gap and a snapshot preserve requests issued during resync, including later same-field edits",()=>{
  const host=createHost(initial()),guest=createGuest(host.plan,0,"a");
  const first={sequence:1,changes:[change("x",12)]};
  guest.submit(first);
  const packet=host.accept(first,"a");
  const next=host.accept({sequence:1,changes:[change("z",42)]},"b");
  assert.equal(guest.receive(next),null);
  guest.submit({sequence:2,changes:[change("x",20)]});
  guest.snapshot(host.plan,host.rev,[packet]);
  assert.equal(guest.pending.size,1);
  assert.deepEqual([chair(guest.live).x,chair(guest.live).z],[20,42]);
  guest.receive(host.accept(guest.pending.get(2),"a"));
  assert.equal(guest.pending.size,0);
});

test("A refusal rolls back only its request and reports the reason",()=>{
  const reasons=[], guest=createGuest(initial(),0,"a",reason=>reasons.push(reason));
  guest.submit({sequence:1,changes:[change("x",20)]});
  guest.submit({sequence:2,changes:[change("z",77)]});
  guest.receive({origin:"a",sequence:1,reason:"access"});
  assert.deepEqual([chair(guest.live).x,chair(guest.live).z],[0,77]);
  assert.deepEqual(reasons,["access"]);
});

test("Undo uses the host's actual before value and skips later writes by other editors",()=>{
  const host=createHost(initial()),guest=createGuest(host.plan,0,"a"),steps=createSteps();
  const batch={token:"a/1",sequence:1,changes:[{...change("x",100),was:0},{...change("z",30),was:0}]};
  guest.submit(batch);steps.add(1,batch);
  guest.receive(host.accept({sequence:1,changes:[change("x",50)]},"b"));
  guest.receive(host.accept(batch,"a"));
  const next=host.accept({sequence:2,changes:[change("z",40)]},"b");
  guest.receive(next);
  const undo=host.accept({sequence:2,changes:steps.reverse(1)},"a");
  assert.deepEqual([chair(host.plan).x,chair(host.plan).z],[50,40]);
  assert.equal(undo.changes.length,1);
});
