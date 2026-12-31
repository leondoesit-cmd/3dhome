import test, { after } from "node:test";
import assert from "node:assert/strict";
import { editApp, seed, sharePlan } from "./helpers/edit_app.mjs";

const app = await editApp();
after(app.close);
const { S, ui, load, history, geometry, wall } = app;
const { wallRoomFaces, paintCoats } = await load("room_finishes");
const { zoneBuffer, resolvedZones } = await load("wall_finish_zones");
const { putPaint } = await load("finish_actions");
const { faceSheen, wallPaperCoat } = await load("wall_face_finish");
const { paintRoughness } = await load("material_finishes");
const { t } = await load("i18n");
const oak = { tex:"mat:oak_natural", texScale:83, texBump:0.3, sheen:"satin" };
const coats = w => paintCoats(w, S.wallColor, () => S.wallColor);
const point = (x,z) => ({x,z});

function pair(base={}, moving={}, {reverse=false, width=400}={}) {
  seed(S,400);
  S.nodes.push(point(400,300),point(0,300),point(0,-400),point(width,-400),point(width,-100),point(0,-100));
  for (const [a,b] of [[1,2],[2,3],[3,0],[4,5],[5,6],reverse ? [7,6] : [6,7],[7,4]])
    S.walls.push({...S.walls[0],id:S.walls.length+1,a,b});
  Object.assign(S.walls[0],base);
  Object.assign(S.walls[6],moving);
  S.roomMeta = {"1,2,3,4":{name:"Base",cx:200,cz:150},"5,6,7,8":{name:"Above",cx:width/2,cz:-250}};
  Object.assign(S,{tool:"select",SC:1,OX:0,OY:0,workSet:"all",sel:{kind:"room",ref:"5,6,7,8"}});
  history.resetSharedDocumentHistory();
}

function dock() {
  app.drag(150,-250,150,-165);
  const shared = S.walls.filter(w => wallRoomFaces(w).length === 2);
  assert.equal(shared.length,1,S.notices.join(" "));
  assert.equal(geometry.detectRooms().length,2);
  return shared[0];
}

test("a real drop keeps paper and relief facing their room, with one undo", () => {
  for (const reverse of [false,true]) {
    pair({},oak,{reverse});
    const w = dock();
    assert.deepEqual([w.id,w.tex,w.texScale,w.texBump,w.texSide],[1,oak.tex,83,0.3,-1]);
    assert.deepEqual([faceSheen(w,1),faceSheen(w,-1)],["matt","satin"]);
    assert.ok(history.undo());
    assert.equal(history.canUndo(),false);
    assert.equal(S.walls.length,8);
    assert.equal(S.walls[6].tex,oak.tex);
    assert.equal(S.nodes[6].z,-100);
  }
});

test("healing a bare drawn duplicate keeps the entire existing finish", () => {
  seed(S);
  Object.assign(S.walls[0],oak,{texSide:1,faceSheen:"gloss",faceSheenSide:-1});
  S.walls.push({id:2,a:1,b:0,thickness:10,height:270});
  S.drawWalls = [2];
  wall.healDrawnWallEnds();
  assert.deepEqual(S.walls.map(w=>[w.id,w.tex,w.texSide,w.faceSheen]),[[1,oak.tex,1,"gloss"]]);
  S.walls.push({id:3,a:0,b:1,thickness:10,height:270,tex:"mat:white_ash"});
  S.drawWalls = [3];
  wall.healDrawnWallEnds();
  assert.equal(S.notices.at(-1),t("wall_join_finishes"));
  assert.equal(S.walls[1].tex,"mat:white_ash");
});

test("a third wall cannot displace either room's existing finish", () => {
  pair();
  const w = dock();
  Object.assign(w,oak,{texSide:1,faceSheenSide:-1,faceSheen:"gloss"});
  const i = S.nodes.push({...S.nodes[w.a]},{...S.nodes[w.b]})-2;
  S.walls.push({id:100,a:i,b:i+1,thickness:10,height:270,tex:"mat:white_ash"});
  const before = structuredClone(S.walls);
  const result = app.rooms.fuseDroppedRoom({orig:[i,i+1].map(i=>({i,...S.nodes[i]}))});
  assert.equal(result.reason,"wall_join_finishes");
  assert.deepEqual(S.walls,before);
});

const green = {id:12,kind:"rect",side:-1,s0:20,s1:90,y0:40,y1:110,color:0x00ff00};

test("M104 a plain neighbour keeps the outside rectangle, including on a locked survivor", () => {
  for (const locked of [false,true]) {
    pair({locked,finishZones:[{...green}]});
    const w = dock();
    assert.deepEqual([w.id,!!w.locked,w.finishZones],[1,locked,[green]]);
    assert.ok(history.undo());
    assert.deepEqual(S.walls[0].finishZones,[green]);
  }
});

test("M104 incoming outside zones turn with their wall, above the generated paper", () => {
  for (const reverse of [false,true]) {
    const band = {id:12,kind:"band",side:reverse ? 1 : -1,y0:130,y1:160,color:1};
    pair({...oak,finishZones:[{...green}]},{tex:"mat:white_ash",finishZones:[band]},{reverse});
    const w = dock();
    assert.deepEqual(w.finishZones.map(z=>[z.kind,z.side,z.color]),[
      ["full",-1,undefined],["rect",-1,green.color],["band",1,1]]);
    assert.equal(new Set(w.finishZones.map(z=>z.id)).size,3);
    assert.ok(resolvedZones(w).find(r=>r.zone.id===green.id).pieces.length);
  }
});

test("M104 the lock cannot authorize deletion or rewriting of a drawn zone", async () => {
  const {guardWallEdit,transferDockFinish} = await load("wall_protection");
  for (const look of [{},{finishZones:[{...green,color:1}]}]) {
    pair({locked:true,finishZones:[{...green}]});
    const result = guardWallEdit(S,()=>transferDockFinish(S,S.walls[0],look));
    assert.equal(result?.ok,false);
    assert.deepEqual(S.walls[0].finishZones,[green]);
  }
});

test("M104 overlapping rectangles of the same finish remain separately editable after reversal", () => {
  pair({finishZones:[{...green}]},{finishZones:[{...green,id:13,side:1,s0:320,s1:360}]});
  assert.deepEqual(dock().finishZones,[green,{...green,id:13,s0:40,s1:80}]);
});

test("M104 outside full zones conflicting with either room's rectangles refuse the entire dock", async () => {
  const zone = {id:11,kind:"rect",side:1,s0:30,s1:90,y0:0,y1:60,color:0xff0000};
  const outside = {id:12,kind:"full",side:-1,color:0x00ff00};
  pair({...oak,faceSheenSide:-1,faceSheen:"gloss",finishZones:[zone,outside]},
    {tex:"mat:white_ash",texScale:48,texSide:1,faceSheen:"eggshell",faceSheenSide:1,
      finishZones:[{...zone,color:0x0000ff},outside]});
  await ui.applyData(JSON.parse(JSON.stringify(ui.serialize())));
  Object.assign(S,{SC:1,OX:0,OY:0,sel:{kind:"room",ref:"5,6,7,8"}});
  const before = structuredClone([S.nodes,S.walls,S.openings,S.roomMeta]);
  app.drag(150,-250,150,-165);
  assert.equal(S.notices.at(-1),t("wall_join_finishes"));
  assert.deepEqual([S.nodes,S.walls,S.openings,S.roomMeta],before);
  assert.equal(history.canUndo(),false);
});

test("two papers keep their scales, face sheen and overlying zones through save and reopen", async () => {
  const zone = {id:11,kind:"rect",side:1,s0:30,s1:90,y0:0,y1:60,color:0xff0000};
  pair({...oak,faceSheenSide:-1,faceSheen:"gloss",finishZones:[zone]},
    {tex:"mat:white_ash",texScale:48,texSide:1,faceSheen:"eggshell",faceSheenSide:1,
      finishZones:[{...zone,color:0x0000ff}]});
  await ui.applyData(JSON.parse(JSON.stringify(ui.serialize())));
  Object.assign(S,{SC:1,OX:0,OY:0,sel:{kind:"room",ref:"5,6,7,8"}});
  const w = dock();
  const before = S.nodes.map(n=>[n.x,n.z]);
  await ui.applyData(JSON.parse(JSON.stringify(ui.serialize())));
  assert.deepEqual(S.nodes.map(n=>[n.x,n.z]),before);
  const shared = S.walls.find(o=>o.id===w.id);
  assert.deepEqual([shared.tex,shared.texScale,shared.texBump,shared.texSide],[oak.tex,83,0.3,1]);
  assert.deepEqual([faceSheen(shared,1),faceSheen(shared,-1)],["satin","eggshell"]);
  const zones = shared.finishZones;
  assert.equal(new Set(zones.map(z=>z.id)).size,3);
  assert.deepEqual(zones.filter(z=>z.side===-1).map(z=>[z.kind,z.tex,z.scale,z.s0,z.s1,z.color]),[
    ["full","mat:white_ash",48,undefined,undefined,null],["rect",null,null,310,370,0x0000ff]]);
  assert.deepEqual(zones.filter(z=>z.side===1).map(z=>[z.s0,z.s1,z.color]),[[30,90,0xff0000]]);
  assert.equal(coats(shared).find(z=>z.tex===oak.tex).sheen,"satin");
  const above = wallRoomFaces(shared).find(f=>f.side===-1).room;
  assert.ok(putPaint(0xffffff,"matt",above.key));
  assert.equal(shared.finishZones.length,2);
  assert.ok(shared.finishZones.every(z=>z.kind==="rect"));
  assert.equal(shared.tex,oak.tex);
});

test("the locked survivor keeps its occupied face, identity, endpoints and lock", () => {
  pair({...oak,locked:true},{sheen:"gloss"});
  S.walls.push(S.walls.shift());
  const w = dock();
  assert.deepEqual([w.id,w.locked,w.a,w.b,w.tex,w.texSide],[1,true,0,1,oak.tex,1]);
  assert.deepEqual([faceSheen(w,1),faceSheen(w,-1)],["satin","gloss"]);
  assert.equal(S.openings.length,0);
});

test("a shared relief can serve different pattern sizes and sheens on a reversed survivor", () => {
  pair({...oak,texSide:-1},{...oak,texScale:140,sheen:"gloss"});
  Object.assign(S.walls[0],{a:1,b:0});
  const w = dock();
  const sides = resolvedZones(w,S.openings,coats(w)).map(({zone})=>wallPaperCoat(w,zone));
  assert.deepEqual(sides.map(z=>[z.side,z.scale,z.bump,z.sheen]),
    [[-1,83,0.3,"satin"],[1,140,0.3,"gloss"]]);
});

test("a shorter room takes only its part of a half wall", () => {
  const half = {kind:"half",height:110,halfHeight:110};
  pair({...half,...oak},half,{width:300});
  const w = dock();
  assert.deepEqual([w.kind,w.height,w.tex,w.texSide,geometry.wallGeom(w).L],["half",110,oak.tex,1,300]);
  const tail = S.walls.find(o=>o.tex===oak.tex && o!==w);
  assert.deepEqual([geometry.wallGeom(tail).L,tail.texSide],[100,undefined]);
});

test("the paper stops at a half wall's actual top even when the saved storey is taller", () => {
  const half = {kind:"half",height:270,halfHeight:105};
  pair({...half,...oak},half);
  const w = dock();
  const [r] = resolvedZones(w,S.openings,coats(w));
  const heights = zoneBuffer(w,r).pos.filter((_,i)=>i%3===1);
  assert.equal(Math.max(...heights),105);
  assert.equal(w.height,270);
});

test("two incompatible reliefs refuse a real drop without changing the drawing or history", () => {
  pair(oak,{...oak,texBump:0.7},{width:300});
  const before = structuredClone([S.nodes,S.walls,S.openings,S.roomMeta]);
  app.drag(150,-250,150,-165);
  assert.equal(S.notices.at(-1),t("wall_join_finishes"));
  assert.deepEqual([S.nodes,S.walls,S.openings,S.roomMeta],before);
  assert.equal(history.canUndo(),false);
});

test("C62 a surviving relief paper keeps its relief when docking a plain replacement", () => {
  pair(oak,{...oak,tex:"mat:white_ash"});
  const {finishZones} = dock();
  pair({...oak,texSide:-1,locked:true,finishZones:finishZones.map(z=>({...z,side:1}))});
  const w = dock();
  const paper = wallPaperCoat(w,w.finishZones[0]);
  assert.deepEqual([paper.tex,paper.scale,paper.bump],["mat:white_ash",83,0.3]);
});

test("C62 surviving relief paper participates in the relief compatibility check", () => {
  for (const locked of [true,false]) {
    pair({...oak,texSide:-1,locked,finishZones:[
      {id:"paint:paper:relief'",kind:"full",side:1,tex:"mat:white_ash",scale:70}
    ]},{...oak,texBump:0.55});
    const before = structuredClone(S.walls);
    app.drag(150,-250,150,-165);
    assert.equal(S.notices.at(-1),t("wall_join_finishes"));
    assert.deepEqual(S.walls,before);
    assert.equal(history.canUndo(),false);
  }
});

test("C57 changing sheen alone coats the textured face exactly once", () => {
  for (const texSide of [undefined,1,-1]) {
    pair();
    const w = dock();
    Object.assign(w,oak,{texSide});
    assert.equal(coats(w).length,texSide ? 1 : 0);
    const side = texSide || 1, room = wallRoomFaces(w).find(f => f.side === side).room;
    assert.equal(putPaint(null,"gloss",room.key),true);
    assert.deepEqual(coats(w).map(z=>[z.side,z.tex,z.scale,z.bump,z.sheen]),[[side,oak.tex,83,0.3,"gloss"]]);
    assert.equal(faceSheen(w,-side),"satin");
  }
});

test("C57 a loaded library coat uses the chosen roughness without changing the shared surface", async ctx => {
  const { THREE, loadThree } = await load("three_lazy");
  await loadThree();
  ctx.mock.method(THREE.TextureLoader.prototype,"load",(_url,done)=>{
    const texture = new THREE.Texture({width:1,height:1});
    done(texture);
    return texture;
  });
  const { dressWall } = await load("view3d/room_finishes3d");
  const { wallBandFinish } = await load("view3d/site_cutaway");
  pair();
  const w = dock();
  Object.assign(w,oak);
  const group = new THREE.Group();
  group.userData.wall = w;
  dressWall(w,group,S.wallColor);
  assert.equal(group.children.length,0);
  Object.assign(w,{texSide:1,faceSheenSide:1,faceSheen:"gloss"});
  const base = wallBandFinish(w,w.tex,0xffffff,{},false,false);
  assert.ok(base.roughnessNode);
  dressWall(w,group,S.wallColor);
  assert.equal(group.children.length,1);
  const mat = group.children[0].material;
  assert.equal(mat.roughness,paintRoughness("gloss"));
  assert.ok(!mat.roughnessNode && mat.colorNode);
  assert.ok(base.roughnessNode);
});

test("a new texture brings its own surface, and taking it off leaves the paint's sheen", async () => {
  const { coverWall } = await import("../js/wall_face_finish.js");
  const wall = { sheen: "gloss", faceSheen: "satin", faceSheenSide: 1 };
  coverWall(wall, null, 200, null);
  assert.equal(wall.sheen, "gloss");
  coverWall(wall, "mat:oak_natural", 200, null);
  assert.deepEqual(wall, { tex: "mat:oak_natural", texScale: 200, texBump: null });
});

test("a texture put on the whole wall replaces the paper a docked room brought", async () => {
  const { coverWall } = await import("../js/wall_face_finish.js");
  const own = { id: "z1", kind: "rect", side: 1, color: 1 };
  const wall = { tex: "a", texSide: 1, finishZones: [{ id: "paint:paper", kind: "full", side: -1, tex: "b" }, own] };
  coverWall(wall, "c", 120, null);
  assert.deepEqual(wall, { tex: "c", texScale: 120, texBump: null, finishZones: [own] });
});

test("C61/C68 matching sheen on loaded library faces overrides roughness until a new texture", async ctx => {
  const { THREE, loadThree } = await load("three_lazy");
  await loadThree();
  ctx.mock.method(THREE.TextureLoader.prototype,"load",(_url,done)=>{
    const texture = new THREE.Texture({width:1,height:1});
    done(texture);
    return texture;
  });
  const { wallBandFinish } = await load("view3d/site_cutaway");
  pair();
  let w = dock();
  Object.assign(w,{tex:oak.tex,texScale:83});
  const material = () => wallBandFinish(w,w.tex,0xffffff,{roughness:paintRoughness(w.sheen)},false,false);
  const base = material();
  assert.ok(base.roughnessNode);
  assert.equal(coats(w).length,0);
  w.sheen = "satin";
  for (const {room} of wallRoomFaces(w)) assert.ok(putPaint(null,"gloss",room.key));
  assert.equal(w.sheen,"gloss");
  assert.equal(coats(w).length,0);
  const gloss = material();
  assert.equal(gloss.roughness,paintRoughness("gloss"));
  assert.ok(!gloss.roughnessNode && gloss.colorNode && base.roughnessNode);
  const { photoSurface } = await load("pbr_material");
  assert.equal(photoSurface(gloss).rough,gloss.roughness);
  assert.equal(material(),gloss);
  delete w.sheen;
  assert.equal(material(),base);
  // C68 An explicit matt finish overrides the library on both faces.
  for (const {room} of wallRoomFaces(w)) assert.ok(putPaint(null,"matt",room.key));
  assert.equal(coats(w).length,0);
  assert.equal(material().roughness,0.92);
  assert.ok(!material().roughnessNode);
  const nodes = S.nodes.map(n=>[n.x,n.z]);
  await ui.applyData(JSON.parse(JSON.stringify(ui.serialize())));
  assert.deepEqual(S.nodes.map(n=>[n.x,n.z]),nodes);
  w = S.walls.find(o=>o.id===w.id);
  assert.equal(w.sheen,"matt");
  assert.equal(material().roughness,0.92);
  const { coverWall } = await load("wall_face_finish");
  coverWall(w,oak.tex,83,null);
  assert.equal(material(),base);
});

test("C61 one-sided texture and dock paper use the common saved sheen", () => {
  pair(oak,{...oak,tex:"mat:white_ash"});
  const w = dock();
  const sides = resolvedZones(w,S.openings,coats(w)).map(({zone})=>wallPaperCoat(w,zone));
  assert.deepEqual(sides.map(z=>[z.side,z.sheen]),[[1,"satin"],[-1,"satin"]]);
});

test("C63 shared batches protect the locked survivor during a real dock", async ctx => {
  const { readPlan, diffPlans } = await load("plan_sync/changes");
  const { applyBatch } = await load("plan_sync/batches");
  // Both faces have the same finish, stored as a base texture and a paper.
  pair({...oak,locked:true,texSide:1,finishZones:[
    {id:"paint:paper:relief",kind:"full",side:-1,tex:oak.tex,scale:oak.texScale}
  ]},oak);
  const {sync,turn} = await sharePlan(ctx,app);
  const before = readPlan(S);
  const rev = sync.currentPlanRev();
  S.sel = {kind:"room",ref:"5,6,7,8"};
  const w = dock();
  await turn();
  assert.equal(sync.currentPlanRev(),rev+1);
  assert.ok(S.notices.includes(t("rp_placed")));
  assert.ok(!S.notices.includes(t("fl_plan_locked")));
  assert.equal(w.texSide,undefined);
  assert.equal(w.finishZones,undefined);
  const changes = () => diffPlans(before,readPlan(S,before));
  const submit = () => applyBatch(before,changes());
  const onlyFinish = changes().filter(c=>c.kind==="wall" && c.id===w.id);
  assert.equal(applyBatch(before,onlyFinish).reason,"locked");
  const deletion = changes().find(c=>c.kind==="wall" && c.id===7);
  assert.equal(applyBatch(before,[...onlyFinish,deletion]).reason,"locked");
  assert.equal(applyBatch(before,changes().filter(c=>c.kind!=="wall" || c.id!==7)).reason,"locked");
  assert.equal(submit().reason,undefined);
  for (const patch of [{thickness:20},{locked:false},{tex:"other"},{texScale:100},{texBump:0.9},
    {sheen:"gloss"},{texSide:-1},{faceSheen:"gloss",faceSheenSide:-1},{color:0x000000}]) {
    const valid = {...w};
    Object.assign(w,patch);
    assert.equal(submit().reason,"locked");
    for (const key of Object.keys(patch)) delete w[key];
    Object.assign(w,valid);
  }
  S.nodes[w.a].x += 1;
  assert.equal(submit().reason,"locked");
});

test("The second user can undo and redo their locked dock through both replicas", async () => {
  const { readPlan, diffPlans, rows } = await load("plan_sync/changes");
  const { createHost, createGuest } = await load("plan_sync/replica");
  pair({...oak,locked:true,texSide:1,finishZones:[
    {id:"paint:paper:relief",kind:"full",side:-1,tex:oak.tex,scale:oak.texScale}
  ]},oak);
  (await load("floors")).ensureFloors();
  await ui.applyData(ui.serialize());
  S.nodes.forEach((n,i)=>n.vid="v"+i);
  const before = readPlan(S);
  dock();
  const changes = diffPlans(before,readPlan(S,before));
  const {floor} = changes.find(c=>c.kind==="wall" && c.id===1);
  const wall = plan => rows(plan,floor,"wall").get(1);
  const host = createHost(before);
  const guest = createGuest(before,0,"second");
  function send(sequence, changes) {
    const request = {sequence,changes};
    assert.equal(guest.submit(request).reason,undefined);
    const packet = host.accept(request,"second");
    assert.equal(packet.reason,undefined);
    assert.ok(guest.receive(packet));
    assert.deepEqual(wall(guest.confirmed),wall(host.plan));
    return packet.token;
  }
  const token = send(1,changes);
  const docked = host.plan;
  const reverse = diffPlans(docked,before);
  for (const author of ["first","second"]) {
    assert.equal(host.accept({sequence:10,changes:reverse,undo:true},author).reason,"locked");
  }
  assert.equal(host.accept({sequence:11,changes:[{undo:token}]},"first").reason,"history");
  assert.equal(host.accept({sequence:11,changes:[{undo:token,tex:"other"}]},"second").reason,"history");
  assert.ok(host.accept({sequence:12,changes:[{undo:token},...reverse]},"second").reason);
  const other = createHost(before);
  const original = other.accept({sequence:1,changes},"second");
  assert.equal(original.reason,undefined);
  for (const [index,patch] of [{locked:false},{color:0x123456},{locked:true}].entries()) {
    const edits = Object.entries(patch).map(([field,now])=>({
      floor,kind:"wall",id:1,field,was:wall(other.plan)[field],now
    }));
    assert.equal(other.accept({sequence:index+1,changes:edits},"first").reason,undefined);
  }
  const changed = wall(other.plan);
  assert.ok(other.accept({sequence:2,changes:[{undo:original.token}]},"second").reason);
  assert.deepEqual(wall(other.plan),changed);
  send(2,[{undo:token}]);
  assert.deepEqual(wall(host.plan),wall(before));
  send(3,[{undo:token,redo:true}]);
  assert.deepEqual(wall(host.plan),wall(docked));
});

test("C63 a shared dock that would erase one locked face is refused before publication", async ctx => {
  pair({...oak,locked:true},{});
  const {sync,turn} = await sharePlan(ctx,app);
  const original = structuredClone(S.walls);
  const nodes = structuredClone(S.nodes);
  const rev = sync.currentPlanRev();
  S.sel = {kind:"room",ref:"5,6,7,8"};
  app.drag(150,-250,150,-165);
  await turn();
  assert.deepEqual(S.walls,original);
  assert.deepEqual(S.nodes,nodes);
  assert.equal(sync.currentPlanRev(),rev);
  assert.ok(!S.notices.includes(t("rp_placed")),S.notices.join(" "));
  assert.ok(S.notices.includes(t("fl_plan_locked")),S.notices.join(" "));
});
