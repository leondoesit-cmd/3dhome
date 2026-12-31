import test, { after } from "node:test";
import assert from "node:assert/strict";
import { editApp } from "./helpers/edit_app.mjs";

const app = await editApp();
after(app.close);
const { S, ui, geometry, load } = app;
const { detectRooms, itemsInRoom, hiddenSets, wallPointAt } = geometry;
const { roomFacts } = await load("quant/facts");
const { roomQuantities } = await load("quant/finishes");
const { quantitiesCSV } = await load("quant/report");
const { estimateProject } = await load("quant/estimate");
const { DEFAULT_SETTINGS: settings } = await load("quant/settings");
const { activeFloorArea } = await load("area_snapshot");
const { planForCodeCheck } = await load("code_check_plan");
const { checkCode } = await load("code_check");
const { floorSurface, openingCorners } = await load("slab_openings");
await (await load("three_lazy")).loadThree();
const { polyMesh } = await load("primitives");
const { setLang } = await load("i18n");
const { polygonDifferenceArea } = await load("polygon_area");
const { wallRoomFaces, trimQuantities } = await load("room_finishes");
const { roomSurface, rasterRooms, roomAt } = await load("room_bounce");
const { ceilingGeometry, ceilingOf, bufferArea } = await load("room_ceiling");
const { ShapeUtils, Vector2 } = await import("../vendor/three/three.core.js");
const hall = "1,2,3,4", studio = "5,6,7,8", closet = "9,10,11,12";
const near = (a, b, eps = 1e-7) => assert.ok(Math.abs(a-b) < eps, a+" vs "+b);
function rectangle(x,z,w,d,height) {
  const n = S.nodes.length;
  for (const [i,[X,Z]] of [[x,z],[x+w,z],[x+w,z+d],[x,z+d]].entries()) {
    S.nodes.push({x:X,z:Z});
    S.walls.push({id:n+i+1,a:n+i,b:n+(i+1)%4,thickness:10,height});
  }
}
function plan(legacy = false) {
  Object.assign(S, {nodes:[], walls:[], items:[], openings:[], roomCons:[], wallCons:[], slabOpenings:[],
    sel:null, idc:50, roomMeta:{[hall]:{name:"Hall",roomType:"bedroom"},[studio]:{name:"Studio",roomType:"bedroom"}}});
  if (legacy) {
    rectangle(0,0,800,600,250);
    rectangle(300,200,200,200,320);
    S.walls.push({...S.walls[0],id:9,geometry:{type:"arc",bulge:-0.15}});
  } else {
    rectangle(-5,-5,810,610,250);
    rectangle(195,145,410,310,320);
  }
}
function meshArea(mesh) {
  if (!mesh) return 0;
  const {index,attributes:{position:p}} = mesh.geometry;
  let area = 0;
  for (let i=0; i<index.count; i+=3) {
    const [a,b,c] = index.array.slice(i,i+3);
    area += Math.abs((p.getX(b)-p.getX(a))*(p.getZ(c)-p.getZ(a))-(p.getZ(b)-p.getZ(a))*(p.getX(c)-p.getX(a)))/2;
  }
  return area;
}

test("M67 reopened furniture moves, hides and deletes with its own room alone", async () => {
  plan();
  rectangle(300,200,200,200,250);
  S.roomMeta[closet] = {name:"Closet"};
  S.items = [ [100,100], [245,300], [410,300] ].map(([x,z],i)=>({id:31+i,type:"chair",x,z,w:40,d:40,h:90,rot:0}));
  await ui.applyData(ui.serialize());
  const ids = items => items.map(it=>it.id);
  assert.deepEqual(detectRooms().map(r=>ids(itemsInRoom(r))), [[31],[32],[33]]);
  assert.deepEqual(roomFacts(S).map(r=>ids(r.items)), [[31],[32],[33]]);
  S.roomMeta[hall].hidden = true;
  assert.deepEqual(Object.keys(hiddenSets().items), ["31"]);
  assert.equal(hiddenSets().walls[5], undefined);
  S.roomMeta[hall].hidden = false;
  const {rotateRoom,deleteRoom} = await load("interaction/layout_drag");
  const kept = () => S.items.filter(it=>it.id!==31).map(({x,z,rot})=>[x,z,rot]);
  const before = kept();
  Object.assign(S,{lockStruct:false,workSet:"all",SC:1,OX:0,OY:0,tool:"select",gsnap:false});
  S.sel = {kind:"room",ref:hall};
  assert.ok((await load("layers")).canDrag(S.sel));
  rotateRoom(180);
  assert.notEqual(S.items[0].x,100);
  assert.deepEqual(kept(),before);
  assert.ok(deleteRoom(hall));
  assert.deepEqual(ids(S.items),[32,33]);
  assert.deepEqual(kept(),before);
  assert.deepEqual(detectRooms().map(r=>r.key),[studio,closet]);
});

test("M72 slab cut crosses an inner wall, with either centre, rotation, overlap or disconnected remnants", () => {
  plan();
  const rooms = detectRooms(), cut = {x:200,z:300,w:100,d:100};
  const area = (r, openings, y) => meshArea(polyMesh(r.pts,y,100,undefined,floorSurface(r,openings)));
  for (const y of [0,-15]) {
    const parts = rooms.map(r=>area(r,[cut],y));
    assert.deepEqual(parts,[362500,121600]);
    near(parts[0]+parts[1],484100);
    for (const openings of [[{...cut,x:160,rot:27}], [cut,{...cut,x:240}], [{...cut,w:1000}], [{...cut,w:2000,d:2000}]]) {
      near(rooms.reduce((s,r)=>s+area(r,openings,y),0),polygonDifferenceArea([rooms[0].pts],openings.map(openingCorners)),0.02);
    }
  }
});

test("M73 structural, designed and reflected ceilings leave Studio open at Hall height", () => {
  plan();
  S.slabOpenings = [{x:100,z:100,w:80,d:80}];
  const [outer,inner] = detectRooms();
  assert.deepEqual([outer.ceilH,inner.ceilH],[250,320]);
  near(meshArea(polyMesh(outer.pts,250,160,undefined,outer.holes)),367000);
  near(roomSurface(outer),2*367000+(2840+1440)*250);
  assert.equal(roomAt(rasterRooms([inner,outer]),400,300),0);
  const triangulate = pts => ShapeUtils.triangulateShape(pts.map(p=>new Vector2(p.x,p.z)),[]);
  for (const type of ["flat","tray","cove","slats","beams"]) {
    const spec = ceilingOf({ceiling:{type,place:"centre",color:0xffffff}});
    const {parts,cove} = ceilingGeometry(outer,spec,triangulate);
    assert.ok(parts.length);
    if (type==="flat") near(bufferArea(parts[0].buf),345600);
    for (const buf of [...parts.map(p=>p.buf), ...(cove?[cove.strip]:[])]) {
      for (let i=0; i<buf.pos.length; i+=9) {
        const x = (buf.pos[i]+buf.pos[i+3]+buf.pos[i+6])/3, z = (buf.pos[i+2]+buf.pos[i+5]+buf.pos[i+8])/3;
        assert.ok(Math.abs(x-400)>=205 || Math.abs(z-300)>=155,type);
      }
    }
  }
});

test("M74 saved straight boundary wins before hole assignment in both live and detached scenes", async () => {
  plan(true);
  assert.ok(geometry.roomCyclesOf(S.walls).some(r=>r.key==="2,3,4,9"));
  const authored = () => S.nodes.map(({x,z})=>[x,z]);
  const before = authored();
  await ui.applyData(ui.serialize());
  assert.deepEqual(authored(),before);
  assert.equal(S.walls[8].geometry.bulge,-0.15);
  const outer = detectRooms().find(r=>r.key===hall);
  assert.equal(outer.holes.length,1);
  near(meshArea(polyMesh(outer.pts,0,100,undefined,floorSurface(outer))),440000);
  const copy = structuredClone({walls:S.walls,nodes:S.nodes,roomMeta:S.roomMeta});
  plan();
  const facts = roomFacts(copy).find(r=>r.key===hall);
  assert.equal(facts.name,"Hall");
  assert.equal(facts.axisHoles.length,1);
});

test("M75 the inner floor is never ordered twice: the outer room is unresolved, the inner one keeps its marked estimate", async () => {
  plan();
  Object.assign(S.walls[5],{kind:"half",height:110});
  S.roomMeta[studio].roomType = "safeRoom";
  const rooms = roomFacts(S), storeys = [{rooms,scene:S}];
  assert.deepEqual(rooms.map(r=>roomQuantities(r,settings).floorNet),[null,rooms[1].grossAreaM2]);
  assert.ok(rooms.every(r=>r.reference));
  assert.equal(estimateProject({storeys,settings}).unresolved,1);
  for (const [lang,label] of [["en","Unresolved"],["he","לא ניתן לחשב"]]) {
    await setLang(lang);
    const csv = quantitiesCSV(storeys,settings);
    assert.ok(csv.split("\r\n")[1].includes(label),csv);
    assert.doesNotMatch(csv,/49\.41/);
  }
  await setLang("en");
  const data = planForCodeCheck();
  assert.equal(data.rooms[0].area,null);
  assert.equal(data.rooms[1].area,12); // dedicated safe-room footprint, with the partial wall as a solid
  assert.ok(checkCode(data,"il").findings.some(f=>f.rule==="areaUnresolved" && f.roomKey===hall));
});

test("M76 outward mitres, trim and opening deductions on both exposed faces", () => {
  plan();
  const [outer] = roomFacts(S);
  const n = roomQuantities(outer,settings);
  assert.deepEqual([outer.perimeterCm,n.skirtingM,n.wallNet],[4280,42.8,107]);
  S.roomMeta[hall].skirting = {on:true};
  S.openings.push({id:40,wall:5,s:150,type:"door",width:100,height:210,sill:0});
  near(trimQuantities().find(r=>r.roomKey===hall).length,4174); // designed trim also clears both 3 cm jambs
  const [a,b] = roomFacts(S).map(r=>roomQuantities(r,settings));
  near(a.skirtingM,41.8);
  near(a.wallNet,104.9);
  near(b.wallNet,42.7);
  near(b.skirtingM,13);
});

test("M77 one window per side, inner wall classification, independent of traversal order", async () => {
  plan();
  const {groupWalls} = await load("wall_batch");
  assert.deepEqual(groupWalls(S).groups.interior.flatMap(g=>g.ids),[5,6,7,8]);
  S.roomMeta[studio].roomType = "safeRoom";
  S.openings.push({id:40,wall:5,s:150,type:"window",width:100,height:100,sill:90});
  for (let pass=0; pass<2; pass++) {
    const data = planForCodeCheck();
    assert.deepEqual(data.rooms.map(r=>[r.windows.length,r.glazing]),[[1,1],[1,1]]);
    assert.deepEqual(data.rooms.find(r=>r.key===studio).walls.map(w=>w.side),Array(4).fill("inner"));
    assert.deepEqual(wallRoomFaces(S.walls.find(w=>w.id===5)).map(f=>f.side).sort(),[-1,1]);
    assert.ok(roomFacts(S).every(r=>r.openings.length===1 && !r.openings[0].exterior));
    S.walls.reverse();
  }
});

test("M79 entrance and inner door connect exactly the same rooms as the walkable grid", async () => {
  plan();
  const {planningPlacementScene} = await load("planning_scene");
  const {reviewAccess} = await load("access_review");
  S.openings = [1,5].map(wall=>({id:wall+20,wall,type:"door",s:200,width:100,height:210,sill:0}));
  const doors = S.openings.map(o=>({...o,center:wallPointAt(S.walls[o.wall-1],o.s)}));
  const review = reviewAccess({scene:planningPlacementScene(),doors,entranceId:21});
  assert.deepEqual(review.links.map(d=>d.rooms),[[hall],[hall,studio]]);
  assert.deepEqual(review.disconnected,[]);
  assert.deepEqual(review.walkable,[hall,studio]);
  assert.deepEqual(planForCodeCheck().rooms.map(r=>r.exteriorDoor),[true,false]);
  assert.deepEqual(activeFloorArea().components,[[hall,studio]]);
});

test("M84 retain the complete wall solid around a balcony, restore indoor islands only", () => {
  plan();
  S.roomMeta[studio].roomType = "balcony";
  const report = activeFloorArea();
  assert.deepEqual([report.indoor,report.outdoor,report.footprint],[34.56,12,38.84]);
  rectangle(300,200,200,200,250);
  S.roomMeta[closet] = {roomType:"bedroom"};
  near(activeFloorArea().footprint,38.84+4.41);
});

test("a balcony railing keeps its estimated area; only a room around another one is unresolved",()=>{
  const plan = {nodes:[{x:0,z:0},{x:400,z:0},{x:400,z:300},{x:0,z:300}],
    walls:[1,2,3,4].map((id,i)=>({id,a:i,b:(i+1)%4,thickness:10,height:270,...(i===1 ? {kind:"railing"} : {})})),
    openings:[],items:[],roomMeta:{},roomCons:[],wallCons:[]};
  const [room] = roomFacts(plan);
  assert.equal(room.reference,true);
  assert.equal(room.areaM2,12);
  assert.ok(roomQuantities(room,settings).floorWithWaste>=12);
});

test("a floor opening leaves an exact area in a room drawn by its inner faces",async()=>{
  const { roomClearArea } = await load("room_area");
  for (const [x,expected] of [[150,12],[200,11.5],[300,11]]) {
    Object.assign(S,{nodes:[[200,150],[600,150],[600,450],[200,450]].map(([x,z])=>({x,z})),openings:[],items:[],
      walls:[5,6,7,8].map((id,i)=>({id,a:i,b:(i+1)%4,thickness:10,height:270,loc:"face",dimSide:1,datum:"interior"})),
      roomMeta:{},roomCons:[],wallCons:[]});
    S.slabOpenings = [{id:7001,x,z:300,w:100,d:100,rot:0}];
    const room = detectRooms().find(r=>r.key===studio);
    assert.ok(Math.abs(roomClearArea(S,room).area-expected)<1e-6,x+": "+roomClearArea(S,room).area);
  }
});

test("a length in a Hebrew sentence carries the Hebrew unit",async()=>{
  const { t } = await load("i18n");
  setLang("he");
  const text = t("rc_measure_usable",{a:"27",d:"450 cm"});
  setLang("en");
  assert.match(text,/450 ס״מ/); assert.doesNotMatch(text,/cm/);
  assert.match(t("rc_measure_usable",{a:"27",d:"450 cm"}),/450 cm/);
});
