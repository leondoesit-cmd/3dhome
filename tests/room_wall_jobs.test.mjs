import * as geometry from "../js/geometry.js";
import { bevelEnd } from "../js/wall_junctions.js";
import { wallCoresAt } from "../js/wall_cores.js";
import { classifyOpeningCut } from "../js/wall_cut.js";
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "../vendor/three/three.core.js";
import { S } from "../js/state.js";
import { detectRooms, pointInPoly, roomCyclesOf } from "../js/geometry.js";
import { roomClearArea, floorClearAreas } from "../js/room_area.js";
import { activeFloorArea } from "../js/area_snapshot.js";
import { floorHoles } from "../js/slab_openings.js";
import { roomFacts } from "../js/quant/facts.js";
import { roomQuantities } from "../js/quant/finishes.js";
import { estimateProject } from "../js/quant/estimate.js";
import { DEFAULT_SETTINGS as settings } from "../js/quant/settings.js";
import { stampAnchor } from "../js/plan2d/stamp_slots.js";
import { applyRoomCreate, prepareRoomCreate } from "../js/commands/room_create.js";
import { checkCode } from "../js/code_check.js";
import { planForCodeCheck } from "../js/code_check_plan.js";
import { codeText } from "../js/code_check_strings.js";
import { groupWalls } from "../js/wall_batch.js";
import { wallMapTarget } from "../js/wall_map.js";
import { saveUnitSettings } from "../js/unit_settings.js";
import { fmtLimit, fmtSizeText } from "../js/display_units.js";
import { diagnosticHelp } from "../js/core/diagnostic_help.js";
import { setLang, t } from "../js/i18n.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

function rectangle(state,x,z,w,d,thickness=10) {
  const n = state.nodes.length;
  for (const [i,[X,Z]] of [[x,z],[x+w,z],[x+w,z+d],[x,z+d]].entries()) {
    state.nodes.push({x:X,z:Z});
    state.walls.push({id:n+i+1,a:n+i,b:n+(i+1)%4,thickness,height:270});
  }
}
function plan() {
  const state = {nodes:[],walls:[],items:[],openings:[],slabOpenings:[],idc:10,
    roomMeta:{"1,2,3,4":{roomType:"bedroom",floor:"tiles"},"5,6,7,8":{roomType:"bedroom",floor:"wood"}}};
  rectangle(state,0,0,800,600);
  return state;
}
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-7, a+" vs "+b);

test("the inner floor and its walls are excluded once from quantities, costs and clear areas", () => {
  const scene = plan();
  rectangle(scene,300,200,200,200);
  Object.assign(S,scene);
  const before = structuredClone(scene);
  const [outer,inner] = detectRooms();
  const rooms = roomFacts(scene);
  assert.deepEqual(rooms.map(r=>[r.areaM2,r.reference]),[[42.2,false],[3.61,false]]);
  near(rooms[0].volumeM3,113.94);
  assert.equal(outer.area,480000);
  assert.equal(inner.area,40000);
  const qty = roomQuantities(rooms[0],settings);
  near(qty.floorWithWaste,46.42);
  assert.equal(qty.tiles,129);
  const estimate = estimateProject({storeys:[{scene,rooms}],settings});
  assert.equal(estimate.totals.floor,11216);
  // Hall faces the outside of four 210 cm walls, 2.7 m high.
  near(qty.wallNet, (27.6 + 8.4) * 2.7);
  near(qty.skirtingM, 36);
  assert.equal(estimate.totals.paint,5233);
  assert.equal(estimate.total,51995);
  assert.deepEqual(activeFloorArea().entries.map(e=>e.area),[42.2,3.61]);
  near(activeFloorArea().indoor,45.81);
  near(floorClearAreas(scene,[outer,inner]).indoor,45.81);
  assert.deepEqual(scene,before);
  scene.roomMeta[inner.key].roomType="balcony";
  assert.equal(activeFloorArea().outdoor,3.61);
  assert.equal(activeFloorArea().indoor,42.2);
});

test("plan and 3D floor boundaries share one cut, with an anchor in the remaining space", () => {
  const scene=plan();
  rectangle(scene,300,200,200,200);
  const [outer,inner]=roomCyclesOf(scene.walls,scene.nodes,scene);
  const screen = pts=>pts.map(p=>({x:p.x,y:p.z}));
  const anchor=stampAnchor({x:outer.cx,y:outer.cz},screen(outer.pts),outer.holes.map(screen));
  assert.ok(pointInPoly(anchor.x,anchor.y,outer.pts));
  assert.ok(!pointInPoly(anchor.x,anchor.y,inner.pts));
  const openings=[{x:400,z:300,w:80,d:80,rot:0}];
  assert.equal(floorHoles(inner,openings).length,1);
  const holes=floorHoles(outer,openings);
  assert.equal(holes.length,1);
  const vec = pts=>pts.map(p=>new THREE.Vector2(p.x,p.z));
  const contour=vec(outer.pts), loops=holes.map(vec);
  const points=[contour,...loops].flat();
  const tris=THREE.ShapeUtils.triangulateShape(contour,loops);
  near(tris.reduce((sum,tri)=>sum+Math.abs(THREE.ShapeUtils.area(tri.map(i=>points[i]))),0),440000);
  const fn=sourceFunctionText(moduleSource("js/plan2d.js"),"paintRooms");
  const paint=Function("S","isPresentation","roomHidden","roomFloor","sx","sz","FILL2D",fn+";return paintRooms")(
    scene,()=>false,()=>false,()=>null,x=>x,z=>z,{});
  const paths=[];
  paint({beginPath(){},moveTo(x,z){paths.push([{x,z}]);},lineTo(x,z){paths.at(-1).push({x,z});},closePath(){},fill(){}},[outer]);
  assert.deepEqual(paths,[outer.pts,...holes]);
  assert.ok(THREE.ShapeUtils.area(contour)*THREE.ShapeUtils.area(loops[0])<0);
});

test("face-located rings measure from the authored lines on either face",()=>{
  for (const [dimSide,expected] of [[1,43.16],[-1,41.24]]) {
    const scene=plan();
    rectangle(scene,300,200,200,200);
    scene.walls.forEach(w=>Object.assign(w,{loc:"face",dimSide,datum:dimSide===1?"interior":"exterior"}));
    Object.assign(S,scene);
    near(roomFacts(scene)[0].areaM2,expected);
    near(activeFloorArea().entries[0].area,expected);
  }
});

test("three levels of nesting subtract only immediate children and never subtract a void twice",()=>{
  const scene=plan();
  rectangle(scene,200,100,400,400);
  rectangle(scene,300,200,200,200);
  scene.slabOpenings.push({x:400,z:300,w:80,d:80,rot:0});
  const rooms=roomCyclesOf(scene.walls,scene.nodes,scene);
  assert.deepEqual(rooms.map(r=>r.holes?.length || 0),[1,1,0]);
  const values=rooms.map(r=>roomClearArea(scene,r).area);
  [46.61-16.81,15.21-4.41,3.61-.64].forEach((v,i)=>near(values[i],v));
});

test("an exact partition landing splits the host only at commit and keeps every old point",()=>{
  for (const [end,depth] of [[300,300],[600,300],[600,600]]) {
    const state=plan();
    state.nodes.push({x:400,z:0},{x:400,z:end});
    state.walls.push({id:5,a:4,b:5,thickness:10,height:270});
    const before=structuredClone(state);
    const request={from:{x:400,z:0},to:{x:0,z:depth},thickness:10};
    const trial=prepareRoomCreate(request,{state});
    assert.ok(trial.ok,trial.reason);
    assert.deepEqual(state,before);
    const result=applyRoomCreate(trial.plan,{state});
    assert.ok(result.ok,result.reason);
    assert.deepEqual(state.nodes.slice(0,6),before.nodes);
    assert.equal(state.walls.filter(w=>w.a===4||w.b===4).length,3);
    const rooms=roomCyclesOf(state.walls,state.nodes,state);
    assert.equal(rooms.length,2);
    assert.equal(roomClearArea(state,rooms.find(r=>r.key===result.effects.events[0].roomKey)).area,390*(depth-10)/10000);
  }
});

test("a locked through wall or a door at the partition landing still blocks a split",()=>{
  for (const locked of [true,false]) {
    const state=plan();
    state.nodes.push({x:400,z:0},{x:400,z:300});
    state.walls.push({id:5,a:4,b:5,thickness:10,height:270});
    if (locked) state.walls[0].locked=true;
    else state.openings.push({id:6,wall:1,type:"door",s:400,width:90,height:205,sill:0});
    const before=structuredClone(state);
    const trial=prepareRoomCreate({from:{x:400,z:0},to:{x:0,z:300},thickness:10},{state});
    assert.equal(trial.reason,locked?"HOST_WALL_LOCKED":"OPENING_BLOCKED");
    assert.deepEqual(state,before);
  }
});

test("room refusals and diagnostic help follow room units in both languages",async ctx=>{
  globalThis.document={documentElement:{},querySelectorAll:()=>[]};
  ctx.after(()=>{delete globalThis.document;});
  const fn=sourceFunctionText(moduleSource("js/interaction.js"),"roomRefusalText");
  const refuse=Function("t","fmtLimit","fmtSizeText",fn+";return roomRefusalText")(t,fmtLimit,fmtSizeText);
  for (const lang of ["en","he"]) {
    await setLang(lang);
    for (const [unit,text] of [["mm",lang==="he"?"200 מ״מ":"200 mm"],["cm",lang==="he"?"20 ס״מ":"20 cm"],
      ["m",lang==="he"?"0.20 מ׳":"0.20 m"],["ft",`0'-7.9"`],["in","7.9 in"]]) {
      saveUnitSettings({preset:"metric_arch",overrides:{rooms:{unit,digits:1}},feetInches:true,showSuffix:false});
      const msg=refuse({reason:"ROOM_TOO_SMALL"});
      assert.ok(msg.includes(text),msg);
      assert.ok(diagnosticHelp({code:"ROOM_TOO_SMALL"},lang).meaning.includes(text));
      assert.ok(!refuse({available:{width:200,depth:300}}).includes("{"));
    }
  }
});

test("safe room reports a partial enclosure, actual wall thickness and measurable shortfalls",()=>{
  const scene=plan();
  scene.roomMeta["1,2,3,4"]={spaceClass:"mamad"};
  scene.walls.forEach(w=>w.thickness=40);
  Object.assign(scene.walls[0],{kind:"half",height:110,thickness:10});
  Object.assign(S,scene);
  const before=structuredClone(scene);
  const planData=planForCodeCheck(S);
  const [room]=planData.rooms;
  assert.equal(room.width,575);
  assert.equal(room.ceiling,270);
  assert.equal(room.area,43.7);
  const result=checkCode(planData,"il");
  const partial=result.findings.find(f=>f.rule==="safeRoomHalfWall");
  assert.equal(partial.actual,110);
  assert.equal(partial.itemId,1);
  assert.ok(result.findings.some(f=>f.itemId===1&&f.actual===10));
  assert.equal(result.coverage[0].checked,true);
  assert.ok(codeText(partial.rule,{id:1,height:"110"}).includes("W1"));
  assert.deepEqual(scene,before);
  S.walls[0].thickness=40;
  assert.deepEqual(checkCode(planForCodeCheck(S),"il").findings.map(f=>f.rule),["safeRoomHalfWall"]);
  S.walls[1].height=190;
  assert.ok(checkCode(planForCodeCheck(S),"il").findings.some(f=>f.rule==="safeRoomCeiling"));
});

test("each unknown wall resolves to its own live selection and framing bounds",()=>{
  const scene=plan();
  scene.nodes.push({x:-130,z:80},{x:-150,z:100},{x:-20,z:220});
  scene.walls.push({a:4,b:5,id:5,thickness:10},{a:5,b:6,id:6,thickness:10});
  const ids=groupWalls(scene).groups.unknown.flatMap(g=>g.ids);
  assert.deepEqual(ids,[5,6]);
  const target=wallMapTarget(scene,ids[1]);
  assert.equal(target.selection.kind,"wall");
  assert.equal(target.selection.ref,scene.walls[5]);
  assert.deepEqual(target.bounds,{minx:-150,maxx:-20,minz:100,maxz:220});
  const source=moduleSource("js/ui_wall_batch.js");
  const buttons=[], calls=[];
  const bindings={S:scene, KINDS:["unknown"], groups:groupWalls(scene).groups, kind:null,
    chosen:new Set(), lines:new Map(), count:{}, T:(key,{id}={})=>key+id, wallCount:String,
    make:()=>({append(){}}), thicknessParts:()=>[], act:(label,click)=>({label,click,dataset:{},append(){},setAttribute(){}}),
    kinds:{replaceChildren(){},append(b){buttons.push(b);}},
    refresh:()=>true, wallMapTarget, dialog:{close:()=>calls.push("close")},
    select:s=>calls.push(s), frameBounds:b=>calls.push(b), render2D:()=>calls.push("draw")};
  const drawKinds=Function(...Object.keys(bindings),sourceFunctionText(source,"locate")+
    sourceFunctionText(source,"drawKinds")+";return drawKinds")(...Object.values(bindings));
  drawKinds(new Set());
  assert.deepEqual(buttons.map(b=>b.dataset.wallId),ids);
  buttons[1].click();
  assert.deepEqual(calls,["close",target.selection,target.bounds,"draw"]);
  scene.walls.pop();
  assert.equal(wallMapTarget(scene,6),null);
});

test("a door flush to either near face of a T has 90 cm between jambs and matching leaves",()=>{
  const source=moduleSource("js/view3d.js");
  const fn=["buildStraightWall","straightWallCuts","straightOpeningFrames"]
    .map(name=>sourceFunctionText(source,name)).join("\n");
  for (const reverse of [false,true]) for (const isDouble of [false,true]) {
    const w={id:3,a:reverse?3:1,b:reverse?1:3,thickness:10,height:270};
    const door={id:4,wall:3,s:reverse?245:55,width:90,height:205,type:"door",swingDir:"L_IN",isDouble};
    S.nodes=[{x:-200,z:0},{x:0,z:0},{x:200,z:0},{x:0,z:300}];
    S.walls=[{id:1,a:0,b:1,thickness:20,height:270},{id:2,a:1,b:2,thickness:20,height:270},w];
    S.openings=[door];
    const before=structuredClone(door);
    const scene={doors:[]}, jambs=[], leaves=[], noop=()=>{};
    const bindings={...geometry, S, THREE, scene, bevelEnd, wallCoresAt, classifyOpeningCut,
      structureRoot:new THREE.Group(), normalizeWall:noop, wallThickness:()=>10, cutH:()=>Infinity, paintRoughness:()=>.9,
      clamp:THREE.MathUtils.clamp, mepXray:()=>false, MAT_PROPS:{}, WOOD:1, HANDLE:2,
      wallLayerBands:()=>[{start:-5,end:5}], wallBandFinish:()=>new THREE.MeshBasicMaterial(),
      addWallCores:noop, addAutoSkirting:noop, addWallFraming:noop, addWallCaps:noop, initializeDoorPose:noop,
      frameSpec:()=>({jamb:3,head:3,depth:1}),
      localBox:(g,l,r,y)=>{if (y===0) jambs.push([l,r]);},
      box:(g,l,r,y)=>{if (y===1) leaves.push(r-l);},
    };
    const build=Function(...Object.keys(bindings),fn+"; return buildStraightWall")(...Object.values(bindings));
    build(w,0xffffff,null);
    assert.deepEqual(door,before);
    const [[,left],[right]]=jambs;
    near(left,door.s-45);
    near(right,door.s+45);
    near(leaves.reduce((a,b)=>a+b,0),90);
    const [pivot]=scene.doors;
    near((isDouble?pivot.userData.leaves[0]:pivot).position.x,left);
    if (isDouble) near(pivot.userData.leaves[1].position.x,right);
  }
});
