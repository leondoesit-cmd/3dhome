import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { snapOpeningStation } from "../js/opening_snap.js";
import { openingGhost, ghostSpecs, ghostLabels } from "../js/build3d_ghost.js";
import { placementPose } from "../js/build3d_pose.js";
import { designNewStairs, findStairsForVoid, cutStairVoidAbove, syncStairVoids, removeStairVoids } from "../js/stair_floors.js";
import { normalizeSlabOpenings } from "../js/slab_openings.js";
import { readPlan } from "../js/plan_sync/changes.js";
import { applyBatch } from "../js/plan_sync/batches.js";
import { writePlan } from "../js/plan_sync/scene.js";
import { exportSpatialProject, importSpatialProject } from "../js/core/spatial_project.js";
import { prepareOpeningPlace } from "../js/commands/opening_place.js";
import { drawGhostRect } from "../js/plan2d/place_ghost.js";
import { createHistory } from "../js/edit_history.js";
import { addFloor, configureFloorIO, addSlabOpeningToFloor } from "../js/floors.js";
import { touchClaims3D } from "../js/planner_touch.js";
import * as input from "../js/planner_input.js";
import * as release from "../js/interaction/lost_release.js";
import { stairLayout } from "../js/stair_layout.js";
import { stairSupport, navigationPosition, navigationFloorTransition, moveSurveyWalker } from "../js/navigation_geometry.js";

const wall = {id:1,a:0,b:1,thickness:10};
const door = {id:2,wall:1,s:250,width:90,height:205,sill:0};
const plan = () => ({walls:[wall],nodes:[{x:0,z:0},{x:500,z:0}],openings:[door],tool:"door"});
test("A1 legal jambs survive grid rounding and blocked placements stay blocked",()=>{
  const st=plan();
  assert.equal(snapOpeningStation(wall,159,90,st),159);
  assert.equal(snapOpeningStation(wall,161,90,st),159);
  assert.equal(snapOpeningStation(wall,220,90,st,6,{sill:205,height:40}),220);
  st.previewPt={x:250,z:0}; st.wallProbe={wall,...st.previewPt};
  assert.equal(openingGhost(st,{openingStation:(w,s,width)=>snapOpeningStation(w,s,width,st)}).ok,false);
});
test("A2 joined face walls project inward at either end even without snaps",()=>{
  const st={...plan(),gsnap:false,osnap:false};
  st.nodes.push({x:0,z:200},{x:500,z:200});
  st.walls.push({a:0,b:2,loc:"face",dimSide:1,thickness:30},{a:1,b:3,loc:"face",dimSide:-1,thickness:20});
  assert.equal(snapOpeningStation(wall,0,90,st),75);
  assert.equal(snapOpeningStation(wall,500,90,st),435);
  st.walls[1].dimSide=-1;
  assert.equal(snapOpeningStation(wall,0,90,st),50);
});
test("A3 drag crosses a neighbour, ignores itself and stays put without space",()=>{
  const st=plan(), moved={...door,id:3,s:100};
  st.openings.push(moved);
  const at=s=>snapOpeningStation(wall,s,90,st,6,moved,true);
  assert.equal(at(249),159); assert.equal(at(251),341); assert.equal(at(100),100);
  st.nodes[1].x=300; st.openings[0]={...door,s:150,width:200};
  assert.equal(at(200),100);
});
test("A4 pointer viewport determines middle snap reach",()=>{
  S.SC=4;
  const st={...plan(),openings:[],gsnap:false};
  input.setPlannerInputView({id:"3d",scale:1});
  assert.equal(input.pointerOpeningStation(wall,243,90,door,st),250);
  input.setPlannerInputView(null);
  assert.equal(input.pointerOpeningStation(wall,243,90,door,st),243);
});
test("A5 stair preview fits the rise without creation",()=>{
  Object.assign(S,{items:[],walls:[],nodes:[],openings:[],workspace:{activeFloor:"a",floors:[{id:"a",elevation:0},{id:"b",elevation:330}]}});
  const id=S.idc, designed=designNewStairs({type:"stairs"});
  const pose=placementPose("stairs",0,0);
  assert.deepEqual([pose.w,pose.d,pose.y1-pose.y0],[designed.w,designed.d,330]);
  assert.equal(S.idc,id); assert.deepEqual(S.items,[]);
});
test("A6 armed library touch owns an empty press and hover refreshes slop",()=>{
  assert.equal(touchClaims3D("select",null,null,"stairs"),true);
  assert.equal(touchClaims3D("select",null,null),false);
  const types=[];
  input.registerPlannerController({move(){},setPickSlop:t=>types.push(t)});
  S.action=null; S.placeType="stairs";
  for(const pointerType of ["touch","mouse"]) input.dispatchPlannerInput("move",{point:{x:1,z:2},scale:1,event:{pointerType}});
  assert.deepEqual(types,["touch","mouse"]);
  S.placeType=null;
});
test("A7 slab preview and size label use the exact 40 cm threshold",()=>{
  for(const w of [39,40]){
    const draft={tool:"slabvoid",rectDraft:{x:w,z:80},previewPt:{x:0,z:0}};
    const specs=ghostSpecs(draft);
    assert.equal(specs.length,1);
    assert.equal(specs[0].tone,w<40?"blocked":"erase");
    assert.equal(ghostLabels(draft)[0].tone,specs[0].tone);
    assert.deepEqual(specs[0].pts.map(p=>p.x).sort((a,b)=>a-b),[0,0,w,w]);
  }
});

const profile={radius:18,stepHeight:22,slopeLimit:45};
const flight={id:6,type:"stairs",x:0,z:0,w:100,d:400,h:300,steps:16};
const hole={id:9,stairsId:6,x:0,z:0,w:100,d:400};
function building(it=flight){
  const floors=[{id:"a",elevation:0,scene:{items:[it]}},{id:"b",elevation:it.h,scene:{slabOpenings:[{...hole,w:it.w,d:it.d}]}}];
  return {items:[it],workspace:{activeFloor:"a",floors}};
}
test("A8 only a linked opening at the stair arrival frees ceiling headroom",()=>{
  const st=building(), above=st.workspace.floors[1];
  const rooms=[{ceilH:270,pts:[{x:-100,z:-100},{x:100,z:-100},{x:100,z:100},{x:-100,z:100}]}];
  const check=()=>navigationPosition(st,{x:0,z:0},profile,rooms);
  assert.ok(check().clear);
  above.scene.slabOpenings[0].x=100;
  assert.equal(check().reason,"headroom");
  above.scene.slabOpenings[0].x=0; above.elevation=400;
  assert.equal(check().reason,"headroom");
});
test("A9 curved arrival walks clear of the upper void",()=>{
  const st=building({...flight,variant:"curved",w:360,d:360,h:270,steps:14});
  const arrival=navigationFloorTransition(st,{x:31.22,z:-179},profile);
  assert.equal(arrival.floorId,"b");
  const upper={...st.workspace.floors[1].scene,workspace:{...st.workspace,activeFloor:"b"}};
  const end=moveSurveyWalker(upper,arrival.position,0,-40,profile);
  assert.equal(end.z,-219); assert.equal(end.hit,false);
});
test("A10 exposed sides limit radius and winder going limits slope",()=>{
  const it={...flight,h:270,configuration:{stair:{v:1,width:90,going:28,runs:[6,6],turns:["R"],turnType:"winder"}}};
  const lay=stairLayout(it); Object.assign(it,{w:lay.w,d:lay.d});
  const point={x:lay.walk[0].x,z:lay.walk[0].z-28};
  const support=p=>stairSupport({items:[it]},point,{...profile,...p});
  assert.ok(support({}).y>0);
  assert.equal(support({radius:55}),null);
  assert.equal(support({slopeLimit:35}).blocked,true);
});
function setup(scene){
  Object.assign(S,building({...flight}),{slabOpenings:[]});
  S.workspace.floors[1].scene=scene;
  configureFloorIO({sceneObject:()=>({items:S.items,slabOpenings:S.slabOpenings}),applyData:()=>true});
}
test("A11 target counter covers both representations and ignores node indices",()=>{
  for(const idc of [undefined,2,90]){
    setup({idc,walls:[{id:20}],nodes:[{id:200}],spatial:{instances:[{id:70}]}});
    addSlabOpeningToFloor("b",hole);
    const scene=S.workspace.floors[1].scene;
    assert.equal(scene.spatial.slabOpenings[0].id,idc===90?90:71);
    assert.equal(scene.idc,idc===90?91:72);
  }
});
test("A16 only a bare move from the held mouse ends the drag",()=>{
  for(const pointerType of ["mouse","touch","pen"]){
    const e={pointerType,pointerId:2,buttons:0};
    assert.equal(release.dragReleaseLost(2,e),pointerType==="mouse");
    assert.equal(release.dragReleaseLost(3,e),false);
    assert.equal(release.dragReleaseLost(2,{...e,buttons:1}),false);
  }
});
test("A17 narrow frame fits all corners without zooming in on a wide pane",async()=>{
  const {frameDistance}=await import("../js/view3d/frame_distance.js");
  const box={w:900,d:400,height:330,targetY:120,theta:.92,phi:.95,fov:50,minimum:1500};
  assert.equal(frameDistance({...box,aspect:2}),1500);
  const r=frameDistance({...box,aspect:.15});
  assert.ok(r>4000);
  const c=Math.cos,s=Math.sin,t=box.theta,p=box.phi;
  for(const x of [-450,450])for(const y of [-120,210])for(const z of [-200,200]){
    const depth=r-(x*c(t)+z*s(t))*s(p)-y*c(p), half=depth*Math.tan(25*Math.PI/180);
    assert.ok(Math.abs(x*s(t)-z*c(t))<=half*.15);
    assert.ok(Math.abs(y*s(p)-(x*c(t)+z*s(t))*c(p))<=half);
  }
});
test("B1 repeated stair ids resolve by floor across legacy, spatial and live scenes",()=>{
  setup({items:[{...flight}],slabOpenings:[]});
  const floors=S.workspace.floors;
  floors.push({id:"c",elevation:600,scene:{spatial:{slabOpenings:[{...hole}]}}});
  cutStairVoidAbove(S.items[0]);
  const own=floors[1].scene.slabOpenings[0];
  assert.equal(own.stairsFloorId,"a");
  const both=normalizeSlabOpenings(JSON.parse(JSON.stringify([own,{...own,id:77,stairsFloorId:"b"}])));
  assert.deepEqual(both.map(o=>o.stairsFloorId),["a","b"]);
  S.items[0].x=60; syncStairVoids(S.items[0]);
  assert.equal(floors[2].scene.spatial.slabOpenings[0].x,0);
  assert.equal(floors[1].scene.slabOpenings[0].x,60);
  removeStairVoids(S.items);
  assert.equal(floors[1].scene.slabOpenings.length,0);
  assert.equal(floors[2].scene.spatial.slabOpenings.length,1);
  S.workspace.activeFloor="c";
  assert.equal(findStairsForVoid(hole).floor.id,"b");
  assert.equal(findStairsForVoid(own).floor.id,"a");
  const state=building();
  state.slabOpenings=[{...hole,stairsFloorId:"b"}];
  assert.equal(navigationPosition(state,{x:0,z:0},profile).reason,"floor-opening");
});

test("A1 decimal jambs stay on the command's legal side of the boundary",()=>{
  const state=plan();
  state.openings=[{...door,s:225.1,width:90.3}];
  const s=snapOpeningStation(wall,315,90.1,state);
  assert.ok(prepareOpeningPlace({wallId:1,type:"door",width:90.1,s},{state}).ok);
});

test("A7 plan draws just the slab rectangle and changes colour below minimum",()=>{
  Object.assign(S,{tool:"slabvoid",SC:2,OX:0,OY:0});
  const rects=[], styles=[], noop=()=>{};
  const pc={save:noop,restore:noop,translate:noop,rotate:noop,setLineDash:noop,beginPath:noop,
    rect:(...args)=>rects.push(args),fill:noop,stroke(){styles.push(this.strokeStyle)}};
  for(const w of [40,39]) drawGhostRect(10,20,10+w,100,pc);
  assert.deepEqual(rects,[[-40,-80,80,160],[-39,-80,78,160]]);
  assert.notEqual(styles[0],styles[1]);
});

test("A9 legacy L and U support ends at one radius beyond each lip",()=>{
  for(const shape of ["L","U"]){
    const it={...flight,w:300,d:400,configuration:{shape}};
    const support=(x,z)=>stairSupport({items:[it]},{x,z},profile);
    assert.equal(support(-100,218).y,0);
    assert.equal(support(-100,219),null);
    const exit=delta=>shape==="L"?support(150+delta,-150):support(100,200+delta);
    assert.equal(exit(18).y,300);
    assert.equal(exit(19),null);
  }
});

test("B1 spatial save/load, remote add, duplication and undo retain each flight",()=>{
  setup({items:[{...flight}]});
  S.workspace.activeFloor="b";
  const peer={items:[flight],workspace:{activeFloor:"b",floors:[{id:"a",scene:{items:[flight]}},{id:"b"}]}};
  for(const [id,stairsFloorId] of [[11,"a"],[12,"b"]]){
    const result=applyBatch(readPlan(peer),[{floor:"b",kind:"slab",id,now:{...hole,id,stairsFloorId}}]);
    assert.ok(!result.reason,result.reason);
    writePlan(peer,result.plan,result.changes);
  }
  const loaded={};
  importSpatialProject(loaded,JSON.parse(JSON.stringify(exportSpatialProject(peer))));
  S.slabOpenings=normalizeSlabOpenings(loaded.slabOpenings);
  const copied=addFloor("copy",600,true);
  assert.deepEqual(copied.scene.slabOpenings.map(o=>o.stairsFloorId),["a",copied.id]);
  const history=createHistory({
    get:()=>JSON.stringify({workspace:S.workspace,items:S.items,slabOpenings:S.slabOpenings}),
    set:snapshot=>Object.assign(S,JSON.parse(snapshot))
  });
  history.push("delete");
  removeStairVoids(S.items.splice(0));
  assert.deepEqual(S.slabOpenings.map(o=>o.stairsFloorId),["a"]);
  history.undo();
  assert.deepEqual(S.slabOpenings.map(o=>findStairsForVoid(o).floor.id),["a","b"]);
});
