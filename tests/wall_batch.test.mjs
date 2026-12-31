import test from "node:test";
import assert from "node:assert/strict";
import { S, installPlannerHistory } from "../js/state.js";
import { wallThicknessLimits, thinnerTypes } from "../js/wall_limits.js";
import { classifyWalls, groupWalls, setSpaceClass, planWallBatch, applyWallBatch, setWallDefault } from "../js/wall_batch.js";
import { ownerHome, withOwnerHome } from "./helpers/owner_home.mjs";
import { resolveWallDrawDefaults, applyWallDrawDefaults, setWallDrawPreset } from "../js/wall_draw.js";
import { prepareRoomStamp, applyRoomStamp } from "../js/commands/room_stamp.js";
import { prepareWallDraw, applyWallDraw } from "../js/commands/wall_draw.js";
import { detectRooms, reconcileRoomMeta, roomCyclesOf } from "../js/geometry.js";
import { jointWarnings, activeWarnings, acceptAngles, addAngleDimensions, ignoreWarning } from "../js/constraint_engine.js";
import { addJointAngle, conSatisfied, setConReport, solveWallCons } from "../js/wall_constraints.js";
import { exportSpatialProject, importSpatialProject } from "../js/core/spatial_project.js";
import { readPlan, diffPlans } from "../js/plan_sync/changes.js";
import { prepareCorners, writePlan } from "../js/plan_sync/scene.js";
import { createHost, createSteps } from "../js/plan_sync/replica.js";
import { createHistory } from "../js/edit_history.js";

function scene(points, edges) {
  return {
    nodes: points.map(([x,z]) => ({x,z})),
    walls: edges.map(([a,b],i) => ({ id:i+1, a, b, thickness:10, height:270, lock:false })),
    roomMeta:{}, openings:[], wallCons:[], wallDefaults:{}, acceptedAngles:{}, idc:20,
  };
}

function flat() {
  return scene([[0,0],[300,0],[600,0],[600,300],[300,300],[0,300],[300,-50]],
    [[0,1],[1,2],[2,3],[3,4],[4,5],[5,0],[1,4],[1,6]]);
}

// Exercise the actual shared record batches and the history edge that owns them.
function sharing(peer) {
  const ws = peer.workspace ||= {};
  ws.activeFloor ||= "ground";
  ws.floors ||= [{id:ws.activeFloor}];
  if (!ws.floors.some(f=>f.id === ws.activeFloor)) ws.floors.push({id:ws.activeFloor});
  peer.idc ||= 1000;
  prepareCorners(peer, () => peer.idc++);
  const initial = readPlan(peer), host = createHost(initial), steps = createSteps();
  let sequence = 0;
  function send(source) {
    const floor = source.workspace?.activeFloor || ws.activeFloor;
    const previous = host.plan;
    const nodes = [...previous.get(floor).get("node").keys()];
    source.nodes.forEach((node,i)=>{ node.vid ||= nodes[i] || "v"+source.idc++; });
    const state = {...source,workspace:{...ws,activeFloor:floor}};
    const changes = diffPlans(previous,readPlan(state,previous));
    if (!changes.length) return;
    const packet = host.accept({sequence:++sequence,changes},"editor");
    assert.equal(packet.reason,undefined);
    steps.add(sequence,packet);
    writePlan(peer,host.plan,packet.changes);
  }
  function restore(target) {
    target.workspace ||= structuredClone(ws);
    target.idc ||= 1000;
    prepareCorners(target, () => target.idc++);
    writePlan(target,host.plan,diffPlans(readPlan(target),host.plan));
  }
  function reverse(id) {
    const packet = host.accept({sequence:++sequence, changes:steps.reverse(id)},"editor");
    assert.equal(packet.reason,undefined);
    writePlan(peer,host.plan,packet.changes);
  }
  return {send, restore, reverse};
}

function live(data) {
  Object.assign(S, data, { ignoredWarnings:{}, workspace:{role:"editor"}, layers:{},
    wallDrawDefaults:{}, wallTypes:[] });
  const history = createHistory({
    get: () => JSON.stringify(exportSpatialProject(S)),
    set: raw => importSpatialProject(S, JSON.parse(raw)),
  });
  history.seed();
  installPlannerHistory(() => history.push());
  return history;
}

test("limits use the actual assembly, including flipped overrides, without normalizing the caller", () => {
  const state = flat(), wall = state.walls[0];
  wall.wallTypeId = "exterior";
  const before = structuredClone(state);
  const limits = wallThicknessLimits(wall,state);
  assert.equal(limits.min,9.1);
  assert.equal(limits.max,60);
  assert.deepEqual(limits.core,{material:"concrete-block",min:0.1});
  assert.deepEqual(limits.fixed.map(l=>l.thickness),[2,5,2]);
  assert.equal(wallThicknessLimits(wall,state,"glass").min,2);
  assert.deepEqual(thinnerTypes(state,1),[]);
  const choices = thinnerTypes(state,7).map(t=>t.id);
  assert.ok(choices.includes("glass") && !choices.includes("exterior"));
  assert.deepEqual(state,before);
  wall.layersReversed = true;
  wall.layers = [{material:"a",thickness:4},{material:"b",thickness:10,main:true},{material:"c",thickness:3}];
  assert.deepEqual(wallThicknessLimits(wall,state).fixed.map(l=>l.material),["c","a"]);
  assert.equal(wallThicknessLimits(wall,state).min,7.1);
  assert.equal(wallThicknessLimits(wall,state,"missing"),null);
});

test("closed sides, a T spur, a shared wall and a curved perimeter on different floors", () => {
  const state = flat();
  const rooms = roomCyclesOf(state.walls,state.nodes);
  assert.equal(rooms.length,2);
  state.roomMeta[rooms[0].key] = {preset:"safeRoom"};
  const upper = flat();
  upper.walls.forEach(w=>w.id+=10);
  upper.walls[0].bulge = 0.15;
  state.workspace={activeFloor:"ground",floors:[{id:"upper",scene:{spatial:upper}}]};
  const map = classifyWalls(state);
  assert.equal(map.get(1),"mamad");
  assert.equal(map.get(7),"mamad");
  assert.equal(map.get(2),"exterior");
  assert.equal(map.get(8),"unknown");
  assert.equal(map.get(11),"exterior");
  assert.equal(map.get(17),"interior");
  assert.equal(classifyWalls(state,rooms).get(11),"unknown");
  const upperRooms = roomCyclesOf(upper.walls,upper.nodes).map(room=>({...room,floorId:"upper"}));
  assert.deepEqual(classifyWalls(state,[...rooms,...upperRooms]),map);
  for (const name of ['ממ"ד','ממ״ד','ממד','Safe room','Mamad']) {
    state.roomMeta[rooms[0].key]={name};
    assert.equal(classifyWalls(state,rooms).get(7),"mamad");
  }
  state.roomMeta[rooms[0].key]={noRoom:true};
  assert.equal(classifyWalls(state,rooms).get(7),"interior");
  assert.equal(classifyWalls(state,rooms,{details:true}).get(7).basis,"unnamedSpace");
  state.roomMeta[rooms[0].key]={roomType:"terrace"};
  assert.equal(classifyWalls(state,rooms).get(7),"exterior");
  assert.equal(classifyWalls(state,rooms,{details:true}).get(7).basis,"rooms");
  assert.equal(classifyWalls(state,[]).get(7),"unknown");
});

const perimeter = [611,613,615,617,619,621,623,625,627,629,631,637,643,657,690,708];
const shared = [645,647,652,654,684];
const boundary = [625,643,...shared];
const spaceKey = boundary.join(",");

test("seven declined spaces retain their boundaries and give a single advisory hint", withOwnerHome, () => {
  const map = classifyWalls(tracing);
  const details = classifyWalls(tracing,undefined,{details:true});
  assert.equal(map.size,39);
  assert.deepEqual([...map.keys()].filter(id=>map.get(id)==="exterior"),perimeter);
  assert.deepEqual(details.get(710),{kind:"unknown",basis:"rooms",spaces:[]});
  for (const [id,kind] of map) {
    assert.equal(details.get(id).kind,kind);
    if (id!==710) assert.equal(details.get(id).basis,"unnamedSpace");
  }
  assert.equal(details.get(645).spaces.length,2);
  const {groups,hints} = groupWalls(tracing);
  assert.deepEqual(groups.exterior,[{typeId:"exterior",thickness:20,count:16,ids:perimeter}]);
  assert.deepEqual(groups.mamad,[]);
  assert.deepEqual(groups.interior.map(g=>[g.typeId,g.thickness,g.count]),
    [["interior",7,15],["interior",12,2],["exterior",20,5]]);
  assert.deepEqual(groups.interior[2].ids,shared);
  assert.equal(hints.length,1);
  const [hint] = hints;
  assert.equal(hint.kind,"maybeMamad");
  assert.deepEqual(hint.wallIds,boundary);
  assert.equal(hint.space.key,spaceKey);
  assert.ok(Number.isFinite(hint.space.cx) && Number.isFinite(hint.space.cz));
  assert.deepEqual(details.get(645).spaces.find(s=>s.key===spaceKey),hint.space);
  assert.ok(hint.why);
});

test("hints require an unnamed enclosure with thinner neighbours, including custom exterior types", () => {
  const state = flat();
  const [room] = roomCyclesOf(state.walls,state.nodes);
  const ids = room.key.split(",").map(Number);
  state.roomMeta[room.key] = {noRoom:true};
  state.wallTypes = [{id:"custom",category:"exterior"}];
  for (const wall of state.walls) {
    if (ids.includes(wall.id)) Object.assign(wall,{thickness:15,wallTypeId:"custom"});
  }
  assert.deepEqual(groupWalls(state).hints[0].wallIds,ids);
  state.walls[0].wallTypeId = "generic";
  assert.deepEqual(groupWalls(state).hints,[]);
  state.walls[0].thickness = 20;
  assert.equal(groupWalls(state).hints.length,1);
  state.roomMeta[room.key] = {name:"Study"};
  assert.deepEqual(groupWalls(state).hints,[]);
  assert.equal(setSpaceClass(state,room.key,"mamad"),false);
  state.roomMeta[room.key] = {noRoom:true};
  for (const wall of state.walls) wall.thickness = 20;
  assert.deepEqual(groupWalls(state).hints,[]);
});

test("filters use the current type and unchanged batches never push history", withOwnerHome, () => {
  const state = structuredClone(tracing);
  const ids = [...classifyWalls(state)].filter(([,kind])=>kind==="interior").map(([id])=>id);
  const options = {onlyTypes:["interior","exterior"],skipTypes:["exterior"],thickness:10};
  const rows = planWallBatch(state,ids,options);
  assert.equal(rows.length,17);
  assert.ok(rows.every(row=>row.from.typeId==="interior"));
  assert.deepEqual(planWallBatch(state,ids,{onlyTypes:["exterior"]}).map(row=>row.id),shared);
  const history = ()=>assert.fail("unexpected history");
  for (const settings of [{typeId:"exterior",thickness:20},{thickness:20},{onlyTypes:["interior"]}]) {
    const result = applyWallBatch(state,perimeter,{...settings,history});
    assert.equal(result.ok,true);
    assert.equal(result.unchanged,true);
    assert.deepEqual(result.applied,[]);
  }
  assert.deepEqual(state,tracing);
  const result = applyWallBatch(state,ids,options);
  assert.deepEqual(result.applied,rows.map(row=>row.id));
  assert.deepEqual(result.rooms,[]);
  assert.ok(state.walls.filter(w=>shared.includes(w.id)).every(w=>w.thickness===20));
});

test("explicit space classes survive history, sharing and a replacement boundary without creating rooms", withOwnerHome, () => {
  const history = live(structuredClone(tracing));
  assert.equal(setSpaceClass(S,spaceKey,"mamad"),true);
  assert.equal(setSpaceClass(S,spaceKey,"mamad"),false);
  assert.equal(setSpaceClass(S,"missing","outside"),false);
  assert.equal(setSpaceClass(S,spaceKey,"interior"),false);
  assert.deepEqual(detectRooms(),[]);
  assert.deepEqual(groupWalls(S).groups.mamad[0].ids,boundary);
  assert.deepEqual(groupWalls(S).hints,[]);
  assert.equal(classifyWalls(S,undefined,{details:true}).get(645).basis,"rooms");
  history.undo();
  assert.equal(classifyWalls(S).get(645),"interior");
  history.redo();
  const saved = JSON.parse(JSON.stringify(exportSpatialProject(S)));
  importSpatialProject(S,saved);
  assert.equal(classifyWalls(S).get(645),"mamad");
  const peer = structuredClone(tracing);
  const journal = sharing(peer);
  journal.send(S);
  assert.equal(classifyWalls(peer).get(645),"mamad");
  const restored = structuredClone(tracing);
  journal.restore(restored);
  assert.equal(classifyWalls(restored).get(645),"mamad");
  assert.equal(setSpaceClass(S,spaceKey,"outside"),true);
  assert.equal(classifyWalls(S).get(645),"exterior");
  assert.deepEqual(groupWalls(S).hints,[]);
  assert.equal(setSpaceClass(S,spaceKey,null),true);
  assert.equal(classifyWalls(S).get(645),"interior");
  history.undo();
  S.walls.find(w=>w.id===625).id=900;
  const replacement = reconcileRoomMeta().find(room=>room.key.includes("900"));
  assert.equal(S.roomMeta[replacement.key].spaceClass,"outside");
  assert.equal(S.roomMeta[replacement.key].noRoom,true);
  assert.deepEqual(detectRooms(),[]);
  assert.equal(classifyWalls(S).get(645),"exterior");
});

test("a partly shared unsplit wall uses overlap, never a point touch", () => {
  const state = scene([[0,0],[300,0],[300,100]],[[0,1],[1,2]]);
  const room = (x,z) => ({pts:[{x,z:0},{x:x+100,z:0},{x:x+100,z},{x,z}]});
  const map = classifyWalls(state,[room(0,100),room(50,-100)]);
  assert.equal(map.get(1),"interior");
  assert.equal(map.get(2),"unknown");
  assert.equal(classifyWalls(state,[room(0,100),room(100,100)]).get(1),"exterior");
  assert.equal(classifyWalls(state,[{...room(0,100),closed:false}]).get(1),"unknown");
  assert.equal(classifyWalls(state,[room(-50,100)]).get(1),"exterior");
});

test("batch is pure, rejects impossible builds and commits only the allowed subset once", () => {
  const state = flat(), before = structuredClone(state);
  const options = {typeId:"exterior", thickness:7, anchor:"center"};
  const [bad] = planWallBatch(state,[1],options);
  assert.equal(bad.reason,"thickness");
  assert.equal(bad.limits.min,9.1);
  assert.equal(planWallBatch(state,[1],{typeId:"glass",thickness:1})[0].blocked,true);
  assert.deepEqual(state,before);
  state.walls[0].locked = true;
  state.walls[1].lock = true;
  let pushes = 0;
  const edit = {thickness:20,anchor:"center",history:()=>pushes++};
  assert.equal(applyWallBatch(state,[1,2,7],edit).ok,false);
  assert.equal(pushes,0);
  assert.equal(state.walls[6].thickness,10);
  // Wall 7 shortens the held wall 2 even if its own batch row is skipped.
  assert.deepEqual(applyWallBatch(state,[1,2,7,7],{...edit,skipBlocked:true}).applied,[]);
  assert.equal(pushes,0);
  state.walls[1].lock = false;
  const result=applyWallBatch(state,[1,7,7],{...edit,skipBlocked:true});
  assert.deepEqual(result.applied,[7]);
  assert.equal(pushes,1);
  assert.equal(result.rooms.length,2);
  for(const room of result.rooms) {
    assert.equal(room.before.width,290);
    assert.equal(room.after.width,285);
    assert.ok(room.before.area>room.after.area);
  }
});

test("a missing assembly blocks a thickness-only edit without replacing the type", () => {
  const state=flat();
  state.walls[0].wallTypeId="missing";
  const result=applyWallBatch(state,[1],{thickness:15});
  assert.equal(result.ok,false);
  assert.equal(result.rows[0].from.typeId,"missing");
  assert.equal(result.rows[0].reason,"unknownType");
  assert.equal(state.walls[0].wallTypeId,"missing");
});

test("viewer, structure locks and moved locked neighbours block the edit", () => {
  for (const policy of [{workspace:{role:"viewer"}},{structLocked:true},{layers:{structure:{locked:true}}}]) {
    const state = Object.assign(flat(),policy);
    assert.equal(applyWallBatch(state,[1],{thickness:20}).ok,false);
    assert.equal(setWallDefault(state,"interior",{typeId:"glass",thickness:3}),false);
  }
  const state=flat();
  state.walls[6].locked=true;
  assert.equal(planWallBatch(state,[1],{thickness:20,anchor:"interior"})[0].reason,"wallLocked");
});

test("layer, pinned corner and opening locks block affected batch edits before history", () => {
  const state=flat();
  state.workspace={userLayers:[{id:"trace",locked:true}]};
  state.walls[0].ulayer="trace";
  const options={thickness:20,anchor:"interior"};
  assert.equal(planWallBatch(state,[1],options)[0].reason,"wallLocked");
  state.workspace.userLayers[0].locked=false;
  state.nodes[1].pinned=true;
  assert.equal(planWallBatch(state,[1],options)[0].reason,"nodeLocked");
  state.nodes[1].pinned=false;
  state.openings.push({id:9,wall:1,s:150,width:80});
  state.openings[0].locked=true;
  assert.equal(planWallBatch(state,[1],options)[0].reason,"opening");
  const before=structuredClone(state);
  assert.equal(applyWallBatch(state,[1,2],options).ok,false);
  assert.deepEqual(state,before);
});

test("a face shift carries a neighbouring centre arc without changing its sweep", async () => {
  const {wallCurveGeom} = await import("../js/wall_curves.js");
  const state = scene([[0,0],[400,0],[600,200]],[[0,1],[1,2]]);
  const arc = state.walls[1];
  arc.geometry = {type:"arc",center:{x:400,z:200},radius:200,clockwise:false};
  const options = {thickness:20,anchor:"left"};
  const result = applyWallBatch(state,[1],options);
  assert.ok(result.ok,result.rows[0].reason);
  assert.notEqual(state.nodes[1].z,0);
  assert.ok(Math.abs(wallCurveGeom(arc,state.nodes).sweep-Math.PI/2)<1e-8);
});

test("face anchoring keeps the room side and the welded T, with hosted openings intact", () => {
  const state=flat();
  state.openings.push({id:12,wall:1,s:150,width:80});
  const options={thickness:20,anchor:"interior"};
  const [row]=planWallBatch(state,[1],options);
  assert.equal(row.moves.length,2);
  assert.equal(row.moves[0].to.z,-5);
  assert.equal(applyWallBatch(state,[1],options).ok,true);
  assert.equal(state.nodes[1].z,-5);
  assert.equal(state.walls[6].a,1);
  assert.deepEqual(state.openings,[{id:12,wall:1,s:150,width:80}]);
  state.openings.push({id:13,wall:8,s:39,width:10});
  assert.equal(planWallBatch(state,[1],{thickness:40,anchor:"interior"})[0].reason,"opening");
});

test("defaults are validated, undoable, and only affect later walls", () => {
  const history=live(flat());
  assert.equal(resolveWallDrawDefaults().thickness,10);
  assert.equal(setWallDefault(S,"exterior",{typeId:"exterior",thickness:7}),false);
  const spec={typeId:"exterior",thickness:18};
  assert.equal(setWallDefault(S,"interior",spec),true);
  assert.equal(S.walls[0].thickness,10);
  assert.equal(resolveWallDrawDefaults().thickness,18);
  assert.equal(applyWallDrawDefaults({}).layers.find(l=>l.main).thickness,9);
  history.undo();
  assert.equal(resolveWallDrawDefaults().thickness,10);
  history.redo();
  assert.deepEqual(S.wallDefaults.interior,spec);
  const env={state:S};
  const {plan}=prepareWallDraw({from:{x:0,z:500},to:{x:200,z:500}},env);
  assert.equal(applyWallDraw(plan,env).ok,true);
  assert.equal(S.walls.at(-1).layers.find(l=>l.main).thickness,9);
  setWallDefault(S,"mamad",{typeId:"concrete",thickness:25});
  assert.equal(resolveWallDrawDefaults("mamad").thickness,25);
  setWallDefault(S,"interior",null);
  assert.equal(resolveWallDrawDefaults().thickness,10);
});

test("an exterior tool uses its own default and explicit draw parameters still win", () => {
  live(flat());
  setWallDefault(S,"interior",{typeId:"glass",thickness:3});
  setWallDefault(S,"exterior",{typeId:"exterior",thickness:16});
  assert.equal(setWallDrawPreset("exterior").thickness,16);
  assert.equal(setWallDrawPreset("interior").thickness,3);
  assert.equal(setWallDrawPreset("railing").thickness,10);
  const env={state:S};
  const params={from:{x:0,z:500},to:{x:200,z:500},wallClass:"exterior"};
  assert.equal(prepareWallDraw(params,env).plan.params.thickness,16);
  assert.equal(prepareWallDraw({...params,type:"glass",thickness:5},env).plan.params.thickness,5);
  const saved=JSON.parse(JSON.stringify(exportSpatialProject(S)));
  importSpatialProject(S,saved);
  assert.deepEqual(S.wallDefaults,saved.wallDefaults);
});

function corner(angle) {
  const rad = angle*Math.PI/180;
  return scene([[0,0],[300,0],[300*Math.cos(rad),300*Math.sin(rad)]],[[0,1],[0,2]]);
}
const angles = () => jointWarnings().filter(w=>w.kind==="angle");

test("angle classes and active warnings use the exact 0.5 and 5 degree boundaries", () => {
  for (const [angle,kind] of [[89.4,"offSquare"],[85,"offSquare"],[95.1,"oblique"],[135,"oblique"],
    [175.2,"offSquare"],[89.5,null],[180,null],[175,"offSquare"],[174.9,"oblique"]]) {
    live(corner(angle));
    assert.equal(angles()[0]?.class ?? null,kind,String(angle));
    assert.equal(activeWarnings().some(w=>w.kind==="angle"),kind==="offSquare");
  }
  live(scene([[-100,0],[0,0],[100,0],[0,100]],[[0,1],[1,2],[1,3]]));
  assert.deepEqual(angles(),[]);
});

test("acceptance follows the measured angle and returns even on a move to square", () => {
  const history=live(corner(89.4));
  const key=angles()[0].key;
  acceptAngles([key,key]);
  assert.deepEqual(angles(),[]);
  assert.deepEqual(S.ignoredWarnings,{});
  history.undo();
  assert.equal(angles().length,1);
  history.redo();
  const saved=exportSpatialProject(S);
  importSpatialProject(S,saved);
  S.nodes=corner(89.9).nodes;
  assert.deepEqual(angles(),[]);
  S.nodes=corner(90).nodes;
  assert.ok(Math.abs(angles()[0].from-89.4)<1e-9);
  assert.equal(angles()[0].to,90);
  ignoreWarning(key);
  S.nodes=corner(85).nodes;
  assert.equal(angles()[0].ignored,true);
  assert.equal(activeWarnings().some(w=>w.kind==="angle"),false);
});

test("both chamfer sectors share an id and become exact joint dimensions in one step", () => {
  const history=live(scene([[0,300],[0,50],[50,0],[300,0]],[[0,1],[1,2],[2,3]]));
  const entries=angles(), keys=entries.map(w=>w.key);
  assert.equal(entries.length,2);
  assert.ok(entries[0].chamferId);
  assert.equal(entries[0].chamferId,entries[1].chamferId);
  const points=S.nodes.map(({x,z})=>({x,z}));
  const dims=addAngleDimensions([...keys,...keys]);
  assert.equal(dims.length,2);
  assert.ok(angles().every(w=>w.reviewed));
  assert.ok(dims.every(c=>c.type==="angle" && c.report && c.value===135 && conSatisfied(c)));
  assert.deepEqual(S.nodes.map(({x,z})=>({x,z})),points);
  assert.deepEqual(addAngleDimensions(keys),[]);
  history.undo();
  assert.equal(S.wallCons.length,0);
  assert.equal(angles().length,2);
  history.redo();
  assert.equal(S.wallCons.length,2);
  importSpatialProject(S,exportSpatialProject(S));
  assert.ok(S.wallCons.every(c=>c.report && conSatisfied(c)));
  S.nodes=scene([[0,500],[0,200],[200,0],[500,0]],[]).nodes;
  S.wallCons=[];
  assert.ok(angles().every(w=>!w.chamferId));
});

test("shared structural edits and peer history carry defaults, accepted angles and measured dimensions", () => {
  live(corner(135));
  const key=angles()[0].key;
  acceptAngles([key]);
  const peer=corner(135), journal=sharing(peer);
  setWallDefault(S,"exterior",{typeId:"exterior",thickness:20});
  journal.send(S);
  assert.deepEqual(peer.acceptedAngles,S.acceptedAngles);
  assert.deepEqual(peer.wallDefaults,S.wallDefaults);
  S.nodes=corner(132.37).nodes;
  addAngleDimensions([key]);
  journal.send(S);
  assert.deepEqual(peer.wallCons,S.wallCons);
  journal.reverse(2);
  assert.deepEqual(peer.wallCons,[]);
  journal.reverse(2);
  assert.deepEqual(peer.wallCons,S.wallCons);
  const restored=corner(135);
  journal.restore(restored);
  assert.deepEqual(restored.wallDefaults,S.wallDefaults);
  assert.deepEqual(restored.acceptedAngles,S.acceptedAngles);
  assert.deepEqual(restored.wallCons,S.wallCons);
});

test("a type-and-thickness batch has one undo and reapplies the same assembly on redo", () => {
  const history=live(flat());
  const result=applyWallBatch(S,[1,2],{typeId:"exterior",thickness:9.1,anchor:"center"});
  assert.deepEqual(result.applied,[1,2]);
  assert.equal(S.walls[0].layers.find(l=>l.main).thickness,0.1);
  history.undo();
  assert.deepEqual(S.walls.slice(0,2).map(w=>w.thickness),[10,10]);
  history.redo();
  assert.deepEqual(S.walls.slice(0,2).map(w=>w.thickness),[9.1,9.1]);
  assert.equal(S.walls[0].wallTypeId,"exterior");
  assert.equal(S.walls[2].wallTypeId,undefined);
  const peer=flat();
  const journal=sharing(peer);
  journal.send(S);
  assert.deepEqual(peer.walls[0].layers,S.walls[0].layers);
  const restored=flat();
  journal.restore(restored);
  assert.deepEqual(restored.walls[0].layers,S.walls[0].layers);
  assert.equal(restored.walls[0].thickness,9.1);
});

test("project defaults on a safe room stamp leave prior walls alone", () => {
  const state=flat();
  setWallDefault(state,"mamad",{typeId:"concrete",thickness:25});
  const env={state};
  const prepared=prepareRoomStamp({preset:"safeRoom",x:1000,z:1000},env);
  assert.equal(prepared.plan.params.spec.thickness,25);
  assert.ok(applyRoomStamp(prepared.plan,env).ok);
  assert.ok(state.walls.slice(8).every(w=>w.wallTypeId==="concrete" && w.layers[0].thickness===25));
  assert.ok(state.walls.slice(0,8).every(w=>w.thickness===10));
});

test("a remote edit on another floor shares defaults globally and keeps angle intent local", () => {
  const peer=flat();
  peer.workspace={activeFloor:"ground",floors:[{id:"upper",scene:{spatial:corner(135)}}]};
  const remote=corner(135);
  remote.workspace={activeFloor:"upper"};
  remote.wallDefaults={interior:{typeId:"glass",thickness:3}};
  remote.acceptedAngles={"ang:1-2":135};
  const history=sharing(peer);
  history.send(remote);
  assert.deepEqual(peer.wallDefaults,remote.wallDefaults);
  assert.deepEqual(peer.acceptedAngles,{});
  assert.deepEqual(peer.workspace.floors[0].scene.spatial.acceptedAngles,remote.acceptedAngles);
  peer.wallDefaults={};
  peer.workspace.floors[0].scene.spatial.acceptedAngles={};
  history.restore(peer);
  assert.deepEqual(peer.wallDefaults,remote.wallDefaults);
  assert.deepEqual(peer.workspace.floors[0].scene.spatial.acceptedAngles,remote.acceptedAngles);
});

test("dimensions use the measured minor sector in either order and skip existing pairs", () => {
  const data=corner(-95.123);
  live(data);
  const key=angles()[0].key;
  const [c]=addAngleDimensions([key]);
  assert.ok(Math.abs(c.value-95.123)<1e-9);
  assert.ok(conSatisfied(c));
  c.off=true;
  assert.equal(angles().length,1);
  assert.deepEqual(addAngleDimensions([key]),[]);
  assert.equal(S.wallCons.length,1);
});

test("a pre-existing reversed reference pair remains a warning, while a driver declares intent", () => {
  live(corner(89.4));
  const key=angles()[0].key;
  const dim=addJointAngle({k:"wall",id:2,end:"a"},2,1,270.6);
  assert.deepEqual(angles(),[]);
  setConReport(dim.id,true);
  assert.equal(activeWarnings().find(w=>w.key===key).class,"offSquare");
  assert.deepEqual(addAngleDimensions([key]),[]);
  assert.equal(S.wallCons.length,1);
});

test("peer reference angles keep local dimensions and stable ids across repeated structure packets", () => {
  live(corner(89.4));
  const [dim]=addAngleDimensions([angles()[0].key]);
  const peer=corner(89.4);
  const local={id:dim.id,type:"horizontal",wall:1};
  peer.wallCons=[local];
  const journal=sharing(peer);
  // The guest's private interval avoids the host's existing dimension id.
  dim.id = 2 ** 24 + 1;
  S.wallCons = [local,dim];
  journal.send(S);
  assert.equal(peer.wallCons[0],local);
  assert.equal(peer.wallCons[1].report,true);
  assert.notEqual(peer.wallCons[1].id,local.id);
  const first=structuredClone(peer.wallCons);
  journal.send(S);
  assert.deepEqual(peer.wallCons,first);
  journal.reverse(1);
  assert.deepEqual(peer.wallCons,[local]);
});

test("viewer rights and annotation locks prevent angle edits before history", () => {
  live(corner(135));
  const key=angles()[0].key;
  const history=()=>assert.fail("unexpected history");
  S.workspace.role="viewer";
  assert.deepEqual(acceptAngles([key],history),[]);
  assert.deepEqual(addAngleDimensions([key],history),[]);
  S.workspace.role="editor";
  S.layers.annotations={locked:true};
  assert.deepEqual(addAngleDimensions([key],history),[]);
});

test("C20. Crossing the warning boundary clears review and measuring renews the same reference", () => {
  live(scene([[0,0],[350,0],[0,290]],[[0,1],[0,2]]));
  const tilt = degrees => { S.nodes[2].x = 290 / Math.tan(degrees * Math.PI / 180); };
  tilt(84.8);
  const keys = angles().map(a => a.key);
  const [dimension] = addAngleDimensions(keys);
  tilt(85.2);
  assert.ok(activeWarnings().some(a=>a.key===keys[0]));
  tilt(83);
  assert.equal(addAngleDimensions(keys)[0], dimension);
  assert.equal(S.wallCons.length, 1);
  assert.ok(!activeWarnings().some(a=>a.key===keys[0]));
});

test("four reference angles preserve every node through 60 solves and review unchanged joints", () => {
  live(scene([[0,0],[350,0],[356,290],[6,290]],[[0,1],[1,2],[2,3],[3,0]]));
  const keys = angles().map(entry => entry.key);
  assert.equal(keys.length,4);
  const positions = () => S.nodes.map(({x,z}) => [x,z]);
  const original = positions();
  const dims = addAngleDimensions(keys);
  assert.equal(dims.length,4);
  assert.ok(dims.every(c => c.report === true));
  assert.deepEqual(positions(),original);
  for (let i=0; i<60; i++) {
    solveWallCons();
    assert.deepEqual(positions(),original);
  }
  assert.deepEqual(activeWarnings(),[]);
  assert.equal(angles().filter(entry => entry.reviewed).length,4);
  assert.deepEqual(addAngleDimensions(keys),[]);
  const before = dims.map(c => c.value);
  S.nodes[2].x += 2;
  const moved = positions();
  solveWallCons();
  assert.deepEqual(positions(),moved);
  assert.notDeepEqual(dims.map(c => c.value),before);
  for (const entry of angles()) {
    const dimension = dims.find(c => c.w1 === entry.walls[0] && c.w2 === entry.walls[1]);
    assert.ok(Math.abs(dimension.value - entry.angle) < 1e-9);
  }
  assert.deepEqual(activeWarnings().map(entry => entry.key),keys.filter(key => !angles().find(w=>w.key===key).reviewed));
});

test("accepting a group takes one step and ignores stay separate in a saved plan", () => {
  const history=live(scene([[0,300],[0,50],[50,0],[300,0]],[[0,1],[1,2],[2,3]]));
  const keys=angles().map(w=>w.key);
  assert.deepEqual(acceptAngles(keys),keys);
  assert.deepEqual(angles(),[]);
  history.undo();
  assert.equal(angles().length,2);
  history.redo();
  assert.deepEqual(angles(),[]);
  importSpatialProject(S,exportSpatialProject(S));
  assert.deepEqual(angles(),[]);
  importSpatialProject(S,flat());
  assert.deepEqual(S.acceptedAngles,{});
  assert.deepEqual(S.wallDefaults,{});
});

test("18.11 the dialog groups only the active floor", () => {
  const state = flat(), upper = flat();
  upper.walls.forEach(w => w.id += 100);
  state.workspace = {activeFloor:"g", floors:[{id:"upper",scene:upper}]};
  const ids = Object.values(groupWalls(state).groups).flat().flatMap(g => g.ids);
  assert.deepEqual(ids.sort(),state.walls.map(w => w.id));
});

test("18.11 a grouped selection expires on geometry, constraint, floor or document changes", async () => {
  const {wallBatchCurrent} = await import("../js/wall_batch.js");
  const state = flat();
  state.workspace = {documentKey:"a",activeFloor:"g"};
  for (const change of [
    () => state.walls[0].thickness++, () => state.nodes[0].x++,
    () => state.wallCons.push({type:"fixed",a:{k:"wall",id:1,end:"a"}}),
    () => state.workspace.activeFloor="upper", () => state.workspace.documentKey="b",
  ]) {
    const grouped = groupWalls(state);
    assert.ok(wallBatchCurrent(state,grouped));
    change();
    assert.equal(wallBatchCurrent(state,grouped),false);
  }
});

test("18.12 a fixed constraint protects the corner during a face-anchored batch", async () => {
  const {addFixed,nodeAnchor} = await import("../js/wall_constraints.js");
  Object.assign(S,flat());
  addFixed(nodeAnchor(1));
  const before = structuredClone(S.nodes);
  assert.equal(applyWallBatch(S,[1],{thickness:20,anchor:"interior"}).ok,false);
  assert.deepEqual(S.nodes,before);
});

test("18.12 a batch cannot break a satisfied dimension or displace a held piece", async () => {
  const {addDistance,nodeAnchor} = await import("../js/wall_constraints.js");
  Object.assign(S,flat());
  const options = {thickness:20,anchor:"interior"};
  addDistance(nodeAnchor(1),nodeAnchor(4),300,"a");
  assert.equal(planWallBatch(S,[1],options)[0].blocked,true);
  S.wallCons = [];
  S.items = [{id:15,type:"chair",x:100,z:-25,w:40,d:40,h:80,rot:0,hold:{wall:1,side:-1,gap:0}}];
  assert.equal(planWallBatch(S,[1],options)[0].blocked,true);
});

test("a room-side thickness edit preserves the finished face on an exterior datum", withOwnerHome, () => {
  const s = scene([[0,0],[400,0],[400,300],[0,300]], [[0,1],[1,2],[2,3],[3,0]]);
  s.walls[0].datum = "exterior";
  assert.ok(applyWallBatch(s,[1],{thickness:20,anchor:"interior"}).ok);
  assert.equal(s.nodes[0].z + s.walls[0].thickness, 10);
});

import {wallBatchCurrent} from "../js/wall_batch.js";

const tracing = withOwnerHome.skip ? null : ownerHome("wall_batch_tracing");

test("20.4 grouped walls expire across identical options", () => {
  const state = flat();
  state.workspace = {documentKey:"home",activeFloor:"g",designOption:{active:"A"}};
  const grouped = groupWalls(state);
  assert.ok(wallBatchCurrent(state,grouped));
  state.workspace.designOption.active = "B";
  assert.equal(wallBatchCurrent(state,grouped),false);
});

test("20.10 a locked unnamed space keeps its classification without offering a save", withOwnerHome, () => {
  const state = structuredClone(tracing);
  const {space} = groupWalls(state).hints[0];
  state.roomMeta[space.key] = {...state.roomMeta[space.key],locked:true};
  assert.deepEqual(groupWalls(state).hints,[]);
});

for (const bulge of [-0.2,0.2]) {
  test("20.5 coincident arcs keep the first boundary and saved names " + bulge, () => {
    const data = scene([[0,0],[400,0],[400,300],[0,300]], [[0,1],[1,2],[2,3],[3,0]]);
    data.walls[0].bulge = bulge;
    const single = roomCyclesOf(data.walls,data.nodes,data);
    assert.equal(single.length,1);
    data.walls.push({...data.walls[0],id:5});
    assert.deepEqual(roomCyclesOf(data.walls,data.nodes,data),single);
    data.walls.push({...data.walls[0],id:6,a:1,b:0,bulge:-bulge});
    assert.deepEqual(roomCyclesOf(data.walls,data.nodes,data),single);
    const center = {x:200,z:100*(1-bulge**2)/bulge};
    const arc = {id:7,a:1,b:0,geometry:{type:"arc",center,clockwise:bulge>0}};
    assert.deepEqual(roomCyclesOf([...data.walls,arc],data.nodes,data),single);
    live(data);
    S.roomMeta = {"2,3,4,6":{name:"Office"}};
    assert.deepEqual(detectRooms().map(r=>r.key),["2,3,4,6"]);
    S.walls[4].bulge = bulge/2;
    const distinct = roomCyclesOf(S.walls,S.nodes,S);
    assert.deepEqual(distinct,roomCyclesOf(S.walls.slice(0,5),S.nodes,S));
    assert.deepEqual(distinct.map(r=>r.key),[bulge < 0 ? "1,2,3,4" : "2,3,4,5"]);
  });
}

test("a room retyped as a safe room counts, whatever preset it was stamped with", withOwnerHome, () => {
  const state = structuredClone(tracing);
  live(state);
  state.roomMeta = { [spaceKey]: { roomType: "safeRoom", preset: "balcony", name: "Balcony" } };
  assert.ok(groupWalls(state).groups.mamad.length > 0);
});

test("M31. Moving a face requires release of a typed neighbour and refreshes automatic lengths", () => {
  const state = scene([[0,0],[410,0],[410,310],[0,310]],[[0,1],[1,2],[2,3],[3,0]]);
  Object.assign(state.walls[1],{lock:undefined,dimUser:1,lockClearL:300});
  Object.assign(state.walls[3],{lock:undefined,lockClearL:300,clearL:300});
  const options = {thickness:20,anchor:"exterior"};
  const result = applyWallBatch(state,[1],options);
  assert.equal(result.ok,false);
  assert.equal(state.walls[0].thickness,10);
  assert.ok(applyWallBatch(state,[1],{...options,releases:[2]}).ok);
  assert.equal(state.walls[1].dimUser,undefined);
  assert.equal(state.walls[3].lockClearL,290);
  assert.equal(state.walls[3].clearL,290);
});

function innerBatchRoom() {
  const state = scene([[0,0],[400,0],[400,300],[0,300]],[[0,1],[1,2],[2,3],[3,0]]);
  for (const wall of state.walls) Object.assign(wall,{loc:"face",dimSide:1,datum:"interior"});
  return state;
}

test("M38. A locked room blocks a change to its clear depth",()=>{
  const state = innerBatchRoom();
  state.roomMeta["1,2,3,4"] = {name:"Study",locked:true};
  const options = {thickness:20,anchor:"exterior"};
  const row = planWallBatch(state,[1],options)[0];
  assert.equal(row.blocked,true);
  assert.equal(row.roomName,"Study");
  assert.equal(applyWallBatch(state,[1],options).ok,false);
  assert.equal(state.walls[0].thickness,10);
});

test("M38. A locked room allows an exterior change that preserves its inside faces",()=>{
  const state = innerBatchRoom();
  state.roomMeta["1,2,3,4"] = {name:"Study",locked:true};
  assert.ok(applyWallBatch(state,[1],{thickness:20,anchor:"interior"}).ok);
});

test("C34. A held 400 cm wall needs no release for an unchanged length",()=>{
  const state = innerBatchRoom();
  state.walls[0].lock = true;
  const options = {thickness:20,anchor:"exterior"};
  assert.equal(planWallBatch(state,[1],options)[0].holds,undefined);
  assert.ok(applyWallBatch(state,[1],options).ok);
  assert.equal(state.walls[0].lock,true);
});
