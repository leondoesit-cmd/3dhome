import { ownerHome, withOwnerHome } from "./helpers/owner_home.mjs";
import test from "node:test";
import assert from "node:assert/strict";

// Record real model and HUD passes. Canvas drawing primitives are inert.
const frames = [], paints = { plan: 0, "plan-hud": 0 };
let drawing = null;
function canvas(id) {
  const noop = () => {};
  const ctx = new Proxy({
    clearRect() { if (id) paints[id]++; },
    measureText: (s) => ({ width: String(s).length * 6 }),
    createRadialGradient: () => ({ addColorStop: noop }),
  }, {
    get(o, k) {
      const v = o[k] ?? noop;
      if (!drawing || typeof v !== "function") return v;
      return (...args) => { drawing.push([k, ...args]); return v(...args); };
    },
    set(o, k, v) { if (drawing) drawing.push([k, v]); o[k] = v; return true; },
  });
  return {
    width: 800, height: 600, offsetParent: {}, style: {}, getContext: () => ctx,
    classList: { add: noop, remove: noop, toggle: noop }, addEventListener: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  };
}
const canvases = {
  plan: canvas("plan"), "plan-hud": canvas("plan-hud"),
  o_gaps: {}, o_gap1: { previousElementSibling: {} }, o_gap2: { previousElementSibling: {} },
};
globalThis.document = {
  documentElement: { dataset: {}, getAttribute: () => null },
  getElementById: (id) => canvases[id] || null, createElement: () => canvas(),
  querySelector: () => null, querySelectorAll: () => [], addEventListener() {},
  body: { dataset:{}, classList: { add() {}, remove() {}, toggle() {} } },
};
globalThis.window = {
  addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, location: { href: "http://localhost/" },
  matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
};
globalThis.CustomEvent = class {};
globalThis.getComputedStyle = () => ({ getPropertyValue: () => "#fff" });
globalThis.requestAnimationFrame = (fn) => frames.push(fn);
globalThis.cancelAnimationFrame = () => {};

const { S } = await import("../js/state.js");
const { wirePlanMove } = await import("../js/interaction/plan_move.js");
const { interactionLocals } = await import("../js/interaction.js");
const { afterRender, onAfterRender, requestRenderHUDVisual, render2DNow } = await import("../js/plan2d.js");
const { addPill } = await import("../js/distance_pills.js");
const { drawWall } = await import("../js/plan2d/overlays.js");
const { drawHUDWalls } = await import("../js/plan2d/wall_ink_draw.js");
const { rotatePx, sx, sz } = await import("../js/plan_view.js");
const { landNodeOnWall } = await import("../js/interaction/auto_pan.js");
const { resolveLanding, splitWallAt } = await import("../js/interaction/wall_edit.js");
const { snapWallPoint } = await import("../js/interaction/wall_snap.js");
const { fitCabDown, fitCabDraftView, fitCabMove, fitCabUp, cancelFitCab } = await import("../js/interaction/fit_cabinet_tool.js");
const { planIndex } = await import("../js/spatial_index.js");
const { setPlannerInputView } = await import("../js/planner_input.js");
const { quietly } = await import("../js/ui.js");
const { runOpeningAction } = await import("../js/ui/opening_actions.js");
const { resetSharedDocumentHistory, undo, redo, undoSummary, pushHistory, captureHistorySession,
  restoreHistorySession, makeAngleReferences, historyTree } = await import("../js/history.js");
const { settleWallGesture, offerWallEdit } = await import("../js/wall_edit_proposal.js");
const { planWallEdit, commitWallEdit } = await import("../js/wall_solve_plan.js");
const { removeCon } = await import("../js/wall_constraints.js");
interactionLocals.trackLongPress = () => {};
interactionLocals.planPrecisionPoint = (e, x, y) => ({ x, y });
wirePlanMove();
const frame = () => frames.splice(0).forEach((fn) => fn(16));
function move(x, y) {
  interactionLocals.planMove({ offsetX: x, offsetY: y, pointerType: "mouse", shiftKey: false });
  frame();
}
function loadRoom() {
  Object.assign(S, {
    nodes: [{ x: 0, z: 0 }, { x: 600, z: 0 }, { x: 600, z: 400 }, { x: 0, z: 400 }],
    walls: [0, 1, 2, 3].map((i) => ({ id: i + 1, a: i, b: (i + 1) % 4, thickness: 10, height: 270 })),
    openings: [], items: [], markers: [], roomMeta: {}, sel: null, action: null, tool: "select",
    SC: 1, OX: 0, OY: 0, CW: 800, CH: 600, planRot: 0, hoverPt: null, hoverItem: null, hoverWall: null, showDims: true,
  });
  frame();
  render2DNow();
}

for (const [width,cut] of [[80,60],[120,90]]) {
  test(`M44. Planner split restores locked opening width ${width} at cut ${cut}`,()=>{
    loadRoom();
    S.openings.push({id:20,wall:1,type:"door",width,s:80,locked:true});
    const before = JSON.stringify(S.spatial);
    assert.equal(splitWallAt(S.walls[0],cut),null);
    assert.equal(JSON.stringify(S.spatial),before);
  });
}

// Use the real planner snapshot, restore, render and history tree. Compare
// the complete serialized document at each boundary, including all caches
// stored on walls and reference dimensions.
function sameSnapshot(expected) {
  const actual = captureHistorySession().model;
  if (actual !== expected) {
    let i = 0;
    while (actual[i] === expected[i]) i++;
    assert.equal(actual.slice(i - 40,i + 100), expected.slice(i - 40,i + 100));
  }
}

function loadTrace() {
  const trace = ownerHome("BE_real");
  Object.assign(S, trace, { items: [], markers: [], roomMeta: {}, roomCons: [], idc: 800,
    sel: null, action: null, wallEditProposal: null });
  resetSharedDocumentHistory();
}

function dragTrace() {
  const saved = captureHistorySession();
  pushHistory();
  const before = JSON.parse(saved.model).spatial;
  for (const i of [10,23]) S.nodes[i].z += 10;
  const local = settleWallGesture(S, before);
  assert.equal(local.ok,false);
  const edit = {move:[10,23].map(node=>({node,x:S.nodes[node].x,z:S.nodes[node].z+10}))};
  const plan = planWallEdit(S,edit,{releases:local.broken});
  assert.ok(plan.ok);
  return offerWallEdit(S,plan,{cancel:()=>restoreHistorySession(saved)});
}

for (const count of [1,2,5]) {
  for (const action of ["drag", "accept", "cancel", "align", "remove", "references"]) {
    test(`full planner history ${action}, ${count} step(s)`, withOwnerHome, () => {
      loadTrace();
      const snapshots = [captureHistorySession().model];
      for (let i = 0; i < count; i++) {
        if (i < count - 1) {
          pushHistory();
          assert.ok(commitWallEdit(planWallEdit(S, { move: [{node:10, x:S.nodes[10].x+1, z:S.nodes[10].z}] })));
        } else if (action === "remove") {
          pushHistory();
          removeCon(697);
        } else if (action === "references") {
          assert.equal(makeAngleReferences([697,698,700,701]),4);
        } else if (action === "align") {
          const plan = planWallEdit(S, { corner: { type:"alignZ", keep:9, drive:10 } }, { mode:"whole" });
          assert.ok(plan.ok);
          pushHistory();
          assert.ok(commitWallEdit(plan));
        } else {
          const proposal = dragTrace();
          assert.ok(proposal);
          if (action !== "cancel") assert.ok(proposal.accept());
          if (action === "cancel") {
            assert.ok(proposal.cancel());
            sameSnapshot(snapshots.at(-1));
            break;
          }
        }
        snapshots.push(captureHistorySession().model);
      }
      assert.equal(historyTree().length, snapshots.length);
      for (let i = snapshots.length-2; i >= 0; i--) {
        assert.ok(undo());
        sameSnapshot(snapshots[i]);
        assert.equal(undoSummary().exact, true);
        assert.ok(undoSummary().changed.length);
        assert.equal(S.wallEditProposal, null);
      }
      for (let i = 1; i < snapshots.length; i++) {
        assert.ok(redo());
        sameSnapshot(snapshots[i]);
      }
    });
  }
}

test("one gesture restores the door, held item, reference and all wall measurements", () => {
  loadRoom();
  Object.assign(S, {
    items: [{id:20, type:"box", x:100,z:25,w:40,d:40,h:80,rot:0,hold:{wall:1,side:1,gap:0}}],
    openings: [{id:21,type:"door",wall:2,s:360,width:80,height:210}],
    wallCons: [{id:22,type:"angle",w1:1,w2:2,joint:{k:"wall",id:1,end:"b"},report:true,value:90}],
    roomCons: [], idc: 23,
  });
  resetSharedDocumentHistory();
  const before = captureHistorySession().model;
  pushHistory();
  S.nodes[1].z += 10;
  settleWallGesture(S, JSON.parse(before).spatial);
  const after = captureHistorySession().model;
  assert.notEqual(S.items[0].z,25);
  assert.equal(S.openings[0].s,350);
  assert.notEqual(S.wallCons[0].value,90);
  assert.ok(undo());
  sameSnapshot(before);
  assert.ok(undoSummary().changed.some(o => o.id === "opening:21"));
  assert.ok(undoSummary().changed.some(o => o.id === "item:20"));
  assert.ok(redo());
  sameSnapshot(after);
});

test("idle select repaints only the HUD until the dimension-chain target changes", () => {
  loadRoom();
  move(100, 100);
  const model = paints.plan, hud = paints["plan-hud"];
  move(150, 150);
  assert.equal(paints.plan, model, "the pointer stayed inside the same room");
  assert.equal(paints["plan-hud"], hud + 1);
  move(710, 350);
  assert.equal(paints.plan, model, "leaving the room needs only a HUD update");
  move(300, 0);
  assert.equal(paints.plan, model + 1, "light the wall's dimension chain");
  move(350, 0);
  assert.equal(paints.plan, model + 1, "the wall probe moved along the same wall");
  move(600, 210);
  assert.equal(paints.plan, model + 2, "light a different wall");
});

test("a room's name stays visible over empty floor and moves off an edited item after zoom and rotation", () => {
  loadRoom();
  S.roomMeta = { "1,2,3,4": { name: "Workshop" } };
  const chair = { id: 20, type: "chair", x: 300, z: 200, w: 75, d: 70, h: 95, rot: 35 };
  S.items = [chair];
  const title = () => drawing.find(([op, label]) => op === "fillText" && label === "Workshop");
  try {
    drawing = [];
    render2DNow();
    const anchor = title();
    assert.ok(anchor, "the room is labelled");
    drawing = [];
    move(120, 90);
    assert.deepEqual(title(), anchor, "hovering empty floor leaves the stamp where it was");
    for (const [zoom, rotation] of [[1, 0], [1.2, 32]]) {
      Object.assign(S, { SC: zoom, planRot: rotation, sel: null, hoverItem: null });
      drawing = [];
      render2DNow();
      const rest = title();
      assert.ok(rest);
      drawing = [];
      const center = rotatePx(sx(chair.x), sz(chair.z));
      move(center.x, center.y);
      assert.equal(S.hoverItem, chair);
      assert.ok(title(), "hovering an item keeps the name visible");
      assert.notDeepEqual(title(), rest, "the stamp moves off the edited footprint");
    }
  } finally {
    drawing = null;
  }
});

test("long names in neighboring small rooms stay readable", () => {
  loadRoom();
  Object.assign(S, {
    nodes: [{ x: 0, z: 0 }, { x: 120, z: 0 }, { x: 240, z: 0 },
      { x: 240, z: 250 }, { x: 120, z: 250 }, { x: 0, z: 250 }],
    walls: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [1, 4]].map(([a, b], i) =>
      ({ id: i + 1, a, b, thickness: 10, height: 270 })),
    roomMeta: { "1,5,6,7": { name: "Workshop materials storage" }, "2,3,4,7": { name: "Workshop furniture assembly" } },
    OX: 120, showDims: false,
  });
  try {
    drawing = [];
    render2DNow();
    const titles = drawing.filter(([op, text]) => op === "fillText" && String(text).startsWith("Workshop"));
    assert.equal(titles.length, 2);
    // a pill squeezed into a narrow room shrinks to 70% (15px tall), never below
    assert.ok(Math.abs(titles[0][3] - titles[1][3]) >= 15, "the wider pills move apart even when a room is too narrow");
  } finally {
    drawing = null;
  }
});

test("a distance drawn during after-render can move a room stamp", () => {
  loadRoom();
  S.showDims = false;
  S.roomMeta = { "1,2,3,4": { name: "Workshop" } };
  const title = () => drawing.find(([op, text]) => op === "fillText" && text === "Workshop");
  const pill = { x: 300, y: 200, w: 80, h: 22, itemId: 20 };
  const editDistance = () => addPill("2d", pill);
  try {
    drawing = [];
    render2DNow();
    assert.ok(title());
    const startY = title()[3];
    onAfterRender(editDistance);
    drawing = [];
    render2DNow();
    assert.ok(Math.abs(title()[3] - startY) >= 22, "the placed stamp stays clear of the live distance");
  } finally {
    const index = afterRender.indexOf(editDistance);
    if (index !== -1) afterRender.splice(index, 1);
    drawing = null;
  }
});

test("multi-wall HUD paint groups openings once and keeps per-wall ink identical", () => {
  loadRoom();
  let scans = 0;
  S.openings = [
    { id: 7, type: "door", wall: 1, s: 90, width: 80, height: 200 },
    // Grouping the whole opening pool reads even an unrelated opening's sill.
    { wall: 999, get sill() { scans++; return 0; } },
  ];
  const selected = [S.walls[2], S.walls[0], S.walls[1]];
  S.showDims = false;
  S.sel = { kind: "wall", ref: selected[1] };
  requestRenderHUDVisual();
  frame();
  const oneWall = scans;
  scans = 0;
  S.sel = { kind: "walls", refs: selected };
  requestRenderHUDVisual();
  frame();
  assert.equal(scans, oneWall, "as many whole-opening reads as a single wall");

  // Compare every canvas operation, including style changes, between the
  // old per-wall entry point and a batch with one hidden wall and a stale ref.
  const expected = [];
  try {
    drawing = expected;
    drawWall(selected[0]);
    drawWall(selected[2]);
    drawing = [];
    scans = 0;
    drawHUDWalls([...selected, { id: 123 }], { [selected[1].id]: true });
    assert.equal(scans, 1, "one ink pass");
    assert.deepEqual(drawing, expected);
  } finally {
    drawing = null;
  }
});

test("a constrained corner rejects its wall landing without changing the host or anything riding it", () => {
  const host = { id: 1, a: 0, b: 1, lock: true, thickness: 10, height: 260 };
  const branch = { id: 2, a: 2, b: 3, lock: false, thickness: 10, height: 260 };
  const opening = { id: 3, wall: 1, type: "door", width: 50, s: 265 };
  const pin = { id: 4, type: "fixed", a: { k: "wall", id: 2, end: "a" }, x: 180, z: 25 };
  const distance = { id: 5, type: "openDist", opening: 3, end: "b", value: 95 };
  const outlet = { id: 6, wall: 1, s: 290 };
  Object.assign(S, {
    nodes: [{ x: 0, z: 0 }, { x: 360, z: 0 }, { x: 180, z: 25 }, { x: 180, z: 210 }],
    walls: [host, branch], openings: [opening], wallCons: [pin, distance], mep: { nodes: [outlet] },
    idc: 100, jointsReleased: 3, conOverride: false,
  });
  const before = structuredClone([S.nodes, S.walls, S.openings, S.wallCons, S.mep.nodes]);
  assert.equal(landNodeOnWall(2, host, [branch.id]), 2);
  assert.deepEqual([S.nodes, S.walls, S.openings, S.wallCons, S.mep.nodes], before);
  assert.equal(S.walls[0], host);
  assert.equal(S.openings[0], opening);
  assert.equal(S.idc, 100);
  assert.equal(S.jointsReleased, 3);

  S.wallCons = [];
  const joint = landNodeOnWall(2, host, [branch.id]);
  assert.equal(S.nodes.length, 5, "the accepted landing creates one joint");
  assert.equal(S.walls.length, 3, "the host is split once");
  assert.equal(host.b, joint);
  assert.equal(branch.a, joint);
  assert.equal(S.walls[2].a, joint);
  assert.equal(opening.wall, S.walls[2].id);
  assert.equal(outlet.wall, S.walls[2].id);
  S.mep = null;
});

test("an intentional wall gap can be drawn close up and OSNAP off prevents automatic joins", () => {
  const host = { id: 1, a: 0, b: 1, thickness: 10 };
  const point = x => ({ x, z: 150 });
  Object.assign(S, {
    nodes: [{ x: 200, z: 0 }, { x: 200, z: 300 }, point(0)], walls: [host], openings: [],
    tool: "wall", drawing: true, drawFrom: 2, drawStart: 2, drawWalls: [], drawDirLock: null,
    osnap: true, gsnap: false, snapStrength: 1, snapKinds: null, snapOnly: null, SC: 0.5,
  });
  planIndex.invalidate();
  const landing = x => resolveLanding(snapWallPoint(x, 150, 2), true);
  assert.equal(landing(180).wall, host, "overview still resolves an intended join");
  S.SC = 4;
  assert.equal(landing(180).wall, null, "the visible gap survives at high zoom");
  assert.equal(landing(197).wall, host, "a close point still connects");
  S.snapStrength = 0.25;
  assert.equal(landing(197).wall, null, "strength scales the join band");
  S.osnap = false;
  assert.equal(landing(199).wall, null, "the drawn ray does not extend with OSNAP off");
  assert.equal(resolveLanding(point(200), true).wall, undefined, "an exact passive fallback also honors off");
  Object.assign(S, { SC: 1, osnap: true, gsnap: true, snapStrength: 1, drawing: false, tool: "select" });
});

test("a rejected corner drop at a crossing restores both walls before a later accepted drop", () => {
  const across = { id: 1, a: 0, b: 1, thickness: 10, height: 260 };
  const down = { id: 2, a: 2, b: 3, thickness: 10, height: 260 };
  const branch = { id: 3, a: 4, b: 5, lock: false, thickness: 10, height: 260 };
  const opening = { id: 4, wall: 2, s: 230, width: 70, type: "door" };
  const pin = { id: 5, type: "fixed", a: { k: "wall", id: 3, end: "a" }, x: 220, z: 25 };
  Object.assign(S, {
    nodes: [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 200, z: -150 }, { x: 200, z: 150 },
      { x: 220, z: 25 }, { x: 280, z: 160 }],
    walls: [across, down, branch], openings: [opening], wallCons: [pin], idc: 100, conOverride: true,
  });
  const at = { x: 200, z: 0, walls: [{ id: across.id }, { id: down.id }] };
  const before = structuredClone([S.nodes, S.walls, S.openings, S.wallCons]);
  assert.equal(landNodeOnWall(4, null, [branch.id], at), 4);
  assert.deepEqual([S.nodes, S.walls, S.openings, S.wallCons], before);

  S.wallCons = [];
  const joint = landNodeOnWall(4, null, [branch.id], at);
  assert.equal(S.walls.length, 5, "both hosts split once");
  assert.ok(S.walls.every(wall => wall.a === joint || wall.b === joint));
  assert.notEqual(opening.wall, down.id);
  S.conOverride = false;
});

test("centring an opening twice leaves one undo step", async () => {
  loadRoom();
  const opening = { id: 20, wall: 1, type: "passage", s: 125, width: 80, height: 210 };
  const fields = ["o_sill_l", "doorSpecific", "o_frame_box", "o_margins_box", "o_seamless_btn", "o_floor_match", "selname3"];
  for (const id of fields) canvases[id] = { style: {} };
  Object.assign(S, { openings: [opening], wallCons: [], sel: { kind: "opening", ref: opening } });
  resetSharedDocumentHistory();
  try {
    await quietly(() => runOpeningAction("opCentre"));
    assert.equal(S.wallCons.length, 1);
    assert.equal(opening.s, 300);
    const nextId = S.idc;
    await quietly(() => runOpeningAction("opCentre"));
    assert.equal(S.wallCons.length, 1);
    assert.equal(S.idc, nextId);
    assert.equal(undo(), true);
    assert.equal(S.wallCons.length, 0);
    assert.equal(S.openings[0].s, 125);
  } finally {
    for (const id of fields) delete canvases[id];
  }
});

test("an unsupported 3D wall press cannot turn into a floor cabinet drag", () => {
  const arc = { id: 1, a: 0, b: 1, geometry: { type: "arc", bulge: 0.25 }, thickness: 10, height: 270 };
  const straight = { ...arc, id: 2, geometry: null };
  Object.assign(S, { nodes: [{ x: 0, z: 0 }, { x: 400, z: 0 }], walls: [arc], openings: [], items: [], tool: "fitcab" });
  const ray = { o: { x: 100, y: 190, z: 150 }, d: { x: 0.4, y: -1, z: -0.25 } };
  const viewAt = (wall, x, y) => ({ id: "3d", scale: 1, drag: { aim: wall && { wallId: wall.id, x, y, z: 5, nx: 0, nz: 1 }, ray } });
  try {
    setPlannerInputView(viewAt(arc, 90, 60));
    fitCabDown(null, 90, 5);
    setPlannerInputView(viewAt(arc, 190, 160));
    fitCabMove(190, 105);
    assert.equal(fitCabDraftView().marquee, null);
    assert.equal(fitCabDraftView().box, null);
    quietly(fitCabUp);
    assert.equal(S.items.length, 0);

    S.walls = [straight];
    setPlannerInputView(viewAt(straight, 90, 60));
    fitCabDown(null, 90, 5);
    setPlannerInputView(viewAt(straight, 190, 160));
    fitCabMove(190, 5);
    assert.equal(fitCabDraftView().marquee.kind, "wall");
    assert.equal(fitCabDraftView().box.w, 100);

    setPlannerInputView({ id: "3d", scale: 1 });
    fitCabDown(null, 90, 100);
    fitCabMove(190, 190);
    assert.equal(fitCabDraftView().marquee.kind, "floor");
    const box = fitCabDraftView().box;
    assert.deepEqual([box.w, box.d].sort((a, b) => a - b), [90, 100]);
  } finally {
    setPlannerInputView(null);
    cancelFitCab();
  }
});

test("M41. A snapped planner rectangle shows the size its walls enclose",async()=>{
  const { materializePlannerWall } = await import("../js/interaction/wall_edit.js");
  const { prepareRoomCreate, applyRoomCreate, roomDraftBounds } = await import("../js/commands/room_create.js");
  const { detectRooms } = await import("../js/geometry.js");
  const { roomMeasurements } = await import("../js/room_summary.js");
  loadRoom();
  const defaults = {loc:"face",dimSide:1,datum:"interior",thickness:10};
  Object.assign(S,{tool:"rect",gsnap:false,osnap:true,SC:4,idc:10,wallCons:[],roomCons:[]});
  S.nodes = [{x:0,z:0},{x:400,z:0},{x:400,z:300},{x:0,z:300}];
  for (const wall of S.walls) Object.assign(wall,defaults);
  planIndex.invalidate();
  const snap = snapWallPoint(405,295);
  assert.equal(snap.wall?.id,2);
  const from = {x:snap.x,z:snap.z,host:snap.wall.id}, to = {x:555,z:410};
  const env = {state:S,services:{materializeWall:materializePlannerWall,detectRooms}};
  const draft = roomDraftBounds(S,from,to,defaults);
  const prep = prepareRoomCreate({...defaults,from,to},env);
  assert.ok(prep.ok,prep.reason);
  const result = applyRoomCreate(prep.plan,env);
  assert.ok(result.ok,result.reason);
  const room = detectRooms().find(r=>r.key===result.effects.events[0].roomKey);
  assert.deepEqual(roomMeasurements(S,room).interior,{width:draft.width,depth:draft.depth});
});

test("the planner refuses a room before splitting a locked host at either corner", async () => {
  const { materializePlannerWall } = await import("../js/interaction/wall_edit.js");
  const { prepareRoomCreate, applyRoomCreate } = await import("../js/commands/room_create.js");
  loadRoom();
  S.walls = [S.walls[0]];
  S.nodes = S.nodes.slice(0,2);
  S.nodes[1].x = 400;
  S.walls[0].ulayer = "blue";
  const layers = S.workspace.userLayers;
  S.workspace.userLayers = [{id:"blue",locked:false}];
  const env = {state:S,services:{materializeWall:materializePlannerWall}};
  const params = {from:{x:100,z:0},to:{x:300,z:200}};
  const ready = prepareRoomCreate(params,env);
  assert.ok(ready.ok);
  S.workspace.userLayers[0].locked = true;
  const before = structuredClone({nodes:S.nodes,walls:S.walls,idc:S.idc});
  assert.equal(prepareRoomCreate(params,env).reason,"HOST_WALL_LOCKED");
  assert.equal(applyRoomCreate(ready.plan,env).reason,"HOST_WALL_LOCKED");
  assert.deepEqual({nodes:S.nodes,walls:S.walls,idc:S.idc},before);
  S.workspace.userLayers[0].locked = false;
  assert.ok(applyRoomCreate(ready.plan,env).ok);
  assert.equal(S.walls.filter(w=>w.ulayer === "blue").length,3);
  S.workspace.userLayers = layers;
});

test("splitting a locked wall retains the lock on both halves", () => {
  loadRoom();
  const wall = S.walls[0];
  wall.locked = true;
  wall.lock = false;
  S.idc = 10;
  const node = splitWallAt(wall, 300);
  const half = S.walls.find(w => w.a === node);
  assert.equal(wall.locked, true);
  assert.equal(half.locked, true);
  assert.equal(half.lock, false);
});

test("typed opening gaps clear the old tap distances", async () => {
  loadRoom();
  const { wireOpeningGaps } = await import("../js/ui/opening_gap_fields.js");
  const opening = { id: 20, wall: 1, type: "door", s: 125, width: 80, height: 210 };
  Object.assign(S, { openings: [opening], wallCons: [], sel: { kind: "opening", ref: opening },
    wallProbe: { wall: S.walls[0], x: 125, z: 0 } });
  const fields = {};
  wireOpeningGaps((id, set) => { fields[id] = set; }, () => {});
  fields.o_gap1(180);
  assert.notEqual(opening.s, 125);
  assert.equal(S.wallProbe, null);
});

test("the import strip waits for its floor and invalidates old actions on undo and role changes", async t => {
  const { initImportCheck, refreshImportCheck } = await import("../js/studio_shell/import_check.js");
  const { setRole } = await import("../js/collaboration.js");
  const { pushHistory, redo, currentHistoryId } = await import("../js/history.js");
  const { startMsg } = await import("../js/studio_shell/start_strings.js");
  const events = new EventTarget();
  const controls = [];
  const host = { ...canvas(), append(bar) { bar.parentNode = this; controls.length = 0; controls.push(...bar.children[1].children); } };
  const node = () => ({
    ...canvas(), children: [], append(...children) { this.children.push(...children); },
    setAttribute() {}, contains() { return false; }, remove() { if (this.parentNode === host) controls.length = 0; },
    addEventListener(name, fn) { if (name === "click") this.click = fn; },
  });
  const old = { window, body: document.body, createElement: document.createElement, CustomEvent };
  t.after(() => {
    globalThis.window = old.window;
    globalThis.CustomEvent = old.CustomEvent;
    document.body = old.body;
    document.createElement = old.createElement;
    delete canvases["center-canvas"];
    frames.length = 0;
  });
  globalThis.window = Object.assign(events, { location: old.window.location, matchMedia: old.window.matchMedia });
  globalThis.CustomEvent = class extends Event { constructor(name, options) { super(name); this.detail = options?.detail; } };
  document.body = { ...old.body, matches: () => true, dataset: {}, classList: { contains: () => false } };
  document.createElement = node;
  canvases["center-canvas"] = host;
  initImportCheck(() => {});
  loadRoom();
  Object.assign(S, {
    workspace: { documentKey: "doc", activeFloor: "upstairs", role: "editor", floors: [] },
    nodes: [{ x: 0, z: 0 }, { x: 200, z: 0 }, { x: 290, z: 0 }, { x: 500, z: 0 }],
    walls: [{ id: 1, a: 0, b: 1, thickness: 10 }, { id: 2, a: 2, b: 3, thickness: 10 }],
    ignoredWarnings: {}, idc: 10, wallCons: [],
  });
  const event = new CustomEvent("plan-imported", { detail: { floorId: "source", wallIds: [1], texts: [] } });
  window.dispatchEvent(event);
  assert.equal(controls.length, 0);
  S.workspace.activeFloor = "source";
  refreshImportCheck();
  assert.equal(S.importCheckEnd, "end:1:a");
  controls.find(b => b.textContent === startMsg("checkNext")).click();
  assert.equal(S.importCheckEnd, "end:1:b");
  const button = key => controls.find(b => b.textContent.startsWith(startMsg(key)));
  S.walls[0].height = 207;
  refreshImportCheck(true);
  assert.ok(button("checkDoor"));
  assert.equal(button("checkWindow"),undefined);
  delete S.walls[0].height;
  refreshImportCheck(true);
  resetSharedDocumentHistory();
  const before = currentHistoryId();
  assert.ok(button("checkWindow"));
  quietly(() => button("checkDoor").click());
  assert.notEqual(currentHistoryId(), before);
  assert.equal(S.walls[0].b, 2);
  assert.equal(S.openings[0].width, 80);
  undo();
  assert.equal(currentHistoryId(), before);
  assert.equal(S.walls[0].b, 1);
  assert.deepEqual(S.openings, []);
  refreshImportCheck(true);
  if (S.importCheckEnd === "end:1:a") button("checkNext").click();
  const stale = button("checkWall");
  assert.ok(stale);
  pushHistory();
  S.walls[1].thickness = 20;
  undo();
  assert.notEqual(button("checkWall"), stale);
  stale.click();
  assert.equal(S.walls[0].b, 1);
  redo();
  const oldButton = button("checkWall");
  setRole("viewer");
  oldButton.click();
  assert.equal(controls.length, 0);
  assert.equal(S.walls[0].b, 1);
  setRole("editor");
  refreshImportCheck();
  assert.ok(button("checkWall"));
});

test("Planner edits round trip through an optimistic guest and a validating host", async t => {
  const lookup = document.getElementById;
  t.mock.method(document,"getElementById",id=>lookup(id) || (/^(w_(ang|len|th|h)$|ow_|wallEndActions|hour|north)/.test(id) ? {
    style:{},classList:{toggle(){}},setAttribute(){},appendChild(){},querySelectorAll:()=>[],
    closest:()=>null,querySelector:()=>null,addEventListener(){},replaceChildren(){}
  } : null));
  const {readPlan, diffPlans} = await import("../js/plan_sync/changes.js");
  const {createGuest, createHost} = await import("../js/plan_sync/replica.js");
  const {prepareCorners, writePlan} = await import("../js/plan_sync/scene.js");
  const {applyRemove} = await import("../js/interaction/wall_edit.js");
  const {handleJoinClick,dragMEP} = await import("../js/interaction/mep_tools.js");
  const {deleteRoom} = await import("../js/interaction/layout_drag.js");
  const {addFloor,removeFloor,applyAfterFloorSwitches,configureFloorIO} = await import("../js/floors.js");
  const {syncStairVoids,cutStairVoidAbove} = await import("../js/stair_floors.js");
  const {detectRooms} = await import("../js/geometry.js");
  const {roomFurnishCommand} = await import("../js/generator/room_tools.js");
  const {itemDuplicateCommand} = await import("../js/commands/item_duplicate.js");
  const {redesignCommand} = await import("../js/commands/redesign.js");
  const {sceneObject,applyData} = await import("../js/ui.js");
  const {withoutRoomPrompts} = await import("../js/ui_tree.js");
  configureFloorIO({sceneObject,applyData});
  const {uid} = await import("../js/state.js");
  loadRoom();
  Object.assign(S,{idc:100,wallCons:[],roomCons:[],slabOpenings:[],mep:{nodes:[],runs:[],circuits:[],branches:[]},
    workspace:{id:"p",documentKey:"A",activeFloor:"g",role:"editor",floors:[{id:"g",elevation:0},{id:"u",elevation:300,scene:{}}]}});
  const room = detectRooms()[0];
  S.roomMeta[room.key]={roomType:"masterBedroom"};
  S.nodes.push({x:700,z:0},{x:800,z:0});
  S.walls.push({id:9,a:4,b:5,thickness:10,height:270});
  const piece = {id:10,type:"chair",x:120,z:100,w:50,d:50,h:90,rot:0};
  S.items.push(piece);
  const door = {id:11,wall:1,type:"door",s:100,width:80,height:210};
  S.openings.push(door);
  const outlet = {id:12,sys:"power",k:"outlet",x:400,z:0,wall:1,s:400,layer:"wall",itemId:10};
  S.mep.nodes.push(outlet);
  S.mep.runs.push({id:13,sys:"power",k:"circuit",a:12,pts:[{x:400,z:0},{x:400,z:100}]});
  prepareCorners(S,uid);
  const host=createHost(readPlan(S)), guest=createGuest(host.plan,0,"guest");
  function share(label,edit) {
    withoutRoomPrompts(edit);
    prepareCorners(S,uid);
    const after = readPlan(S,guest.live);
    const batch={sequence:host.rev+1,changes:diffPlans(guest.live,after)};
    assert.ok(batch.changes.length,label);
    assert.equal(guest.submit(batch,{local:true}).reason,undefined,label);
    writePlan(S,guest.live,diffPlans(after,guest.live));
    const packet=host.accept(batch,"guest");
    assert.equal(packet.reason,undefined,label);
    assert.ok(guest.receive(packet),label);
    assert.deepEqual(diffPlans(host.plan,readPlan(S)),[],label);
  }
  function command(cmd,params) {
    const env={state:S,services:{sceneObject}};
    const prepared=cmd.prepare(params,env);
    assert.ok(prepared.ok,prepared.reason);
    const result=cmd.apply(prepared.plan,env);
    assert.ok(result.ok,result.reason);
  }
  share("duplicate",()=>command(itemDuplicateCommand,{sourceId:10}));
  share("delete piece",()=>applyRemove({kind:"item",ref:piece}));
  share("delete opening",()=>applyRemove({kind:"opening",ref:door}));
  share("split",()=>splitWallAt(S.walls[0],300));
  share("merge",()=>quietly(()=>{S.joinPick=S.walls[0];handleJoinClick(450,0);}));
  share("move device",()=>{S.mepDrag={mode:"node",ref:outlet,ox:0,oz:0};dragMEP(450,0);});
  share("wire",()=>{S.mepDrag={mode:"vertex",ref:S.mep.runs[0],vi:1};dragMEP(450,150);S.mepDrag=null;});
  share("refurnish",()=>command(roomFurnishCommand,{roomKey:room.key}));
  share("renovation baseline",()=>command(redesignCommand,{action:"start",id:"base",name:"Before",createdAt:1}));
  const flight = {...piece,id:20,type:"stairs",w:100,d:250,h:300};
  share("stairs",()=>{S.items.push(flight);cutStairVoidAbove(flight);});
  share("move stairs",()=>{flight.x+=20;syncStairVoids(flight);});
  const copy=addFloor("Copy",600,true);
  await applyAfterFloorSwitches(()=>{});
  share("duplicate floor",()=>{});
  removeFloor(copy.id);
  await applyAfterFloorSwitches(()=>{});
  share("delete floor",()=>{});
  share("delete room",()=>quietly(()=>deleteRoom(room.key)));
  share("delete wall",()=>applyRemove({kind:"wall",ref:S.walls.find(w=>w.id===9)}));
});
