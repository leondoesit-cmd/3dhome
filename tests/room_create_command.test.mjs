import test from "node:test";
import assert from "node:assert/strict";
import { materializeWallFallback } from "../js/commands/wall_draw.js";
import { roomCyclesOf, wallAxisNodes } from "../js/geometry.js";
import { roomMeasurements } from "../js/room_summary.js";
import { splitWallAtNode } from "../js/room_graph.js";
import { splitDependencies } from "../js/wall_protection.js";
import {
  applyRoomCreate,
  missingSideParts,
  roomDraftBounds,
  prepareRoomCreate,
  previewRoomCreate,
} from "../js/commands/room_create.js";

function fixture() {
  return { nodes: [], walls: [], openings: [], items: [], idc: 10 };
}

test("room.create prepares four serializable wall plans and a pure preview", () => {
  const state = fixture(), env = { state, version: { current: () => 4 } };
  const result = prepareRoomCreate({
    from: { x: 100, z: 80 }, to: { x: 0, z: 0 },
    loc: "face", dimSide: 1, thickness: 20,
  }, env);
  assert.equal(result.ok, true);
  assert.equal(result.plan.expectedVersion, 4);
  assert.equal(result.plan.params.walls.length, 4);
  assert.ok(result.plan.params.walls.every((wall) => wall.loc === "face" && wall.dimSide === 1));
  const before = structuredClone(state);
  assert.deepEqual(previewRoomCreate(result.plan), {
    kind: "room",
    outline: [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 80 }, { x: 0, z: 80 }],
    style: "ghost-valid",
  });
  assert.deepEqual(state, before);
  assert.doesNotThrow(() => JSON.stringify(result.plan));
});

test("room.create rejects invalid and undersized bounds with codes", () => {
  const env = { state: fixture() };
  assert.equal(prepareRoomCreate({ from: null, to: { x: 4, z: 4 } }, env).reason, "INVALID_ROOM_BOUNDS");
  assert.equal(prepareRoomCreate({ from: { x: 0, z: 0 }, to: { x: 19, z: 40 } }, env).reason, "ROOM_TOO_SMALL");
});

test("room.create fallback builds one closed four-wall loop", () => {
  const state = fixture(), env = { state };
  const prepared = prepareRoomCreate({ from: { x: 0, z: 0 }, to: { x: 400, z: 300 } }, env);
  const result = applyRoomCreate(prepared.plan, env);
  assert.equal(result.ok, true);
  assert.equal(state.nodes.length, 4);
  assert.equal(state.walls.length, 4);
  assert.deepEqual(state.walls.map((wall) => [wall.a, wall.b]), [[0, 1], [1, 2], [2, 3], [3, 0]]);
  assert.equal(result.created.filter((entry) => entry.kind === "wall").length, 4);
  assert.deepEqual(result.effects.events[0].wallIds, [10, 11, 12, 13]);
});

/* A room beside a room: the wall between them is one wall, whoever drew it. */
function draw(env, from, to, extra) {
  const prepared = prepareRoomCreate({ from, to, ...extra }, env);
  assert.equal(prepared.ok, true);
  return applyRoomCreate(prepared.plan, env);
}
const spans = (state, ids) => state.walls.filter((wall) => ids.includes(wall.id)).map((wall) => {
  const a = state.nodes[wall.a], b = state.nodes[wall.b];
  return [a.x, a.z, b.x, b.z];
});

test("a room of the same depth shares its neighbour's wall", () => {
  const state = { ...fixture(), roomMeta: {} }, env = { state };
  draw(env, { x: 0, z: 0 }, { x: 400, z: 300 });
  const result = draw(env, { x: 400, z: 0 }, { x: 700, z: 300 }, { name: "Kitchen" });
  assert.equal(result.ok, true);
  assert.equal(state.walls.length, 7);
  assert.equal(state.nodes.length, 6);
  assert.deepEqual(result.effects.events[0].wallIds, [14, 15, 16]);
  // the name belongs to the whole loop, shared wall 11 included
  assert.equal(result.effects.events[0].roomKey, "11,14,15,16");
  assert.equal(state.roomMeta["11,14,15,16"].name, "Kitchen");
});

test("a deeper room adds only the part of the side its neighbour does not have", () => {
  const state = fixture(), env = { state };
  draw(env, { x: 0, z: 0 }, { x: 400, z: 300 });
  const result = draw(env, { x: 400, z: 0 }, { x: 700, z: 500 });
  assert.equal(result.ok, true);
  assert.equal(state.walls.length, 8);
  const onLine = spans(state, state.walls.map((wall) => wall.id)).filter((s) => s[0] === 400 && s[2] === 400)
    .map((s) => [Math.min(s[1], s[3]), Math.max(s[1], s[3])]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(onLine, [[0, 300], [300, 500]]);
});

test("a room reaching past both ends of a wall fills in both missing parts", () => {
  const state = fixture(), env = { state };
  draw(env, { x: 0, z: 100 }, { x: 400, z: 300 });
  assert.deepEqual(missingSideParts(state, { x: 400, z: 0 }, { x: 400, z: 500 }), [
    { from: { x: 400, z: 0 }, to: { x: 400, z: 100 } },
    { from: { x: 400, z: 300 }, to: { x: 400, z: 500 } },
  ]);
  // a side inside a longer wall has nothing missing, in either direction
  assert.deepEqual(missingSideParts(state, { x: 400, z: 250 }, { x: 400, z: 150 }), []);
});

test("walls that will not be there do not count: curved, to be demolished, or on a parallel line", () => {
  for (const change of [{ bulge: 20 }, { phase: "demolition" }]) {
    const state = fixture(), env = { state };
    draw(env, { x: 0, z: 0 }, { x: 400, z: 300 });
    Object.assign(state.walls[1], change);
    assert.equal(missingSideParts(state, { x: 400, z: 0 }, { x: 400, z: 300 }).length, 1);
    assert.equal(missingSideParts(state, { x: 0, z: 0 }, { x: 0, z: 300 }).length, 0);
    assert.equal(missingSideParts(state, { x: 10, z: 0 }, { x: 10, z: 300 }).length, 1);
  }
});

test("the same room twice is refused and changes nothing", () => {
  const state = { ...fixture(), roomMeta: {} }, env = { state };
  draw(env, { x: 0, z: 0 }, { x: 400, z: 300 });
  const before = structuredClone(state);
  assert.deepEqual(prepareRoomCreate({from:{x:0,z:0},to:{x:400,z:300}},env), {ok:false,reason:"ROOM_EXISTS"});
  assert.deepEqual(state, before);
});

test("two rooms measured from inside share the wall between them, on any side", () => {
  const inside = { loc: "face", dimSide: 1, thickness: 10 };
  for (const [from, to] of [
    [{ x: 430, z: 0 }, { x: 730, z: 350 }], [{ x: -310, z: 0 }, { x: -10, z: 350 }],
    [{ x: 0, z: 360 }, { x: 420, z: 600 }], [{ x: 0, z: -250 }, { x: 420, z: -10 }],
  ]) {
    const state = fixture(), env = { state };
    draw(env, { x: 0, z: 0 }, { x: 420, z: 350 }, inside);
    const result = draw(env, from, to, inside);
    assert.equal(result.ok, true);
    assert.equal(state.walls.length, 7, JSON.stringify(from));
    assert.equal(state.nodes.length, 6);
  }
});

test("a corner that just misses the end of the shared wall meets it, and the room stays square", () => {
  const state = fixture(), env = { state };
  draw(env, { x: 0, z: 0 }, { x: 400, z: 350 });
  draw(env, { x: 400, z: 0 }, { x: 700, z: 355 });
  assert.equal(state.walls.length, 7);
  for (const wall of state.walls) {
    const a = state.nodes[wall.a], b = state.nodes[wall.b];
    assert.ok(a.x === b.x || a.z === b.z);
  }
  // a real step stays a step
  draw(env, { x: 0, z: 350 }, { x: 370, z: 600 });
  assert.ok(state.nodes.some((node) => node.x === 370 && node.z === 350));
});

test("a flat measured from inside, corner by corner, closes with every wall drawn once", () => {
  const inside = { loc: "face", dimSide: 1, thickness: 10 }, state = fixture(), env = { state };
  // corners as the pointer gives them: on the old line, or on a wall's middle
  draw(env, { x: 0, z: 0 }, { x: 420, z: 350 }, inside);
  draw(env, { x: 420, z: 0 }, { x: 730, z: 355 }, inside);
  draw(env, { x: 0, z: 350 }, { x: 735, z: 700 }, inside);
  assert.equal(state.walls.length, 10);
  assert.deepEqual([...new Set(state.nodes.map((node) => node.x))].sort((a, b) => a - b), [0, 420, 730]);
  assert.deepEqual([...new Set(state.nodes.map((node) => node.z))].sort((a, b) => a - b), [0, 350, 700]);
});

test("M28. The host is shared for a clicked rectangle, but touching backs stay separate",()=>{
  for (const x of [395,410]) {
    const state = fixture(), env = {state};
    draw(env,{x:0,z:0},{x:400,z:300});
    const result = draw(env,{x,z:0},{x:x+250,z:300});
    assert.ok(result.ok);
    assert.equal(state.walls.length,x===395 ? 7 : 8);
    assert.equal(Math.max(...state.nodes.map(n=>n.x)),x===395 ? 650 : 660);
  }
});

test("M28. An opening on the intended cut prevents the join without touching the host",()=>{
  const state = fixture(), env = {state};
  draw(env,{x:0,z:0},{x:400,z:300});
  state.openings.push({wall:11,id:50,s:90,width:80,type:"door"});
  const before = structuredClone(state);
  const result = prepareRoomCreate({from:{x:395,z:90},to:{x:645,z:270}},env);
  assert.equal(result.reason,"OPENING_BLOCKED");
  assert.deepEqual(state,before);
});

test("M29. A standalone room command splits a held wall without losing either hold",()=>{
  const state = fixture(), env = {state};
  draw(env,{x:0,z:0},{x:400,z:300});
  Object.assign(state.walls[1],{dimUser:1,lock:true,lockL:300,lockClearL:290});
  assert.ok(draw(env,{x:400,z:60},{x:600,z:200}).ok);
  const parts = state.walls.filter(w=>state.nodes[w.a].x===400 && state.nodes[w.b].x===400);
  assert.equal(parts.length,3);
  for (const part of parts) {
    assert.equal(part.lock,true);
    assert.equal(part.dimUser,1);
    assert.equal(part.lockL,Math.abs(state.nodes[part.a].z-state.nodes[part.b].z));
  }
});

test("M28. A nearby unrelated wall stays separate and an overlap away from the start is refused",()=>{
  const state = fixture(), env = {state};
  draw(env,{x:0,z:0},{x:400,z:300});
  const before = structuredClone(state);
  const blocked = prepareRoomCreate({from:{x:650,z:0},to:{x:405,z:300}},env);
  assert.equal(blocked.reason,"ROOM_WALL_OVERLAP");
  assert.deepEqual(state,before);
  assert.ok(draw(env,{x:411,z:0},{x:661,z:300}).ok);
  assert.equal(state.walls.length,8);
});

test("M28. A corner inside shares the partition and divides the room",()=>{
  const state = fixture(), env = {state};
  draw(env,{x:0,z:0},{x:400,z:300});
  const before = structuredClone(state);
  const result = prepareRoomCreate({from:{x:395,z:40},to:{x:150,z:260}},env);
  assert.ok(result.ok,result.reason);
  assert.deepEqual(state,before);
  assert.ok(applyRoomCreate(result.plan,env).ok);
  assert.equal(roomCyclesOf(state.walls,state.nodes,state).length,2);
  checkBodies(state,"inside");
});

const inner = {loc:"face",dimSide:1,datum:"interior",thickness:10};
function innerRoom() {
  const state = fixture();
  assert.ok(draw({state},{x:0,z:0},{x:400,z:300},inner).ok);
  return state;
}

function roomEnv(state) {
  const detectRooms = () => roomCyclesOf(state.walls,state.nodes,state);
  return {state,services:{detectRooms}};
}

function checkBodies(state, label) {
  const bodies = state.walls.map(w=>{
    const nodes = wallAxisNodes(w,state.nodes,state);
    const a = nodes[w.a], b = nodes[w.b];
    const axis = a.x===b.x ? "x" : "z", along = axis==="x" ? "z" : "x";
    assert.equal(a[axis],b[axis],label);
    return {w,axis,along,mid:a[axis],lo:Math.min(a[along],b[along]),hi:Math.max(a[along],b[along]),
      half:w.thickness/2,origin:a[along],direction:Math.sign(b[along]-a[along])};
  });
  for (const host of bodies) {
    for (const other of bodies) {
      if (host===other) continue;
      if (host.axis===other.axis) {
        assert.ok(Math.min(host.hi,other.hi)-Math.max(host.lo,other.lo)<=0.001 ||
          Math.abs(host.mid-other.mid)>=host.half+other.half-0.001,label+" parallel overlap");
      }
    }
  }
  for (const door of state.openings) {
    const host = bodies.find(b=>b.w.id===door.wall);
    const centre = host.origin+host.direction*door.s;
    assert.equal(door.width,80,label);
    assert.equal(centre,65,label);
    for (const other of bodies) {
      if (host===other || host.axis===other.axis) continue;
      assert.ok(other.lo>host.mid+host.half+0.001 || other.hi<host.mid-host.half-0.001 ||
        Math.abs(centre-other.mid)>=door.width/2+other.half-0.001,label+" blocked door");
    }
  }
}

// Independent oracle for this fixture. A start near a face or a corner
// joins the reference line. The only obstruction outside is the door
// along the right-hand band, from z=25 to z=105.
function gridExpectation(from, dx, dz, thickness, hasDoor) {
  const penetration = (f,d,lo,hi) => Math.min(hi,Math.max(f,f+d))-Math.max(lo,Math.min(f,f+d));
  if (penetration(from.x,dx,-150,250)>30 && penetration(from.z,dz,-15,285)>30)
    return "inside";
  if (!hasDoor || dx<0 || from.x<245 || from.x>250+thickness+5) return "build";
  // At the top corner the room starts on z=-15. A start on the body
  // within one draft thickness of the split uses the split at z=112.
  let z = from.z;
  if (Math.abs(z+15)<=thickness+5) z = -15;
  else if (from.x>=250 && from.x<=250+thickness && Math.abs(z-112)<10) z = 112;
  const low = Math.min(z,z+dz), high = Math.max(z,z+dz);
  const crossesDoor = low>25 && low<115 || high>15 && high<105;
  return crossesDoor ? "door" : "build";
}

test("Neighbour grid. Built rooms match the draft, preserve their neighbour and clear all doors",t=>{
  const counts = {outside:{built:0},inside:{built:0}};
  let count = 0;
  function attempt(base, from, dx, dz, typed, required=false) {
    count++;
    const state = structuredClone(base), env = roomEnv(state);
    const to = {x:from.x+dx,z:from.z+dz};
    const inside = typed ? {width:Math.abs(dx),depth:Math.abs(dz)} : undefined;
    const label = JSON.stringify({from,to,typed,thickness:state.walls[0].thickness});
    const expected = gridExpectation(from,dx,dz,state.walls[0].thickness,base.openings.length>0);
    const draft = roomDraftBounds(state,from,to,inner,inside);
    const prep = prepareRoomCreate({...inner,from,to,inside},env);
    const result = prep.ok ? applyRoomCreate(prep.plan,env) : prep;
    if (!result.ok) {
      assert.ok(result.reason && !required && expected!=="build",label+" unjustified refusal "+result.reason);
      if (expected==="door") assert.equal(result.reason,"OPENING_BLOCKED",label);
      assert.deepEqual(state,base,label);
      const refused = expected==="inside" ? counts.inside : counts.outside;
      refused[result.reason] = (refused[result.reason] || 0)+1;
      return;
    }
    assert.notEqual(expected,"door",label);
    counts[expected==="inside"?"inside":"outside"].built++;
    assert.ok(draft && !draft.reason,label);
    const rooms = env.services.detectRooms();
    assert.equal(rooms.length,2,label);
    const key = result.effects.events[0].roomKey;
    for (const room of rooms) {
      const size = roomMeasurements(state,room).interior;
      if (room.key!==key && expected==="inside") continue;
      const target = room.key===key ? draft : {width:400,depth:300};
      assert.ok(size,label+" no interior");
      for (const dim of ["width","depth"]) {
        assert.ok(Math.abs(size[dim]-target[dim])<=0.01,label+" "+dim+" "+size[dim]+" vs "+target[dim]);
        if (room.key===key && typed) assert.ok(Math.abs(size[dim]-inside[dim])<=0.01,label+" typed "+dim);
      }
    }
    if (required) {
      const shared = rooms[0].key.split(",").filter(id=>rooms[1].key.split(",").includes(id));
      assert.ok(shared.some(id=>{
        const w = state.walls.find(w=>String(w.id)===id);
        return state.nodes[w.a].x===250 && state.nodes[w.b].x===250;
      }),label+" missing host");
    }
    checkBodies(state,label);
  }
  for (const thickness of [10,20]) {
    const base = fixture();
    draw({state:base},{x:-150,z:-15},{x:250,z:285},{...inner,thickness});
    base.openings.push({wall:11,id:50,s:80,width:80,type:"door"});
    base.nodes.push({x:250,z:112});
    assert.ok(splitWallAtNode(base,base.walls[1],4));
    for (const [i,x,z,ux,uz,length] of [[0,-150,-15,1,0,400],[1,250,-15,0,1,300],
      [2,250,285,-1,0,400],[3,-150,285,0,-1,300]]) {
      for (const s of [-5,0,5,40,80,120,127,132,length/2,length-5,length,length+5]) {
        for (const offset of [-5,0,thickness/2,thickness,thickness+5]) {
          const from = {x:x+ux*s+uz*offset,z:z+uz*s-ux*offset};
          if (offset>=0 && offset<=thickness && s>=0 && s<=length)
            from.host = i===1 && s>127 ? base.walls.at(-1).id : i+10;
          for (const dx of [-150,150]) for (const dz of [-100,100]) for (const typed of [false,true])
            attempt(base,from,dx,dz,typed);
        }
      }
    }
  }
  const clear = fixture();
  draw({state:clear},{x:-150,z:-15},{x:250,z:285},inner);
  for (const x of [250,255,260]) for (const z of [-15,-14,-10,0,35,100,135,185,270,280,284,285]) {
    for (const typed of [true,false])
      attempt(clear,{x,z,host:11},150,z>185 ? -100 : 100,typed,true);
    attempt(clear,{x,z},150,z>185 ? -100 : 100,true,true);
  }
  t.diagnostic(JSON.stringify({count,...counts}));
  assert.equal(count,3948);
});

test("A continuation keeps the host band and only that side takes its thickness",()=>{
  for (const thickness of [10,20]) for (const typed of [true,false]) {
    const state = fixture(), env = roomEnv(state);
    draw(env,{x:-150,z:-15},{x:250,z:285},{...inner,thickness});
    const from = {x:-30,z:-25,host:10}, to = {x:-180,z:-125};
    const inside = typed ? {width:150,depth:100} : undefined;
    const ghost = roomDraftBounds(state,from,to,inner,inside);
    assert.equal(ghost.parts[2][0].thickness,thickness);
    assert.equal(ghost.parts[2][0].dimSide,-1);
    const result = draw(env,from,to,{...inner,inside});
    assert.ok(result.ok,result.reason);
    assert.deepEqual(result.bounds,ghost);
    const added = result.effects.events[0].wallIds.map(id=>state.walls.find(w=>w.id===id));
    assert.deepEqual(added.map(w=>w.thickness),[10,10,thickness,10]);
    assert.equal(added[2].dimSide,-1);
    assert.equal(ghost.outsideDepth,ghost.depth+10+thickness);
    checkBodies(state,JSON.stringify({thickness,typed}));
  }
});

test("M41. A snapped endpoint with zero common length uses the new face",()=>{
  const state = innerRoom(), env = roomEnv(state);
  const from = {x:405,z:295,host:11}, to = {x:555,z:410};
  const ghost = roomDraftBounds(state,from,to,inner);
  assert.equal(ghost.z0,300);
  assert.equal(ghost.shared,undefined);
  assert.equal(ghost.parts[3].length,1);
  const result = draw(env,from,to,inner);
  assert.ok(result.ok,result.reason);
  const key = result.effects.events[0].roomKey;
  const room = env.services.detectRooms().find(r=>r.key===key);
  assert.equal(ghost.width,roomMeasurements(state,room).interior.width);
  assert.equal(ghost.depth,roomMeasurements(state,room).interior.depth);
});

test("M42. A junction at the split must clear the preceding fragment's door",()=>{
  for (const from of [{x:400,z:127},{x:405,z:132}]) {
    const state = innerRoom();
    state.openings.push({wall:11,id:50,s:80,width:80,type:"door"});
    state.nodes.push({x:400,z:127});
    assert.ok(splitWallAtNode(state,state.walls[1],4));
    const before = structuredClone(state);
    const to = {x:from.x+150,z:from.z+100}, inside = {width:150,depth:100};
    assert.equal(roomDraftBounds(state,from,to,inner,inside).reason,"OPENING_BLOCKED");
    const result = prepareRoomCreate({...inner,from,to,inside},roomEnv(state));
    assert.equal(result.reason,"OPENING_BLOCKED");
    assert.deepEqual(state,before);
  }
});

test("C35. Split dependencies require an active edit",()=>{
  const state = innerRoom();
  state.wallCons = [{id:51,type:"equalLength",wall:11,ref:13}];
  assert.throws(()=>splitDependencies(state,state.walls[1],60),/active wall edit/);
});

test("M35. A drag from anywhere on the inner-face wall builds its ghost",()=>{
  for (const x of [400,405,410]) {
    const state = innerRoom(), from = {x,z:60,host:11}, to = {x:550,z:200};
    const ghost = roomDraftBounds(state,from,to,inner);
    const result = draw({state},from,to,inner);
    assert.ok(result.ok,result.reason);
    assert.equal(result.bounds.x1,ghost.x1);
    assert.equal(result.bounds.x1,960-x);
    assert.equal(ghost.width,550-x);
    assert.equal(ghost.corner.x-410,ghost.width);
  }
});

test("M36. An inner-face junction must leave the full doorway clear",()=>{
  for (const [z,reason] of [[127,"OPENING_BLOCKED"],[130,undefined]]) {
    const state = innerRoom();
    state.openings.push({wall:11,id:50,s:80,width:80,type:"door"});
    const result = prepareRoomCreate({...inner,from:{x:405,z},to:{x:555,z:z+100}}, {state});
    assert.equal(result.reason,reason);
  }
});

test("M37. A split keeps held furniture on the fragment at its station",()=>{
  const state = innerRoom();
  state.items.push({id:50,x:445,z:255,hold:{wall:11,side:-1,gap:0}});
  assert.ok(draw({state},{x:405,z:60},{x:555,z:200},inner).ok);
  const piece = state.walls.find(w=>w.id===state.items[0].hold.wall);
  assert.equal(state.nodes[piece.a].z,200);
  assert.equal(state.nodes[piece.b].z,300);
});

test("M36. Both ends test the incoming faces with unequal thickness and reversed directions",()=>{
  for (const reverse of [false,true]) for (const far of [false,true]) {
    for (const overlap of [0,1]) {
      const state = innerRoom(), host = state.walls[1];
      if (reverse) Object.assign(host,{a:2,b:1,dimSide:-1,datum:"exterior"});
      const station = far ? 180 : 80;
      state.openings.push({wall:11,id:50,s:reverse ? 300-station : station,width:80,type:"door"});
      const z = far ? 120+overlap : 140-overlap;
      const from = {x:405,z:far ? z-100 : z,host:11};
      const to = {x:555,z:far ? z : z+100};
      const result = prepareRoomCreate({...inner,thickness:20,from,to},{state});
      assert.equal(result.reason,overlap ? "OPENING_BLOCKED" : undefined);
    }
  }
});

test("M37. A split cannot shorten one member of Equal Length",()=>{
  const state = innerRoom();
  state.wallCons = [{id:51,type:"equalLength",wall:11,ref:13}];
  const before = structuredClone(state);
  const result = prepareRoomCreate({...inner,from:{x:405,z:60},to:{x:555,z:200}}, {state});
  assert.equal(result.ok,false);
  assert.deepEqual(state,before);
});

for (const diagonal of [true,false]) {
  test(diagonal ? "M48. A diagonal doorway cannot slide" : "M49. A partition cannot cross a new room",()=>{
    const state = fixture();
    state.nodes = diagonal ? [{x:0,z:0},{x:300,z:300}] : [{x:200,z:0},{x:200,z:400}];
    state.walls = [{id:1,a:0,b:1,thickness:10}];
    if (diagonal) state.openings.push({id:2,wall:1,s:Math.hypot(150,150),width:80,type:"door"});
    const before = structuredClone(state);
    const from = diagonal ? {x:150,z:150} : {x:100,z:100};
    const to = diagonal ? {x:300,z:50} : {x:400,z:300};
    assert.equal(prepareRoomCreate({...inner,from,to},{state}).reason,"ROOM_WALL_CROSSED");
    assert.deepEqual(state,before);
  });
}

test("M50. Legacy datum and centre continuations use the measured faces",()=>{
  for (const legacy of [{datum:"interior"},{loc:"center",dimSide:1},{loc:"center",dimSide:-1}]) {
    const state = innerRoom(), env = roomEnv(state);
    for (const wall of state.walls) {
      delete wall.loc;
      delete wall.datum;
      Object.assign(wall,legacy);
    }
    const from = {x:400,z:60}, to = {x:550,z:legacy.datum ? 160 : 380};
    const result = draw(env,from,to,{thickness:10});
    assert.ok(result.ok,result.reason);
    const room = env.services.detectRooms().find(r=>r.key===result.effects.events[0].roomKey);
    assert.equal(result.bounds.width,roomMeasurements(state,room).interior.width);
    assert.equal(result.bounds.depth,roomMeasurements(state,room).interior.depth);
  }
});

function gapHome() {
  const state = innerRoom();
  draw({state},{x:600,z:0},{x:1000,z:300},{...inner,thickness:20});
  return state;
}

test("M51. Fit the far face after fixing the near face",()=>{
  const state = gapHome(), from = {x:405,z:80};
  const result = draw({state},from,{x:575,z:180},{...inner,inside:{width:170,depth:100}});
  assert.ok(result.ok,result.reason);
  assert.equal(result.bounds.width,170);
});

test("M52. Outside width includes both shared wall thicknesses",()=>{
  const bounds = roomDraftBounds(gapHome(),{x:405,z:80},{x:600,z:180},inner);
  assert.equal(bounds.width,170);
  assert.equal(bounds.outsideWidth,200);
});

test("M53. The same 5 cm join works in either direction",()=>{
  for (const reverse of [false,true]) {
    const state = fixture();
    draw({state},{x:0,z:0},{x:400,z:300});
    if (reverse) Object.assign(state.walls[1],{a:2,b:1});
    const result = draw({state},{x:410,z:60},{x:560,z:160},{...inner,inside:{width:150,depth:100}});
    assert.ok(result.ok,result.reason);
    assert.equal(result.bounds.shared,11);
  }
});

test("M54. Clear width under 20 cm blocks both ghost and command",()=>{
  for (const [dimSide,width] of [[-1,40],[0,20],[-1,35],[0,39]]) {
    const state = fixture(), from = {x:0,z:0}, to = {x:width,z:100};
    const spec = {thickness:20,loc:dimSide ? "face" : "center",dimSide};
    assert.equal(roomDraftBounds(state,from,to,spec).reason,"ROOM_TOO_SMALL");
    assert.equal(prepareRoomCreate({...spec,from,to},{state}).reason,"ROOM_TOO_SMALL");
  }
});

test("M55. The graph splitter cannot bend a locked wall",()=>{
  const state = fixture();
  state.nodes = [{x:0,z:0},{x:300,z:0},{x:150,z:50}];
  state.walls = [{id:1,a:0,b:1,thickness:10,locked:true}];
  const before = structuredClone(state);
  assert.equal(splitWallAtNode(state,state.walls[0],2),null);
  assert.deepEqual(state,before);
});

test("Even a later landing that changes an opening rolls the whole room back",()=>{
  for (const field of ["s","width","height"]) {
    const state=innerRoom();
    state.openings.push({wall:11,id:80,type:"window",s:252,width:65,height:120});
    const params={...inner,from:{x:410,z:0},to:{x:575,z:300}};
    const before=structuredClone(state);
    const prep=prepareRoomCreate(params,{state});
    assert.ok(prep.ok);
    const result=applyRoomCreate(prep.plan,{state,services:{materializeWall(side,env) {
      state.openings[0][field]+=1;
      return materializeWallFallback(side,env);
    }}});
    assert.equal(result.reason,"OPENING_BLOCKED");
    assert.deepEqual(state,before);
  }
});

test("A split neighbour retains its identity and area relation in the command itself",()=>{
  const state=innerRoom();
  const key=roomCyclesOf(state.walls,state.nodes,state)[0].key;
  state.roomMeta={[key]:{name:"Study",hid:"r13"}};
  state.roomCons=[{id:88,type:"area",room:key,value:12}];
  const result=draw({state},{x:405,z:60},{x:555,z:160},inner);
  assert.ok(result.ok);
  const old=roomCyclesOf(state.walls,state.nodes,state).find(r=>r.key!==result.effects.events[0].roomKey);
  assert.deepEqual(state.roomMeta[old.key],{name:"Study",hid:"r13"});
  assert.equal(state.roomMeta[key],undefined);
  assert.deepEqual(state.roomCons,[{id:88,type:"area",room:old.key,value:12}]);
});
