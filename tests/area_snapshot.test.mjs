// js/area_snapshot.js activeFloorArea: the planning guide asks for it after
// every plan paint, so its cache key must not read the plan's pictures (wall
// textures, room floors are data: URLs of up to megabytes), while every
// geometric or room-type change still recomputes.
import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { activeFloorArea, floorAreaForRooms } from "../js/area_snapshot.js";
import { sheetSnapshot } from "../js/drawing_snapshot.js";
import { detectRooms } from "../js/geometry.js";

function room(width=600, depth=400) {
  S.nodes = [{ x: 0, z: 0 }, { x: width, z: 0 }, { x: width, z: depth }, { x: 0, z: depth }];
  S.walls = [
    { id: 1, a: 0, b: 1, thickness: 10, height: 270 },
    { id: 2, a: 1, b: 2, thickness: 10, height: 270 },
    { id: 3, a: 2, b: 3, thickness: 10, height: 270 },
    { id: 4, a: 3, b: 0, thickness: 10, height: 270 },
  ];
  S.openings = []; S.slabOpenings = []; S.wallTypes = []; S.roomMeta = {};
}

// how many characters JSON.stringify produced while `fn` ran
function stringified(fn) {
  const real = JSON.stringify;
  let chars = 0;
  JSON.stringify = function (...args) { const s = real.apply(JSON, args); chars += s ? s.length : 0; return s; };
  try { return { value: fn(), chars }; } finally { JSON.stringify = real; }
}

test("a picture on a wall or a room floor neither recomputes the area nor gets serialized", () => {
  room();
  const key = detectRooms()[0].key;
  S.roomMeta[key] = { name: "Den" };
  const plain = activeFloorArea();
  assert.ok(plain.entries.length >= 1);
  const big = (c) => "data:image/jpeg;base64," + c.repeat(1 << 20);
  S.walls[0].tex = big("A");
  S.roomMeta[key].floorTex = big("B");
  const run = stringified(() => activeFloorArea());
  console.log("# area key serialized " + run.chars + " characters with two 1 MB pictures");
  assert.equal(run.value, plain, "a picture-only change is a cache hit");
  assert.ok(run.chars < 20000, "the pictures are not serialized (" + run.chars + ")");
  // on a miss, the per-wall copies leave the pictures out too
  S.walls[0].thickness = 20;
  const miss = stringified(() => activeFloorArea());
  assert.notEqual(miss.value, plain, "a wall change recomputes");
  assert.ok(miss.chars < 20000, "the wall copies carry no picture (" + miss.chars + ")");
  // and gives what a plan without pictures gives
  delete S.walls[0].tex; delete S.roomMeta[key].floorTex;
  S.walls[0].thickness = 21; activeFloorArea(); S.walls[0].thickness = 20; // force a fresh compute
  assert.deepEqual(activeFloorArea(), miss.value);
});

test("the room type and the openings still change the area key", () => {
  room();
  const a = activeFloorArea();
  const key = detectRooms()[0].key;
  S.roomMeta[key] = { roomType: "balcony", floorTex: "data:image/png;base64,AAAA" };
  const b = activeFloorArea();
  assert.notEqual(b, a, "a room type recomputes");
  assert.notDeepEqual(b, a);
  S.openings = [{ id: "d", type: "door", wall: 1, s: 300, width: 90, sill: 0, height: 205 }];
  assert.notEqual(activeFloorArea(), b, "an opening recomputes");
  S.slabOpenings = [{ id: "v", x: 300, z: 200, w: 50, d: 50 }];
  const c = activeFloorArea();
  S.slabOpenings[0].w = 60;
  assert.notEqual(activeFloorArea(), c, "a slab opening recomputes");
});

function appendArc(a,b,bulge,thickness=10) {
  const i=S.nodes.length;
  const wall={id:100,a:i,b:i+1,thickness,height:270,bulge};
  S.nodes.push(a,b);
  S.walls.push(wall);
  return wall;
}

test("a detached arc affects report area only when its finite wall faces cross the room",()=>{
  room(410,310);
  const [face]=detectRooms();
  S.roomMeta[face.key]={roomType:"bedroom"};
  S.openings=[{id:"d",type:"door",wall:1,s:200,width:80,sill:0,height:205}];
  S.slabOpenings=[{id:"v",x:200,z:150,w:20,d:20}];
  const base=activeFloorArea();
  assert.ok(Math.abs(base.indoor-12)<1e-8,"the door threshold adds 0.04 m² and the slab void removes it");
  const curve=appendArc({x:5000,z:5000},{x:5100,z:5000},.5);
  assert.deepEqual(activeFloorArea(),base,"a distant arc leaves both the usable area and footprint measurable");
  assert.deepEqual(floorAreaForRooms(detectRooms(),S.walls),base,"an explicit phase view has the same area");
  S.nodes[curve.a]={x:100,z:-30};S.nodes[curve.b]={x:300,z:-30};curve.bulge=1;
  assert.deepEqual(activeFloorArea(),base,"the circle overlaps the room but the arc bends away");
  curve.bulge=-1;
  assert.equal(activeFloorArea().entries[0].area,null,"the same curve turned inward crosses the room");
  S.nodes[curve.a].z=S.nodes[curve.b].z=-104;
  curve.thickness=4;
  assert.deepEqual(activeFloorArea(),base);
  curve.thickness=20;
  assert.equal(activeFloorArea().indoor,null,"the outer wall face can cross without its center line crossing");
});

test("an unknown curved room leaves clear entries and wholly clear categories measurable",()=>{
  room(410,310);
  const right=S.nodes.map(({x,z})=>({x:x+1000,z}));
  S.nodes.push(...right);
  S.walls.push(...S.walls.map(w=>({...w,id:w.id+4,a:w.a+4,b:w.b+4})));
  const [left,clear]=detectRooms().slice().sort((a,b)=>a.cx-b.cx);
  S.roomMeta[left.key]={roomType:"bedroom"};
  S.roomMeta[clear.key]={roomType:"bedroom"};
  appendArc({x:100,z:100},{x:300,z:100},-.5);
  const mixed=activeFloorArea();
  assert.deepEqual(mixed.entries.map(entry=>entry.area),[null,12]);
  assert.equal(mixed.indoor,null);
  assert.equal(mixed.footprint,null);
  assert.equal(mixed.unresolved,1);
  assert.equal(sheetSnapshot({phase:"all"}).area.m2,null);

  S.roomMeta[left.key].roomType="balcony";
  const outdoorUnknown=activeFloorArea();
  assert.equal(outdoorUnknown.indoor,12);
  assert.equal(outdoorUnknown.outdoor,null);
  assert.equal(outdoorUnknown.footprint,13.44);
  assert.equal(sheetSnapshot({phase:"all"}).area.m2,12);

  delete S.roomMeta[left.key];
  const unclassifiedUnknown=activeFloorArea();
  assert.equal(unclassifiedUnknown.indoor,12);
  assert.equal(unclassifiedUnknown.unclassified,null);
  assert.equal(sheetSnapshot({phase:"all"}).area.m2,null,"the regional sheet omits a partial living total");
});

test("M101. The traced sheet counts each shell once, excluding nested outdoor rooms",()=>{
  room(800,600);
  S.nodes.push({x:200,z:150},{x:600,z:150},{x:600,z:450},{x:200,z:450});
  S.walls.push(...S.walls.map(w=>({...w,id:w.id+4,a:w.a+4,b:w.b+4})));
  const [hall,studio]=detectRooms().sort((a,b)=>b.area-a.area);
  S.roomMeta[hall.key]={roomType:"living"};
  for (const kind of ["railing","half","roomDivider"]) {
    S.walls[4].kind=kind;
    delete S.roomMeta[studio.key];
    assert.equal(sheetSnapshot({phase:"all"}).area.m2,48,kind);
    S.roomMeta[studio.key]={roomType:"terrace"};
    assert.equal(sheetSnapshot({phase:"all"}).area.m2,36,kind);
  }
  S.walls[0].bulge=.2;
  assert.equal(sheetSnapshot({phase:"all"}).area.m2,null);
});

test("M101. A traced living room beside an outdoor room excludes the outdoor trace",()=>{
  room(400,300);
  S.nodes.push({x:800,z:0},{x:800,z:300});
  S.walls.push(...[[1,4],[4,5],[5,2]].map(([a,b],i)=>({...S.walls[0],id:5+i,a,b})));
  S.walls[3].kind=S.walls[5].kind="railing";
  const [west,east]=detectRooms().sort((a,b)=>a.cx-b.cx);
  S.roomMeta[west.key]={roomType:"living"};
  assert.equal(sheetSnapshot({phase:"all"}).area.m2,24);
  for(const roomType of ["balcony","serviceBalcony","terrace"]){
    S.roomMeta[east.key]={roomType};
    assert.equal(sheetSnapshot({phase:"all"}).area.m2,12,roomType);
  }
});

test("a curved room boundary remains unresolved in floor and phase area reports",()=>{
  room(410,310);
  S.walls[0].bulge=.25;
  const [face]=detectRooms();
  S.roomMeta[face.key]={roomType:"bedroom"};
  for(const report of [activeFloorArea(),floorAreaForRooms([face],S.walls)]){
    assert.deepEqual(report.entries,[{key:face.key,type:"bedroom",area:null}]);
    assert.equal(report.indoor,null);
    assert.equal(report.footprint,null);
    assert.equal(report.unresolved,1);
  }
});

test("a curved wall in the missing corner of an L-shaped room leaves its report area measurable",()=>{
  room();
  S.nodes=[{x:0,z:0},{x:400,z:0},{x:400,z:100},{x:100,z:100},{x:100,z:400},{x:0,z:400}];
  S.walls=S.nodes.map((_,i)=>({id:i+1,a:i,b:(i+1)%S.nodes.length,thickness:10,height:270}));
  S.roomMeta[detectRooms()[0].key]={roomType:"bedroom"};
  const base=activeFloorArea();
  assert.ok(base.indoor>0);
  const curve=appendArc({x:120,z:150},{x:240,z:150},-1);
  assert.deepEqual(activeFloorArea(),base);
  curve.bulge=1;
  assert.equal(activeFloorArea().indoor,null);
});
