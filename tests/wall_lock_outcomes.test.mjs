import test from "node:test";
import assert from "node:assert/strict";
import { editApp, seed } from "./helpers/edit_app.mjs";

const app = await editApp();
const {S,rooms,tools,geometry,history} = app;
const point = (x,z=0)=>({x,z});
function reset(length) {
  seed(S,length);
  history.resetSharedDocumentHistory();
  S.workspace.userLayers = [{id:"blue",locked:true}];
}
function protect() {
  S.walls[0].ulayer = "blue";
}

test("arc and offset resolve the far end on the remaining section",()=>{
  for (const arc of [true,false]) {
    reset();
    if (arc) {
      rooms.arcWallPoint(point(100));
      rooms.arcWallPoint(point(200,-100));
      rooms.arcWallPoint(point(300));
    } else {
      S.nodes.push(point(100,120),point(300,120));
      S.walls.push({...S.walls[0],id:2,a:2,b:3});
      S.offsetDraft = {hostId:2,dist:120,side:-1};
      tools.commitOffsetWall();
    }
    assert.deepEqual(S.nodes.slice(-2).map(n=>n.x),[100,300]);
    const span = S.walls.find(w=>w.a===S.nodes.length-2 && w.b===S.nodes.length-1);
    assert.ok(span);
    if (!arc) assert.equal(S.walls.length,4);
    if (arc) assert.ok(Math.abs(geometry.wallGeom(S.walls.at(-1)).L-100*Math.PI)<1e-6);
    history.undo();
    assert.equal(S.walls.length,arc?1:2);
    history.redo();
    assert.equal(S.nodes.at(-1).x,300);
  }
});

test("a room dropped on a protected side keeps just the original wall",()=>{
  reset();
  protect();
  S.nodes.push(point(600,400),point(0,400),point(0,-300),point(600,-300),point(600),point(0));
  for (const [a,b] of [[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4]])
    S.walls.push({...S.walls[0],id:S.walls.length+1,a,b,ulayer:null});
  const drag = {orig:[4,5,6,7].map(i=>({i,...S.nodes[i]}))};
  rooms.fuseDroppedRoom(drag);
  assert.equal(S.walls.length,7);
  assert.equal(S.walls[0].ulayer,"blue");
  assert.equal(geometry.detectRooms().length,2);
});

test("a typed rectangle asks before aligning to a protected corner, pointer drawing aligns directly",()=>{
  reset();
  protect();
  S.tool = "rect";
  S.rectDraft = point(0);
  const {adjustment} = rooms.rectPointTyped(595,200);
  assert.equal(adjustment.wall,1);
  assert.equal(S.walls.length,1);
  assert.ok(tools.commitRectFromTo(S.rectDraft,point(595,200)));
  assert.equal(S.walls.length,4);
  assert.equal(geometry.detectRooms().length,1);
});

test("a bedroom can share a protected wall with an existing doorway",async()=>{
  reset(360);
  protect();
  S.openings = [{id:2,wall:1,type:"door",s:180,width:90,height:205}];
  const {prepareRoomStamp,applyRoomStamp} = await app.load("commands/room_stamp");
  const env = {state:S,services:{detectRooms:geometry.detectRooms}};
  const ready = prepareRoomStamp({preset:"bedroom",x:180,z:155,thickness:10},env);
  assert.ok(ready.ok, ready.reason);
  assert.ok(applyRoomStamp(ready.plan,env).ok);
  assert.equal(S.walls.length,4);
  assert.equal(S.openings.length,1);
});

test("an impossible protected docking rolls back the full gesture and keeps the room selected",()=>{
  reset();
  protect();
  S.nodes.push(point(600,400),point(0,400),point(100,-400),point(400,-400),point(400,-100),point(100,-100));
  for (const [a,b] of [[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4]])
    S.walls.push({...S.walls[0],id:S.walls.length+1,a,b,ulayer:null});
  S.roomMeta = {"1,2,3,4":{name:"Base",cx:300,cz:200},"5,6,7,8":{name:"Above",cx:250,cz:-250}};
  Object.assign(S,{tool:"select",SC:1,OX:0,OY:0,workSet:"all",sel:{kind:"room",ref:"5,6,7,8"}});
  history.resetSharedDocumentHistory();
  const before = structuredClone({nodes:S.nodes,walls:S.walls,openings:S.openings,meta:S.roomMeta,idc:S.idc,sel:S.sel});
  const e = (type,z)=>Object.assign(new Event(type),{
    pointerId:1,pointerType:"mouse",button:0,buttons:1,clientX:250,clientY:z,offsetX:250,offsetY:z
  });
  app.interaction.interactionLocals.pointerDown(e("pointerdown",-250));
  app.interaction.interactionLocals.planMove(e("pointermove",-165));
  assert.equal(S.dragRoom.dock.mode,"abut");
  app.plan.dispatchEvent(e("pointerup",-165));
  assert.deepEqual({nodes:S.nodes,walls:S.walls,openings:S.openings,meta:S.roomMeta,idc:S.idc,sel:S.sel},before);
  assert.equal(history.canUndo(),false);
  assert.ok(S.notices.length);
});

test("a locked opening cannot be lost when its unlocked host is bitten",()=>{
  reset();
  S.openings = [{id:2,wall:1,s:150,width:80,height:205,type:"door",ulayer:"blue"}];
  S.biteDraft = {wall:1,s0:50,s1:250};
  S.sel = {kind:"wall",ref:S.walls[0]};
  const before = structuredClone({nodes:S.nodes,walls:S.walls,openings:S.openings,draft:S.biteDraft,idc:S.idc});
  tools.commitWallBite();
  assert.deepEqual({nodes:S.nodes,walls:S.walls,openings:S.openings,draft:S.biteDraft,idc:S.idc},before);
  assert.equal(S.sel.ref,S.walls[0]);
  assert.equal(history.canUndo(),false);
});

test("a cabinet on a closed floor and in an option keeps repeated Undo exact",async()=>{
  reset();
  const cabinet = {id:8,type:"cabinet",cab:{cols:[{id:"p1",hid:"p1",secs:[{id:"p2",hid:"p2"}]}]}};
  const scene = {spatial:{instances:[cabinet]}};
  const active = S.workspace.activeFloor || "ground";
  S.workspace.activeFloor = active;
  S.workspace.floors = [{id:active},{id:"upper",scene}];
  S.workspace.designOptions = [{id:"option-2",floors:[{id:"upper",scene}]}];
  S.workspace.designOption = {active:"option-1",main:"option-1",order:[{id:"option-1"},{id:"option-2"}]};
  await app.ui.applyData(app.ui.serialize());
  S.workspace.referenceFloor = "";
  history.resetSharedDocumentHistory();
  for (let i=0;i<2;i++) {
    history.pushHistory();
    S.walls[0].height = 280;
    assert.ok(history.undo());
    assert.equal(S.walls[0].height,270);
    assert.equal(history.undoSummary().exact,true);
  }
});
