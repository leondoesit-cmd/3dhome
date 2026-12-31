import test from "node:test";
import assert from "node:assert/strict";
import { executeCommand, executePrepared, plannerCommand, prepareCommand, previewPrepared } from "../js/commands/index.js";
import { proposalParts } from "../js/agent_grounding.js";
import { createHistory } from "../js/edit_history.js";
import { rankedResizes } from "../js/commands/room_resize_holds.js";

const command = plannerCommand("room.resize");
const roomKey = "1,5,6,7", otherKey = "2,3,4,7";
const params = { roomKey, deltaWidth: 30 };
function flat(extra = false) {
  const nodes = [[0,0],[400,0],[800,0],[800,300],[400,300],[0,300]];
  const walls = [[0,1],[1,2],[2,3],[3,4],[4,5],[5,0],[1,4]];
  if (extra) {
    nodes.push([400,600],[0,600],[800,600]);
    walls.push([4,6],[6,7],[7,5],[3,8],[8,6]);
  }
  return {
    nodes: nodes.map(([x,z]) => ({ x,z })),
    walls: walls.map(([a,b],i) => ({ id:i+1, a,b, thickness:10, height:260 })),
    roomMeta: { [roomKey]:{ name:"Kitchen" }, [otherKey]:{ name:"Bedroom" } },
    openings: [], items: [], wallCons: [], roomCons: [], idc: 100,
  };
}
function chair(id, x, z, extra = {}) {
  return { id, x, z, type:"chair", name:"Chair " + id, w:50, d:50, h:80, ...extra };
}
function prepare(state, changes = {}) {
  return prepareCommand(command, { ...params, ...changes }, { state });
}
function preview(state, changes) {
  const prepared = prepare(state, changes);
  assert.ok(prepared.ok, JSON.stringify(prepared));
  return previewPrepared(prepared, { state }).preview;
}

test("shared wall wins over an outside wall, with clear sizes and no preview writes", () => {
  const state = flat(), original = structuredClone(state);
  const view = preview(state);
  assert.deepEqual(state, original);
  assert.deepEqual(view.room.from, { width:390, depth:290 });
  assert.deepEqual(view.room.to, { width:420, depth:290 });
  assert.deepEqual(view.walls, [{ id:7, side:"right", shared:true, outer:false, dx:30, dz:0 }]);
  assert.deepEqual(view.otherRooms, [{
    roomKey:otherKey, name:"Bedroom", from:{ width:390,depth:290 }, to:{ width:360,depth:290 },
  }]);
  const parts = proposalParts({ commandId:command.id, preview:view }, { rooms:[] });
  assert.equal(parts[0].resize.otherRooms[0].name, "Bedroom");
  assert.equal(parts[0].action, "resize");
  const left = preview(state, { side:"left" });
  assert.equal(left.walls[0].dx, -30);
  assert.equal(left.walls[0].outer, true);
  assert.deepEqual(left.otherRooms, []);
  state.walls[6].locked = true;
  assert.equal(preview(state).walls[0].outer, true);
});

test("a T junction carries the partition through the next pair of rooms", () => {
  const state = flat(true);
  state.items.push(chair(21, 370, 450));
  const result = executeCommand(command, params, { state }, { history:false });
  assert.ok(result.ok, JSON.stringify(result));
  const { walls, otherRooms } = result.results[0];
  assert.deepEqual(walls.map(w => w.id), [7,8]);
  assert.deepEqual(otherRooms.map(r => r.to.width).sort(), [360,360,420]);
  assert.equal(state.nodes[6].x, 430);
  assert.equal(state.items[0].x, 400);
});

test("two clear dimensions, both sides of the wall, a rider and a paired piece undo together", () => {
  const state = flat(), steps = [];
  state.items.push(chair(20,365,100), chair(21,430,180), chair(22,340,230,{facesId:20}),
    chair(23,365,100,{on:20,elev:80,w:12,d:12,h:10}));
  state.openings.push({id:24,wall:7,type:"door",s:150,width:80,height:200});
  const original = structuredClone(state);
  const history = {
    begin() { steps.push(structuredClone(state)); return steps.length; },
    commit() { return true; },
    abort() { this.undo(); },
    undo() { for (const key of Object.keys(state)) delete state[key]; Object.assign(state, steps.pop()); },
  };
  const result = executeCommand(command, { roomKey, width:420, depth:340 }, { state, history });
  assert.ok(result.ok, JSON.stringify(result));
  assert.deepEqual(result.results[0].room.to, { width:420,depth:340 });
  assert.deepEqual(state.items.map(i => i.x), [395,460,370,395]);
  assert.equal(steps.length, 1);
  history.undo();
  assert.deepEqual(state, original);
});

test("locks, pins, held dimensions, constraints and openings refuse the chosen side", () => {
  for (const [reason, change] of [
    ["HOST_WALL_LOCKED", s => s.walls[6].locked = true],
    ["ROOM_LOCKED", s => s.roomMeta[roomKey].locked = true],
    ["ROOM_LOCKED", s => s.roomMeta[otherKey].locked = true],
    ["RESIZE_HELD", s => s.walls[0].dimUser = 1],
    ["RESIZE_PINNED", s => s.nodes[4].pinned = true],
    ["RESIZE_REQUIRED", s => s.roomCons.push({ id:21, type:"roomArea", mode:"exact", room:otherKey, value:11.31 })],
    ["OPENING_BLOCKED", s => s.openings.push({ id:22,wall:2,s:350,width:90,height:200,type:"door" })],
    ["PERMISSION_DENIED", s => s.workspace = { role:"viewer" }],
    ["PERMISSION_DENIED", s => s.sharedViewOnly = true],
  ]) {
    const state = flat();
    change(state);
    const original = structuredClone(state);
    assert.equal(prepare(state, { side:"right" }).reason, reason);
    assert.deepEqual(state, original);
  }
  assert.equal(prepare(flat(), { deltaWidth:410, side:"right" }).reason, "RESIZE_COLLAPSED");
});

test("a new collision names the item and a previously overlapping pair can still move", () => {
  const state = flat();
  state.items.push(chair(20,430,100), chair(21,490,100));
  const hit = prepare(state, { side:"right" });
  assert.equal(hit.reason, "RESIZE_ITEM_OVERLAP");
  assert.equal(hit.blocker.name, "Chair 20");
  state.items[1].x = 460;
  assert.ok(prepare(state, { side:"right" }).ok);
  state.items[0].locked = true;
  assert.equal(prepare(state, { side:"right" }).reason, "ITEM_LOCKED");
  state.items[0].locked = false;
  state.items[0].x = 450;
  assert.equal(prepare(state, { side:"right" }).reason, "RESIZE_ITEM_OUTSIDE");
  state.items[0].x = 470;
  assert.equal(prepare(state, { deltaWidth:45,side:"right" }).reason, "RESIZE_ITEM_IN_WALL");
});

function shaped(points) {
  const state = flat();
  state.nodes = points.map(([x,z]) => ({ x,z }));
  state.walls = points.map((_,a) => ({ id:a+1, a, b:(a+1)%points.length, thickness:10, height:260 }));
  const key = state.walls.map(w => w.id).join(",");
  state.roomMeta = { [key]: { name: "Study" } };
  return { state, roomKey:key };
}

for (const [name, points, walls] of [
  ["L-shaped", [[0,0],[400,0],[400,300],[200,300],[200,150],[0,150]], [6]],
  ["stepped", [[0,0],[400,0],[400,300],[100,300],[100,220],[50,220],[50,120],[0,120]], [8]],
  ["shaft corner", [[0,0],[400,0],[400,300],[60,300],[60,240],[0,240]], [6]],
  ["slanted corner", [[0,0],[400,0],[400,300],[100,300],[0,200]], [5,4]],
  ["split face", [[0,0],[400,0],[400,300],[0,300],[0,200],[60,200],[60,120],[0,120]], [4,8]],
]) {
  test(name + " uses the outermost faces and keeps the inner steps", () => {
    const {state, roomKey} = shaped(points);
    for (const deltaWidth of [30,-20]) {
      const view = preview(state, { roomKey, deltaWidth, side:"left" });
      assert.deepEqual(view.room.from, { width:390, depth:290 });
      assert.deepEqual(view.room.to, { width:390 + deltaWidth, depth:290 });
      assert.deepEqual(view.walls.map(w => w.id).sort(), walls.slice().sort());
      for (const [x,z] of points.filter(([x]) => x > 0 && !walls.includes(4)))
        assert.ok(view.outline.some(p => p.x === x && p.z === z));
    }
  });
}

test("a short niche sets the span when explicitly chosen, otherwise prefer the main wall", () => {
  const {state, roomKey} = shaped([[0,0],[400,0],[400,300],[50,300],[50,80],[0,80]]);
  assert.equal(preview(state, {roomKey}).walls[0].side, "right");
  const view = preview(state, {roomKey, side:"left", deltaWidth:-20});
  assert.equal(view.walls[0].id, 6);
  assert.equal(view.room.to.width, 370);
  assert.ok(view.outline.some(p => p.x === 50 && p.z === 80));
  assert.equal(prepare(state, {roomKey, side:"left", deltaWidth:-70}).ok, false);
});

test("a bevel can stretch when its far corner is pinned, unless its angle is kept", () => {
  const {state, roomKey} = shaped([[0,0],[400,0],[400,300],[100,300],[0,200]]);
  state.nodes[3].pinned = true;
  const request = {roomKey, side:"left"};
  assert.deepEqual(preview(state, request).walls.map(w => w.id), [5]);
  state.wallCons.push({ id:20, type:"wallAngle", wall:4, ref:3, value:45 });
  const result = prepare(state, request);
  assert.equal(result.reason, "RESIZE_PINNED");
  assert.equal(result.blocker.name, "W3·B");
  assert.equal(preview(state, {roomKey}).walls[0].side, "right");
});

test("the shared side's kept offset wins over an outside wall refusal", () => {
  const state = flat();
  state.walls[5].locked = true;
  state.wallCons.push({ id:21, type:"offset", wall:7, ref:6, value:400 });
  const result = prepare(state);
  assert.equal(result.reason, "RESIZE_HELD");
  assert.equal(result.blocker.name, "W7 / W6");
  assert.deepEqual(result.blocker.dimension, { type:"offset", value:400, angle:false });
});

test("an intervening change cannot silently switch the confirmed wall", () => {
  const state = flat(), prepared = prepare(state, { expectedVersion: 1 });
  state.walls[6].locked = true;
  const before = structuredClone(state);
  const result = executePrepared(prepared, { state, history:{ current:() => 2 } }, { history:false });
  assert.equal(result.reason, "PREVIEW_INVALIDATED");
  assert.deepEqual(state, before);
});

function kept(extra = false) {
  const state = flat(extra);
  state.wallCons.push({ id:21, type:"offset", wall:7, ref:6, wallFace:-1, refFace:1, value:390 });
  return state;
}

function accept(offer, request = {}) {
  return { ...params, ...request, side:offer.side, holdUpdates:offer.holds.map(({kind,id,to}) => ({kind,id,to})) };
}

test("a kept face offset offers both sides in cost order and requires explicit consent", () => {
  const state = kept(), original = structuredClone(state);
  const failure = prepare(state);
  assert.equal(failure.reason, "RESIZE_HELD");
  assert.deepEqual(failure.blocker.dimension, { type:"offset", value:390, angle:false });
  assert.deepEqual(failure.offers.map(o => o.side), ["right","left"]);
  for (const offer of failure.offers) {
    assert.deepEqual(offer.holds, [{ kind:"dimension", type:"offset", id:21, name:"W7 / W6", from:390, to:420, angle:false }]);
    assert.deepEqual(offer.preview.holds, offer.holds);
    assert.deepEqual(preview(state, accept(offer)), offer.preview);
  }
  assert.deepEqual(state, original);
  assert.ok(executeCommand(command, accept(failure.offers[1]), { state }, { history:false }).ok);
  assert.equal(state.nodes[0].x, -30);
  assert.deepEqual(state.wallCons, [{ ...original.wallCons[0], value:420 }]);
  assert.equal(prepare(state).reason, "RESIZE_HELD");
});

test("a clear length stays kept and uses the wall's authored measurement face", () => {
  for (const [dimSide, from] of [[1,390],[0,400]]) {
    const state = flat();
    const wall = Object.assign(state.walls[0], {dimUser:1, lock:true, dimSide, lockAng:0, lockL:400, lockClearL:from, clearL:from});
    const [offer] = prepare(state, {side:"right"}).offers;
    assert.deepEqual(offer.holds, [{ kind:"wall", type:"length", id:1, name:"W1", from, to:from+30, angle:false }]);
    assert.ok(executeCommand(command, accept(offer), {state}, {history:false}).ok);
    assert.deepEqual([wall.lock,wall.dimUser,wall.lockL,wall.lockClearL,wall.clearL,wall.lockAng], [true,1,430,from+30,from+30,0]);
  }
});

test("an offset chain prefers fewer changes and preserves both offset sign conventions", () => {
  for (const signed of [true,false]) {
    const state = kept();
    const offset = {id:22, type:"offset", wall:3, ref:7, ...(signed ? {value:-400} : {value:400, offsetSign:-1})};
    state.wallCons.push(offset);
    const [left,right] = prepare(state).offers;
    assert.deepEqual([left.side,left.holds.length,right.side,right.holds.length], ["left",1,"right",2]);
    assert.deepEqual(right.holds.map(h => h.to), [420,signed ? -370 : 370]);
    assert.ok(executeCommand(command, accept(right), {state}, {history:false}).ok);
    assert.equal(offset.value, signed ? -370 : 370);
    assert.equal(offset.offsetSign, signed ? undefined : -1);
  }
});

test("a second axis discovers its own kept size before preview, including an explicit depth side", () => {
  const state = kept();
  state.wallCons.push({id:22,type:"offset",wall:5,ref:1,value:300});
  const request = {deltaDepth:15,side:"bottom"};
  const [offer] = prepare(state, request).offers;
  assert.equal(offer.side, "bottom");
  assert.deepEqual(offer.holds.map(h => h.to), [420,315]);
  const accepted = accept(offer, request);
  accepted.holdUpdates.reverse();
  assert.deepEqual(preview(state, accepted), offer.preview);
  assert.ok(executeCommand(command, accepted, {state}, {history:false}).ok);
  assert.deepEqual(state.wallCons.map(c => c.value), [420,315]);
  assert.equal(state.nodes[4].z, 315);
});

test("a side drops supersets and duplicates before the best three alternatives are taken", () => {
  const option = (side, ids, outer = 0) => ({ side, holds:ids.map(id => ({kind:"wall",id})),
    outer, niches:0, safe:0, preview:{otherRooms:[]} });
  const a = option("right",[1]), b = option("left",[1],1), c = option("right",[2,3]);
  const choices = rankedResizes([option("right",[1,2]), option("right",[1],1),
    option("left",[2,3],1), b,c,a]);
  assert.deepEqual(choices, [a,b,c]);
});

test("a rigidly carried wall keeps its stored target and an offset cannot flip sides", () => {
  const state = kept();
  Object.assign(state.walls[6], {lock:true,lockL:300,lockClearL:289.99,clearL:289.99,lockAng:90});
  const original = structuredClone(state.walls[6]);
  const [offer] = prepare(state,{side:"right"}).offers;
  assert.deepEqual(offer.holds.map(h => h.id), [21]);
  assert.ok(executeCommand(command, accept(offer), {state}, {history:false}).ok);
  assert.deepEqual(state.walls[6], original);
  state.nodes.push({x:440,z:500},{x:440,z:650});
  state.walls.push({id:11,a:6,b:7,thickness:10,height:260});
  state.wallCons.push({id:22,type:"offset",wall:7,ref:11,value:10});
  assert.deepEqual(prepare(state,{side:"right"}).offers, []);
});

test("a T junction, opening, rider, wall length and offset share one exact undo and redo", () => {
  const state = kept(true);
  state.items.push(chair(20,370,450),chair(21,370,450,{on:20,elev:80,w:12,d:12,h:10}));
  state.walls[8].dimUser = 1;
  state.openings.push({id:24,wall:7,type:"door",s:140,width:78,height:200});
  const get = () => JSON.stringify(state);
  const history = createHistory({ get, set(json) {
    for (const key of Object.keys(state)) delete state[key];
    Object.assign(state, JSON.parse(json));
  }});
  history.seed();
  const original = get();
  const [offer] = prepare(state, {side:"right"}).offers;
  assert.deepEqual(offer.preview.walls.map(w => w.id), [7,8]);
  assert.deepEqual(offer.holds.map(h => h.id), [9,21]);
  assert.equal(get(), original);
  const result = executeCommand(command, accept(offer), {state,history});
  assert.ok(result.ok, JSON.stringify(result));
  assert.ok(result.changed.some(c => c.kind === "opening" && c.id === 24));
  assert.equal(state.nodes[6].x, 430);
  assert.deepEqual(state.items.map(i => i.x), [400,400]);
  assert.equal(state.walls[8].lockClearL, 420);
  assert.equal(state.walls[8].dimUser, 1);
  assert.equal(state.wallCons[0].value, 420);
  const resized = get();
  history.undo();
  assert.equal(get(), original);
  assert.equal(history.canUndo(), false);
  history.redo();
  assert.equal(get(), resized);
  assert.equal(history.canRedo(), false);
});

test("only the complete current set with exact targets and the selected side is valid", () => {
  const state = kept();
  state.walls[0].dimUser = 1;
  const approved = accept(prepare(state).offers[0]);
  const [a,b] = approved.holdUpdates;
  for (const holdUpdates of [null, [], [a], [a,a], [a,b,b], [a,{...b,id:String(b.id)}], [a,{...b,kind:"wall"}],
    [a,{...b,to:b.to+1e-9}], [a,{...b,to:String(b.to)}], [a,{...b,from:390}]]) {
    assert.equal(prepare(state, {...approved,holdUpdates}).reason, "PREVIEW_INVALIDATED");
  }
  assert.equal(prepare(state, {holdUpdates:[a,b]}).reason, "PREVIEW_INVALIDATED");
  assert.equal(prepare(state, {...approved,deltaWidth:40}).reason, "PREVIEW_INVALIDATED");
  const prepared = prepare(state, approved);
  state.wallCons[0].value -= 0.01;
  assert.equal(executePrepared(prepared, {state}, {history:false}).reason, "PREVIEW_INVALIDATED");
  state.wallCons[0].value = 390;
  state.wallCons[0].expr = "span";
  const before = structuredClone(state);
  assert.equal(executePrepared(prepared, {state}, {history:false}).reason, "PREVIEW_INVALIDATED");
  assert.deepEqual(state, before);
  state.wallCons.length = 0;
  assert.equal(prepare(state, approved).reason, "PREVIEW_INVALIDATED");
  delete state.walls[0].dimUser;
  assert.equal(prepare(state, approved).reason, "PREVIEW_INVALIDATED");
});

test("a hold never hides a pin, lock, formula, relation, opening, room requirement or furniture conflict", () => {
  for (const change of [
    s => s.nodes[4].pinned = true,
    s => s.walls[6].locked = true,
    s => s.layers = {structure:{locked:true}},
    s => s.roomMeta[otherKey].locked = true,
    s => s.wallCons[0].expr = "span",
    s => s.wallCons.push({id:22,type:"equalLength",wall:1,ref:2}),
    s => s.roomCons.push({id:23,type:"roomArea",mode:"exact",room:otherKey,value:11.31}),
    s => s.openings.push({id:25,wall:2,s:350,width:90,height:200,type:"door"}),
    s => s.items.push(chair(20,430,100,{locked:true})),
    s => s.items.push(chair(20,430,100),chair(21,490,100)),
    s => s.items.push(chair(20,450,100)),
    s => { s.openings.push({id:25,wall:7,s:150,width:80,height:200,type:"door"}); s.items.push(chair(20,490,150)); },
  ]) {
    const state = kept();
    change(state);
    const original = structuredClone(state);
    const result = prepare(state, {side:"right"});
    assert.equal(result.ok, false, String(change));
    assert.equal(result.offers?.length || 0, 0, String(change));
    assert.deepEqual(state, original);
  }
});

test("a bevel cannot change a kept angle along with a kept wall length", () => {
  const { state,roomKey } = shaped([[0,0],[400,0],[400,300],[100,300],[0,200]]);
  state.walls[0].dimUser = 1;
  state.nodes[0].pinned = state.nodes[4].pinned = true;
  const request = {roomKey,side:"right",deltaDepth:20};
  assert.ok(prepare(state, request).offers.length);
  state.wallCons.push({id:20,type:"wallAngle",wall:4,ref:3,value:45});
  const result = prepare(state, request);
  assert.equal(result.reason, "RESIZE_HELD");
  assert.deepEqual(result.offers, []);
});

test("a door is not carried to a place a chair blocks", () => {
  const state = flat();
  state.openings.push({ id:30, wall:2, type:"door", s:150, width:80, height:200 });
  state.items.push(chair(31, 630, 30));
  const result = prepare(state, { deltaWidth:80, side:"right" });
  assert.equal(result.reason, "RESIZE_ITEM_IN_DOORWAY");
  assert.equal(result.blocker.id, 31);
  state.items = [];
  assert.ok(prepare(state, { deltaWidth:80, side:"right" }).ok);
});

test("concrete is flagged for the safe room itself and for its neighbour", () => {
  for (const key of [roomKey, otherKey]) {
    const state = flat();
    state.roomMeta[key] = { name:"ממ״ד" };
    assert.equal(preview(state, { side:"right" }).walls[0].safe, true);
  }
  const state = flat();
  state.roomMeta[otherKey].roomType = "safeRoom";
  assert.equal(preview(state).walls[0].side, "left", "a free outside wall goes before the concrete");
});

test("a preview belongs to its floor, even when another floor has the same walls", () => {
  const state = { ...flat(), workspace: { activeFloor: "a" } };
  const prepared = prepare(state);
  state.workspace.activeFloor = "b";
  const before = structuredClone(state);
  assert.equal(executePrepared(prepared, { state }, { history:false }).ok, false);
  assert.deepEqual(state, before);
  state.workspace.activeFloor = "a";
  assert.equal(executePrepared(prepared, { state }, { history:false }).ok, true);
});
