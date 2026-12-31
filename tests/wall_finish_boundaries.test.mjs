import test, { after } from "node:test";
import assert from "node:assert/strict";
import { editApp, seed } from "./helpers/edit_app.mjs";

const app = await editApp();
after(app.close);
const { S, ui, tools, rooms, history, load, geometry: { detectRooms } } = app;
const { wallRoomFaces, roomEdge } = await load("room_finishes");
const { putPaint } = await load("finish_actions");
const { checkCode } = await load("code_check");
const { planForCodeCheck } = await load("code_check_plan");
const { setLang, t } = await load("i18n");
const { fmtLen } = await load("display_units");
const left = "1,5,6,7", right = "2,3,4,7";
const oak = { tex: "mat:oak", sheen: "satin" };
const point = (x,z=0) => ({x,z});

function adjacent() {
  seed(S);
  S.nodes = [point(0),point(400),point(800),point(800,300),point(400,300),point(0,300)];
  S.walls = [[0,1],[1,2],[2,3],[3,4],[4,5],[5,0],[1,4]].map(([a,b],i) =>
    ({a,b,id:i+1,thickness:10,height:250}));
  S.roomMeta = {[left]:{name:"Hall",roomType:"living"},[right]:{name:"Studio",roomType:"kitchen"}};
}

test("M97 reopened parallel boundaries keep the finish on the other side in either wall order", async () => {
  for (const arcFirst of [false,true]) {
    adjacent();
    const wall = S.walls[6];
    Object.assign(wall,oak);
    const arc = {...wall,id:9,geometry:{kind:"arc",bulge:-0.15}};
    S.walls.splice(6,1,...(arcFirst ? [arc,wall] : [wall,arc]));
    await ui.applyData(JSON.parse(JSON.stringify(ui.serialize())));
    const shared = S.walls.find(w => w.id === 7);
    const faces = wallRoomFaces(shared);
    assert.deepEqual(faces.map(f => [f.room.key,f.side]).sort(),[[left,1],[right,-1]]);
    for (const f of faces) assert.equal(roomEdge(f.room,f.index,f.loop).wall,shared);
    assert.equal(putPaint(0xffffff,"matt",left),true);
    assert.deepEqual([shared.tex,shared.texSide,shared.sheen,shared.faceSheenSide],["mat:oak",-1,"satin",1]);
  }
});

test("M97 an incomplete face trace refuses the whole paint before changing either wall", () => {
  adjacent();
  S.nodes.push(point(400,150));
  S.walls.push({...S.walls[6],id:9,b:6,phase:"demolish"});
  Object.assign(S.walls[0],oak);
  Object.assign(S.walls[6],oak);
  const before = structuredClone(S.walls);
  assert.equal(putPaint(0xffffff,"matt",left),false);
  assert.equal(S.notices.at(-1),t("paint_face_unknown"));
  assert.deepEqual(S.walls,before);
  assert.equal(S.roomMeta[left].wall,undefined);
});

function joinPair(extra, reverse=false) {
  seed(S,150);
  S.nodes.push(point(300));
  S.walls.push({...S.walls[0],id:2,a:reverse ? 2 : 1,b:reverse ? 1 : 2,...extra});
  S.joinPick = null;
  history.resetSharedDocumentHistory();
}

function join() {
  tools.handleJoinClick(40,0);
  tools.handleJoinClick(220,0);
}

test("M98 incompatible wall finishes refuse before history or geometry changes", () => {
  for (const extra of [oak,{sheen:"gloss"},{tex:"mat:oak",texBump:0.3},
    {layers:[{color:"#ff0000",thickness:10}]},{...oak,texSide:-1,faceSheen:"matt",faceSheenSide:1}]) {
    joinPair(extra);
    const before = structuredClone(S.walls);
    join();
    assert.deepEqual(S.walls,before);
    assert.equal(history.canUndo(),false);
    assert.equal(S.notices.at(-1),t("wall_join_finishes"));
  }
});

test("Join refuses to replace a texture's own sheen with explicit matt", () => {
  const texture = {tex:"mat:oak_natural",texScale:83};
  for (const reverse of [false,true]) {
    joinPair({...texture,sheen:"matt"},reverse);
    Object.assign(S.walls[0],texture);
    const before = structuredClone(S.walls);
    join();
    assert.deepEqual(S.walls,before);
    assert.equal(history.canUndo(),false);
    assert.equal(S.notices.at(-1),t("wall_join_finishes"));
  }
});

test("Join sees that matt on the bare face dulls the texture on the other one", () => {
  const texture = {tex:"mat:oak_natural",texScale:83,texSide:1};
  for (const reverse of [false,true]) {
    joinPair({...texture,faceSheen:"matt",faceSheenSide:-1},reverse);
    Object.assign(S.walls[0],texture,reverse ? {texSide:-1} : {});
    const before = structuredClone(S.walls);
    join();
    assert.deepEqual(S.walls,before);
  }
});

test("walls in different textures join only while neither has a finish chosen", () => {
  for (const reverse of [false,true]) {
    joinPair({tex:"mat:oak_natural",texScale:83,sheen:"matt"},reverse);
    Object.assign(S.walls[0],{tex:"mat:oak",texScale:80,sheen:"matt"});
    const before = structuredClone(S.walls);
    join();
    assert.deepEqual(S.walls,before);
  }
});

test("painting one face plain matt leaves the texture on the other as it was", async () => {
  const {paintFace} = await load("wall_face_finish");
  const wall = {tex:"mat:oak_natural",texSide:1};
  paintFace(wall,-1,{covers:true,sheen:"matt"});
  assert.deepEqual(wall,{tex:"mat:oak_natural",texSide:1});
  // the textured face itself can still be made matt
  paintFace(wall,1,{covers:false,sheen:"matt"});
  assert.deepEqual([wall.faceSheen,wall.faceSheenSide],["matt",1]);
});

test("M98 a texture that fits a zone keeps its station, scale and face", () => {
  joinPair({tex:"mat:oak",texScale:80,texSide:1},true);
  join();
  assert.equal(S.walls.length,1);
  const [zone] = S.walls[0].finishZones;
  assert.deepEqual([zone.s0,zone.s1,zone.side,zone.tex,zone.scale],[150,300,-1,"mat:oak",80]);
  assert.ok(history.undo());
  assert.equal(S.walls[1].tex,"mat:oak");
  assert.equal(S.walls[1].texSide,1);
  assert.equal(S.walls[1].texScale,80);
});

test("C64 whole-wall paint and texture replace joined spans and preserve drawn texture zones", async () => {
  const {coverWall,paintFace} = await load("wall_face_finish");
  for (const paint of [false,true]) {
    const own = {id:21,kind:"rect",side:1,s0:10,s1:90,y0:10,y1:50,tex:"mat:oak_natural",scale:70};
    joinPair({tex:own.tex,texScale:70},true);
    S.walls[0].finishZones = [own];
    join();
    const w = S.walls[0];
    assert.deepEqual(w.finishZones.slice(1).map(z=>[z.s0,z.s1,z.side]),[[150,300,-1],[150,300,1]]);
    if (paint) paintFace(w,0,{covers:true,sheen:"eggshell"});
    else coverWall(w,"mat:white_ash",85,null);
    assert.deepEqual(w.finishZones,[own]);
  }
});

test("C62 Join cannot strip a surviving paper's relief after its base texture is gone", () => {
  joinPair({texBump:0.3,finishZones:[{id:"paint:paper:relief",kind:"full",side:1,tex:"mat:white_ash"}]});
  const before = structuredClone(S.walls);
  join();
  assert.deepEqual(S.walls,before);
  assert.equal(S.notices.at(-1),t("wall_join_finishes"));
  assert.equal(history.canUndo(),false);
});

test("M98 equal finishes survive a reversed join and one undo restores the pieces", () => {
  joinPair({...oak,texSide:1,faceSheen:"gloss",faceSheenSide:-1},true);
  Object.assign(S.walls[0],oak,{texSide:-1,faceSheen:"gloss",faceSheenSide:1});
  join();
  assert.equal(S.walls.length,1);
  assert.equal(S.walls[0].texSide,-1);
  assert.ok(history.undo());
  assert.deepEqual(S.walls.map(w=>[w.tex,w.texSide,w.faceSheenSide]),[["mat:oak",-1,1],["mat:oak",1,-1]]);
});

test("M98 coincident faces cannot discard a finish or a conflicting zone", () => {
  for (const extra of [oak,{finishZones:[{id:2,kind:"full",side:-1,color:0xff0000}]}]) {
    seed(S);
    S.nodes.push(point(600),point(0));
    S.walls[0].finishZones = [{id:1,kind:"full",side:1,color:0x00ff00}];
    S.walls.push({...S.walls[0],id:2,a:2,b:3,...extra});
    const before = structuredClone(S.walls);
    const result = rooms.fuseDroppedRoom({orig:[2,3].map(i=>({i,...S.nodes[i]}))});
    assert.equal(result.ok,false);
    assert.equal(result.reason,"wall_join_finishes");
    assert.deepEqual(S.walls,before);
  }
});

test("M98 coincident walls preserve distinct zones on one face, including reused IDs", () => {
  seed(S);
  S.nodes.push(point(600),point(0));
  const zone = {id:1,kind:"rect",side:1,color:0xff0000,s0:20,s1:100,y0:0,y1:100};
  S.walls[0].finishZones = [zone];
  S.walls.push({...S.walls[0],id:2,a:2,b:3,finishZones:[{...zone,side:-1,color:0x00ff00}]});
  rooms.fuseDroppedRoom({orig:[2,3].map(i=>({i,...S.nodes[i]}))});
  assert.equal(S.walls.length,1);
  const zones = S.walls[0].finishZones;
  assert.deepEqual(zones.map(z=>[z.side,z.s0,z.s1,z.color]),[[1,20,100,0xff0000],[1,500,580,0x00ff00]]);
  assert.equal(new Set(zones.map(z=>z.id)).size,2);
});

test("M103 a divider or demolished wall leaves the absence of exterior glazing known", () => {
  for (const change of [{kind:"roomDivider"},{phase:"demolish"}]) {
    adjacent();
    Object.assign(S.walls[6],change);
    const findings = () => checkCode(planForCodeCheck(),"il").findings;
    assert.equal(findings().filter(f=>f.rule==="areaUnresolved").length,2);
    const missing = findings().filter(f=>f.rule==="glazingRatio");
    assert.deepEqual(missing.map(f=>[f.roomKey,f.actual]),[[left,0],[right,0]]);
    assert.ok(missing.every(f=>f.kind==="area" && f.required===null && f.noExteriorWindow));
    S.openings = [{id:11,wall:1,type:"window",s:200,width:100,height:100}];
    assert.deepEqual(findings().filter(f=>f.rule==="glazingRatio").map(f=>f.roomKey),[right]);
  }
});

test("C56 Hebrew readouts translate measurements and preserve angles", async () => {
  await setLang("he");
  const v = fmtLen(5), tol = fmtLen(0.3);
  assert.equal(t("cad_axis_read",{n:fmtLen(150)}),"150 ס״מ לאורך קו האמצע");
  assert.equal(t("wc_outBy",{v,tol}),"סטייה 5 ס״מ (סבילות 0.3 ס״מ)");
  assert.equal(t("wc_ok",{v}),"מתקיים · 5 ס״מ");
  assert.equal(t("wc_reportReads",{v}),"מודד 5 ס״מ");
  assert.equal(t("wc_ok",{v:"90°"}),"מתקיים · 90°");
  assert.match(t("wall_join_finishes"),/גימור/);
  assert.match(t("paint_face_unknown"),/לצבוע/);
});

test("C56 catalog dimensions and dialog limits use Hebrew units", async () => {
  await setLang("he");
  const { sizeText } = await load("ui_catalog");
  const { readField } = await load("pro_dialog");
  assert.equal(sizeText({w:150,d:50,h:20}),"150 ס״מ × 50 ס״מ × 20 ס״מ");
  assert.match(readField({length:true,min:10,max:100},"5").error,/10 ס״מ.*100 ס״מ/);
});

test("M103 a bedroom width below the minimum is known without a floor area", () => {
  const rooms = [
    {key:"main",type:"masterBedroom",area:null,width:260},
    {key:"narrow",type:"bedroom",area:null,width:200},
    {key:"wide",type:"bedroom",area:null,width:240},
  ];
  const findings = checkCode({rooms},"uk-eng-ndss").findings;
  assert.deepEqual(findings.filter(f=>f.kind==="length").map(f=>[f.roomKey,f.rule]),
    [["main","mainBedroomMinWidth"],["narrow","singleBedroomMinWidth"]]);
});
