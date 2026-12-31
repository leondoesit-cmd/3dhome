import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { editApp, seed } from "./edit_app.mjs";

const point = (x,z=0)=>({x,z});
const wall = (id,a,b)=>({id,a,b,thickness:10,height:270,kind:"normal"});
const door = (s)=>({id:10,wall:1,s,width:90,height:205,type:"door"});
const variants = [
  "free","tee","cross","corner","jamb","same-wall","arc","offset","offset-free","break","bite","join",
  "typed","near","partial","drag-rect","stamp","doorway","corridor","drag-room",
  "split","merge","fillet","restore","gap","scan"
];
export const cases = variants.flatMap(kind=>Array.from({length:8},(_,i)=>({kind,i,key:kind+"-"+i})));

function rectangle(S,x,z,w,d) {
  const a = S.nodes.length, id = S.walls.length+1;
  S.nodes.push(point(x,z),point(x+w,z),point(x+w,z+d),point(x,z+d));
  for (let j=0;j<4;j++) S.walls.push(wall(id+j,a+j,a+(j+1)%4));
  S.roomMeta[[id,id+1,id+2,id+3].join(",")] = {name:"Room "+id,cx:x+w/2,cz:z+d/2};
}

function setup(app,kind,i,mode) {
  const {S,rooms,tools} = app;
  const length = 360+20*i, height = 200+10*i;
  seed(S,length);
  Object.assign(S,{SC:1,OX:0,OY:0,planRot:0,tool:"select",workSet:"all",action:null,
    wallCons:[],roomCons:[],acceptedAngles:{},mep:{nodes:[],runs:[]},slabOpenings:[],
    rectDraft:null,roomStamp:null,roomGhost:null,roomPrepared:null,previewPt:null,
    joinPick:null,biteDraft:null,drawStart:null,wallPress:null,rectPress:null,dragRoom:null,
    gsnap:false,interiorDims:true,wallDrawDefaults:{thickness:10},snapStrength:1});
  S.workspace.documentKey = "edit-equivalence";
  S.workspace.userLayers = [{id:"blue",locked:true}];
  const host = S.walls[0];
  Object.assign(host,wall(1,0,1));
  if (kind === "free") {
    S.nodes = [];
    S.walls = [];
  }
  if (kind === "jamb" || kind === "doorway") S.openings.push(door(length/2));
  if (kind === "offset" || kind === "offset-free") {
    S.nodes.push(point(100,120),point(length-100,120));
    S.walls.push(wall(2,2,3));
    S.offsetDraft = {hostId:2,dist:kind==="offset" ? 120 : 50+i,side:-1};
  }
  if (kind === "join") {
    S.nodes.push(point(length+height));
    S.walls.push(wall(2,1,2));
    tools.handleJoinClick(40,0);
  }
  if (kind === "bite") S.biteDraft = {wall:1,s0:70,s1:height};
  if (kind === "arc") {
    rooms.arcWallPoint(point(100));
    rooms.arcWallPoint(point(length/2,-100));
  }
  if (["typed","near","partial"].includes(kind)) {
    S.tool = "rect";
    S.rectDraft = point(kind === "partial" ? 100 : 0);
  }
  if (["drag-room","split","merge","fillet","restore"].includes(kind)) {
    S.nodes = [];
    S.walls = [];
    rectangle(S,0,0,length,height);
    if (kind === "drag-room") {
      rectangle(S,0,-height-100,length,height);
      S.openings.push(door(length/2));
    }
    if (kind === "merge") {
      S.nodes.push(point(length+200),point(length+200,height));
      S.walls.push(wall(5,1,4),wall(6,4,5),wall(7,5,2));
      S.roomMeta["2,5,6,7"] = {name:"Other",cx:length+100,cz:height/2};
    }
    if (kind === "fillet" || kind === "restore") {
      S.sel = {kind:"walls",refs:S.walls.slice(0,2)};
      if (kind === "restore") assert.ok(rooms.filletSelectedWalls(30+i).ok);
    }
  }
  if (kind === "gap") {
    S.nodes.push(point(length+10,-100),point(length+10,100));
    S.walls.push(wall(2,2,3));
  }
  if (kind === "scan") S.walls[0].lock = false;
  if (mode === "host" && S.walls.length) {
    const index = kind === "merge" ? 1 : kind === "restore" ? S.walls.length-1 : 0;
    S.walls[index].ulayer = "blue";
  }
  if (mode === "unrelated" || (mode === "host" && kind === "free")) {
    const n = S.nodes.length;
    S.nodes.push({...point(4000,4000),vid:"far-a"},{...point(4200,4000),vid:"far-b"});
    S.walls.push({...wall(19,n,n+1),ulayer:"blue"});
  }
  app.types.ensureWallTypes(S);
  S.spatial.revision = 1;
  if (["stamp","doorway","corridor"].includes(kind)) {
    rooms.armRoomStamp("bedroom",{w:length-10,d:height,connMode:"auto"});
    rooms.updateRoomGhost(length/2,(height+10)/2+(kind==="corridor"?120:0));
    if (S.roomGhost?.blockedReason !== "ROOM_LOCKED")
      assert.equal(S.roomGhost?.dock?.mode,kind==="corridor"?"corridor":"abut");
  }
  if (kind === "same-wall") S.tool = "wall";
  if (["free","tee","cross","corner","jamb"].includes(kind)) {
    S.tool = "wall";
    const start = {
      free:point(-100,-100),tee:point(length/2,-height),cross:point(length/2,-height),
      corner:point(0,-height),jamb:point(length/2-45,-height), "same-wall":point(100)
    };
    app.history.resetSharedDocumentHistory();
    tools.wallPoint(start[kind]);
  }
  return {length,height};
}

function drag(app,from,to) {
  const {interactionLocals} = app.interaction;
  const event = (type,p)=>Object.assign(new Event(type),{
    pointerId:1,pointerType:"mouse",button:0,buttons:1,clientX:p.x,clientY:p.z,offsetX:p.x,offsetY:p.z
  });
  interactionLocals.pointerDown(event("pointerdown",from));
  interactionLocals.planMove(event("pointermove",to));
  app.plan.dispatchEvent(event("pointerup",to));
}

function apply(app,kind,i,length,height) {
  const {S,rooms,tools,history,geometry,commands,scan,review,constraints} = app;
  switch (kind) {
    case "free": case "tee": case "cross": case "corner": case "jamb": case "same-wall": {
      const end = {
        free:point(length,height),tee:point(length/2),cross:point(length/2,height),
        corner:point(0),jamb:point(length/2-45),"same-wall":point(length-100)
      };
      const p = end[kind];
      if (kind === "same-wall") return drag(app,point(100),p);
      return tools.wallPoint(kind==="jamb" ? app.snap.snapWallPoint(p.x,p.z,S.drawFrom) : p);
    }
    case "arc": return rooms.arcWallPoint(point(length-100));
    case "offset-free": case "offset": return tools.commitOffsetWall();
    case "break": return tools.handleBreakClick(length/2,0);
    case "bite": return tools.commitWallBite();
    case "join": return tools.handleJoinClick(length+40,0);
    case "typed": case "near": case "partial":
      return rooms.rectPointTyped(length-(kind==="near"?5:kind==="partial"?200:0),height);
    case "drag-rect":
      S.tool = "rect";
      return drag(app,point(0),point(length-5,height));
    case "stamp": case "doorway": case "corridor": return rooms.commitRoomStamp();
    case "drag-room": return drag(app,point(length/2,-height/2-100),point(length/2,-height/2-15));
    case "split": case "merge": {
      const env = {state:S,history:app.interaction.PLANNER_COMMAND_HISTORY,
        services:{detectRooms:geometry.detectRooms,captureLock:constraints.captureLock}};
      const params = kind==="split" ? {roomKey:"1,2,3,4",axis:"x",offset:100+i*10}
        : {primary:"1,2,3,4",secondary:"2,5,6,7"};
      return commands.executeCommand(app[kind],params,env);
    }
    case "fillet": return rooms.filletSelectedWalls(30+i);
    case "restore": return rooms.restoreSelectedSharpCorner();
    case "gap": {
      const join = review.endChoices(S,1,1)?.join;
      if (!join) return null;
      history.pushHistory();
      return review.joinEnd(S,1,1,join.to);
    }
    case "scan": {
      const incoming = {nodes:[point(80),point(length-80)],walls:[wall(20,0,1)],openings:[],nextId:21};
      const patch = scan.prepareScanWallSplits(incoming,S,1);
      if (!patch.splits.length) return null;
      history.pushHistory();
      scan.applyScanWallSplits(S,{...patch.state,before:patch.before,splits:patch.splits});
      S.idc = patch.nextId;
      return patch;
    }
  }
}

function snapshot(app) {
  const {S,geometry} = app;
  const rooms = geometry.detectRooms().map(r=>({key:r.key,pts:r.pts,area:r.area}));
  const document = JSON.parse(app.ui.serialize());
  return JSON.stringify({document,nodes:S.nodes,walls:S.walls,openings:S.openings,rooms,meta:S.roomMeta});
}

function digest(value) {
  return createHash("sha256").update(value).digest("base64url").slice(0,22);
}

export async function harness(sourceOf) {
  const app = await editApp({realSelection:true,sourceOf});
  const {load} = app;
  await app.ui.applyData(app.ui.serialize());
  app.commands = await load("commands/index");
  app.split = (await load("commands/room_split")).roomSplitCommand;
  app.merge = (await load("commands/room_merge")).roomMergeCommand;
  app.snap = await load("interaction/wall_snap");
  app.types = await load("wall_types");
  app.scan = await load("survey_wall_split");
  app.review = await load("import_review");
  app.constraints = await load("constraint_engine");
  app.index = (await load("spatial_index")).planIndex;
  return app;
}

export async function exercise(app,scenario,mode="plain") {
  const {kind,i,key} = scenario;
  const {S,history,ui} = app;
  app.index.invalidate();
  const {length,height} = setup(app,kind,i,mode);
  app.index.invalidate();
  if (!["free","tee","cross","corner","jamb"].includes(kind))
    history.resetSharedDocumentHistory();
  const before = snapshot(app);
  const checkpoint = ()=>JSON.stringify({
    tree:history.captureHistorySession().history,wallEditEnd:S.wallEditEnd,wallHoverHalf:S.wallHoverHalf,
    wallOpenFocus:S.wallOpenFocus,warnSel:S.warnSel,
    idc:S.idc,sel:S.sel,arcDraft:S.arcDraft,offsetDraft:S.offsetDraft,joinPick:S.joinPick,
    biteDraft:S.biteDraft,rectDraft:S.rectDraft,roomStamp:S.roomStamp,roomGhost:S.roomGhost,
    roomPrepared:S.roomPrepared,drawing:S.drawing,drawFrom:S.drawFrom,drawWalls:S.drawWalls,
    previewPt:S.previewPt,history:history.currentHistoryId(),undo:history.canUndo(),redo:history.canRedo()
  },(_,v)=>v instanceof Map ? [...v] : v);
  const initial = checkpoint();
  const result = apply(app,kind,i,length,height);
  const after = snapshot(app);
  if (after === before) return {refused:true,reason:result?.reason,adjustment:result?.adjustment,notices:S.notices,
    initial,final:checkpoint(),before};
  if (mode !== "plain") {
    const old = JSON.parse(before);
    const current = JSON.parse(after);
    const locked = old.walls.find(w=>w.ulayer==="blue");
    const kept = current.walls.find(w=>w.id===locked.id);
    assert.ok(kept && kept.ulayer==="blue",key+" protected wall");
    for (const end of ["a","b"]) {
      const {x,z} = old.nodes[locked[end]];
      assert.deepEqual([current.nodes[kept[end]].x,current.nodes[kept[end]].z],[x,z],key+" endpoint");
    }
    for (const field of ["geometry","curve","bulge","thickness","height","wallTypeId","kind","dimSide","loc"])
      assert.deepEqual(kept[field],locked[field],key+" "+field);
    const onWall = o=>o.wall===locked.id;
    assert.deepEqual(current.openings.filter(onWall),old.openings.filter(onWall),key+" openings");
  }
  const phases = [after];
  assert.ok(history.undo(),key+" undo");
  phases.push(snapshot(app));
  assert.ok(history.redo(),key+" redo");
  phases.push(snapshot(app));
  assert.ok(await ui.applyData(ui.serialize()),key+" reopen");
  phases.push(snapshot(app));
  return {phases,hashes:phases.map(digest)};
}

// The extra wall has two nodes of its own. Remove those nodes and translate
// the remaining indices back to the original graph before comparing it.
export function comparable(phase) {
  const data = JSON.parse(phase);
  const far = data.walls.find(w=>w.id===19);
  if (far) {
    const indices = [far.a,far.b].sort((a,b)=>b-a);
    data.walls = data.walls.filter(w=>w!==far);
    for (const index of indices) {
      data.nodes.splice(index,1);
      for (const w of data.walls) {
        if (w.a>index) w.a--;
        if (w.b>index) w.b--;
      }
    }
  }
  for (const w of data.walls) if (w.ulayer==="blue") delete w.ulayer;
  const spatial = data.document.spatial;
  spatial.nodes = data.nodes;
  spatial.walls = data.walls;
  return JSON.stringify(data);
}
