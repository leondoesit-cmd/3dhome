import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { sourceFunctionText } from './helpers/source_function.mjs';
import { importParametricProject, rebuildProject } from '../js/core/project.js';
import { createPlanAcknowledgments, createSharedPlanHistory } from '../js/core/shared_plan_history.js';
import { applyPlanOp, createPlanFollower, createPlanSyncTriggers } from '../js/plan_sync.js';
import { S } from '../js/state.js';

function plan() {
  return {workspace:{id:'p',documentKey:'doc',activeFloor:'one',guidance:{}}, idc:30,
    nodes:[{x:0,z:0,vid:'a'},{x:400,z:0,vid:'b'}], walls:[{id:1,a:0,b:1,height:270}],
    openings:[{id:2,wall:1,type:'window',width:75,s:50}], roomMeta:{}, wallCons:[],
    slabOpenings:[{id:4,x:10,z:5}], items:[{id:5,x:220,z:40},{id:6,x:520,z:110}]};
}
function receive(history, state, op) {
  const before = history.capture(state,op);
  assert.equal(applyPlanOp(op,state),true);
  return history.record(state,op,before);
}

test('an older Undo or Escape keeps independent peer fields, including a later move of the same piece', () => {
  const history=createSharedPlanHistory(), state=plan(), checkpoint=structuredClone(state);
  state.items[0].x=250;
  assert.ok(receive(history,state,{type:'itemMove',id:6,x:576,z:110}));
  const first=history.version();
  assert.ok(receive(history,state,{type:'itemMove',id:5,x:256,elev:20}));
  assert.equal(receive(history,state,{type:'itemMove',id:5,x:256,elev:20}),false);
  history.restore(checkpoint,0);
  assert.deepEqual(checkpoint.items.map(i=>i.x),[256,576]);
  assert.equal(checkpoint.items[0].elev,20);
  const subsequent=plan();
  history.restore(subsequent,first);
  assert.deepEqual(subsequent.items.map(i=>i.x),[256,520]);
  const otherFloor=plan();otherFloor.workspace.activeFloor='two';
  history.restore(otherFloor,0);
  assert.deepEqual(otherFloor.items.map(i=>i.x),[220,520]);
});

test('structural packets preserve independent local undo and replay slab add, move, delete in order', () => {
  const state=plan(), checkpoint=structuredClone(state), history=createSharedPlanHistory();
  state.nodes[0].x=80; state.walls[0].height=310; state.items[0].x=250;
  const op={type:'structSet',nodes:structuredClone(state.nodes),walls:structuredClone(state.walls),
    openings:structuredClone(state.openings),roomMeta:{k:{name:'Guest room'}},idc:41};
  op.nodes[1].x=490;op.openings[0].s=95;
  assert.ok(receive(history,state,op));
  assert.ok(receive(history,state,{type:'openingSet',id:2,fields:{sill:105}}));
  assert.ok(receive(history,state,{type:'slabAdd',opening:{id:40,x:120,z:80}}));
  assert.ok(receive(history,state,{type:'slabMove',id:40,x:170}));
  assert.ok(receive(history,state,{type:'slabRemove',id:4}));
  history.restore(checkpoint,0);
  assert.deepEqual(checkpoint.nodes.map(n=>n.x),[0,490]);
  assert.equal(checkpoint.items[0].x,220);
  assert.equal(checkpoint.walls[0].height,270);
  assert.equal(checkpoint.openings[0].s,95);assert.equal(checkpoint.openings[0].sill,105);
  assert.equal(checkpoint.roomMeta.k.name,'Guest room');
  assert.deepEqual(checkpoint.slabOpenings,[{id:40,x:170,z:80}]);
  assert.equal(checkpoint.idc,41);
});

test('a resync captured before replay retains remote additions and subsequent node moves by stable identity', () => {
  const state=plan(), snapshot={type:'snapshot'}, checkpoint=structuredClone(state), history=createSharedPlanHistory();
  const before=history.capture(state,snapshot);
  state.items.push({id:20,type:'chair',x:220,z:140});state.workspace.redesign={phase:'test'};
  state.openings[0].width=85;
  assert.ok(history.record(state,snapshot,before));
  const late=history.version(), after=structuredClone(state);
  assert.ok(receive(history,state,{type:'nodeMove',index:1,n:2,x:440}));
  history.restore(checkpoint,0);
  assert.equal(checkpoint.openings[0].width,85);
  assert.deepEqual(checkpoint.items[2],state.items[2]);
  assert.deepEqual(checkpoint.workspace.redesign,state.workspace.redesign);
  after.nodes.reverse();
  history.restore(after,late);
  assert.equal(after.nodes.find(n=>n.vid==='b').x,440);
});

test('sequencing preserves host-supplied echo metadata through a buffered snapshot', async () => {
  const seen=[];
  const follower=createPlanFollower({applyScene:async()=>true, sendHello:()=>{},
    applyOp(op,from,packet){seen.push([from,packet.origin,packet.requestSequence]);return true;}});
  follower.request();
  follower.op({rev:2,origin:'guest',requestSequence:7,op:{type:'itemMove',id:6}},'host');
  await follower.snapshot({rev:1,scene:{}},'host');
  assert.deepEqual(seen,[['host','guest',7]]);
});

test('old acknowledgments never overwrite the next guest edit or create remote Undo entries', () => {
  const tracker=createPlanAcknowledgments(), history=createSharedPlanHistory(), state=plan();
  const op={type:'itemMove',id:5,x:280}, own={origin:'guest',op,requestSequence:tracker.sent(op)};
  const later={origin:'guest',op:{...op,x:320},requestSequence:tracker.sent(op)};
  const accept=packet=>{
    const arrival=tracker.classify('guest',packet,state);
    if(arrival==='stale') return;
    if(arrival==='remote') receive(history,state,packet.op);
    else assert.ok(applyPlanOp(packet.op,state));
  };
  state.items[0].x=320;
  accept(own);assert.equal(state.items[0].x,320);
  accept(later);assert.equal(history.version(),0);
  state.action='item';state.sel={kind:'item',ref:state.items[0]};
  state.items[0].x=345;
  accept(later);assert.equal(state.items[0].x,345);
  state.action=null;
  accept({origin:'another peer',op:{...op,x:400}});
  const checkpoint=plan();history.restore(checkpoint);
  assert.equal(checkpoint.items[0].x,400);
});

test('a received stair pose moves the upper cutout and preserves the previous floor scene', () => {
  const upper={slabOpenings:[{id:51,stairsId:5,x:220,z:40}]};
  Object.assign(S, plan());
  S.workspace.floors=[{id:'one'},{id:'upper',scene:upper}];
  Object.assign(S.items[0],{type:'stairs',w:90,d:250});
  assert.ok(applyPlanOp({type:'itemMove',id:5,x:310,z:60,rot:90},S));
  const moved=S.workspace.floors[1].scene.slabOpenings[0];
  assert.deepEqual([moved.x,moved.z,moved.rot],[310,60,90]);
  assert.equal(upper.slabOpenings[0].x,220);
});

function guest(state) {
  const history=createSharedPlanHistory(), tracker=createPlanAcknowledgments();
  return {history,
    position:()=>({remote:history.version(),local:tracker.version()}),
    send(op) {
      assert.ok(applyPlanOp(op,state));
      return {op, origin:'guest', requestSequence:tracker.sent(op,history.capture(state,op),history.version())};
    },
    confirm(packet) {
      const arrival=tracker.classify('guest',packet,state);
      const sent=tracker.take(packet.requestSequence);
      if (arrival==='echo') history.acknowledge(state,packet.op,sent);
    },
  };
}

test('a confirmed chair move survives Undo of a later table move, while Undo of the chair keeps the competing host pose', () => {
  const state=plan(), g=guest(state), beforeChair=structuredClone(state), chairStart=g.position();
  const echo=g.send({type:'itemMove',id:6,x:600});
  const tableStart=g.position(), beforeTable=structuredClone(state);
  state.items[0].x=260;
  receive(g.history,state,{type:'itemMove',id:6,x:550});
  g.confirm(echo);
  assert.equal(state.items[1].x,600);
  g.history.restore(beforeTable,tableStart);
  assert.deepEqual(beforeTable.items.map(it=>it.x),[220,600]);
  g.history.restore(beforeChair,chairStart);
  assert.equal(beforeChair.items[1].x,550);
});

test('all 300 item confirmations in one guest release survive intervening peer updates', () => {
  const state=plan(), g=guest(state);
  state.items=Array.from({length:300},(_,id)=>({id,x:id,z:10}));
  const packets=state.items.map(it=>g.send({type:'itemMove',id:it.id,x:it.x+600}));
  const laterGesture=structuredClone(state), version=g.position();
  for (const id of [0,44,299]) receive(g.history,state,{type:'itemMove',id,x:id+550});
  for (const packet of packets) g.confirm(packet);
  g.history.restore(laterGesture,version);
  for (const s of [state,laterGesture]) assert.ok(s.items.every(it=>it.x===it.id+600));
});

test('disconnect clears outstanding replies and rejoining the same room requests fresh authoritative state', () => {
  const tracker=createPlanAcknowledgments();let requests=0;
  const triggers=createPlanSyncTriggers({guestRoom:()=>'same-room',owner:()=>'host',request:()=>requests++,changed:()=>tracker.reset()});
  triggers.room();
  const op={type:'itemMove',id:5,x:280},old={origin:'guest',op,requestSequence:tracker.sent(op)};
  triggers.disconnected();
  assert.equal(tracker.classify('guest',old),'stale');
  triggers.room();triggers.room();
  assert.equal(requests,2);
  const next={origin:'guest',op,requestSequence:tracker.sent(op)};
  assert.equal(tracker.classify('guest',next),'echo');
});

test('a resync settles covered requests while preserving edits issued after the request', async () => {
  const tracker=createPlanAcknowledgments(), op={type:'itemMove',id:5,x:280};
  const packet=id=>({op:{...op,id},origin:'guest',requestSequence:tracker.sent({...op,id})});
  const before=packet(1), cutoff=tracker.version();
  const represented=packet(2), inFlight=packet(3);
  const follower=createPlanFollower({sendHello:()=>{},applyScene:async()=>true,applyOp:()=>true,
    covered:d=>tracker.take(d.requestSequence)});
  follower.request();follower.op({...represented,rev:5},'host');
  assert.ok(await follower.snapshot({rev:5,scene:{}},'host'));
  tracker.discardThrough(cutoff);
  assert.equal(tracker.classify('guest',before),'stale');
  assert.equal(tracker.classify('guest',represented),'stale');
  assert.equal(tracker.classify('guest',inFlight),'echo');
});

test('a snapshot from a different floor cannot journal unrelated nodes or items with the same IDs', () => {
  const state=plan(), history=createSharedPlanHistory(), op={type:'snapshot'};
  const previous=history.capture(state,op);
  state.workspace.activeFloor='two';state.nodes[0].x=900;state.items[0].x=880;
  assert.equal(history.record(state,op,previous),false);
  const checkpoint=plan();checkpoint.workspace.activeFloor='two';
  history.restore(checkpoint);
  assert.deepEqual([checkpoint.nodes[0].x,checkpoint.items[0].x],[0,220]);
});

test('an opening confirmation only restores fields still owned by its request', () => {
  const state=plan(), g=guest(state);
  const first=g.send({type:'openingSet',id:2,fields:{s:95,sill:10}});
  const second=g.send({type:'openingSet',id:2,fields:{s:115}});
  receive(g.history,state,{type:'openingSet',id:2,fields:{s:80,sill:15}});
  g.confirm(first);
  assert.deepEqual([state.openings[0].s,state.openings[0].sill],[80,10]);
  g.confirm(second);
  assert.deepEqual([state.openings[0].s,state.openings[0].sill],[115,10]);
});

test('late acknowledgments preserve subsequent rider, room-content, opening, slab and room edits', () => {
  const state=plan(), g=guest(state);
  const parent=state.items[0], child=state.items[1];
  child.on=parent.id;
  const rider=g.send({type:'itemMove',id:child.id,x:600});
  state.action='item';state.sel={kind:'item',ref:parent};child.x=620;
  g.confirm(rider);assert.equal(child.x,620);
  const roomItem=g.send({type:'itemMove',id:child.id,x:640});
  state.action='room';state.sel=null;state.dragRoom={items:[{it:child}]};child.x=650;
  g.confirm(roomItem);assert.equal(child.x,650);
  state.action=null;
  const opening=g.send({type:'openingSet',id:2,fields:{s:90}});
  const opening2=g.send({type:'openingSet',id:2,fields:{s:110}});
  const slab=g.send({type:'slabMove',id:4,x:100});
  const slab2=g.send({type:'slabMove',id:4,x:120});
  const op={type:'structSet',nodes:structuredClone(state.nodes),walls:structuredClone(state.walls),openings:structuredClone(state.openings)};
  const structure=g.send(op); const next=structuredClone(op);next.nodes[0].z=80;
  const structure2=g.send(next);
  for (const packet of [opening,slab,structure]) g.confirm(packet);
  assert.deepEqual([state.openings[0].s,state.slabOpenings[0].x,state.nodes[0].z],[110,120,80]);
  state.openings[0].s=125;state.slabOpenings[0].x=140;state.nodes[0].z=90;
  for (const packet of [opening2,slab2,structure2]) g.confirm(packet);
  assert.deepEqual([state.openings[0].s,state.slabOpenings[0].x,state.nodes[0].z],[125,140,90]);
});

test('Escape restores peer geometry before rebuilding the project and never publishes an unpublished pose', () => {
  const state=plan(), history=createSharedPlanHistory();
  Object.assign(state.items[0],{type:'table',w:80,d:80,h:75});
  Object.assign(state.items[1],{type:'chair',w:50,d:45,h:80});
  const checkpoint=structuredClone(state);
  state.items[0].x=260;
  receive(history,state,{type:'itemMove',id:5,x:300});
  receive(history,state,{type:'nodeMove',index:1,n:2,x:480});
  const rebuilt=[], published=[], noop=()=>{};
  const hooks={version:history.version, restore:version=>history.restore(state,version),
    beforeRestore:()=>Array.from(state.items,it=>it.x),publish:previous=>published.push(previous)};
  const source=readFileSync(new URL('../js/history.js',import.meta.url),'utf8');
  const context={S:state,sharedHistoryHooks:hooks,FURN:{},rollingBackBaseline:false,texUnpack:undefined,
    requireNoCommandTransaction:noop, H:{loadSession:noop}, floorUnpack:x=>x, mergeBaselineArchives:noop,
    importParametricProject, rebuildProject(s) {
      rebuildProject(s);
      const bounds=s.parametric.runtime[5].collision[0];
      rebuilt.push([(bounds.x0+bounds.x1)/2,s.nodes[1].x]);
    },
    blueprintUnpack:noop,syncBlueprintTraceControls:noop,ensureMEP:()=>({}),loadSmart:noop,
    checkpointSelection:noop,cancelDraftGestures:noop,render2D:noop,fillProps:noop,refreshTree:noop,
    withoutRoomPrompts:noop,afterRestore:[],refreshMEPPanel:noop,window:{},
    saved:{model:JSON.stringify(checkpoint),history:{},selection:{}},};
  const functions=['apply','restoreHistorySession'].map(name=>sourceFunctionText(source,name)).join('\n');
  runInNewContext(functions+'\nrestoreHistorySession(saved);',context);
  assert.deepEqual(rebuilt,[[300,480]]);
  assert.deepEqual(published,[]);
  state.items[1].x=650;
  runInNewContext('apply(saved.model);',context);
  assert.deepEqual(published,[[300,650]]);
});
