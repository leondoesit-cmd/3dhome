import "./helpers/israel_region.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { applyRoomCreate, prepareRoomCreate, roomRequest, roomDraftBounds } from "../js/commands/room_create.js";
import { materializeWallFallback } from "../js/commands/wall_draw.js";
import { roomCyclesOf, wallAxisNodes } from "../js/geometry.js";
import { roomMeasurements } from "../js/room_summary.js";
import { WALL_DRAW_FROM, WALL_DRAW_PRESETS, setWallDrawFrom, setWallDrawPreset } from "../js/wall_draw.js";
import { wallLocationOffset } from "../js/wall_types.js";
import { withWallDocument } from "../js/wall_context.js";
import { addRoomRect, roomConError, roomIssues, solveRoomCons } from "../js/room_cons.js";

const fresh = () => ({nodes:[],walls:[],openings:[],items:[],roomMeta:{},roomCons:[],wallCons:[],idc:10});
const loops = state => roomCyclesOf(state.walls,state.nodes,state);
const close = (a,b,msg) => assert.ok(Math.abs(a-b)<1e-6,msg+" "+a+" vs "+b);
function build(state,params) {
  const before = structuredClone(state);
  const trial = prepareRoomCreate(params,{state});
  assert.deepEqual(state,before);
  assert.ok(trial.ok,trial.reason);
  const built = applyRoomCreate(JSON.parse(JSON.stringify(trial.plan)),{state});
  assert.ok(built.ok,built.reason);
  assert.deepEqual(built.bounds,trial.plan.params.previewBounds);
  return built.bounds;
}
function refuse(state,params,reason) {
  const before = structuredClone(state);
  const trial = prepareRoomCreate(params,{state});
  assert.equal(trial.reason,reason);
  assert.deepEqual(state,before);
  return trial;
}
const inner = {loc:"face",dimSide:1,datum:"interior",thickness:10};
const rectangle = (x,z,w,d) => ({...inner,from:{x,z},to:{x:x+w,z:z+d},inside:{width:Math.abs(w),depth:Math.abs(d)}});

for (const preset of WALL_DRAW_PRESETS) for (const reference of WALL_DRAW_FROM) {
  test("Room palette / "+preset.id+" / "+reference.id+" / drag, inside and centre",()=>{
    setWallDrawPreset(preset.id);
    const spec = setWallDrawFrom(reference.id);
    for (const basis of ["drag","inside","center"]) {
      const state = fresh(), from = {x:0,z:0};
      const inside = basis==="drag" ? null : {width:400,depth:300,...(basis==="center" && {basis})};
      const extra = inside ? 2*wallLocationOffset(spec,state)+(basis==="inside" ? spec.thickness : 0) : 0;
      const to = {x:400+extra,z:300+extra};
      const ghost = roomDraftBounds(state,from,to,spec,inside);
      const bounds = build(state,roomRequest(from,to,spec,inside));
      assert.deepEqual(bounds,ghost);
      assert.equal(state.walls.length,4);
      const rooms = loops(state);
      assert.equal(rooms.length,1);
      const axes = state.walls.map(w=>{
        assert.equal(w.wallTypeId,preset.typeId);
        assert.equal(w.kind,preset.kind);
        assert.equal(w.datum,reference.datum);
        assert.equal(w.thickness,spec.thickness);
        return wallAxisNodes(w,state.nodes,state)[w.a];
      });
      // Measure perpendicular to each pair of built walls. End caps along
      // the other axis are not extrema of the measured faces.
      for (const [dim,axis,i,j,want] of [["width","x",1,3,400],["depth","z",2,0,300]]) {
        const middle = axes[i][axis]-axes[j][axis];
        const halfSum = (state.walls[i].thickness+state.walls[j].thickness)/2;
        const referenceSpan = state.nodes[state.walls[i].a][axis]-state.nodes[state.walls[j].a][axis];
        close(bounds[dim],middle-halfSum,basis);
        close(bounds[axis==="x"?"outsideWidth":"outsideDepth"],middle+halfSum,basis);
        close(basis==="drag" ? referenceSpan : basis==="center" ? middle : middle-halfSum,want,basis);
      }
      if (preset.kind!=="normal") assert.equal(roomMeasurements(state,rooms[0]).interior,null);
    }
  });
}

test("M57. A demolished boundary cannot bypass a room lock or a fixed size",()=>{
  for (const hold of ["locked","fixedSize"]) for (const index of [0,2]) {
    const state = fresh();
    build(state,{...rectangle(0,0,400,300),name:"Living"});
    state.walls[index].phase="demolition";
    state.roomMeta[loops(state)[0].key][hold]=true;
    refuse(state,rectangle(0,0,200,150),"ROOM_LOCKED");
  }
});

test("M58. A circular body blocks the floor and new material, while its empty chord stays free",()=>{
  for (const locked of [false,true]) {
    const state = fresh();
    state.nodes=[{x:200,z:0},{x:200,z:400}];
    state.walls=[{id:1,a:0,b:1,bulge:0.25,thickness:10,locked}];
    refuse(state,rectangle(100,100,300,200),"ROOM_WALL_CROSSED");
    // The axis peaks at 250, the face at 255. The new wall starts at 254.
    refuse(state,rectangle(264,150,100,100),"ROOM_WALL_CROSSED");
    build(structuredClone(state),rectangle(265,150,100,100));
    build(structuredClone(state),rectangle(160,160,65,80));
    state.walls[0]={id:1,a:1,b:0,curve:{bulge:-0.25},thickness:10,locked};
    refuse(state,rectangle(240,150,100,100),"ROOM_WALL_CROSSED");
    state.walls[0].phase="demolition";
    build(state,rectangle(100,100,300,200));
  }
});

test("M59. Either or both centres can belong to thicker existing walls, in both directions",()=>{
  for (const sign of [-1,1]) for (const across of [false,true]) for (const horizontal of [false,true]) {
    const state = fresh();
    const point = (x,z) => horizontal ? {x:z,z:x} : {x,z};
    state.nodes = [point(400,0),point(400,400)];
    state.walls = [{id:1,a:0,b:1,thickness:20}];
    const far = 400+sign*150;
    if (across) {
      state.nodes.push(point(far,0),point(far,400));
      state.walls.push({id:2,a:3,b:2,thickness:30});
    }
    const bounds = build(state,{from:point(400,60),to:point(far,160),thickness:10,
      inside:{basis:"center",width:horizontal?100:150,depth:horizontal?150:100}});
    const halfSum = across ? 25 : 15;
    assert.equal(horizontal?bounds.depth:bounds.width,150-halfSum);
    assert.equal(horizontal?bounds.outsideDepth:bounds.outsideWidth,150+halfSum);
    const axis = horizontal?"z":"x";
    assert.ok(state.walls.some(w=>[w.a,w.b].every(n=>state.nodes[n][axis]===far)));
  }
});

test("M59. A builder changing only the outside size cannot pass the final face check",()=>{
  const state = fresh(), before = structuredClone(state);
  const trial = prepareRoomCreate(rectangle(0,0,400,300),{state});
  assert.ok(trial.ok);
  const built = applyRoomCreate(trial.plan,{state,services:{
    materializeWall(side,env) {
      return materializeWallFallback({...side,thickness:20},env);
    },
  }});
  assert.equal(built.reason,"ROOM_FACE_MISMATCH");
  assert.deepEqual(state,before);
});

test("M63. Resizing the main layer keeps the actual finishes on both sides of the core",()=>{
  for (const datum of ["main-interior","main-exterior"]) {
    const state = fresh();
    const params = {...rectangle(0,0,400,300),type:"exterior",datum,thickness:35,
      dimSide:datum==="main-interior"?1:-1};
    const bounds = build(state,params);
    assert.equal(bounds.x1-bounds.x0,datum==="main-interior"?404:456);
    assert.equal(bounds.outsideWidth,470);
    for (const wall of state.walls) assert.equal(wall.layers.find(l=>l.main).thickness,26);
  }
});

test("M61. Collinear splits preserve a live rectangle rule. A saved L reports the violation without moving",()=>{
  const state = fresh();
  build(state,{...rectangle(0,0,400,300),name:"Living"});
  withWallDocument(state,()=>assert.ok(addRoomRect(loops(state)[0].key)));
  build(state,rectangle(400,70,150,140));
  const key = state.roomCons[0].room;
  assert.equal(loops(state).find(r=>r.key===key).pts.length,6);
  const division = rectangle(0,0,200,150);
  refuse(state,division,"ROOM_RECT_HELD");
  for (const invalid of [false,true]) {
    const saved = structuredClone(state);
    // Reproduce the old saved division without disabling any production guard.
    if (invalid) {
      saved.roomCons[0].off=true;
      build(saved,division);
      delete saved.roomCons[0].off;
    }
    const reopened = JSON.parse(JSON.stringify(saved));
    withWallDocument(reopened,()=>{
      const before = structuredClone(reopened);
      const error = roomConError(reopened.roomCons[0]);
      if (invalid) assert.ok(error>0);
      else assert.equal(error,0);
      assert.equal(roomIssues().length,Number(invalid));
      assert.equal(solveRoomCons().moved,0);
      assert.deepEqual(reopened,before);
    });
  }
  build(state,rectangle(0,0,400,150));
  withWallDocument(state,()=>assert.equal(roomConError(state.roomCons[0]),0));
});

test("M65. A narrow starting strip needs a new origin. A far-side offer fits from the same point",()=>{
  const state = fresh();
  build(state,rectangle(0,0,400,300));
  for (const gap of [12,15,19]) for (const sign of [1,-1]) {
    const x = sign>0 ? gap : 400-gap;
    const miss = refuse(state,rectangle(x,0,sign*150,300),"ROOM_GAP_TOO_SMALL");
    assert.equal(miss.moveStart,true);
    assert.equal(miss.available,undefined);
    const moved = sign>0 ? 0 : 400;
    build(structuredClone(state),rectangle(moved,0,sign*150,300));
    const far = refuse(state,rectangle(moved,0,sign*(400-gap),150),"ROOM_GAP_TOO_SMALL");
    assert.deepEqual(far.available,{width:400,depth:150});
    build(structuredClone(state),rectangle(moved,0,sign*far.available.width,far.available.depth));
  }
});
