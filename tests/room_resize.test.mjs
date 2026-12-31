import test from 'node:test';
import assert from 'node:assert/strict';
import {roomResizeCommand} from '../js/commands/room_resize.js';
import {executeCommand,prepareCommand,executePrepared} from '../js/commands/executor.js';
import {roomMeasurements} from '../js/room_summary.js';
import {roomCyclesOf} from '../js/geometry.js';
import {screenSide} from '../js/ui/room_resize_dialog.js';

test('wall directions follow the plan rotation and ignore segment ordering', () => {
  const wall = [{x:100,z:0},{x:100,z:200}];
  for (const segment of [wall, [...wall].reverse()]) {
    const choice = {axis:'x',side:'high',segments:[segment]};
    assert.equal(screenSide(choice,0),'right');
    assert.equal(screenSide(choice,Math.PI/2),'bottom');
    assert.equal(screenSide({...choice,side:'low'},Math.PI),'right');
    assert.equal(screenSide({...choice,axis:'z',segments:[[{x:0,z:100},{x:200,z:100}]]},Math.PI/2),'left');
  }
});

function rig(){
 const state={nodes:[{x:0,z:0},{x:400,z:0},{x:400,z:300},{x:0,z:300}],walls:[
 {id:1,a:0,b:1,thickness:10},{id:2,a:1,b:2,thickness:20},{id:3,a:2,b:3,thickness:30},{id:4,a:3,b:0,thickness:40}],
 openings:[],items:[],roomMeta:{'1,2,3,4':{}},workspace:{activeFloor:'f',role:'owner'}};
 const face=()=>({key:'1,2,3,4',pts:state.nodes.slice(0,4),area:(state.nodes[1].x-state.nodes[0].x)*(state.nodes[3].z-state.nodes[0].z)});
 const env={state,services:{detectRooms:()=>[face()]}};
 const resize=(width,depth)=>executeCommand(roomResizeCommand,{roomKey:'1,2,3,4',width,depth},env,{history:false});
 return {state,env,face,resize};
}
test('M25. Exact room resize refuses to stretch a deliberate wall hold',()=>{
  for (const prop of [{lock:true},{dimUser:1}]) {
    const r=rig();
    Object.assign(r.state.walls[0],prop);
    const before=structuredClone(r.state.nodes);
    const result=r.resize(320,260);
    assert.equal(result.reason,"ROOM_LOCKED");
    assert.equal(result.blocker.id,1);
    assert.deepEqual(r.state.nodes,before);
    const accepted = executeCommand(roomResizeCommand, {roomKey:r.face().key,width:320,depth:260,
      releases:result.broken},r.env,{history:false});
    assert.ok(accepted.ok);
    assert.equal(r.state.walls[0].lock,false);
    assert.equal(r.state.walls[0].dimUser,undefined);
  }
});
test('exact dimensions preserve decimals, wall thickness and semantic identity',()=>{
 const r=rig();r.state.roomMeta['1,2,3,4']={name:'Survey',hid:'r'};
 const result=r.resize(321.75,245.125);assert.equal(result.ok,true,JSON.stringify(result));
 assert.deepEqual(roomMeasurements(r.state,r.face()).interior,{width:321.75,depth:245.125});
 assert.equal(r.state.nodes.length,4);assert.equal(r.state.roomMeta['1,2,3,4'].hid,'r');
 assert.deepEqual(r.state.walls.map(w=>w.thickness),[10,20,30,40]);
});
test('resizing a rotated room keeps its walls aligned with the room axes',()=>{
 const r=rig(),a=Math.PI/6,c=Math.cos(a),s=Math.sin(a);
 r.state.nodes=r.state.nodes.map(({x,z})=>({x:150+x*c-z*s,z:-200+x*s+z*c}));
 r.env.services.detectRooms=()=>roomCyclesOf(r.state.walls,r.state.nodes);
 r.state.walls.forEach(w=>{w.height=270;});
 r.state.openings=[{id:5,wall:1,s:150,width:80,height:210,sill:0}];
 const before=JSON.stringify(r.state);
 const prepared=prepareCommand(roomResizeCommand,{roomKey:'1,2,3,4',width:450,depth:310},r.env);
 assert.equal(prepared.ok,true,JSON.stringify(prepared));
 assert.equal(JSON.stringify(r.state),before);
 const result=executePrepared(prepared,r.env,{history:false});
 assert.equal(result.ok,true,JSON.stringify(result));
 const [room]=r.env.services.detectRooms();
 const m=roomMeasurements(r.state,room);
 assert.ok(Math.abs(m.interior.width-450)<1e-8);
 assert.ok(Math.abs(m.interior.depth-310)<1e-8);
 assert.ok(Math.abs(r.state.openings[0].s-150)<1e-8);
});
test('an opening that no longer fits refuses before any mutation',()=>{
 const r=rig();r.state.openings=[{id:5,wall:1,s:250,width:80,height:210,sill:0}];const before=JSON.stringify(r.state);
 assert.equal(r.resize(100,280).reason,'RESIZE_OPENING');assert.equal(JSON.stringify(r.state),before);
});
test('shared corners remain fixed, the free edge moves and opening world station survives',()=>{
 const r=rig();r.state.nodes.push({x:800,z:0},{x:800,z:300});
 r.state.walls.push({id:6,a:1,b:4,thickness:10},{id:7,a:4,b:5,thickness:10},{id:8,a:5,b:2,thickness:10});
 r.state.openings=[{id:5,wall:1,s:200,width:80,height:210,sill:0}];
 const fixed=JSON.stringify(r.state.nodes.slice(1,3));
 assert.equal(r.resize(420,280).ok,true);assert.equal(JSON.stringify(r.state.nodes.slice(1,3)),fixed);
 assert.equal(r.state.nodes[0].x+r.state.openings[0].s,200);
 const before=JSON.stringify(r.state);assert.equal(r.resize(420,320).reason,'ROOM_BOUNDARY_CHOICE');assert.equal(JSON.stringify(r.state),before);
});
test('a shared line continues past a T and checks the far wall and the neighbour door', () => {
  const {state,env} = rig();
  state.nodes.push({x:800,z:0},{x:800,z:300});
  state.walls.push({id:6,a:1,b:4,thickness:10},{id:7,a:4,b:5,thickness:10},{id:8,a:5,b:2,thickness:30});
  env.services.detectRooms = () => roomCyclesOf(state.walls,state.nodes);
  const params = {roomKey:'1,2,3,4',width:370,depth:220,sideZ:'high'};
  const prepare = () => roomResizeCommand.prepare(params,env);
  state.walls.at(-1).locked = true;
  assert.equal(prepare().blocker.id,8);
  state.walls.at(-1).locked = false;
  state.openings.push({id:22,wall:7,type:'door',s:220,width:80});
  assert.equal(prepare().blocker.id,22);
  assert.equal(state.nodes[5].z,300);
  state.openings.length = 0;
  assert.ok(executeCommand(roomResizeCommand,params,env,{history:false}).ok);
  assert.deepEqual([2,3,5].map(i=>state.nodes[i].z),[240,240,240]);
  assert.ok(env.services.detectRooms().every(r => roomMeasurements(state,r).interior));
});

test('an L-shaped neighbour disables the side before moving any node', () => {
  const {state,env} = rig();
  state.nodes.push({x:800,z:0},{x:800,z:500},{x:400,z:500});
  state.walls.push({id:6,a:1,b:4,thickness:10},{id:7,a:4,b:5,thickness:10},
    {id:8,a:5,b:6,thickness:10},{id:9,a:6,b:2,thickness:10});
  env.services.detectRooms = () => roomCyclesOf(state.walls,state.nodes);
  const before = structuredClone(state);
  const result = roomResizeCommand.prepare({roomKey:'1,2,3,4',width:420,depth:280,sideX:'high'},env);
  assert.equal(result.reason,'RESIZE_SHAPE');
  assert.deepEqual(state,before);
});

test('contents, constraints, locks and invalid dimensions refuse without edits',()=>{
 for(const [setup,reason]of [[s=>s.items.push({id:8}),'RESIZE_CONTENTS'],[s=>s.wallCons=[{}],'RESIZE_CONSTRAINTS'],[s=>s.roomMeta['1,2,3,4'].locked=true,'ROOM_LOCKED']]){
  const r=rig();setup(r.state);const before=JSON.stringify(r.state);assert.equal(r.resize(500,300).reason,reason);assert.equal(JSON.stringify(r.state),before);
 }
 const r=rig();assert.equal(r.resize(0,300).reason,'INVALID_ROOM_SIZE');
});
test('newly added content invalidates a prepared resize',()=>{
 const r=rig(),prepared=prepareCommand(roomResizeCommand,{roomKey:'1,2,3,4',width:500,depth:300},r.env);
 assert.equal(prepared.ok,true);r.state.items.push({id:9});
 const before=JSON.stringify(r.state);const result=executePrepared(prepared,r.env,{history:false});
 assert.equal(result.ok,false);assert.equal(JSON.stringify(r.state),before);
});
test('nearby independent walls cannot be swallowed or overlapped by a resize',()=>{
 const r=rig();r.state.nodes.push({x:500,z:20},{x:500,z:280});r.state.walls.push({id:9,a:4,b:5,thickness:20});
 const before=JSON.stringify(r.state);assert.equal(r.resize(600,280).reason,'RESIZE_NEIGHBOUR');assert.equal(JSON.stringify(r.state),before);
 assert.equal(r.resize(430,280).ok,true);
});
test('a resize preserves space for the adjacent wall at an opening jamb',()=>{
 const r=rig();r.state.openings=[{id:5,wall:1,s:250,width:80,height:210,sill:0}];
 // The new reference end is 295; the inner face of its 20cm wall is 285.
 // The opening ends at 290, so a reference-line-only check would accept it.
 const before=JSON.stringify(r.state);assert.equal(r.resize(265,280).reason,'RESIZE_OPENING');assert.equal(JSON.stringify(r.state),before);
});

test('a furnished resize carries wall attachments and linked routes in one undo step', () => {
  const r = rig(), {state} = r;
  state.items = [
    {id:11, x:375, z:110, w:10, d:10, on:12},
    {id:12, x:375, z:110, w:30, d:70, hold:{wall:2, side:1}},
    {id:13, x:100, z:120, w:80, d:50, rot:30},
  ];
  state.openings = [{id:14, wall:2, s:210, width:60, type:'window'}];
  state.mep = {
    nodes:[{id:15, wall:2, layer:'wall', s:60, x:400, z:60}, {id:16, layer:'floor', x:100, z:80}],
    runs:[{id:17, layer:'wall', a:15, pts:[{x:400,z:60},{x:400,z:0},{x:200,z:0}]}],
  };
  const original = structuredClone(state);
  const steps = [];
  r.env.history = {
    begin() { steps.push(structuredClone(state)); return steps.length; },
    commit() { return true; },
    abort() { Object.assign(state, steps.pop()); },
  };
  const result = executeCommand(roomResizeCommand, {roomKey:r.face().key, width:450, depth:280}, r.env);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(steps.length, 1);
  assert.equal(state.nodes[1].x, 480);
  assert.deepEqual(state.items.map(i=>i.x), [455,455,100]);
  assert.deepEqual(state.items[2], original.items[2]);
  assert.equal(state.openings[0].s, 210);
  assert.deepEqual(state.mep.nodes[0], {...original.mep.nodes[0],x:480});
  assert.deepEqual(state.mep.nodes[1], original.mep.nodes[1]);
  assert.deepEqual(state.mep.runs[0].pts, [{x:480,z:60},{x:480,z:0},{x:200,z:0}]);
  Object.assign(state, steps.pop());
  assert.deepEqual(state, original);
});

test('the first obstruction is named even when the wall would pass completely over it', () => {
  const r = rig();
  r.state.items = [
    {id:9, name:'Wardrobe', x:350, z:120, w:60, d:40, rot:45},
    {id:10, name:'Sofa', x:310, z:180, w:60, d:50},
  ];
  const before = structuredClone(r.state);
  for (const width of [300, 150]) {
    const result = r.resize(width, 280);
    assert.equal(result.blocker.name, 'Wardrobe');
    assert.deepEqual(r.state, before);
  }
  assert.equal(r.resize(420, 280).ok, true);
  assert.deepEqual(r.state.items, before.items);
});

test('a shortened host checks mounted pieces, service stations, and runs before applying', () => {
  for (const [kind, setup] of [
    ['item', s => s.items.push({id:8, x:320, z:20, w:60, d:30, hold:{wall:1}})],
    ['mepNode', s => s.mep = {nodes:[{id:9, layer:'wall', wall:1, s:320, x:320, z:0}]}],
    ['mepRun', s => s.mep = {runs:[{id:10, layer:'wall', pts:[{x:200,z:0},{x:320,z:0}]}]}],
    ['slab', s => s.slabOpenings = [{id:11, x:320, z:120, w:60, d:60}]],
  ]) {
    const r = rig();
    setup(r.state);
    const original = structuredClone(r.state);
    assert.equal(r.resize(220, 280).blocker.kind, kind);
    assert.deepEqual(r.state, original);
  }
});

test('resize refuses a new collision by name, but allows height clearance and riders', () => {
  const r = rig();
  const cabinet = {id: 10, name: 'Cabinet', x: 360, z: 150, w: 60, d: 60, h: 90, hold: {wall: 2}};
  const island = {id: 11, name: 'Island', x: 260, z: 150, w: 60, d: 60, h: 90};
  const rider = {id: 12, on: 10, x: 360, z: 150, w: 20, d: 20, h: 10, elev: 90};
  r.state.items = [rider, cabinet, island];
  const before = structuredClone(r.state);
  const result = r.resize(300, 280);
  assert.equal(result.reason, 'RESIZE_CONTENTS');
  assert.equal(result.blocker.name, 'Island');
  assert.deepEqual(r.state, before);
  cabinet.elev = 100;
  rider.elev = 190;
  assert.ok(r.resize(300, 280).ok);
  assert.equal(cabinet.x, 290);
  assert.equal(rider.x, 290);
});

test('a carried cabinet can overlap a rug but still stops at a solid piece', () => {
  const r = rig();
  const cabinet = {id:10,type:'wardrobe',x:360,z:150,w:60,d:60,h:90,hold:{wall:2}};
  const rug = {id:11,type:'rug',x:200,z:150,w:160,d:200,h:1};
  r.state.items = [cabinet,rug];
  assert.ok(r.resize(300,280).ok);
  assert.equal(cabinet.x,290);
  assert.equal(rug.x,200);
  assert.equal(Object.hasOwn(rug,'blocksPlacement'),false);
  const solid = rig();
  solid.state.items = [{...cabinet,x:360},{...rug,type:'table'}];
  assert.equal(solid.resize(300,280).reason,'RESIZE_CONTENTS');
});

test("C26. A choice blocked only by a releasable length reaches the release preview",()=>{
  const {state,env,face} = rig();
  state.nodes.push({x:800,z:0},{x:-400,z:0});
  state.walls.push({id:6,a:1,b:4,thickness:10},{id:7,a:0,b:5,thickness:10});
  state.walls[2].dimUser = 1;
  const params = {roomKey:face().key,width:330,depth:280};
  const result = roomResizeCommand.prepare(params,env);
  assert.equal(result.reason,"ROOM_BOUNDARY_CHOICE");
  const choice = result.choices.find(c=>c.side==="high");
  assert.equal(choice.obstruction,null);
  assert.equal(roomResizeCommand.prepare({...params,sideX:choice.side},env).broken[0].id,3);
});
