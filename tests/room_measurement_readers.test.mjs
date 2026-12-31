import test, { after } from "node:test";
import assert from "node:assert/strict";
import { editApp } from "./helpers/edit_app.mjs";

const app = await editApp();
after(app.close);
const { S, load, geometry: { detectRooms }, ui } = app;
const { activeFloorArea } = await load("area_snapshot");
const { sheetSnapshot } = await load("drawing_snapshot");
const { beginEraseStroke, strokeErase } = await load("interaction/gesture_helpers");
const { t } = await load("i18n");
const { roomClearArea, floorClearAreas } = await load("room_area");
const { planForCodeCheck } = await load("code_check_plan");
const { checkCode } = await load("code_check");
const { auditApartment } = await load("apartment_rules");
const { openProjectReport } = await load("quant/ui_report");
const { roomMinDim } = await load("room_cons");
const { roomFacts } = await load("quant/facts");
const { roomQuantities } = await load("quant/finishes");
const { DEFAULT_SETTINGS: settings } = await load("quant/settings");
const { quantitiesCSV, roomScheduleCSV } = await load("quant/report");
const { estimateProject, estimateCSV } = await load("quant/estimate");
const { setLang } = await load("i18n");

function reset() {
  Object.assign(S, {nodes:[],walls:[],roomMeta:{},items:[],openings:[],slabOpenings:[],roomCons:[],wallCons:[],idc:60,sel:null});
}
function loop(points, name, roomType = "bedroom") {
  const n = S.nodes.length;
  const ids = points.map(([x,z],i) => {
    const id = n+i+1;
    S.nodes.push({x,z});
    S.walls.push({id,a:n+i,b:n+(i+1)%points.length,height:250,thickness:10});
    return id;
  });
  S.roomMeta[ids.join(",")] = {name,roomType,floor:"tile"};
  return ids.join(",");
}
const rect = (x,z,w,d,...meta) => loop([[x,z],[x+w,z],[x+w,z+d],[x,z+d]],...meta);
function nested(x=195,z=145,w=410,d=310) {
  reset();
  const hall = rect(-5,-5,810,610,"Hall");
  return [hall,rect(x,z,w,d,"Studio")];
}
const windowAt = wall => ({id:30+wall,wall,type:"window",s:210,width:200,height:160,sill:90});
const storeys = () => [{rooms:roomFacts(S),scene:S}];
const measure = key => {
  const rooms = detectRooms(), find = rows => rows.find(r=>r.key===key);
  return [find(activeFloorArea().entries).area, find(planForCodeCheck().rooms).area,
    roomClearArea(S,find(rooms)).area, find(roomFacts(S)).areaM2];
};

function adjacent(shared) {
  reset();
  const first = rect(0,0,500,400,"Main","masterBedroom");
  Object.assign(S.walls[1],shared);
  S.nodes.push({x:1000,z:0},{x:1000,z:400});
  for (const [a,b] of [[1,4],[4,5],[5,2]])
    S.walls.push({id:S.walls.length+1,a,b,height:250,thickness:10});
  return first;
}

test("M105 the sheet clips the union of floor openings to each living trace", () => {
  const cut = {id:31,x:200,z:200,w:200,d:100};
  function check(cuts,expected) {
    S.slabOpenings = cuts;
    const actual = sheetSnapshot().area.m2;
    assert.ok(Math.abs(actual-expected)<1e-8,actual+" vs "+expected);
  }
  adjacent({});
  check([],38.22);
  check([cut],36.22);
  for (const shared of [{kind:"roomDivider"},{kind:"half"},{phase:"demolition"}]) {
    adjacent(shared);
    check([],40);
    check([cut],38);
    check([{...cut,x:500,rot:31}],38);
    check([{...cut,x:0,rot:31}],39);
    check([cut,{...cut,id:32,x:300}],37);
  }
  reset();
  rect(0,0,800,600,"Hall");
  const studio = rect(200,150,400,300,"Studio");
  S.walls[0].kind = "half";
  check([{...cut,z:300}],46);
  S.roomMeta[studio].roomType = "balcony";
  check([],36);
  check([{...cut,x:400,z:300}],36);
  check([{...cut,z:300,rot:28}],35);
});

test("C65 the saved island edge sets the clear width regardless of wall order", () => {
  for (const first of [true,false]) {
    reset();
    const hall = rect(0,0,800,600,"Hall");
    rect(200,150,400,300,"Studio");
    const old = {...S.walls[4],id:9,phase:"demolition",thickness:40};
    S.walls.splice(first ? 0 : S.walls.length,0,old);
    assert.ok(detectRooms().find(r=>r.key===hall).holeWallIds[0].includes("5"));
    assert.equal(roomMinDim(hall),140);
    assert.equal(planForCodeCheck().rooms.find(r=>r.key===hall).width,140);
  }
});

test("C66 unknown bedroom areas retain width checks without any area shortfall", () => {
  const main = adjacent({kind:"roomDivider"});
  const bedroom = planForCodeCheck().rooms.find(r=>r.key===main);
  assert.equal(bedroom.areaEstimated,true);
  const rules = room => checkCode({rooms:[{...room,width:190}]},"uk-eng-ndss").findings.map(f=>f.rule);
  for (const room of [bedroom,{...bedroom,areaEstimated:false,area:null}]) {
    assert.deepEqual(rules(room).sort(),["areaUnresolved","escapeMinArea","mainBedroomMinWidth"]);
    assert.deepEqual(rules({...room,type:"bedroom"}).sort(),["areaUnresolved","escapeMinArea","singleBedroomMinWidth"]);
  }
  assert.ok(rules({...bedroom,areaEstimated:false,area:0}).includes("doubleBedroomMinArea"));
});

test("C67 the eraser announces a merge on either side of an island or a shared partition", () => {
  for (const id of [2,5,1]) {
    if (id===2) adjacent({});
    else nested();
    Object.assign(S,{lockStruct:false,workSet:"all",notices:[],tool:"erase"});
    beginEraseStroke();
    strokeErase({kind:"wall",ref:S.walls.find(w=>w.id===id)});
    assert.equal(detectRooms().length,1);
    assert.equal(S.notices.includes(t("rp_merged")),id!==1,"wall "+id+" "+S.notices);
  }
});

test("M88 a shared window serves neither bedroom for escape, light or ventilation", () => {
  const [hall,studio] = nested(75,75,650,450);
  S.openings = [windowAt(5)];
  const plan = planForCodeCheck();
  assert.deepEqual(plan.rooms.map(r=>r.windows.map(w=>w.id)),[[35],[35]]);
  const checks = id => checkCode(plan,id).findings;
  assert.deepEqual(checks("us-irc-2021").filter(f=>f.rule==="escapeMinArea").map(f=>f.actual),[0,0]);
  for (const profile of ["il","us-irc-2021","de-mbo"])
    assert.deepEqual(checks(profile).filter(f=>f.rule==="glazingRatio").map(f=>f.actual),[0,0]);
  assert.deepEqual(auditApartment().violations.filter(v=>v.rule==="daylight").map(v=>v.room),[hall,studio]);
  S.openings.push(windowAt(1));
  const mixed = planForCodeCheck();
  assert.deepEqual(mixed.rooms.map(r=>r.windows.map(w=>w.exterior)),[[false,true],[false]]);
  assert.deepEqual(checkCode(mixed,"us-irc-2021").findings.filter(f=>f.rule==="escapeMinArea")
    .map(f=>[f.roomKey,f.itemId]),[[hall,31],[studio,undefined]]);
  S.roomMeta[studio].noRoom = true;
  S.openings.pop();
  assert.ok(checkCode(planForCodeCheck(),"us-irc-2021").findings.some(f=>f.rule==="escapeMinArea" && f.actual===0));
});

test("M95 width checks use the clear space between boundaries, including offset islands", () => {
  for (const [x,width] of [[75,70],[42,37]]) {
    const [hall] = nested(x,75,650,450);
    const plan = planForCodeCheck();
    assert.equal(roomMinDim(hall),width);
    assert.equal(plan.rooms.find(r=>r.key===hall).width,width);
    assert.equal(checkCode(plan,"il").findings.find(f=>f.rule==="habitableMinWidth" && f.roomKey===hall)?.actual,width);
  }
});

test("M88 an opening towards an outdoor room still serves the indoor room", () => {
  const [hall,studio] = nested();
  S.roomMeta[studio].roomType = "balcony";
  S.openings = [windowAt(5)];
  const plan = planForCodeCheck();
  assert.deepEqual(plan.rooms.map(r=>r.windows[0].exterior),[true,false]);
  const escape = checkCode(plan,"us-irc-2021").findings.find(f=>f.rule==="escapeMinArea");
  assert.deepEqual([escape.roomKey,escape.itemId,escape.severity],[hall,35,"info"]);
});

test("C55 unsupported walls only affect the floor they reach and their immediate neighbours", () => {
  const [hall,studio] = nested();
  const closet = rect(300,200,200,200,"Closet");
  assert.deepEqual(measure(hall),Array(4).fill(34.56));
  for (const kind of ["half","railing"]) {
    S.walls[8].kind = kind;
    assert.deepEqual(measure(hall),Array(4).fill(34.56));
    assert.deepEqual(measure(studio),Array(4).fill(null));
    assert.equal(roomClearArea(S,detectRooms().find(r=>r.key===closet)).area,null);
  }
  S.walls[4].kind="half";
  assert.deepEqual(measure(hall),Array(4).fill(null));
});

test("C55 a curved partition wholly behind the immediate boundary cannot change the outer floor", () => {
  const [hall] = nested();
  S.nodes.push({x:300,z:250},{x:500,z:250});
  S.walls.push({id:9,a:8,b:9,thickness:10,height:250,bulge:0.3});
  assert.deepEqual(measure(hall),Array(4).fill(34.56));
  S.nodes[8].x=100;
  assert.deepEqual(measure(hall),Array(4).fill(null));
});

test("M93 a fully cut floor stays zero through checks, finish quantities, CSV and pricing", async () => {
  const [,studio] = nested();
  await setLang("en");
  for (const cuts of [[{x:400,z:300,w:400,d:300}], [{x:300,z:300,w:220,d:320},{x:500,z:300,w:220,d:320}]]) {
    S.slabOpenings = cuts;
    assert.deepEqual(measure(studio),[0,0,0,0]);
    assert.equal(floorClearAreas(S,detectRooms()).entries.find(r=>r.key===studio).area,0);
    const rows = storeys(), room = rows[0].rooms.find(r=>r.key===studio);
    const n = roomQuantities(room,settings);
    assert.deepEqual([room.reference,room.volumeM3,n.floorNet,n.floorWithWaste,n.tiles],[false,0,0,0,0]);
    assert.match(quantitiesCSV(rows,settings),/"Studio","0","0","0"/);
    assert.match(roomScheduleCSV(rows),/"Studio","0"/);
    const result = estimateProject({storeys:[{scene:S,rooms:[room]}],settings});
    assert.ok(!result.unresolved && !result.lines.some(l=>l.category==="floor"));
  }
});

test("M93 balcony orders keep estimated quantities identifiable, including overlapping slab cuts", async () => {
  for (const kind of ["half","railing"]) {
    reset();
    const key = rect(-5,-5,410,310,"Balcony","balcony");
    S.walls[1].kind=kind;
    assert.equal(roomFacts(S)[0].areaM2,12.71);
    const uncut = planForCodeCheck();
    assert.deepEqual([uncut.rooms[0].area,uncut.rooms[0].areaEstimated],[12,true]);
    assert.deepEqual(checkCode(uncut,"il").findings,[]);
    const indoor = checkCode({rooms:[{...uncut.rooms[0],type:"bedroom"}]},"il");
    assert.ok(indoor.findings.some(f=>f.rule==="areaUnresolved"));
    assert.ok(!indoor.findings.some(f=>f.rule==="studioMinArea"));
    assert.deepEqual(indoor.findings.filter(f=>f.rule==="glazingRatio").map(f=>[f.kind,f.actual]),[["area",0]]);
    S.slabOpenings = [{x:200,z:150,w:100,d:100},{x:220,z:150,w:40,d:40}];
    assert.deepEqual(measure(key),[null,null,null,11.71]);
    const rows = storeys(), room = rows[0].rooms[0];
    assert.equal(roomQuantities(room,settings).estimated,true);
    for (const [lang,label] of [["en","Estimated"],["he","משוער"]]) {
      await setLang(lang);
      const csv = quantitiesCSV(rows,settings).split("\r\n")[1].split(",");
      for (const cell of csv.slice(2,5)) assert.ok(cell.includes(label),cell);
      assert.ok(roomScheduleCSV(rows).includes(label));
      const estimate = estimateProject({storeys:rows,settings});
      assert.ok(estimate.lines.find(l=>l.category==="floor").label.includes(label));
      assert.ok(estimateCSV(estimate).includes(label));
    }
  }
  await setLang("en");
});

test("ordinary axis plans retain their measured areas and geometry through a save and reopen", async () => {
  for (const [name,want] of [["Room",11.31],["L",9.31],["Balcony",11.31],["Slab",10.31]]) {
    reset();
    const key = name==="L" ? loop([[0,0],[400,0],[400,200],[200,200],[200,300],[0,300]],name)
      : rect(0,0,400,300,name,name==="Balcony"?"balcony":"bedroom");
    if (name==="Slab") S.slabOpenings=[{id:22,x:200,z:150,w:100,d:100,rot:0}];
    const coordinates = () => S.nodes.map(({x,z})=>[x,z]);
    const before = coordinates();
    assert.deepEqual(measure(key),Array(4).fill(want));
    await ui.applyData(ui.serialize());
    assert.deepEqual(coordinates(),before);
    assert.deepEqual(measure(key),Array(4).fill(want));
  }
});

// Exercise the actual report tables with only DOM construction stubbed.
test("M93 the report labels estimates in the priced line and the finish quantities", async t => {
  reset();
  rect(0,0,400,300,"Balcony","balcony");
  S.walls[0].kind="railing";
  await setLang("en");
  const tables = [];
  class Element extends EventTarget {
    children = [];
    append(...nodes) { this.children.push(...nodes); }
    appendChild(node) { this.append(node); return node; }
    prepend(node) { this.children.unshift(node); }
    add(node) { this.append(node); }
    setAttribute() {}
    remove() {}
    showModal() {}
    createTHead() { return this.appendChild(new Element()); }
    createTBody() { tables.push(this); return this; }
    createTFoot() { return new Element(); }
    insertRow() { return this.appendChild(new Element()); }
    insertCell() { return this.appendChild(new Element()); }
  }
  const old = {Node:globalThis.Node,Option:globalThis.Option,document};
  t.after(()=>Object.assign(globalThis,old));
  const body = new Element();
  Object.assign(globalThis,{Node:Element,Option:Element,document:{body,createElement:()=>new Element(),
    getElementById:id=>body.children.findLast(node=>node.id===id)}});
  const rows = tab => {
    openProjectReport(tab);
    return tables.at(-1).children.slice(1).map(tr=>tr.children.map(td=>td.children[0]?.textContent));
  };
  assert.ok(rows("Cost").some(row=>row[1]?.includes("Estimated") && row[2]==="13.20"));
  assert.deepEqual(rows("Qty")[0].slice(2,5),["12.00 (Estimated)","13.20 (Estimated)","37 (Estimated)"]);
});
