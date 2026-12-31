import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { editApp, seed, sharePlan } from "./helpers/edit_app.mjs";

const app = await editApp({realSelection:true});
const {S, drag, rooms, tools, geometry, load, history, ui} = app;
const {t:translate} = await load("i18n");
const blockedMessage = translate("wall_opening_blocked"), endMessage = translate("wall_end_in_opening");
const draw = await load("wall_draw");
const finishes = await load("room_finishes");
const layout = await load("interaction/layout_drag");
const {resizeWallLayers} = await load("wall_limits");
const {ensureWallTypes} = await load("wall_types");
const {halfWallTop} = await load("wall_curves");
const {planIndex} = await load("spatial_index");
const targets = ["corner", "crossing", "midpoint", "left", "right", "near", "free", "doorMidpoint"];
const modes = ["fromClick", "fromTyped", "toClick", "toTyped"];

function setup(preset, line, curved, target) {
  seed(S);
  Object.assign(S, {SC:1, OX:0, OY:0, planRot:0, tool:"wall", gsnap:false, snapStrength:1,
    workSet:"all", wallDrawDefaults:{}, interiorDims:true, wallCons:[], roomCons:[], acceptedAngles:{},
    snapOnly:null, snapKinds:{onwall:target !== "doorMidpoint"}, ortho:false});
  ensureWallTypes(S);
  draw.setWallDrawPreset(preset);
  draw.setWallDrawFrom(line);
  const host = S.walls[0];
  if (curved) host.geometry = {type:"arc",bulge:0.5};
  else Object.assign(host, {loc:"face",dimSide:1,datum:"interior"});
  const g = geometry.wallGeom(host);
  const at = s => geometry.wallPointAt(host,s);
  let point = at(g.L / 2);
  if (target === "corner" || target === "crossing" || target === "near") {
    const corner = target === "corner";
    const x = corner ? 600 : target === "near" ? 575 : 300;
    const a = corner ? 1 : S.nodes.push({x,z:-400}) - 1;
    const b = S.nodes.push({x,z:corner ? -400 : 400}) - 1;
    if (target === "near" && !curved) {
      resizeWallLayers(host,S,30);
      Object.assign(host, {loc:"center",dimSide:0,datum:"center"});
      ensureWallTypes(S);
      assert.equal(host.thickness,30);
    }
    S.walls.push({id:2,a,b,thickness:10,height:270,
      ...(corner && !curved ? {loc:"face",dimSide:1,datum:"interior"} : {})});
    point = {x:corner && !curved ? 595 : x,z:curved || target === "near" ? 0 : -5};
    if (curved && !corner) point.z = 225 - Math.sqrt(375**2 - (x-300)**2);
  } else if (target === "free") point = {x:100,z:300};
  else if (target !== "midpoint") {
    const s = target === "doorMidpoint" ? 302.5 : 300;
    S.openings.push({id:10,wall:1,s,type:"door",width:90,height:270});
    if (target !== "doorMidpoint") point = at(s + (target === "left" ? -45 : 45));
  }
  planIndex.invalidate();
  history.resetSharedDocumentHistory();
  return point;
}

function run(preset, line, curved, target, mode) {
  const point = setup(preset,line,curved,target);
  const before = snapshot(), openings = poses();
  const from = mode.startsWith("from");
  const typed = mode.endsWith("Typed");
  const angle = target === "corner" && !curved ? -135 :
    target === "doorMidpoint" ? 30 : ["corner","crossing","near"].includes(target) ? 45 : 90;
  const r = angle * Math.PI / 180;
  const free = {x:point.x + 200 * Math.cos(r),z:point.z + 200 * Math.sin(r)};
  const start = from ? point : free;
  drag(start.x,start.z);
  const origin = {...(S.drawLanding || S.nodes[S.drawFrom])};
  const key = [preset,line,curved,target,mode].join("/");
  const preview = typed && tools.previewWallPoint({typedLength:200,
    x:origin.x + 200*Math.cos(from ? r : r+Math.PI), z:origin.z + 200*Math.sin(from ? r : r+Math.PI)});
  if (typed) rooms.wallPointPolar(200,from ? angle : angle + 180);
  else {
    const end = from ? free : point;
    drag(end.x,end.z);
  }
  const made = S.walls.find(w => w.id === S.drawWalls[0]);
  const first = made?.clearL;
  tools.finishDraw();
  assert.ok(!S.notices.includes(blockedMessage), "invariant rollback");
  checkPreserved(before,openings);
  if (made) {
    const g = geometry.wallNodeGeom(made);
    assert.ok(Math.hypot(g.a.x-origin.x,g.a.z-origin.z)<1e-6,key+" start");
    if (typed) {
      assert.notEqual(preview.kind,"blocked",key);
      assert.ok(Math.hypot(preview.x-g.b.x,preview.z-g.b.z)<1e-6,key+" preview end");
      assert.equal(preview.kind === "free",geometry.nodeDegree(made.b) === 1,key+" preview join");
      assert.ok(Math.abs(preview.length-geometry.wallClearLength(made))<1e-6,key+" preview length");
      assert.ok(!S.notices.includes(translate("wall_edit_blocked")),key+" false notice");
      const bearing = from ? r : r+Math.PI;
      assert.ok(Math.hypot(g.ux-Math.cos(bearing),g.uz-Math.sin(bearing))<1e-6,key+" angle");
      assert.ok(Math.abs(geometry.wallClearLength(made)-200)<1e-6,key+" length");
      assert.ok(Math.abs(first-200)<1e-6,key+" initial length");
    }
  }
  if (target === "crossing" || target === "near") {
    const thick = target === "near" && !curved;
    const detached = mode === "toTyped" && preview.kind === "free";
    assert.equal(S.walls.length,detached ? 3 : 5,key);
    const horizontal = geometry.wallById(1), vertical = geometry.wallById(2);
    const a = S.nodes[horizontal.b];
    if (!detached) {
      assert.equal(horizontal.b,vertical.b,key);
      assert.equal(geometry.nodeDegree(horizontal.b),5,key);
      assert.ok(Math.hypot(a.x-point.x,a.z-(curved ? point.z : 0)) < 1e-6,key);
    } else assert.equal(geometry.nodeDegree(made.b),1,key);
    if (thick) assert.equal(horizontal.thickness,30,key);
    if (curved) {
      for (const w of S.walls.filter(w=>w.geometry)) {
        const {curve} = geometry.wallGeom(w);
        assert.ok(Math.hypot(curve.cx-300,curve.cz-225) < 1e-6,key);
        assert.ok(Math.abs(curve.radius-375) < 1e-6,key);
      }
    }
    if (typed) assert.ok(Math.abs(made.clearL-200) < 1e-6,key+" finished length "+made.clearL);
  }
  if (!made) {
    assert.ok(S.notices.includes(endMessage),key+" refusal");
    assert.deepEqual(snapshot(),before);
    assert.equal(history.canUndo(),false);
  }
  const result = [
    S.nodes.map(n => [n.x,n.z]),
    // Compare the effective height of the legacy half preset (stage 30, §5).
    S.walls.map(w => [w.id,w.a,w.b,w.thickness,w.kind === "half" ? halfWallTop(w) : w.height,w.wallTypeId,w.kind,
      w.loc,w.dimSide,w.datum,w.geometry?.bulge,w.clearL,geometry.wallClearLength(w)]),
    S.openings.map(o => [o.id,o.wall,o.s,o.width,o.height,o.type]),
    first,
  ];
  checkRoomDrag(key);
  return JSON.parse(JSON.stringify(result,(_,v) => typeof v === "number" ? Math.round(v * 1e7) / 1e7 : v));
}

function checkRoomDrag(key) {
  // Close the host on the side containing the crossing, if it was joined.
  const host = geometry.wallById(1), vertical = geometry.wallById(2);
  const joined = vertical && vertical.b === host.b && host.b !== 1;
  const left = S.nodes.push({x:0,z:400})-1;
  const right = joined ? 3 : S.nodes.push({x:600,z:400})-1;
  const wall = {thickness:10,height:270};
  S.walls.push({...wall,id:501,a:0,b:left},{...wall,id:502,a:left,b:right});
  if (!joined) S.walls.push({...wall,id:503,a:right,b:1});
  planIndex.invalidate();
  const find = () => geometry.detectRooms().find(r=>r.key.split(",").includes("501"));
  const room = find();
  assert.ok(room,key+" room");
  const ids = r=>finishes.roomEdges(r).map(e=>String(e.wall.id)).sort();
  assert.deepEqual(ids(room),room.key.split(",").sort(),key+" boundary");
  const before = room.nidx.map(i=>({...S.nodes[i]}));
  tools.setTool("select");
  drag(100,200,1100,1200);
  const after = find();
  assert.ok(after,key+" dragged room");
  assert.equal(after.key,room.key,key+" changed boundary");
  assert.deepEqual(ids(after),ids(room),key+" dragged edges");
  assert.ok(Math.abs(after.area-room.area)<1e-5,key+" area");
  const dx = S.nodes[room.nidx[0]].x-before[0].x, dz = S.nodes[room.nidx[0]].z-before[0].z;
  assert.ok(Math.hypot(dx,dz)>1,key+" drag");
  for (const [i,n] of before.entries()) {
    const moved = S.nodes[room.nidx[i]];
    assert.ok(Math.hypot(moved.x-n.x-dx,moved.z-n.z-dz)<1e-6,key+" displacement");
  }
}

function cases() {
  const results = {};
  for (const {id:preset} of draw.WALL_DRAW_PRESETS)
    for (const {id:line} of draw.WALL_DRAW_FROM)
      for (const curved of [false,true])
        for (const target of targets)
          for (const mode of modes) {
            if (target === "doorMidpoint" && (!curved || mode !== "fromTyped")) continue;
            const key = [preset,line,curved ? "arc" : "line",target,mode].join("/");
            results[key] = run(preset,line,curved,target,mode);
          }
  return results;
}

test("Deployment compatibility and corrected crossings across all presets and inputs", () => {
  const file = new URL("./data/wall_landings.json.gz",import.meta.url);
  const {revision,deployed} = JSON.parse(gunzipSync(readFileSync(file)));
  assert.equal(revision,"7b4efa09");
  const actual = cases();
  const changes = {};
  assert.deepEqual(Object.keys(actual), Object.keys(deployed));
  for (const [key,result] of Object.entries(actual)) {
    const old = deployed[key];
    if (JSON.stringify(old)===JSON.stringify(result)) continue;
    const [, , shape,target,mode] = key.split("/");
    let rule;
    if (old[3] === null && result[3] !== null) {
      rule = "free end alongside the jamb without covering the opening";
      assert.equal(shape,"line",key);
      assert.equal(mode,"toTyped",key);
      assert.ok(target === "left" || target === "right",key);
      assert.equal(result[3],200,key);
      assert.deepEqual(result[0].slice(0,3),old[0],key);
      assert.deepEqual(result[0][3],[target === "left" ? 255 : 345,-5],key);
      assert.deepEqual(result[2],old[2],key);
      assert.equal(result[1].length,2,key);
      const [host,stroke] = result[1];
      assert.deepEqual(host,old[1][0],key);
      assert.deepEqual(stroke.slice(1,3),[2,3],key);
      assert.equal(stroke[7],"face",key);
      assert.equal(stroke[8],target === "left" ? 1 : -1,key);
      assert.equal(stroke[12],200,key);
    } else if (old[3] === null) {
      rule = "refused jamb leaves no orphan";
      // Deployment left a detached first point after refusing a typed jamb.
      // A rejected step now leaves the original two ends and no history.
      assert.equal(old[0].length,3,key);
      assert.equal(result[3],null,key);
      assert.deepEqual(result[0],old[0].slice(0,2),key);
      assert.deepEqual(result[1][0].slice(0,11),old[1][0].slice(0,11),key);
      assert.equal(result[1][0][12],old[1][0][12],key);
      assert.deepEqual(result[2],old[2],key);
    } else if (result[3] === null) {
      rule = "finished outline crosses the jamb";
      assert.equal(mode,"fromTyped",key);
      assert.ok(["left","right","doorMidpoint"].includes(target),key);
      assert.deepEqual(result[0],old[0].slice(0,2),key);
      assert.equal(result[1].length,1,key);
      assert.deepEqual(result[1][0].slice(3,10),old[1][0].slice(3,10),key);
      assert.deepEqual(result[1][0].slice(0,3),[1,0,1],key);
      assert.deepEqual(result[2][0].slice(3),old[2][0].slice(3),key);
    } else {
      if (target === "crossing" || target === "near") {
        rule = shape === "arc" ? "cross the sweep instead of the chord" :
          target === "near" ? "split the actual 30 cm host at the crossing" : "share the reference intersection";
      } else if (mode.endsWith("Typed")) {
        rule = "typed ray and finished span take precedence over snapping";
        assert.equal(result[3],200,key);
        assert.equal(result[1].at(-1)[12],200,key);
      }
      assert.ok(rule,key);
      assert.deepEqual(result[1].at(-1).slice(3,11),old[1].at(-1).slice(3,11),key);
      assert.deepEqual(result[2],old[2],key);
    }
    changes[rule] = (changes[rule] || 0)+1;
  }
  assert.deepEqual(changes,{
    "typed ray and finished span take precedence over snapping":168,
    "share the reference intersection":140,
    "refused jamb leaves no orphan":117,
    "free end alongside the jamb without covering the opening":23,
    "finished outline crosses the jamb":112,
    "split the actual 30 cm host at the crossing":140,
    "cross the sweep instead of the chord":280,
  });
});

function snapshot() {
  // The loader fills in the default flags for newly created wall records.
  const walls = S.walls.map(({lockL,lockClearL,lockAng,...w}) =>
    ({flip:false,locked:false,layersReversed:false,...w}));
  return JSON.parse(JSON.stringify({nodes:S.nodes,walls,openings:S.openings}));
}

function crossingRoom() {
  const point = setup("generic","center",false,"crossing");
  S.nodes.push({x:0,z:400});
  S.walls.push({...S.walls[1],id:3,a:0,b:4},{...S.walls[1],id:4,a:4,b:3});
  drag(point.x,point.z);
  rooms.wallPointPolar(200,45);
  tools.finishDraw();
  tools.setTool("select");
}

test("A face crossing supplies every room edge and every joint arm", async () => {
  crossingRoom();
  const [room] = geometry.detectRooms();
  S.roomMeta[room.key] = {skirting:{},cornice:{}};
  for (const id of room.key.split(",").map(Number)) {
    const w = geometry.wallById(id);
    assert.equal(finishes.wallRoomFaces(w).length,1);
    assert.equal(finishes.wallTrims(w).trims.length,2);
    assert.equal(finishes.paintCoats(w,"white",()=>"blue").length,1);
  }
  assert.deepEqual(finishes.roomEdges(room).map(e=>e.wall.id).sort(),room.key.split(",").map(Number).sort());
  const node = S.walls[0].b;
  assert.equal(geometry.jointInfo(node).arms.length,geometry.nodeDegree(node));
  assert.equal(S.walls[1].b,node);
  const {autoInfrastructure} = await load("mep_auto");
  S.openings.push({id:60,wall:1,s:120,width:90,height:205,type:"door"});
  assert.ok(autoInfrastructure().ok);
  assert.ok(S.mep.nodes.some(n=>n.k==="switch" && n.wall===1));
  S.mep = null;
});

test("Moving a room moves the crossing together and undo restores it", () => {
  crossingRoom();
  const [room] = geometry.detectRooms();
  const start = {...S.nodes[S.walls[0].b]};
  drag(100,200,200,300);
  assert.notDeepEqual(S.nodes[S.walls[0].b],start);
  assert.equal(S.walls[0].b,S.walls[1].b);
  assert.equal(geometry.detectRooms()[0].area,room.area);
  assert.ok(history.undo());
  assert.deepEqual(S.nodes[S.walls[0].b],start);
});

test("Welding a crossing retains its room", () => {
  crossingRoom();
  const keep = S.nodes.push({x:330,z:-35})-1;
  S.walls.push({id:50,a:keep,b:S.nodes.push({x:470,z:-35})-1,thickness:10,height:270});
  layout.weldNodes(keep,S.walls[1].b);
  assert.equal(geometry.detectRooms().length,1);
});

test("M14 and 3 A-C. An unknown junction does not change a saved pin, door, span or room", async () => {
  crossingRoom();
  const scene = ui.sceneObject().spatial;
  const base = scene.walls[0].b;
  const separate = scene.nodes.push({x:300,z:-5,vid:"v28"})-1;
  scene.nodes[base].junction = scene.nodes[separate].junction = 99;
  const vertical = scene.walls[1];
  vertical.b = separate;
  vertical.clearL = vertical.lockClearL = 395;
  scene.openings.push({id:55,wall:vertical.id,s:200,type:"door",width:90,height:205});
  await ui.applyData(scene);
  const constraints = await load("wall_constraints");
  assert.ok(constraints.addFixed(constraints.nodeAnchor(separate)));
  const before = snapshot(), holds = structuredClone(S.wallCons), rooms = geometry.detectRooms();
  assert.equal(rooms.length,1);
  assert.ok(rooms[0].area > 0);
  assert.equal(constraints.pinnedNodes()[separate],1);
  const saved = ui.sceneObject().spatial;
  saved.nodes[base].junction = saved.nodes[separate].junction = 99;
  await ui.applyData(saved);
  assert.equal(S.walls[1].b,separate);
  assert.equal(geometry.wallGeom(S.walls[1]).L,395);
  assert.equal(S.walls[1].lockClearL,395);
  assert.deepEqual(snapshot(),before);
  assert.deepEqual(S.wallCons,holds);
  assert.equal(constraints.pinnedNodes()[separate],1);
  assert.deepEqual(geometry.detectRooms(),rooms);
  assert.equal(poses()[0].z,-200);
  await ui.applyData(ui.serialize());
  assert.deepEqual(snapshot(),before);
});

test("Rotating a room and pulling its corner keep all arms together", () => {
  crossingRoom();
  S.sel = {kind:"room",ref:geometry.detectRooms()[0].key};
  layout.rotateRoom(90);
  const i = S.walls[0].b;
  assert.equal(i,S.walls[1].b);
  assert.equal(geometry.nodeDegree(i),5);
  assert.ok(history.undo());
  drag(300,-5,800,150);
  assert.equal(S.walls[0].b,S.walls[1].b);
  assert.equal(geometry.jointInfo(S.walls[0].b).arms.length,5);
});

test("Joining across a through junction retains the room", () => {
  crossingRoom();
  tools.setTool("walljoin");
  drag(300,-200);
  drag(300,200);
  assert.equal(geometry.detectRooms().length,1);
  assert.ok(S.joinPick,"the first wall stays picked, so another can be tried");
  tools.setTool("select");
  assert.equal(S.joinPick,null);
});

test("A typed landing keeps its starting point and bearing", () => {
  setup("generic","center",false,"crossing");
  drag(300+Math.SQRT1_2*200,-5+Math.SQRT1_2*200);
  const start = {...S.drawLanding};
  const w = rooms.wallPointPolar(200,225);
  tools.finishDraw();
  assert.ok(w.id);
  const g = geometry.wallNodeGeom(w);
  assert.ok(Math.hypot(g.a.x-start.x,g.a.z-start.z)<1e-6);
  assert.ok(Math.abs(g.ang+3*Math.PI/4)<1e-6);
});

test("The angled outline must clear the jamb", () => {
  setup("generic","center",false,"left");
  Object.assign(S.walls[0],{loc:"center",dimSide:0,datum:"center"});
  drag(350,173.205081);
  rooms.wallPointPolar(200,-120);
  tools.finishDraw();
  assert.equal(S.walls.length,1);
  assert.ok(S.notices.includes(endMessage));
});

test("An angled typed wall cannot grow into the jamb from a backed-off start", () => {
  setup("generic","center",false,"left");
  Object.assign(S.walls[0],{loc:"center",dimSide:0,datum:"center"});
  drag(255,0);
  rooms.wallPointPolar(200,60);
  tools.finishDraw();
  assert.equal(S.walls.length,1);
  assert.ok(S.notices.includes(endMessage));
});

test("A typed face connection cannot finish short", () => {
  setup("generic","center",false,"left");
  drag(250,195);
  const w = rooms.wallPointPolar(200,-90);
  tools.finishDraw();
  assert.ok(!w?.id || Math.abs(geometry.wallClearLength(w)-200)<1e-6);
});

for (const start of [-100,700]) test("Both arc crossings from "+start, () => {
  setup("generic","center",true,"midpoint");
  tools.wallPoint({x:start,z:-75});
  tools.wallPoint({x:600-start,z:-75});
  tools.finishDraw();
  assert.equal(S.walls.length,6);
  for (const x of [75,525]) {
    const i = S.nodes.findIndex(n=>Math.abs(n.x-x)<1e-6);
    assert.equal(geometry.nodeDegree(i),4);
  }
});

function poses() {
  return S.openings.map(o => {
    const wall = geometry.wallById(o.wall);
    const point = geometry.wallPointAt(wall,o.s);
    const tangent = geometry.wallTangentAt(wall,o.s);
    return {id:o.id,type:o.type,kind:o.kind,width:o.width,height:o.height,
      x:point.x,z:point.z,ux:tangent.x,uz:tangent.z};
  });
}

function checkPreserved(before, openings) {
  const current = poses();
  assert.equal(current.length,openings.length);
  for (const [i,old] of openings.entries()) {
    for (const [key,value] of Object.entries(old)) {
      if (typeof value === "number") assert.ok(Math.abs(value-current[i][key]) <= 1e-6,key);
      else assert.equal(current[i][key],value);
    }
  }
  for (const w of before.walls) {
    for (const i of [w.a,w.b]) {
      const n = before.nodes[i];
      assert.ok(Math.hypot(n.x-S.nodes[i].x,n.z-S.nodes[i].z) <= 1e-6);
    }
  }
}

async function checkRoundTrip(before, openings) {
  checkPreserved(before, openings);
  const after = snapshot();
  if (history.canUndo()) {
    assert.ok(history.undo());
    assert.deepEqual(snapshot(),before,"undo");
    assert.ok(history.redo());
    assert.deepEqual(snapshot(),after,"redo");
  } else assert.deepEqual(after,before,"refused drawing");
  await ui.applyData(ui.serialize());
  assert.deepEqual(snapshot(),after,"reopened");
}

test("The drawing guard rolls back geometry and history together", () => {
  for (const field of ["x","s","width","height","type"]) {
    setup("generic","center",false,"left");
    const before = snapshot();
    const result = app.wall.guardedWallTool(() => {
      history.pushHistory();
      if (field === "x") S.nodes[1].x++;
      else if (field === "type") S.openings[0].type = "window";
      else S.openings[0][field]++;
    }, true);
    assert.equal(result.reason,"LANDING_CHANGED");
    assert.deepEqual(snapshot(),before);
    assert.equal(history.canUndo(),false);
    assert.deepEqual(S.notices,[blockedMessage]);
  }
});

test("A changed crossing arm is checked against its original landing", () => {
  for (const target of ["crossing","near"]) {
    const point = setup("generic","center",false,target);
    drag(point.x,point.z);
    assert.equal(S.drawLanding.walls.length, 2);
    assert.ok(S.drawLanding.walls.every(ref => Number.isFinite(ref.s)));
    S.nodes[2].x += 40;
    S.nodes[3].x += 40;
    rooms.wallPointPolar(200,45);
    assert.equal(S.drawing, false);
    assert.equal(S.walls.length, 2);
  }
});

test("Even within 0.05 cm of either jamb, an interior landing is refused", () => {
  for (const curved of [false,true]) {
    for (const station of [255.01,344.99]) {
      for (const second of [false,true]) {
        setup("interior","interior",curved,"left");
        if (second) tools.wallPoint({x:100,z:200});
        const wall = S.walls[0];
        tools.wallPoint({...geometry.wallPointAt(wall,station),wall});
        assert.equal(S.drawing, false);
        assert.equal(S.walls.length, 1);
        assert.equal(S.openings[0].s, 300);
      }
    }
  }
});

test("Both occupied ends follow splits in either wall order, including a drag", async () => {
  for (const reverse of [false,true]) {
    for (const move of [false,true]) {
      setup("generic","center",false,"crossing");
      Object.assign(S.walls[0],{loc:"center",dimSide:0,datum:"center"});
      Object.assign(S.nodes[2],{x:400,z:-220});
      Object.assign(S.nodes[3],{x:400,z:390});
      if (reverse) S.walls.reverse();
      S.openings.push({id:10,wall:1,s:320,type:"door",width:90,height:205});
      await ui.applyData(ui.serialize());
      S.tool = "wall";
      history.resetSharedDocumentHistory();
      const before = snapshot(), openings = poses();
      if (move) drag(200,0,400,0);
      else { drag(200,0); drag(400,0); tools.finishDraw(); }
      assert.equal(S.walls.length,5);
      assert.equal(poses()[0].x,320);
      await checkRoundTrip(before,openings);
    }
  }
});

for (const station of [440,500]) test("Guest door at "+station+" keeps its station through a face crossing",async t => {
  const point = setup("generic","center",false,"crossing");
  S.openings.push({id:10,wall:2,s:460,width:90,height:205,type:"door"});
  const {slide,turn} = await sharePlan(t,app);
  const move = slide(10,station);
  drag(point.x,point.z);
  move();
  await turn();
  rooms.wallPointPolar(200,45);
  tools.finishDraw();
  const blocked = station === 440;
  assert.equal(S.walls.length,blocked ? 2 : 5);
  assert.equal(S.notices.includes(endMessage),blocked);
  assert.equal(poses()[0].z,station-400);
  await ui.applyData(ui.serialize());
  assert.equal(S.walls.length,blocked ? 2 : 5);
  assert.equal(poses()[0].z,station-400);
  if (!blocked) assert.equal(geometry.nodeDegree(S.walls[0].b),5);
});

test("Arc Wall refuses an occupied midpoint even with on-wall snapping disabled", () => {
  setup("generic","center",false,"midpoint");
  S.tool = "arcwall";
  S.snapKinds.onwall = false;
  S.openings.push({id:10,wall:1,s:300,width:90,height:205,type:"door"});
  const before = snapshot();
  drag(300,0);
  drag(360,120);
  drag(520,180);
  assert.deepEqual(snapshot(),before);
  assert.equal(history.canUndo(),false);
  assert.ok(S.notices.includes(endMessage));
});

test("Grid and a second segment preserve the first joint and its opening",async () => {
  setup("generic","center",false,"left");
  S.gsnap = true;
  await ui.applyData(ui.serialize());
  S.tool = "wall";
  history.resetSharedDocumentHistory();
  const before = snapshot(), openings = poses();
  drag(100,0);
  drag(100,200);
  const first = snapshot();
  drag(300,200);
  tools.finishDraw();
  assert.equal(S.walls.length,4);
  checkPreserved(before,openings);
  const after = snapshot();
  assert.ok(history.undo());
  assert.deepEqual(snapshot(),first);
  assert.ok(history.undo());
  assert.deepEqual(snapshot(),before);
  assert.ok(history.redo());
  assert.deepEqual(snapshot(),first);
  assert.ok(history.redo());
  assert.deepEqual(snapshot(),after);
  await ui.applyData(ui.serialize());
  assert.deepEqual(snapshot(),after);
});

test("Seeded door landings preserve the plan through Undo, Redo and reopening", async t => {
  const initialSeed = 0x33a11;
  let state = initialSeed;
  const random = () => (state = (Math.imul(state,1664525)+1013904223) >>> 0) / 2**32;
  const pick = values => values[Math.floor(random()*values.length)];
  let accepted = 0, refused = 0;
  for (let i=0; i<320; i++) {
    const caseSeed = state;
    try {
      const curved = random() < 0.3;
      const crossing = random() < 0.65;
      setup("generic","center",curved,crossing ? "crossing" : "midpoint");
      const host = S.walls[0];
      if (!curved && random() < 0.5) Object.assign(host,{loc:"center",dimSide:0,datum:"center"});
      if (curved) host.geometry.bulge = pick([-0.4,0.25,0.5]);
      if (crossing) {
        S.nodes[2].x = S.nodes[3].x = 100 + Math.floor(random()*400);
        if (random() < 0.5) S.walls.reverse();
      }
      for (const wall of S.walls) {
        const length = geometry.wallGeom(wall).L;
        S.openings.push({id:10+wall.id,wall:wall.id,type:"door",width:90,height:205,
          s:80+Math.floor(random()*(length-160))});
      }
      S.gsnap = random() < 0.5;
      await ui.applyData(ui.serialize());
      S.tool = pick(["wall","wall","wall","arcwall"]);
      history.resetSharedDocumentHistory();
      const before = snapshot(), openings = poses();
      const targets = [{x:100,z:270},{x:500,z:240}];
      for (const w of S.walls) {
        const door = S.openings.find(o=>o.wall===w.id);
        for (const s of [0,door.s-45,door.s,door.s+45,geometry.wallGeom(w).L*random()])
          targets.push(geometry.wallPointAt(w,s));
      }
      if (crossing) {
        const x = S.nodes[2].x;
        const h = geometry.wallById(1);
        const g = geometry.wallGeom(h);
        const z = g.curve ? g.curve.cz-Math.sign(g.curve.bulge)*Math.sqrt(g.curve.radius**2-(x-g.curve.cx)**2) : g.a.z;
        targets.push({x,z});
      }
      const start = pick(targets), end = pick(targets);
      drag(start.x,start.z);
      if (S.tool === "arcwall") drag(180+random()*200,120+random()*100);
      if (S.tool === "wall" && random() < 0.25) {
        const angle = Math.atan2(end.z-start.z,end.x-start.x)*180/Math.PI;
        rooms.wallPointPolar(Math.hypot(end.x-start.x,end.z-start.z),angle);
      } else drag(end.x,end.z);
      tools.finishDraw();
      assert.ok(!S.notices.includes(blockedMessage),JSON.stringify({i,caseSeed,start,end,tool:S.tool,before}));
      if (history.canUndo()) accepted++;
      else refused++;
      await checkRoundTrip(before,openings);
    } catch (error) {
      t.diagnostic("seed "+initialSeed+", case "+i+", state "+caseSeed);
      throw error;
    }
  }
  t.diagnostic("seed "+initialSeed+": "+accepted+" accepted, "+refused+" refused");
});

test("Typed automatic joins check the full end cap beyond the jamb", () => {
  for (const [x,accepted] of [[255,false],[252,false],[249,true]]) {
    setup("generic","center",false,"left");
    Object.assign(S.walls[0],{loc:"center",dimSide:0,datum:"center"});
    drag(x,200);
    const made = rooms.wallPointPolar(200,-90);
    tools.finishDraw();
    assert.equal(!!made?.id,accepted);
    assert.equal(history.canUndo(),accepted);
    assert.equal(S.walls.length,accepted ? 3 : 1);
    assert.equal(poses()[0].x,300);
  }
});

test("A chord click stays off the arc and a through stroke cuts the curve", () => {
  setup("generic","center",true,"crossing");
  drag(300,0);
  rooms.wallPointPolar(200,45);
  tools.finishDraw();
  assert.equal(S.walls.filter(w=>w.geometry).length,1);
  assert.equal(geometry.wallGeom(S.walls[0]).curve.radius,375);
  setup("generic","center",true,"midpoint");
  tools.wallPoint({x:300,z:-350});
  tools.wallPoint({x:300,z:200});
  tools.finishDraw();
  assert.equal(S.walls.length,4);
  const node = S.walls[0].b;
  assert.equal(geometry.nodeDegree(node),4);
  assert.ok(Math.abs(S.nodes[node].z+150)<1e-6);
});

test("Arc Wall splits its two occupied targets and continues from the end", async () => {
  setup("generic","center",false,"crossing");
  S.openings.push({id:10,wall:1,s:430,width:90,height:205,type:"door"});
  await ui.applyData(ui.serialize());
  S.tool = "arcwall";
  history.resetSharedDocumentHistory();
  const before = snapshot(), openings = poses();
  drag(100,-5);
  drag(200,70);
  drag(300,-5);
  assert.equal(S.walls.length,6);
  assert.equal(S.arcDraft.startNode,S.walls.at(-1).b);
  assert.equal(geometry.nodeDegree(S.arcDraft.startNode),5);
  await checkRoundTrip(before,openings);
});

test("An arc midpoint needs room for the finished outline next to a full-height door", async () => {
  for (const station of [302.5,280]) {
    const point = setup("generic","center",true,"doorMidpoint");
    S.openings[0].s = station;
    drag(point.x,point.z);
    const made = rooms.wallPointPolar(200,30);
    tools.finishDraw();
    await app.ui.applyData(app.ui.serialize());
    if (station === 302.5) {
      assert.equal(S.walls.length,1);
      assert.ok(S.notices.includes(endMessage));
      continue;
    }
    assert.ok(Math.abs(made.clearL - 200) < 1e-6);
    const g = geometry.wallGeom(S.walls.find(w => w.id === made.id));
    assert.ok(Math.abs(g.L - 200) < 1e-6);
    assert.ok(Math.abs(g.b.x - 473.2050808) < 1e-6 && Math.abs(g.b.z + 50) < 1e-6);
  }
});
