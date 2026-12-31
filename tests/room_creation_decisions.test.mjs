import test, {after} from "node:test";
import assert from "node:assert/strict";
import {editApp, seed} from "./helpers/edit_app.mjs";

const app = await editApp({realTree:true});
after(app.close);
const {S, ui, geometry, history, load, wall, tools} = app;
const {prepareRoomCreate,applyRoomCreate} = await load("commands/room_create");
const {refreshTree,renderTreeRows,withoutRoomPrompts} = await load("ui_tree");
const {addRoomMinDim,roomConError} = await load("room_cons");
const {readPlan,diffPlans} = await load("plan_sync/changes");
const {applyBatch} = await load("plan_sync/batches");
const {writePlan} = await load("plan_sync/scene");
const face = {loc:"face",dimSide:1,datum:"interior",thickness:10};
const rect = (x,z,w,d,name="")=>({...face,from:{x,z},to:{x:x+w,z:z+d},inside:{width:Math.abs(w),depth:Math.abs(d)},name});
const blank = ()=>({nodes:[],walls:[],items:[],openings:[],roomMeta:{},roomCons:[],wallCons:[],slabOpenings:[],idc:100});
function create(params,state=S) {
  const env = state===S ? tools.roomCreateEnvironment() : {state};
  const trial = prepareRoomCreate(params,env);
  assert.ok(trial.ok,trial.reason);
  const result = applyRoomCreate(trial.plan,env);
  assert.ok(result.ok,result.reason);
  return result.effects.events[0].roomKey;
}
function perimeter(points,style=face) {
  const base = S.nodes.length;
  for (const [i,[x,z]] of points.entries()) {
    S.nodes.push({x,z});
    S.walls.push({id:base+i+1,a:base+i,b:base+(i+1)%points.length,thickness:10,height:270,...style});
  }
}

// Keep the planner's actual Create room dialog, including backdrop decline.
const overlays = [];
const element = document.createElement;
document.createElement = tag => Object.assign(element(tag), {
  children:[],focus(){},select(){},appendChild(el){this.children.push(el);el.parentNode=this;}
});
document.body.appendChild = el=>{overlays.push(el);el.parentNode=document.body;};
document.body.removeChild = el=>{overlays.splice(overlays.indexOf(el),1);el.parentNode=null;};
function decline() {
  assert.equal(overlays.length,1);
  overlays[0].dispatchEvent(new Event("mousedown"));
  assert.equal(overlays.length,0);
}
function reset() {
  while (overlays.length) decline();
  seed(S);
  Object.assign(S,blank());
  withoutRoomPrompts(refreshTree);
}

test("M87. A reopened parallel arc cannot replace a protected straight boundary during room creation",async()=>{
  reset();
  perimeter([[0,0],[800,0],[800,600],[0,600]],{});
  perimeter([[300,200],[500,200],[500,400],[300,400]],{});
  S.walls.push({...S.walls[0],id:9,geometry:{type:"arc",bulge:-0.15}});
  S.roomMeta={"1,2,3,4":{name:"Hall",locked:true},"5,6,7,8":{name:"Studio"}};
  await ui.applyData(ui.serialize());
  assert.ok(geometry.detectRooms().some(r=>r.key==="1,2,3,4"));
  const request = rect(70,200,140,200);
  for (const env of [tools.roomCreateEnvironment(),{state:JSON.parse(JSON.stringify({
    ...blank(),nodes:S.nodes,walls:S.walls,roomMeta:S.roomMeta
  }))}]) {
    const {state} = env;
    const snapshot = ()=>JSON.stringify([state.nodes,state.walls,state.roomMeta,state.idc]);
    const before = snapshot();
    assert.equal(prepareRoomCreate(request,env).reason,"ROOM_LOCKED");
    assert.equal(snapshot(),before);
    delete state.roomMeta["1,2,3,4"].locked;
    state.roomMeta["1,2,3,4"].fixedSize=true;
    assert.equal(prepareRoomCreate(request,env).reason,"ROOM_LOCKED");
    delete state.roomMeta["1,2,3,4"].fixedSize;
    create(request,state);
    assert.equal(state.roomMeta["1,2,3,4"].name,"Hall");
    assert.equal(state.walls.find(w=>w.id===9).geometry.bulge,-0.15);
  }
});

test("M89. A peer's incremental unnamed room survives an unrelated local refresh",async()=>{
  reset();
  (await load("floors")).ensureFloors();
  const before = readPlan(S);
  const peer = blank();
  const key = create(rect(0,0,400,300),peer);
  peer.nodes.forEach((n,i)=>n.vid="peer"+i);
  const changes = diffPlans(before,readPlan({...S,spatial:{...S.spatial,nodes:peer.nodes,walls:peer.walls,rooms:peer.roomMeta}}));
  const batch = applyBatch(before,JSON.parse(JSON.stringify(changes)));
  assert.ok(batch.plan,batch.reason);
  writePlan(S,batch.plan,batch.changes);
  renderTreeRows(); // The remote refresh draws rows without running the local prompt.
  assert.equal(S.roomMeta[key].name,"");
  refreshTree();
  assert.equal(overlays.length,0);
  assert.deepEqual(geometry.detectRooms().map(r=>r.key),[key]);
});

test("M90. A later partial join changes the first requested boundary before presentation and Redo",()=>{
  reset();
  const commands = [rect(0,0,400,300),rect(410,75,200,150)].map(p=>wall.previewPlannerCommand("room.create",p));
  for (const c of commands) assert.ok(c.ok,c.reason);
  const result = wall.executePlannerProposal({commands});
  assert.ok(result.ok,result.reason);
  assert.equal(result.presentationError,undefined);
  const keys = ()=>geometry.detectRooms().map(r=>r.key).sort();
  const final = keys();
  assert.equal(final.length,2);
  assert.ok(final.some(key=>key.split(",").length>4));
  assert.equal(overlays.length,0);
  assert.ok(history.undo());
  assert.deepEqual(keys(),[]);
  assert.ok(history.redo());
  refreshTree();
  assert.deepEqual(keys(),final);
  assert.equal(overlays.length,0);
});

test("M91. Only the extra remainder can be declined, even if it shares more of the old boundary",()=>{
  reset();
  perimeter([[0,0],[100,0],[800,0],[800,600],[0,600]]);
  withoutRoomPrompts(refreshTree);
  const original = geometry.detectRooms()[0].key;
  const rule = addRoomMinDim(original,100);
  assert.ok(rule);
  assert.equal(S.roomMeta[original],undefined);
  const studio = create(rect(250,0,150,600,"Studio"));
  refreshTree({created:[studio]});
  const keeper = geometry.detectRooms().find(r=>r.cx>400);
  assert.equal(rule.room,keeper.key);
  decline();
  assert.deepEqual(geometry.detectRooms().map(r=>r.key).sort(),[keeper.key,studio].sort());
  assert.equal(roomConError(rule),0);
  refreshTree();
  assert.equal(overlays.length,0);
});

test("A keeper without metadata follows a second re-key before the first refresh",()=>{
  reset();
  perimeter([[0,0],[100,0],[800,0],[800,600],[0,600]]);
  withoutRoomPrompts(refreshTree);
  const studio = create(rect(250,0,150,600));
  const wing = create(rect(810,100,100,200));
  refreshTree({created:[studio,wing]});
  decline();
  const rooms = geometry.detectRooms();
  assert.equal(rooms.length,3);
  assert.ok(rooms.every(r=>r.cx>250));
});

test("A hand-drawn enclosure is offered once and a decline still removes its floor",()=>{
  reset();
  perimeter([[0,0],[400,0],[400,300],[0,300]]);
  const last = S.walls.pop();
  refreshTree();
  assert.equal(overlays.length,0);
  S.walls.push(last);
  refreshTree();
  decline();
  refreshTree();
  assert.equal(overlays.length,0);
  assert.equal(geometry.detectRooms().length,0);
  assert.equal(S.roomMeta["1,2,3,4"].noRoom,true);
});

for (const [width,depth,reason] of [[395,285,"ROOM_EXISTS"],[385,295,"ROOM_EXISTS"],
  [395,320,"ROOM_WALL_CROSSED"],[395,295,"ROOM_EXISTS"]]) {
  test("M96. Check both dimensions before offering "+width+" by "+depth,()=>{
    const state=blank();
    create(rect(0,0,400,300),state);
    const before=structuredClone(state);
    for (const sign of [1,-1]) {
      const refusal=prepareRoomCreate(rect(sign>0?0:400,sign>0?0:300,sign*width,sign*depth),{state});
      assert.equal(refusal.available,undefined,JSON.stringify(refusal));
      assert.equal(refusal.reason,reason);
      assert.deepEqual(state,before);
    }
  });
}

test("M102. The displayed room size must work when entered in the selected units",async()=>{
  const {loadUnitSettings}=await load("unit_settings");
  const {fmtSizeText,parseLen}=await load("display_units");
  const {t}=await load("i18n");
  const settings=loadUnitSettings(), original=settings.overrides.rooms, mixed=settings.feetInches;
  try {
    for (const [unit,digits,span] of [["cm",1,400.5],["mm",0,400.5],["m",2,401],["in",1,406.4],["ft",1,406.4]]) {
      settings.overrides.rooms={unit,digits};
      settings.feetInches=true;
      for (const width of [400.475,400.456,span]) {
        const state=blank();
        create(rect(0,0,width,300),state);
        const before=structuredClone(state);
        const refusal=prepareRoomCreate(rect(0,0,width===span?span-5:395,200),{state});
        const message=tools.roomRefusalText(refusal);
        assert.equal(refusal.reason,"ROOM_GAP_TOO_SMALL");
        assert.deepEqual(state,before);
        if (width!==span) {
          assert.equal(refusal.available,undefined,message);
          assert.equal(message,t("rect_gap"));
          continue;
        }
        assert.ok(refusal.available,unit);
        const size=fmtSizeText(refusal.available.width,refusal.available.depth);
        assert.equal(message,t("rect_available",{size}));
        const [w,d]=size.split(" × ").map(value=>parseLen(value,"rooms"));
        assert.deepEqual(refusal.available,{width:w,depth:d});
        create(rect(0,0,w,d),state);
      }
    }
  } finally {
    settings.overrides.rooms=original;
    settings.feetInches=mixed;
  }
});

test("M102. A wall-centre entry cannot offer an inside measurement as a retry",()=>{
  const state=blank();
  create(rect(0,0,400,300),state);
  const centre=(width,depth)=>prepareRoomCreate({...rect(0,0,width-10,depth-10),
    inside:{basis:"center",width,depth}},{state});
  const miss=centre(405,210);
  assert.equal(miss.reason,"ROOM_GAP_TOO_SMALL");
  assert.equal(miss.available,undefined);
  assert.equal(centre(400,200).ok,false);
  assert.equal(centre(410,210).ok,true);
});

test("M96. A suggested span must also pass the final host split checks",()=>{
  const state=blank();
  create(rect(0,0,400,300),state);
  const right=state.walls[1];
  for (const width of [385,395]) {
    for (const reason of ["HOST_WALL_LOCKED","SPLIT_RELATION","OPENING_BLOCKED",null]) {
      right.locked=reason==="HOST_WALL_LOCKED";
      state.wallCons=reason==="SPLIT_RELATION"
        ? [{id:120,type:"equalLength",wall:right.id,ref:state.walls[3].id}] : [];
      state.openings=reason==="OPENING_BLOCKED"
        ? [{id:121,type:"door",wall:right.id,s:150,width:60,height:200}] : [];
      const before=structuredClone(state);
      const result=prepareRoomCreate(rect(0,0,width,150),{state});
      const retry=prepareRoomCreate(rect(0,0,400,150),{state});
      assert.deepEqual(state,before);
      if (reason) {
        assert.equal(retry.reason,reason);
        assert.equal(result.reason,reason);
        assert.equal(result.available,undefined);
      } else {
        assert.deepEqual(result.available,{width:400,depth:150});
        assert.ok(retry.ok,retry.reason);
        assert.ok(applyRoomCreate(retry.plan,{state:structuredClone(state)}).ok);
      }
    }
  }
});

test("M96. Rechecking a prepared plan without a start uses its first wall",()=>{
  const state=blank();
  const {plan}=prepareRoomCreate(rect(0,0,395,150),{state});
  delete plan.params.start;
  create(rect(0,0,400,300),state);
  const before=structuredClone(state);
  const result=applyRoomCreate(plan,{state});
  assert.equal(result.reason,"ROOM_GAP_TOO_SMALL");
  assert.deepEqual(result.available,{width:400,depth:150});
  assert.deepEqual(state,before);
});
