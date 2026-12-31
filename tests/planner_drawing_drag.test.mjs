import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { editApp, seed } from "./helpers/edit_app.mjs";

const app = await editApp({
  realSelection: true,
  sourceOf(url) {
    const text = readFileSync(new URL(url), "utf8");
    return url.endsWith("/js/ui_tree.js") ? text + "\nexport { offerNewRooms };" : text;
  },
});
const { S, interaction, geometry, history, load, drag, pointer } = app;
const { ensureWallTypes } = await load("wall_types");
const { planIndex } = await load("spatial_index");
const input = await load("planner_input");
const { ensureMEP } = await load("mep");
const { pointInPolyR } = await load("interaction/hit_test");
test.after(app.close);

function blank() {
  input.setPlannerInputView(null);
  seed(S);
  Object.assign(S, {
    nodes: [], walls: [], markers: [], wallCons: [], roomCons: [], slabOpenings: [], acceptedAngles: {},
    SC: 1, OX: 0, OY: 0, CW: 800, CH: 600, planRot: 0, workSet: "all", tool: "select",
    action: null, gsnap: true, interiorDims: true, wallDrawDefaults: { thickness: 10 }, snapStrength: 1,
    rectDraft: null, previewPt: null, wallPress: null, rectPress: null, roomStamp: null, roomGhost: null,
  });
  S.workspace.floors = [];
  Object.assign(ensureMEP(), { nodes: [], runs: [], route: null });
  ensureWallTypes(S);
  planIndex.invalidate();
  history.resetSharedDocumentHistory();
}

function click(x, z) {
  const px = x * S.SC + S.OX, py = z * S.SC + S.OY;
  pointer("pointerdown", px, py);
  pointer("pointermove", px, py);
  pointer("pointerup", px, py, { buttons: 0 });
}

test("an arc through an edge point stops scrolling on release before its last click", t => {
  blank();
  S.CW = 660;
  S.OY = 200;
  const queue = new Map();
  let id = 0;
  t.mock.method(globalThis, "requestAnimationFrame", fn => { queue.set(++id, fn); return id; });
  t.mock.method(globalThis, "cancelAnimationFrame", token => queue.delete(token));
  function frame() {
    for (const [token, fn] of [...queue]) if (queue.delete(token)) fn(performance.now() + 34);
  }
  interaction.setTool("arcwall");
  click(500, 0);
  const fire = type => app.plan.dispatchEvent(Object.assign(new Event(type), {
    clientX: 650, clientY: 300, offsetX: 650, offsetY: 300, pointerId: 1,
    pointerType: "mouse", button: 0, buttons: type === "pointerdown" ? 1 : 0,
  }));
  fire("pointermove"); frame();
  fire("pointerdown"); frame();
  const offset = S.OX;
  assert.ok(offset < 0, "edge scrolling was active");
  fire("pointerup"); frame(); frame();
  assert.equal(S.OX, offset);
  click(800, 0);
  assert.deepEqual(S.nodes.map(n => [n.x, n.z]), [[500, 0], [800, 0]]);
  assert.ok(Math.abs(S.walls[0].geometry.bulge + 2 / 3) < 1e-9);
});

test("Enter completes the same power route in the plan and through the 3D adapter", () => {
  for (const mode of ["plan", "3d"]) {
    blank();
    seed(S, 400);
    planIndex.invalidate();
    interaction.setTool("mepRoute");
    const m = ensureMEP();
    Object.assign(m, { place: { sys: "power", kind: "circuit" }, wallRoute: false });
    for (const x of [100, 300]) {
      if (mode === "plan") click(x, 0);
      else for (const phase of ["move", "down", "up"]) input.dispatchPlannerInput(phase, {
        point: { x, z: 0 }, scale: 1, width: 1000, height: 800, event: { pointerId: 1, buttons: phase === "down" ? 1 : 0 },
      });
    }
    window.dispatchEvent(Object.assign(new Event("keydown"), { key: "Enter", code: "Enter" }));
    assert.equal(m.runs.length, 1, mode);
    assert.deepEqual(m.runs[0].pts.map(p => [p.x, p.z]), [[100, 0], [300, 0]]);
    assert.equal(m.route, null);
  }
});

function stamp(preset, x) {
  interaction.setTool("roomstamp");
  interaction.armRoomStamp(preset);
  interaction.updateRoomGhost(x, 0);
  interaction.commitRoomStamp();
  interaction.setTool("select");
}

test("a shorter room docking over a door restores both doors and the unsplit longer wall", async () => {
  blank();
  stamp("bedroom", 0);
  stamp("bathroom", 900);
  const { cutOpening } = await load("room_stamp");
  for (const [x, width] of [[180, 80], [775, 70]]) {
    const wall = S.walls.find(w => S.nodes[w.a].x === x && S.nodes[w.b].x === x);
    assert.ok(cutOpening(S, wall.id, { type: "door", width }));
  }
  const before = structuredClone([S.nodes, S.walls, S.openings]);
  drag(900, 0, 320, 0);
  assert.equal(S.notices.at(-1), (await load("i18n")).t("room_dock_openings"));
  assert.deepEqual([S.nodes, S.walls, S.openings], before);
});

test("the shared door follows a dragged room and Undo restores both outlines", () => {
  blank();
  stamp("bedroom", 0);
  stamp("bathroom", 310);
  const corners = () => S.nodes.map(n => [n.x, n.z]);
  const before = corners();
  const [door] = structuredClone(S.openings);
  const shared = S.walls.find(w => w.id === door.wall);
  const bath = geometry.detectRooms().find(r => S.roomMeta[r.key].name === "Bathroom");
  drag(bath.cx, bath.cz, bath.cx + 100, bath.cz);
  assert.deepEqual(corners(), before.map(([x,z], i) => [x + (bath.nidx.includes(i) ? 100 : 0), z]));
  assert.deepEqual(S.openings, [door]);
  const rooms = geometry.detectRooms();
  assert.equal(rooms.length, 2);
  assert.ok(rooms.every(r => r.key.split(",").includes(String(shared.id))));
  assert.ok(history.undo());
  assert.deepEqual(corners(), before);
  assert.deepEqual(S.openings, [door]);
});

test("the six partition runs close six rooms at the specified junctions", () => {
  blank();
  S.SC = 0.65;
  const runs = [
    [[0,0],[671,0],[671,884],[0,884],[0,0]],
    [[0,386],[262,386]], [[262,0],[262,386]], [[361,0],[361,884]],
    [[361,292],[671,292]], [[361,484],[671,484]], [[262,386],[262,600],[361,600]],
  ];
  for (const points of runs) {
    interaction.setTool("wall");
    for (const p of points) click(...p);
    interaction.finishDraw();
  }
  const rooms = geometry.detectRooms();
  assert.equal(rooms.length, 6);
  const probes = [[120,180],[110,740],[310,300],[520,150],[520,380],[520,710]];
  const keys = probes.map(([x,z]) => rooms.find(r => pointInPolyR(x,z,r.pts))?.key);
  assert.ok(keys.every(Boolean));
  assert.equal(new Set(keys).size, 6);
});

test("a loose wall follows all dial changes and one Undo restores the initial length", async () => {
  blank();
  seed(S, 200);
  ensureWallTypes(S);
  history.resetSharedDocumentHistory();
  S.sel = { kind: "wall", ref: S.walls[0] };
  const { fields, restore } = app.inspectorFields();
  try {
    (await load("ui/wall_inputs")).wireWalkTogglesAndWallInputs();
    const field = fields.get("w_len");
    field.classList.contains = name => name === "dim-knob-live";
    history.beginHistory();
    for (let length = 201; length <= 210; length++) {
      field.value = length + " cm";
      field.dispatchEvent(new Event("change"));
      assert.equal(geometry.wallClearLength(S.walls[0]), length);
    }
    assert.ok(history.undo());
    assert.equal(geometry.wallClearLength(S.walls[0]), 200);
    assert.equal(history.canUndo(), false);
  } finally { restore(); }
});

test("Escape and the backdrop each decline one room and leave the next offer usable", async t => {
  const { offerNewRooms } = await load("ui_tree");
  const overlays = [];
  const element = () => Object.assign(new EventTarget(), {
    style: {}, children: [], setAttribute() {}, focus() {}, select() {},
    appendChild(el) { this.children.push(el); el.parentNode = this; },
  });
  t.mock.method(document, "createElement", element);
  t.mock.method(document, "querySelectorAll", selector => selector === ".bp-overlay" ? [...overlays] : []);
  document.body.appendChild = el => { overlays.push(el); el.parentNode = document.body; };
  document.body.removeChild = el => { overlays.splice(overlays.indexOf(el), 1); el.parentNode = null; };
  t.after(() => { delete document.body.appendChild; delete document.body.removeChild; });
  for (const how of ["Escape", "backdrop"]) {
    blank();
    for (const x of [0, 600]) {
      const base = S.nodes.length;
      S.nodes.push({x,z:0}, {x:x+300,z:0}, {x:x+300,z:300}, {x,z:300});
      for (let i = 0; i < 4; i++) S.walls.push({id:base+i+1, a:base+i, b:base+(i+1)%4, thickness:10, height:270});
    }
    const rooms = geometry.detectRoomCycles();
    assert.equal(rooms.length, 2);
    offerNewRooms(rooms);
    const first = overlays[0];
    if (how === "Escape") document.dispatchEvent(Object.assign(new Event("keydown"), {key:"Escape"}));
    else first.dispatchEvent(new Event("mousedown"));
    assert.equal(S.roomMeta[rooms[0].key].noRoom, true);
    assert.deepEqual(geometry.detectRooms().map(r => r.key), [rooms[1].key]);
    assert.equal(overlays.length, 1);
    assert.notEqual(overlays[0], first);
    const modal = overlays[0].children[0];
    modal.children.at(-1).children.find(b => b.className === "btn-primary").dispatchEvent(new Event("click"));
    assert.ok(S.roomMeta[rooms[1].key].name);
    assert.equal(overlays.length, 0);
  }
});

test("loaded room names stay with their rooms across a furniture click, drop and Undo", async () => {
  blank();
  const nodes = [[0,0],[320,0],[640,0],[640,400],[320,400],[0,400]].map(([x,z]) => ({x,z}));
  const walls = nodes.map((_, i) => ({id:i+1, a:i, b:(i+1)%6, height:270, thickness:12}));
  walls.push({id:7, a:1, b:4, height:270, thickness:0, kind:"roomDivider"});
  await app.ui.applyData({idc:100, nodes, walls,
    roomMeta: {"1,5,6,7": {name:"West room"}, "2,3,4,7": {name:"East room"}},
    items: [{id:71, type:"floorLamp", x:180, z:200, w:40, d:40, h:160, rot:0}],
  });
  history.resetSharedDocumentHistory();
  S.workSet = "furniture";
  S.snapObj = false;
  const group = () => geometry.roomName(geometry.detectRooms().find(r => geometry.itemsInRoom(r).length).key);
  assert.equal(group(), "West room");
  click(180, 200);
  assert.equal(group(), "West room");
  drag(180, 200, 438, 200);
  assert.equal(group(), "East room");
  assert.ok(history.undo());
  assert.equal(group(), "West room");
});

test("Save during a wall drag records the released position, including movement after Save", async t => {
  blank();
  seed(S, 600);
  ensureWallTypes(S);
  history.resetSharedDocumentHistory();
  const { runAction } = await load("ui/run_action");
  const { loadLocalProject } = await load("core/project_store");
  const store = new Map();
  t.mock.method(localStorage, "setItem", (key,value) => store.set(key,value));
  t.mock.method(localStorage, "getItem", key => store.get(key) ?? null);
  pointer("pointerdown", 300, 0);
  pointer("pointermove", 300, 50);
  assert.equal(S.nodes[0].z, 50);
  const saving = runAction("save");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await loadLocalProject(), null);
  pointer("pointermove", 300, 100);
  pointer("pointerup", 300, 100, { buttons: 0 });
  await saving;
  const saved = JSON.parse(await loadLocalProject());
  assert.deepEqual(saved.spatial.nodes.map(n => [n.x,n.z]), [[0,100],[600,100]]);
  assert.deepEqual(S.nodes.map(n => [n.x,n.z]), [[0,100],[600,100]]);
  assert.ok(history.undo());
  assert.deepEqual(S.nodes.map(n => [n.x,n.z]), [[0,0],[600,0]]);
});
