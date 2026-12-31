import test, { after } from "node:test";
import assert from "node:assert/strict";
import { editApp, seed } from "./helpers/edit_app.mjs";

const app = await editApp(), { S, tools, rooms } = app;
const { drawnEnd, nearbyCorners } = await app.load("ui/draw_end_field");
after(() => app.close());

// a 4 × 3 m room with a door in the bottom wall; drawing starts on the top wall
function room() {
  seed(S);
  Object.assign(S, { nodes: [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 300 }, { x: 0, z: 300 }],
    walls: [1, 2, 3, 4].map(id => ({ id, a: id - 1, b: id % 4, thickness: 10, height: 270 })),
    openings: [{ id: 10, wall: 3, s: 120, type: "door", width: 80, height: 205 }], items: [], wallCons: [], roomCons: [],
    roomMeta: {}, idc: 100, osnap: true, gsnap: false, ortho: false });
  tools.setTool("wall");
  app.wall.wallPoint?.({ x: 150, z: 0 }) ?? tools.wallPoint({ x: 150, z: 0 });
  assert.ok(S.drawing);
}
const free = (x, z) => ({ x, z, node: null, wall: null });
const draw = await app.load("wall_draw");
const {drawEndField} = await app.load("ui/draw_end_field");
const {wallThicknessField} = await app.load("ui/wall_thickness_field");
const units = await app.load("unit_settings");
const {geometry} = app;

test("M17. A coordinate stroke cannot cover a doorway between two free ends", () => {
  for (const osnap of [true, false]) for (const x of [300,348]) {
    start(x,100,{},"center",osnap);
    draw.setWallDrawThickness(10);
    S.openings.push({id:10,wall:1,s:300,width:90,type:"door",height:205});
    const point = free(x,-100);
    assert.equal(drawnEnd(point).reason,"OPENING_BLOCKED");
    assert.equal(compare(point,()=>tools.wallPoint(point)),false);
    assert.equal(S.walls.length,1);
  }
});

// Exercise the actual HUD inputs and keyboard listeners with the Node planner.
let hudControls;
async function hud(t) {
  if (hudControls) return hudControls;
  const elements = new Map(), made = [];
  let thickness;
  const create = document.createElement, lookup = document.getElementById;
  function element() {
    const attrs = new Map();
    const el = Object.assign(create(), {
      nextElementSibling:{},
      children:[], dataset:{}, parentElement:{}, options:[{},{},{},{}],
      append(...children){this.children.push(...children); for (const child of children) if (typeof child === "object") child.parentNode = this;}, appendChild(child){this.append(child);},
      after(child){this.append(child); if (child.className === "wd-thick") thickness = child.children[1];},
      focus(){}, select(){}, setSelectionRange(){},
      setAttribute(k,v){attrs.set(k,v);}, getAttribute:k=>attrs.get(k),
      toggleAttribute(k,on){if(on) attrs.set(k,""); else attrs.delete(k);},
      hasAttribute:k=>attrs.has(k), removeAttribute:k=>attrs.delete(k),
      querySelector(key){
        if (!elements.has(key)) elements.set(key,element());
        return elements.get(key);
      },
      querySelectorAll(key){return key === "label" || key === ".cad-e-lab" ? [element(),element(),element()] : [];}
    });
    el.classList.contains = ()=>false;
    made.push(el);
    return el;
  }
  t.mock.method(document,"createElement",element);
  t.mock.method(document,"getElementById",id=>id==="view-2d" ? element() : lookup(id));
  const cad = await app.load("cad_hud");
  cad.initCadHud();
  const length = elements.get("#cadLen"), depth = elements.get("#cadAng");
  const key = key=>length.dispatchEvent(Object.assign(new Event("keydown"),{key}));
  const input = (field,value)=>{
    field.value = value;
    field.dispatchEvent(new Event("input"));
  };
  const status = elements.get(".cad-e-read").children[0].children.at(-1);
  const button = id=>made.find(el=>el.id===id);
  return hudControls = {cad,length,depth,key,input,status,button,thickness,read:elements.get(".cad-e-read")};
}

test("M23. The committed thickness survives display rounding in all units and references", async t => {
  const {cad,length,depth,key,input,thickness} = await hud(t);
  const {roomMeasurements} = await app.load("room_summary");
  t.after(()=>units.resetAllUnitSettings());
  for (const [unit,scale] of [["cm",1],["m",100],["mm",0.1],["ft",30.48]]) {
    const settings = units.defaultUnitSettings();
    settings.overrides.rooms.unit = unit;
    units.saveUnitSettings(settings);
    for (const from of ["interior","center","exterior"]) for (const size of [2,10,12.34,12.5,20,60]) {
      seed(S);
      Object.assign(S,{nodes:[],walls:[],tool:"rect",rectDraft:free(0,0),previewPt:free(400,300),wallCons:[],roomCons:[]});
      draw.setWallDrawFrom(from);
      cad.openEntry("4");
      input(thickness,String(size/scale));
      thickness.dispatchEvent(new Event("change"));
      input(length,String(400/scale));
      input(depth,String(300/scale));
      key("Enter");
      assert.ok(S.walls.length, [unit,from,size,S.notices].join(" "));
      const {interior} = roomMeasurements(S,geometry.detectRooms()[0]);
      assert.ok(Math.abs(interior.width-400)<=0.01 && Math.abs(interior.depth-300)<=0.01,
        [unit,from,size,interior.width,interior.depth].join(" "));
    }
  }
});

test("M24. A typed shared corner needs an explicit acceptance of the actual size", async t => {
  const {cad,length,depth,key,input,read} = await hud(t);
  const {roomMeasurements} = await app.load("room_summary");
  seed(S,395);
  Object.assign(S,{tool:"rect",rectDraft:free(0,0),previewPt:free(400,300),wallCons:[],roomCons:[]});
  draw.setWallDrawFrom("interior");
  draw.setWallDrawThickness(10);
  Object.assign(S.walls[0],draw.resolveWallDrawDefaults());
  cad.openEntry("4");
  input(length,"400");
  input(depth,"300");
  key("Enter");
  assert.equal(S.walls.length,1);
  assert.ok(cad.entryOpen());
  assert.match(read.textContent,/W1.*395.*300/);
  const accept = read.children.find(el=>el.type==="button");
  accept.onclick();
  assert.equal(cad.entryOpen(),false);
  assert.equal(roomMeasurements(S,geometry.detectRooms()[0]).interior.width,395);
});

test("M27. Create room builds what Enter would, is off until the size is whole, and Cancel builds nothing", async t => {
  const {cad,length,depth,input,button} = await hud(t);
  const open = () => {
    seed(S);
    Object.assign(S,{nodes:[],walls:[],openings:[],roomMeta:{},wallCons:[],roomCons:[],idc:0,
      tool:"rect",drawing:false,rectDraft:{x:0,z:0},previewPt:{x:0,z:0}});
    cad.openEntry();
  };
  open();
  assert.equal(button("cadEntryAccept").disabled,true);
  input(length,"400");
  input(depth,"300");
  assert.equal(button("cadEntryAccept").disabled,false);
  button("cadEntryCancel").onclick();
  assert.equal(cad.entryOpen(),false);
  assert.equal(S.rectDraft,null);
  assert.equal(S.walls.length,0);
  open();
  input(length,"400");
  input(depth,"300");
  button("cadEntryAccept").onclick();
  assert.equal(cad.entryOpen(),false);
  assert.equal(S.walls.length,4);
});

test("the plan label of a rectangle says its inside size for every drawing line", () => {
  for (const [dimSide,span] of [[0,420],[1,400],[-1,440]])
    assert.equal(draw.insideSpan(span,{thickness:20,loc:dimSide?"face":"center",dimSide}),400);
});

test("C16. Malformed metre lengths and rectangle sizes stay editable and block Enter", async t => {
  start(300,100);
  const settings = units.defaultUnitSettings();
  settings.overrides.plan.unit = settings.overrides.rooms.unit = "m";
  units.saveUnitSettings(settings);
  t.after(()=>units.resetAllUnitSettings());
  const {cad,length,depth,key,input} = await hud(t);
  cad.hudKeydown(Object.assign(new Event("keydown"),{key:"5"}));
  input(length,"5x");
  key("Enter");
  assert.equal(cad.entryOpen(),true);
  assert.equal(length.value,"5x");
  assert.equal(S.walls.length,1);
  cad.closeEntry();
  Object.assign(S,{tool:"rect",drawing:false,rectDraft:{x:0,z:100},previewPt:{x:500,z:400}});
  cad.openEntry("5");
  for (const field of [length,depth]) {
    input(field,"5x");
    key("Enter");
    assert.equal(cad.entryOpen(),true);
    assert.equal(field.value,"5x");
    assert.equal(S.walls.length,1);
    input(field,"5");
  }
  cad.closeEntry();
});

test("C18. The card identifies a locked host", async t => {
  start(300,200,{locked:true});
  const {cad,depth,input,status} = await hud(t);
  cad.openEntry("200");
  input(depth,"-90");
  assert.equal(drawnEnd(polar(200,-90)).reason,"HOST_WALL_LOCKED");
  assert.match(status.textContent,/locked/i);
  cad.closeEntry();
});

test("ArrowDown picks the W3 corner and repaints the refused stroke along W3", async t => {
  room();
  Object.assign(S,{SC:1,OX:0,OY:0,CW:800,CH:600,planRot:0});
  tools.finishDraw();
  tools.wallPoint(free(150,300));
  const {cad,length,key,input,status} = await hud(t);
  cad.hudKeydown(Object.assign(new Event("keydown"),{key:"1"}));
  input(length,"1");
  key("ArrowDown");
  assert.deepEqual(S.previewPt,{x:0,z:300});
  assert.ok(S.OX >= 56,"the refused corner is framed on the plan");
  assert.equal(drawnEnd({...free(0,300),node:3}).reason,"WALL_OVERLAP");
  assert.match(status.textContent,/existing wall/i);
  key("Enter");
  assert.equal(cad.entryOpen(),true);
  assert.equal(S.notices.at(-1),status.textContent);
  assert.equal(S.walls.length,4);
  cad.closeEntry();
});

test("the end says what it joins, and looking changes nothing", () => {
  room();
  const before = JSON.stringify([S.nodes, S.walls, S.openings]);
  const landing = ({kind,walls,x,z}) => ({kind,walls,x,z});
  assert.deepEqual(landing(drawnEnd({ ...free(0, 300), node: 3 })), { kind: "corner", walls: [3, 4], x: 0, z: 300 });
  assert.deepEqual(landing(drawnEnd(free(100, 300))), { kind: "wall", walls: [3], x: 100, z: 300 });
  assert.equal(drawnEnd(free(150, 150)).kind, "free");
  assert.equal(drawnEnd(free(280, 300)).kind, "blocked", "in the doorway");
  assert.equal(JSON.stringify([S.nodes, S.walls, S.openings]), before);
});
test("nearby corners come nearest first, without the one drawn from", () => {
  room();
  assert.deepEqual(nearbyCorners({ x: 390, z: 290 }).map(c => c.node), [2, 1, 3, 0]);
  S.drawLanding = null;
  S.drawFrom = 2;
  assert.deepEqual(nearbyCorners({ x: 390, z: 290 }).map(c => c.node), [1, 3, 0]);
});
test("an end kept above a floating card, and centred in what is left when both do not fit", async () => {
  const view = await app.load("plan_view");
  Object.assign(S, { SC: 1, OX: 0, OY: 0, CW: 800, CH: 600, planRot: 0 });
  view.ensurePointsVisible([{ x: 100, z: 100 }, { x: 100, z: 500 }], 50);
  assert.equal(S.OY, 0, "in view without a card");
  view.ensurePointsVisible([{ x: 100, z: 300 }, { x: 100, z: 500 }], 50, 200);
  assert.equal(500 * S.SC + S.OY, 400);
  view.ensurePointsVisible([{ x: 100, z: 0 }, { x: 100, z: 700 }], 50, 200);
  assert.ok(S.OY >= 50 - 1e-9 && 700 * S.SC + S.OY <= 400 + 1e-9);
});

function start(x,z,wall = {},line = "center",osnap = true) {
  seed(S);
  Object.assign(S,{tool:"wall",osnap,interiorDims:true,wallDrawDefaults:{},wallCons:[],roomCons:[],roomMeta:{}});
  Object.assign(S.walls[0],wall);
  draw.setWallDrawPreset("generic");
  draw.setWallDrawFrom(line);
  tools.wallPoint({x,z});
}

function polar(length,angle) {
  const from = S.drawLanding || S.nodes[S.drawFrom], radians = angle*Math.PI/180;
  const run = draw.wallRunForLength(S.drawFrom,length,radians);
  return {typedLength:length,x:from.x+Math.cos(radians)*run,z:from.z+Math.sin(radians)*run};
}

function compare(point,make) {
  const before = JSON.stringify([S.nodes,S.walls,S.openings,S.drawLanding,S.drawWalls,S.idc,S.wallCons]);
  const end = drawnEnd(point);
  assert.equal(JSON.stringify([S.nodes,S.walls,S.openings,S.drawLanding,S.drawWalls,S.idc,S.wallCons]),before);
  const made = make();
  if (end.kind === "blocked") {
    assert.ok(!made?.id);
    return false;
  }
  assert.ok(made?.id,JSON.stringify({point,end,made}));
  const node = S.nodes[S.drawFrom], joint = S.drawFrom;
  const parts = S.drawWalls.map(id=>geometry.wallById(id));
  tools.finishDraw();
  assert.ok(Math.hypot(node.x-end.x,node.z-end.z)<1e-6);
  const measured = parts.length === 1 ? geometry.wallClearLength(made) :
    parts.reduce((sum,w)=>sum+geometry.wallGeom(w).L,0) -
    geometry.wallCuts(made).a - geometry.wallCuts(parts.find(w=>w.b===joint)).b;
  assert.ok(Math.abs(measured-end.length)<1e-6);
  assert.equal(geometry.nodeDegree(joint) === 1,end.kind === "free");
  if (point.typedLength) assert.ok(Math.abs(end.length-point.typedLength)<1e-6,JSON.stringify({end,point,made}));
  return true;
}

test("M9. A draft joins a matching face, keeps nearby lengths free, and refuses a locked split", () => {
  for (const length of [190,195,199,200,201]) {
    start(300,200);
    const point = polar(length,-90);
    const joined = length === 195 || length === 200;
    assert.equal(drawnEnd(point).kind,joined ? "wall" : "free",JSON.stringify({point,defaults:S.wallDrawDefaults}));
    assert.ok(compare(point,()=>rooms.wallPointPolar(length,-90)));
    assert.equal(S.notices.length,0);
  }
  start(300,50,{geometry:{type:"arc",bulge:0.5}});
  const arcClear = 200 - 5*Math.sqrt(5)/2 - 2.5;
  assert.equal(drawnEnd(polar(arcClear,-90)).kind,"wall");
  assert.ok(compare(polar(arcClear,-90),()=>rooms.wallPointPolar(arcClear,-90)));
  start(300,200,{locked:true});
  assert.equal(drawnEnd(polar(200,-90)).kind,"blocked");
  assert.equal(compare(polar(200,-90),()=>rooms.wallPointPolar(200,-90)),false);
});

test("M9 and M11. The closed room joins at 290 clear and the card reads the finished face", () => {
  for (const line of ["center","interior","exterior"]) {
    room();
    draw.setWallDrawFrom(line);
    const point = polar(290,90);
    assert.equal(drawnEnd(point).kind,"wall",JSON.stringify({point,defaults:S.wallDrawDefaults}));
    assert.ok(compare(point,()=>rooms.wallPointPolar(290,90)));
    assert.equal(geometry.detectRooms().length,2);
    room();
    draw.setWallDrawFrom(line);
    const pick = free(150,300);
    if (line !== "center") assert.equal(drawnEnd(pick).length,290);
    assert.ok(compare(pick,()=>tools.wallPoint(pick)));
  }
  start(0,0);
  assert.equal(drawnEnd(polar(200,90)).z,200);
});

test("M10. Corner and unsnapped strokes cannot cover a jamb or pass through a window", () => {
  for (const [x,z,angle,length,osnap] of [[0,0,60,200,true],[50,100,-90,100,false],[50,100,-90,200,false]]) {
    start(x,z,{},"center",osnap);
    S.openings.push({id:10,wall:1,s:50,width:90,type:"window",height:120});
    const point = polar(length,angle);
    assert.equal(drawnEnd(point).kind,"blocked");
    assert.equal(compare(point,()=>rooms.wallPointPolar(length,angle)),false);
    assert.equal(S.walls.length,1);
  }
  start(300,200,{},"center",false);
  assert.equal(drawnEnd(polar(200,-90)).kind,"free");
  assert.ok(compare(polar(200,-90),()=>rooms.wallPointPolar(200,-90)));
});

test("M9/M11. Random polar and coordinate inputs agree with the committed geometry", () => {
  let state = 35719, accepted = 0, refused = 0;
  const random = () => (state = (state*1664525+1013904223)>>>0)/2**32;
  for (let i=0;i<360;i++) {
    const x = 20+random()*560, z = i%5 ? 60+random()*260 : 0;
    const line = ["center","interior","exterior"][i%3];
    const arc = i%4 === 0 ? {geometry:{type:"arc",bulge:random()-.5}} : {};
    start(x,z,{...arc,thickness:6+random()*24},line,i%7 !== 0);
    draw.setWallDrawThickness(8+random()*16);
    if (i%2) S.openings.push({id:10,wall:1,s:100+random()*400,width:90,height:205,type:"door"});
    const target = geometry.wallPointAt(S.walls[0],random()*geometry.wallGeom(S.walls[0]).L);
    const origin = S.drawLanding || S.nodes[S.drawFrom];
    const angle = Math.atan2(target.z-origin.z,target.x-origin.x)*180/Math.PI;
    const length = Math.hypot(target.x-origin.x,target.z-origin.z)+(i%3 ? random()*30-15 : 0);
    const point = i%2 ? polar(length,angle) : free(target.x,target.z);
    if (compare(point,()=>point.typedLength ? rooms.wallPointPolar(length,angle) : tools.wallPoint(point))) accepted++;
    else refused++;
  }
  assert.ok(accepted > 200 && refused > 0);
});

test("M11 and C12. Invalid coordinates and a malformed metre thickness cannot reuse the last value", async () => {
  const create = document.createElement;
  document.createElement = () => {
    const attrs = new Set();
    return Object.assign(new EventTarget(),{children:[],append(...children){this.children.push(...children);},setAttribute(){},select(){},
      toggleAttribute(key,enabled){if (enabled) attrs.add(key); else attrs.delete(key);},
      hasAttribute:key=>attrs.has(key),removeAttribute:key=>attrs.delete(key)});
  };
  try {
    const settings = units.defaultUnitSettings();
    settings.overrides.plan.unit = "m";
    units.saveUnitSettings(settings);
    const hooks = {redraw(){},keydown(){},refuse(){}};
    const field = drawEndField(hooks);
    const [x,z] = field.fields;
    x.value = "2.2";
    z.value = "1";
    x.dispatchEvent(new Event("input"));
    assert.ok(Math.abs(field.pick().x-220)<1e-6);
    assert.equal(field.pick().z,100);
    for (const value of ["","5x"]) {
      x.value = value;
      x.dispatchEvent(new Event("input"));
      assert.equal(field.invalid(),true);
      assert.equal(field.pick(),null);
    }
    const thickness = wallThicknessField(hooks);
    const caption = thickness.label.children[0];
    const {setLang} = await app.load("i18n");
    const old = caption.textContent;
    await setLang("he");
    assert.notEqual(caption.textContent,old);
    await setLang("en");
    thickness.input.value = "5x";
    thickness.input.dispatchEvent(new Event("input"));
    assert.equal(thickness.commit(),false);
    assert.equal(thickness.input.value,"5x");
    assert.ok(thickness.input.hasAttribute("aria-invalid"));
  } finally {
    units.resetAllUnitSettings();
    document.createElement = create;
  }
});

function startRectangle(x,z) {
  Object.assign(S,{tool:"rect",rectDraft:free(x,z),previewPt:free(x+400,z+300),wallCons:[],roomCons:[]});
  draw.setWallDrawFrom("interior");
  draw.setWallDrawThickness(10);
}

test("M28. A half-thickness overlap shares the host and keeps both inside sizes", async () => {
  seed(S);
  Object.assign(S,{nodes:[],walls:[],openings:[],roomMeta:{}});
  startRectangle(0,0);
  draw.setWallDrawFrom("center");
  assert.ok(rooms.rectPointTyped(350,310));
  startRectangle(345,-5);
  draw.setWallDrawFrom("center");
  assert.ok(rooms.rectPointTyped(260,305));
  const {roomMeasurements} = await app.load("room_summary");
  const faces = geometry.detectRooms();
  assert.deepEqual(faces.map(r=>roomMeasurements(S,r).interior.width).sort(),[250,340]);
  assert.deepEqual(faces.map(r=>roomMeasurements(S,r).interior.depth).sort(),[295,300]);
  assert.ok(faces[0].key.split(",").some(id=>faces[1].key.split(",").includes(id)));
  assert.equal(Math.max(...S.nodes.map(n=>n.x)),610);
});

test("M28. A room typed from any point of a neighbour's wall shares it, drawn from the inner face as by default", async () => {
  const {roomMeasurements} = await app.load("room_summary");
  // corner node, corner centre, wall centre, inner face, outer face; then under the lower wall
  for (const [x,z] of [[400,0],[405,-5],[405,100],[400,100],[410,100],[405,305],[100,305],[-5,305]]) {
    seed(S);
    Object.assign(S,{nodes:[],walls:[],openings:[],roomMeta:{}});
    startRectangle(0,0);
    assert.ok(rooms.rectPointTyped(400,300,{width:400,depth:300}));
    startRectangle(x,z);
    assert.ok(rooms.rectPointTyped(150,150,{width:150,depth:150}),`${x},${z}`);
    const faces = geometry.detectRooms();
    assert.deepEqual(faces.map(r=>roomMeasurements(S,r).interior).map(r=>[r.width,r.depth]).sort(),[[150,150],[400,300]],`${x},${z}`);
    assert.ok(faces[0].key.split(",").some(id=>faces[1].key.split(",").includes(id)) || (x===405 && z===305),`${x},${z} shares`);
  }
});

test("M35. Live edge guides measure from the aligned clear corner", async ()=>{
  seed(S);
  Object.assign(S,{nodes:[],walls:[],openings:[],roomMeta:{}});
  startRectangle(0,0);
  assert.ok(rooms.rectPointTyped(400,300,{width:400,depth:300}));
  startRectangle(405,60);
  S.previewPt = free(555,200);
  const {touchLensDistanceMap} = await app.load("plan2d/overlays");
  assert.equal(touchLensDistanceMap(0,0,true).left,150);
});

test("M36. The size card explains the blocked doorway and remains open", async t=>{
  const {cad,length,depth,key,input,read} = await hud(t);
  seed(S);
  Object.assign(S,{nodes:[],walls:[],openings:[],roomMeta:{}});
  startRectangle(0,0);
  assert.ok(rooms.rectPointTyped(400,300,{width:400,depth:300}));
  const host = S.walls.find(w=>S.nodes[w.a].x===400 && S.nodes[w.b].x===400);
  S.openings.push({id:90,wall:host.id,type:"door",width:80,s:80,height:210});
  startRectangle(405,127);
  cad.openEntry();
  input(length,"150");
  input(depth,"100");
  key("Enter");
  assert.equal(cad.entryOpen(),true);
  assert.match(read.textContent,/door|window/i);
  assert.equal(S.walls.length,4);
  cad.closeEntry();
});

test("Typing a room shows a locked cut or named relation before Create", async t=>{
  const {cad,length,depth,input,read,button} = await hud(t);
  const {ghostSpecs} = await app.load("build3d_ghost");
  for (const locked of [true,false]) {
    seed(S);
    Object.assign(S,{nodes:[],walls:[],openings:[],roomMeta:{}});
    startRectangle(0,0);
    assert.ok(rooms.rectPointTyped(400,300,{width:400,depth:300}));
    startRectangle(405,60);
    const host = S.walls[1];
    if (locked) host.locked = true;
    else S.wallCons = [{id:51,type:"equalLength",wall:host.id,ref:S.walls[3].id}];
    const before = structuredClone({nodes:S.nodes,walls:S.walls,idc:S.idc});
    cad.openEntry();
    input(length,"150");
    input(depth,"100");
    assert.equal(button("cadEntryAccept").disabled,true);
    assert.match(read.textContent,locked ? /locked/i : /equal/i);
    assert.equal(S.previewPt.roomRefused,true);
    const ghost = ghostSpecs(S,{wallDefaults:draw.resolveWallDrawDefaults(),state:S});
    assert.ok(ghost.length && ghost.every(part=>part.tone==="blocked"));
    assert.deepEqual({nodes:S.nodes,walls:S.walls,idc:S.idc},before);
    host.locked = false;
    S.wallCons = [];
    input(depth,"110");
    assert.equal(button("cadEntryAccept").disabled,false);
    assert.equal(S.previewPt.roomRefused,undefined);
    cad.closeEntry();
  }
});

test("The room follows the pointer until a size is typed, then grows to that side", async t=>{
  const {cad,length,depth,input} = await hud(t);
  seed(S);
  Object.assign(S,{nodes:[],walls:[],openings:[],roomMeta:{}});
  startRectangle(0,0);
  S.previewPt = {...S.rectDraft}; // only the first corner is down
  cad.openEntry();
  assert.equal(cad.rectFollowsPointer({x:-120,z:-90}),true);
  input(length,"200");
  input(depth,"150");
  assert.equal(cad.rectFollowsPointer({x:300,z:300}),false,"a typed size holds it still");
  assert.ok(S.previewPt.x<0 && S.previewPt.z<0);
  tools.setTool("select");
  assert.equal(cad.entryOpen(),false,"the bar closes with the tool");
});

test("M29. A partial attachment holds all three pieces at their own measured sizes", () => {
  seed(S,300);
  startRectangle(60,0);
  Object.assign(S.walls[0],draw.resolveWallDrawDefaults(),{dimUser:1,lock:true});
  assert.ok(rooms.rectPointTyped(140,250));
  const pieces = S.walls.filter(w=>S.nodes[w.a].z===0 && S.nodes[w.b].z===0);
  assert.equal(pieces.length,3);
  for (const w of pieces) {
    assert.equal(w.dimUser,1);
    assert.equal(w.lock,true);
    assert.equal(w.lockClearL,geometry.wallClearLength(w));
  }
});

test("M34. Changing units mid-entry preserves the rectangle in centimetres", async t => {
  const {cad,length,depth,input,key} = await hud(t);
  t.after(()=>units.resetAllUnitSettings());
  seed(S);
  Object.assign(S,{nodes:[],walls:[],openings:[],roomMeta:{}});
  startRectangle(0,0);
  cad.openEntry();
  input(length,"400");
  input(depth,"300");
  const settings = units.defaultUnitSettings();
  settings.overrides.rooms.unit = "m";
  units.saveUnitSettings(settings);
  cad.applyLangLabels();
  assert.deepEqual([Number(length.value),Number(depth.value)],[4,3]);
  input(length,"4.1234");
  settings.overrides.rooms.unit = "ft";
  units.saveUnitSettings(settings);
  cad.applyLangLabels();
  key("Enter");
  const {roomMeasurements} = await app.load("room_summary");
  const interior = roomMeasurements(S,geometry.detectRooms()[0]).interior;
  assert.ok(Math.abs(interior.width-412.34)<0.001);
  assert.equal(interior.depth,300);
});

test("C24. Invalid thickness disables Create and Cancel clears the pending value", async t => {
  const {cad,length,depth,input,button,thickness} = await hud(t);
  seed(S);
  startRectangle(0,0);
  cad.openEntry();
  input(length,"400");
  input(depth,"300");
  input(thickness,"123");
  const disabled = button("cadEntryAccept").disabled;
  button("cadEntryCancel").onclick();
  startRectangle(0,0);
  cad.openEntry();
  assert.equal(disabled,true);
  assert.equal(Number(thickness.value),10);
  button("cadEntryCancel").onclick();
});

test("C24. A stale adjustment button cannot accept invalid thickness", async t => {
  const {cad,length,depth,key,input,read,thickness} = await hud(t);
  seed(S,395);
  startRectangle(0,0);
  Object.assign(S.walls[0],draw.resolveWallDrawDefaults());
  cad.openEntry();
  input(length,"400");
  input(depth,"300");
  key("Enter");
  const accept = read.children.filter(el=>el.type==="button").at(-1);
  assert.ok(accept,read.textContent);
  input(thickness,"-2");
  accept.onclick();
  assert.equal(S.walls.length,1);
  assert.ok(cad.entryOpen());
  cad.closeEntry();
});

test("M28. A thicker partition keeps its doorway, size, type and hold", async () => {
  seed(S);
  Object.assign(S,{nodes:[],walls:[],openings:[],roomMeta:{}});
  startRectangle(0,0);
  draw.setWallDrawFrom("center");
  draw.setWallDrawThickness(20);
  assert.ok(rooms.rectPointTyped(360,320));
  const host = S.walls[1];
  host.dimUser = 1;
  S.openings.push({id:90,wall:host.id,type:"door",s:155,width:80,height:205});
  startRectangle(360,50);
  draw.setWallDrawFrom("center");
  assert.ok(rooms.rectPointTyped(260,220));
  const {roomMeasurements} = await app.load("room_summary");
  const faces = geometry.detectRooms();
  assert.deepEqual(faces.map(r=>roomMeasurements(S,r).interior.width).sort(),[250,340]);
  const parts = S.walls.filter(w=>S.nodes[w.a].x===360 && S.nodes[w.b].x===360);
  assert.equal(parts.length,3);
  for (const part of parts) {
    assert.equal(part.dimUser,1);
    assert.equal(part.wallTypeId,host.wallTypeId);
    assert.equal(part.thickness,20);
    assert.equal(part.lockClearL,geometry.wallClearLength(part));
  }
  const door = S.openings[0];
  assert.equal(geometry.wallPointAt(geometry.wallById(door.wall),door.s).z,155);
});

test("M46. Click, Enter and Create use the same typed rectangle", async t=>{
  const {cad,length,depth,input,key,button} = await hud(t);
  const {roomMeasurements} = await app.load("room_summary");
  for (const finish of [()=>app.drag(500,400),()=>key("Enter"),()=>button("cadEntryAccept").onclick()]) {
    seed(S);
    Object.assign(S,{nodes:[],walls:[],openings:[],roomMeta:{}});
    startRectangle(100,100);
    cad.openEntry();
    input(length,"200");
    input(depth,"150");
    app.pointer("pointermove",500,400);
    finish();
    assert.deepEqual(roomMeasurements(S,geometry.detectRooms()[0]).interior,{width:200,depth:150});
    cad.closeEntry();
  }
});

test("M47. Both rectangle tools require a fresh first corner after switching", async t=>{
  const {cad,length,depth,input} = await hud(t);
  for (const next of ["slabvoid","rect"]) {
    seed(S);
    startRectangle(100,100);
    S.tool = next==="rect" ? "slabvoid" : "rect";
    S.rectPress = {pointerId:1,x:100,y:100};
    cad.openEntry();
    input(length,"200");
    input(depth,"150");
    tools.setTool(next);
    assert.deepEqual([S.rectDraft,S.previewPt,S.rectPress],[null,null,null]);
    app.drag(400,350);
    assert.ok(S.rectDraft);
    assert.equal(S.walls.length,1);
    tools.setTool("select");
  }
});

test("M60. Changing the wall type, thickness or reference refits a typed room before Enter",async t=>{
  const {cad,length,depth,input,key,thickness,read,button} = await hud(t);
  const {roomMeasurements} = await app.load("room_summary");
  const {roomDraftBounds} = await app.load("commands/room_create");
  for (const change of ["type","thickness","reference"]) {
    seed(S);
    Object.assign(S,{nodes:[],walls:[],wallCons:[],roomCons:[],wallDrawDefaults:{},tool:"rect",rectDraft:free(0,0),previewPt:null});
    draw.setWallDrawPreset("interior");
    cad.openEntry();
    input(length,"400");
    input(depth,"300");
    const old = S.previewPt, oldText = read.textContent;
    if (change==="type") draw.setWallDrawPreset("exterior");
    if (change==="thickness") {
      input(thickness,"");
      assert.equal(button("cadEntryAccept").disabled,true);
      input(thickness,"20");
      assert.equal(button("cadEntryAccept").disabled,false);
    }
    if (change==="reference") draw.setWallDrawFrom("center");
    const spec = draw.resolveWallDrawDefaults(), point = S.previewPt;
    assert.notEqual(point,old);
    assert.equal(Number(thickness.value),spec.thickness);
    assert.deepEqual([length.value,depth.value],["400","300"]);
    const fresh = roomDraftBounds(S,S.rectDraft,{x:point.x,z:point.z},spec,point.roomInside);
    assert.deepEqual(point.roomPreview,fresh);
    assert.equal(fresh.outsideWidth,400+2*spec.thickness);
    if (change!=="reference") assert.notEqual(read.textContent,oldText);
    assert.equal(point.x,change==="type"?458:change==="reference"?412:400);
    assert.equal(S.walls.length,0);
    key("Enter");
    assert.deepEqual(roomMeasurements(S,geometry.detectRooms()[0]).interior,{width:400,depth:300});
    assert.ok(S.walls.every(w=>w.thickness===spec.thickness));
    assert.equal(Math.max(...S.nodes.map(n=>n.x)),fresh.x1);
  }
});

test("M60. A pointer trial refits immediately even while the resting timer is pending",async t=>{
  const {cad,input,length} = await hud(t);
  seed(S);
  Object.assign(S,{nodes:[],walls:[],wallDrawDefaults:{},gsnap:false,osnap:false,SC:1,OX:0,OY:0,planRot:0});
  tools.setTool("rect");
  draw.setWallDrawPreset("interior");
  app.drag(100,100);
  app.pointer("pointermove",500,400);
  assert.ok(S.previewPt.roomPending);
  draw.setWallDrawPreset("exterior");
  assert.equal(S.previewPt.roomPreview.outsideWidth,400);
  input(length,"400");
  draw.setWallDrawFrom("interior");
  assert.equal(S.previewPt.roomPreview.width,400);
  input(length,"");
  draw.setWallDrawThickness(20);
  assert.equal(S.previewPt.roomPreview.outsideWidth,440);
  assert.ok(cad.rectFollowsPointer({x:550,z:450}));
  app.drag(500,400);
  assert.equal(S.walls.length,4);
});

test("M62. First-click jitter leaves both fields empty and click-click placement live",async t=>{
  const {cad,length,depth} = await hud(t);
  for (const pointerType of ["mouse","touch","pen"]) for (const tool of ["rect","slabvoid"]) {
    for (const jitter of [3,12]) {
      seed(S);
      Object.assign(S,{nodes:[],walls:[],slabOpenings:[],gsnap:false,osnap:false,wallDrawDefaults:{},SC:1,OX:0,OY:0,planRot:0});
      tools.setTool(tool);
      draw.setWallDrawFrom("interior");
      const extra = {pointerType};
      app.drag(100,100,100,100+jitter,extra);
      assert.ok(S.rectDraft,pointerType+" "+tool);
      assert.deepEqual([length.value,depth.value],["",""]);
      assert.equal(cad.finishTypedRectangle(),false);
      app.pointer("pointermove",300,250,extra);
      assert.deepEqual([S.previewPt.x,S.previewPt.z],[300,250]);
      app.drag(300,250,300,250,extra);
      assert.equal(S.rectDraft,null);
      assert.equal(tool==="rect"?geometry.detectRooms().length:S.slabOpenings.length,1);
    }
  }
});

test("M55. The planner cannot split a locked wall at an off-line node",()=>{
  seed(S,300);
  S.walls[0].locked = true;
  S.nodes.push({x:150,z:50});
  assert.equal(app.wall.splitWallAt(S.walls[0],150,2),null);
  assert.equal(S.walls.length,1);
});

test("M51, M52. The HUD gives the available size on a miss, then measures both actual outer faces",async t=>{
  const {cad,length,depth,input,button,read}=await hud(t);
  seed(S);
  Object.assign(S,{nodes:[],walls:[],roomMeta:{}});
  startRectangle(0,0);
  assert.ok(rooms.rectPointTyped(400,300));
  startRectangle(600,0);
  draw.setWallDrawThickness(20);
  assert.ok(rooms.rectPointTyped(400,300));
  startRectangle(405,80);
  cad.openEntry();
  input(depth,"100");
  for (const width of ["169","171"]) {
    input(length,width);
    assert.match(read.textContent,/170/);
    assert.equal(button("cadEntryAccept").disabled,true);
    app.drag(750,450);
    assert.equal(geometry.detectRooms().length,2);
  }
  input(length,"170");
  assert.match(read.textContent,/170.*100.*200.*120/);
  assert.equal(button("cadEntryAccept").disabled,false);
  button("cadEntryAccept").onclick();
  assert.equal(geometry.detectRooms().length,3);
});

test("C41. Only a resting pointer receives a checked room, and a changed tool cancels the check",async()=>{
  seed(S);
  Object.assign(S,{SC:1,OX:0,OY:0,planRot:0,gsnap:false});
  startRectangle(100,0);
  S.walls[0].locked=true;
  app.pointer("pointermove",270,140);
  assert.equal(S.previewPt.roomPending,true);
  await new Promise(resolve=>setTimeout(resolve,110));
  assert.equal(S.previewPt.roomPreview.reason,"HOST_WALL_LOCKED");
  app.pointer("pointermove",300,190);
  const p=S.previewPt;
  tools.setTool("slabvoid");
  await new Promise(resolve=>setTimeout(resolve,110));
  assert.equal(p.roomPreview,undefined);
  assert.equal(S.previewPt,null);
  tools.setTool("select");
});

test("A reopened legacy neighbour keeps its name, door, held furniture and an exact Undo",async()=>{
  seed(S);
  Object.assign(S,{nodes:[],walls:[],roomMeta:{},items:[],openings:[]});
  startRectangle(0,0);
  assert.ok(rooms.rectPointTyped(400,300));
  const host=S.walls[1];
  for (const w of S.walls) {delete w.loc;w.datum="interior";}
  const oldKey=geometry.detectRooms()[0].key;
  S.roomMeta[oldKey].name="Study";
  S.openings.push({id:90,wall:host.id,s:251,type:"door",width:70,height:200});
  S.items.push({id:91,type:"chair",x:435,z:202,w:50,d:40,h:80,rot:0,hold:{wall:host.id,side:-1,gap:0}});
  await app.ui.applyData(app.ui.serialize());
  app.history.resetSharedDocumentHistory();
  const snapshot=()=>JSON.parse(JSON.stringify({nodes:S.nodes,walls:S.walls,openings:S.openings,items:S.items,
    roomMeta:S.roomMeta,wallCons:S.wallCons,roomCons:S.roomCons,idc:S.idc}));
  const before=snapshot();
  startRectangle(400,60);
  draw.setWallDrawFrom("center");
  const {roomDraftBounds}=await app.load("commands/room_create");
  const preview=roomDraftBounds(S,S.rectDraft,{x:550,z:160},draw.resolveWallDrawDefaults());
  assert.ok(tools.commitRectFromTo(S.rectDraft,{x:550,z:160}));
  tools.setTool("select");
  const {roomMeasurements}=await app.load("room_summary");
  const found=geometry.detectRooms();
  assert.equal(found.length,2);
  assert.ok(found.some(r=>S.roomMeta[r.key]?.name==="Study"));
  const added=found.find(r=>S.roomMeta[r.key]?.name!=="Study");
  assert.deepEqual(roomMeasurements(S,added).interior,{width:preview.width,depth:preview.depth});
  const o=S.openings[0];
  assert.equal(o.width,70);
  assert.equal(geometry.wallPointAt(geometry.wallById(o.wall),o.s).z,251);
  assert.equal(S.items[0].hold.wall,o.wall);
  assert.equal(S.items[0].z,202);
  assert.ok(app.history.undo());
  assert.deepEqual(snapshot(),before);
  assert.equal(app.history.undoSummary().exact,true);
});

test("Outline first, type five rooms, reconcile, then Undo and Redo every division",async()=>{
  const {roomMeasurements}=await app.load("room_summary");
  seed(S);
  Object.assign(S,{nodes:[],walls:[],roomMeta:{},items:[],openings:[]});
  startRectangle(0,0);
  draw.setWallDrawThickness(20);
  assert.ok(rooms.rectPointTyped(1100,800));
  const reconcile=()=>geometry.reconcileRoomMeta(geometry.detectRooms());
  const key=reconcile()[0].key;
  const original={name:"Home",roomType:"living",floorTex:"parquet",hid:S.roomMeta[key].hid};
  Object.assign(S.roomMeta[key],original);
  S.roomCons.push({id:80,type:"roomArea",mode:"min",value:83,room:key});
  S.openings.push({id:90,wall:S.walls[0].id,s:530,type:"door",width:80,height:210});
  S.items.push({id:91,type:"chair",x:510,z:30,w:50,d:40,h:80,rot:0,hold:{wall:S.walls[0].id,side:1,gap:10}});
  app.history.resetSharedDocumentHistory();
  const snapshot=()=>JSON.parse(JSON.stringify({nodes:S.nodes,walls:S.walls,openings:S.openings,items:S.items,
    roomMeta:S.roomMeta,wallCons:S.wallCons,roomCons:S.roomCons,idc:S.idc}));
  const steps=[snapshot()];
  const start=(x,z)=>Object.assign(S,{tool:"rect",rectDraft:free(x,z),previewPt:free(x+200,z+200)});
  draw.setWallDrawThickness(10);
  for (const [name,x,z,width,depth] of [["Bedroom 1",0,0,340,310],["Bedroom 2",340,0,340,310],
      ["Bathroom",690,0,160,310],["Safe room",860,0,230,310],["Corridor",0,310,1100,120]]) {
    start(x,z);
    assert.ok(rooms.rectPointTyped(width,depth,{width,depth}),name);
    const found=reconcile();
    assert.equal(found.length,steps.length+1,name);
    const remainder=found.find(r=>S.roomMeta[r.key]?.hid===original.hid);
    for (const [field,value] of Object.entries(original)) assert.equal(S.roomMeta[remainder.key][field],value);
    assert.equal(S.roomCons[0].room,remainder.key);
    const child=found.find(r=>roomMeasurements(S,r).interiorBounds?.x0===(x?x+10:0) &&
      roomMeasurements(S,r).interiorBounds.z0===(z?z+10:0));
    assert.deepEqual(roomMeasurements(S,child).interior,{width,depth},name);
    assert.equal(S.roomMeta[child.key].name,"");
    if (name==="Bedroom 2") assert.ok(child.key.split(",").includes(String(S.openings[0].wall)));
    assert.equal(S.openings[0].wall,S.items[0].hold.wall);
    assert.equal(S.items[0].x,510);
    assert.equal(geometry.wallPointAt(geometry.wallById(S.openings[0].wall),S.openings[0].s).x,530);
    steps.push(snapshot());
  }
  const {roomConSatisfied}=await app.load("room_cons");
  assert.equal(roomConSatisfied(S.roomCons[0]),false);
  start(0,440);
  const {prepareRoomCreate}=await app.load("commands/room_create");
  assert.equal(prepareRoomCreate({...draw.resolveWallDrawDefaults(),from:S.rectDraft,to:{x:1100,z:800},
    inside:{width:1100,depth:350}},{state:S}).reason,"ROOM_EXISTS");
  tools.setTool("select");
  for (let i=steps.length-2;i>=0;i--) {
    assert.ok(app.history.undo());
    assert.deepEqual(snapshot(),steps[i],"Undo "+i);
    assert.equal(app.history.undoSummary().exact,true);
  }
  for (let i=1;i<steps.length;i++) {
    assert.ok(app.history.redo());
    reconcile();
    assert.deepEqual(snapshot(),steps[i],"Redo "+i);
  }
});

test("Division uses the same resting ghost, typed click, Enter and Create",async t=>{
  const {cad,length,depth,input,key,button}=await hud(t);
  const {roomMeasurements}=await app.load("room_summary");
  for (const finish of [()=>app.drag(500,400),()=>key("Enter"),()=>button("cadEntryAccept").onclick()]) {
    seed(S);
    Object.assign(S,{nodes:[],walls:[],openings:[],items:[],roomMeta:{},SC:1,OX:0,OY:0,planRot:0,gsnap:false});
    startRectangle(0,0);
    draw.setWallDrawThickness(20);
    assert.ok(rooms.rectPointTyped(800,600));
    startRectangle(0,0);
    app.pointer("pointermove",260,220);
    await new Promise(resolve=>setTimeout(resolve,110));
    assert.equal(S.previewPt.roomPreview.width,260);
    assert.equal(S.previewPt.roomPreview.depth,220);
    cad.openEntry();
    input(length,"260");
    input(depth,"220");
    app.pointer("pointermove",500,400);
    finish();
    const found=geometry.detectRooms();
    assert.equal(found.length,2);
    assert.deepEqual(found.map(r=>roomMeasurements(S,r).interior).filter(Boolean),[{width:260,depth:220}]);
    cad.closeEntry();
  }
});

test("M59. Wall centre entry keeps 150 between the actual axes in preview and on Enter",async t=>{
  const {cad,length,depth,input,button,read,key}=await hud(t);
  seed(S);
  Object.assign(S,{nodes:[{x:400,z:0},{x:400,z:400}],walls:[{id:1,a:0,b:1,thickness:20,height:270}],openings:[],roomMeta:{}});
  startRectangle(400,60);
  draw.setWallDrawFrom("center");
  cad.openEntry();
  button("cadRectBasis").onclick();
  input(length,"150");
  input(depth,"100");
  assert.match(read.textContent,/135.*90.*165.*110/);
  assert.equal(S.previewPt.roomPreview.x1,550);
  key("Enter");
  const [room]=geometry.detectRooms();
  assert.equal(Math.max(...S.nodes.map(n=>n.x)),550);
  assert.deepEqual((await app.load("room_summary")).roomMeasurements(S,room).interior,{width:135,depth:90});
});

test("M65. The size card explains which corner must move instead of offering an unusable width",async t=>{
  const {cad,length,depth,input,button,read}=await hud(t);
  seed(S);
  Object.assign(S,{nodes:[],walls:[],roomMeta:{}});
  startRectangle(0,0);
  assert.ok(rooms.rectPointTyped(400,300));
  startRectangle(15,0);
  cad.openEntry();
  input(length,"150");
  input(depth,"300");
  assert.match(read.textContent,/starting corner.*existing wall/i);
  assert.doesNotMatch(read.textContent,/165/);
  assert.equal(button("cadEntryAccept").disabled,true);
  assert.equal(geometry.detectRooms().length,1);
  cad.closeEntry();
});
