import "./helpers/israel_region.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { clientSnapshot, capturePictures, heldSelection } from "../js/client_capture.js";
import { clientPlan, pictureBounds } from "../js/client_plan.js";
import {readPlan,diffPlans,diffStates,rows} from "../js/plan_sync/changes.js";
import {applyBatch} from "../js/plan_sync/batches.js";
import {writePlan} from "../js/plan_sync/scene.js";
import { pauseStructureSync, syncStructureIfChanged } from "../js/plan_sync.js";
import { S } from "../js/state.js";
import { NET } from "../js/net.js";
import { presentationHTML } from "../js/client_presentation.js";

const PIXEL = "data:image/jpeg;base64,AAAA";
const base = { title: "Flat 4", client: "", date: "26/12/2026", note: "", he: false, hero: PIXEL, plans: [{ name: "", src: PIXEL }], pictures: [{ name: "Sofa corner", src: PIXEL }],
  rooms: [{ name: "Kitchen", storey: "Ground floor", size: "390 × 490 cm", areaText: "19.11 m²" }], areaTotal: "19.11 m²", sizes: true, cost: "" };
const pages = html => (html.match(/<div class="page/g) || []).length;

test("a cover, the plan, a page a picture and the rooms", () => {
  const html = presentationHTML(base);
  assert.equal(pages(html), 4);
  assert.match(html, /Sofa corner/);
  assert.doesNotMatch(html, /Rough cost/, "no price unless it is asked for");
  assert.match(presentationHTML({ ...base, cost: "₪178,800" }), /Rough cost.*₪178,800/);
});

test("without 3D it still has a cover, and nothing chosen leaves only that", () => {
  assert.equal(pages(presentationHTML({ ...base, hero: null })), 4);
  assert.equal(pages(presentationHTML({ ...base, plans: [], pictures: [], rooms: [] })), 1);
});

test("names are text and only our own pictures are shown", () => {
  const html = presentationHTML({ ...base, title: "<img src=x>", client: "<b>A</b>", pictures: [{ name: "x", src: "https://example.com/a.png" }, { name: "y", src: "data:image/svg+xml;base64,AAAA" }] });
  assert.doesNotMatch(html, /<img src=x>|<b>A|example\.com|svg\+xml/);
  assert.equal(pages(html), 3);
});

test("Hebrew reads from the right and two storeys are two tables", () => {
  const html = presentationHTML({ ...base, he: true, rooms: [...base.rooms, { name: "חדר שינה", storey: "קומה 1", size: "", areaText: "12 m²" }] });
  assert.match(html, /<html dir="rtl" lang="he">/);
  assert.match(html, /<h2 dir="auto">קומה 1<\/h2>/);
});

for (const he of [false, true]) {
  test("60 rooms with wrapped names and a final estimate in " + (he ? "Hebrew" : "English"), () => {
    const rooms = Array.from({ length: 60 }, (_, i) => ({
      ...base.rooms, name: (he ? "חדר שינה עם מרפסת גדולה " : "Large bedroom with a balcony ").repeat(4),
      areaText: (i + 1) + " m²",
    }));
    const html = presentationHTML({ ...base, he, rooms, cost: "₪178,800" });
    const schedule = html.split('<div class="page schedule">').slice(1);
    assert.ok(schedule.length > 1);
    for (const page of schedule) {
      if (page.includes("<tbody>")) assert.ok(page.includes(he ? "<th>חדר</th>" : "<th>Room</th>"));
    }
    assert.deepEqual([...html.matchAll(/<bdi dir="ltr">(\d+) m²<\/bdi>/g)].map(m => +m[1]), rooms.map((_, i) => i + 1));
    assert.ok(schedule.at(-1).includes('class="sum"'));
    assert.ok(schedule.at(-1).includes("₪178,800"));
    assert.equal(html.split("₪178,800").length, 2);
  });
}

function house() {
  const nodes = [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 300 }, { x: 0, z: 300 }];
  const walls = nodes.map((_, i) => ({ id: i + 1, a: i, b: (i + 1) % 4, height: 260, thickness: 10 }));
  const scene = { nodes, walls, items: [{ id: 9, type: "bed", x: 100, z: 100, w: 100, d: 200, h: 50 }],
    openings: [{ id: 5, wall: 1, width: 80, s: 120, type: "door" }], roomMeta: { "1,2,3,4": { name: "Private" } } };
  return { ...structuredClone(scene), workspace: { activeFloor: "ground", floors: [
    { id: "ground", scene: {} }, { id: "upper", elevation: 300, scene: { spatial: {
      ...scene, rooms: { "1,2,3,4": { name: "Hidden", hidden: true } },
    } } },
  ] } };
}

test("a hidden room and its contents are absent from the pictures and the schedule", () => {
  const { floors } = clientSnapshot(house());
  assert.equal(floors[0].rooms[0].name, "Private");
  const upper = floors[1];
  assert.deepEqual(upper.rooms, []);
  assert.deepEqual(upper.scene.items, []);
  assert.deepEqual(upper.scene.walls, []);
  assert.deepEqual(upper.scene.openings, []);
});

test("the crop follows the turn of a long narrow plan", () => {
  const points = [{ x: 100, z: 40 }, { x: 1100, z: 40 }, { x: 1100, z: 140 }, { x: 100, z: 140 }];
  const bounds = pictureBounds(points, Math.PI / 2);
  assert.ok(Math.abs(bounds.width - 100) < 1e-8);
  assert.ok(Math.abs(bounds.height - 1000) < 1e-8);
  const diagonal = pictureBounds(points, Math.PI / 4);
  assert.ok(Math.abs(diagonal.width - 1100 / Math.sqrt(2)) < 1e-8);
  assert.ok(Math.abs(diagonal.height - diagonal.width) < 1e-8);
});

test("only an explicit opt-in paints the original drawing on the detached canvas", async () => {
  const state = house();
  state.nodes.forEach((n,i)=>n.vid="v"+i);
  state.workspace.floors[1].scene.spatial.nodes?.forEach((n,i)=>n.vid="u"+i);
  state.planRot = 90;
  state.blueprintTrace = { dataUrl: PIXEL, width: 600, height: 400, cmPerPx: 1 };
  state.site = { image: "private site photo" };
  state.notes = ["maker only"];
  const floor = clientSnapshot(state).floors[0];
  const calls = [];
  const context = new Proxy({}, { get: (_, name) => (...args) => calls.push([name, ...args]) });
  const canvas = { getContext: () => context, toDataURL: () => PIXEL };
  const { document, Image } = globalThis;
  globalThis.document = { createElement: () => canvas };
  globalThis.Image = class { async decode() {} };
  try {
    await clientPlan(floor);
    assert.ok(canvas.height > canvas.width);
    assert.equal(calls.filter(c => c[0] === "drawImage").length, 0);
    assert.ok(calls.some(c => c[0] === "fillText" && c[1] === "Private"));
    assert.ok(calls.some(c => c[0] === "fillText" && c[1].includes("²")));
    assert.ok(!calls.some(c => c[1] === "maker only"));
    calls.length = 0;
    await clientPlan(floor, true);
    const images = calls.filter(c => c[0] === "drawImage");
    assert.equal(images.length, 1);
    assert.equal(images[0][1].src, PIXEL);
    assert.ok(calls.indexOf(images[0]) < calls.findIndex(c => c[0] === "fill"));
  } finally {
    globalThis.document = document;
    globalThis.Image = Image;
  }
});

test("a stored floor receives its own structure without replacing the active plan", () => {
  const state = house();
  state.nodes.forEach((n,i)=>n.vid="v"+i);
  state.workspace.floors[1].scene.spatial.nodes?.forEach((n,i)=>n.vid="u"+i);
  const walls = state.walls;
  const upper = state.workspace.floors[1].scene.spatial;
  const before = readPlan(state);
  const changes = upper.walls.map(w=>({floor:"upper",kind:"wall",id:w.id,was:w}));
  changes.push({floor:"upper",kind:"opening",id:5,was:upper.openings[0]});
  const result = applyBatch(before,changes);
  assert.ok(!result.reason,result.reason);
  writePlan(state,result.plan,result.changes);
  assert.equal(state.walls, walls);
  assert.deepEqual(state.workspace.floors[1].scene.spatial.walls, []);
});

test("capture sends no structural packet and preserves a peer edit on failure and cancellation", async () => {
  const state = house();
  state.nodes.forEach((n,i)=>n.vid="v"+i);
  state.workspace.floors[1].scene.spatial.nodes?.forEach((n,i)=>n.vid="u"+i);
  Object.assign(S, state, { SC: 2, OX: 12, OY: 45, tool: "select", sel: { kind: "item", ref: state.items[0] } });
  const before = { spatial: S.spatial, layers: S.layers, sel: S.sel, workspace: S.workspace };
  const packets = [];
  const previous = globalThis.window;
  globalThis.window = { dispatchEvent(event) { if (event.type === "planner-plan-op-requested") packets.push(event.detail); } };
  NET.connected = true;
  try {
    S.nodes.forEach((n,i)=>n.vid="v"+i);
    const beforePlan = readPlan(S);
    const snapshot = clientSnapshot(S);
    assert.equal(S.workspace.activeFloor, "ground");
    await assert.rejects(capturePictures(snapshot, () => false, async floor => {
      floor.scene.nodes[0].x = 700;
      assert.equal(syncStructureIfChanged(), false);
      const result = applyBatch(beforePlan,[{floor:"ground",kind:"node",id:"v0",field:"x",now:12}]);
      writePlan(S,result.plan,result.changes);
      throw new Error("picture failed");
    }, () => {}), /picture failed/);
    let closed = false;
    const result = await capturePictures(snapshot, () => closed, async () => { closed = true; }, () => assert.fail());
    assert.equal(result, null);
    assert.equal(S.nodes[0].x, 12);
    assert.equal(S.workspace.activeFloor, "ground");
    assert.equal(S.SC, 2);
    assert.equal(S.OX, 12);
    assert.equal(S.OY, 45);
    assert.equal(S.tool, "select");
    for (const key of Object.keys(before)) assert.equal(S[key], before[key]);
    assert.deepEqual(packets, []);
  } finally {
    NET.connected = false;
    globalThis.window = previous;
  }
});

test("a paused structure is published once, after the pause", () => {
  Object.assign(S, house());
  NET.connected = true;
  const previous = globalThis.window;
  globalThis.window = { dispatchEvent() {} };
  try {
    S.nodes.forEach((n,i)=>n.vid="v"+i);
    S.workspace.floors[1].scene.spatial.nodes.forEach((n,i)=>n.vid="u"+i);
    const beforePlan = readPlan(S);
    const resume = pauseStructureSync();
    S.nodes[0].x = 55;
    assert.equal(syncStructureIfChanged(), false);
    resume(); resume();
    assert.equal(diffPlans(beforePlan,readPlan(S)).length,1);
    assert.deepEqual(diffPlans(readPlan(S),readPlan(S)),[]);
  } finally { NET.connected = false; globalThis.window = previous; }
});

test("the selection is found again by id after the floor's objects were replaced", () => {
  const state = { ...house(), sel: { kind: "item", ref: null } };
  state.sel.ref = state.items[0];
  const back = heldSelection(state);
  assert.equal(back().ref, state.items[0]);
  state.items = structuredClone(state.items);
  assert.equal(back().ref, state.items[0]);
  state.items = [];
  assert.equal(back(), null);
});

test("presentation restores every visited floor's hour before leaving, even on failure", async () => {
  const {readFileSync} = await import("node:fs");
  const {runInNewContext} = await import("node:vm");
  const {sourceFunctionText} = await import("./helpers/source_function.mjs");
  const load = (file,name,services) => runInNewContext("(" + sourceFunctionText(
    readFileSync(new URL("../js/" + file,import.meta.url),"utf8"),name) + ")",services);
  const state = {workspace:{activeFloor:"a"},hour:10};
  const hours = {a:10,b:12,c:14}, viewed = [], noop = () => {};
  const views = [{id:1,floor:"b",hour:19},{id:2,floor:"c",hour:7}];
  const services = {
    S:state, cameraViews:() => views, floorById:() => true,
    async switchFloorAndWait(id) {
      hours[state.workspace.activeFloor] = state.hour;
      state.workspace.activeFloor = id;
      state.hour = hours[id];
      return true;
    },
    setHour:hour => { state.hour = hour; }, applyLens:noop, restoreNavigationView:noop,
    window:{dispatchEvent:noop}, CustomEvent:class {}, has3D:() => true, getNavigationView:noop,
    currentLens:noop, heldSelection:() => noop, pauseStructureSync, render2D:noop,
    document:{body:{classList:{contains:() => true}}},
    async picture3D() {
      viewed.push(state.hour);
      if (state.workspace.activeFloor === "c") throw new Error("capture failed");
    }
  };
  services.recallView = load("camera_views_ui.js","recallView",services);
  const capture = load("client_views.js","clientViews",services);
  await assert.rejects(capture({views},{pictures:[]},() => false),/capture failed/);
  assert.deepEqual(viewed,[10,19,7]);
  assert.deepEqual(hours,{a:10,b:12,c:14});
  assert.equal(state.workspace.activeFloor,"a");
  assert.equal(state.hour,10);
});

test("presentation respects parent, category and user visibility on every floor", t => {
  const state = house();
  state.nodes.forEach((n,i)=>n.vid="v"+i);
  state.workspace.floors[1].scene.spatial.nodes?.forEach((n,i)=>n.vid="u"+i);
  state.layers = {furniture:{vis:"hide",sub:{furniture:{vis:"show"}}}};
  state.workspace.floors[1].scene.spatial.rooms = {};
  const visible = source => clientSnapshot(source).floors.map(f => f.scene.items.length);
  assert.deepEqual(visible(state),[0,0]);
  const previous = {workspace:S.workspace,layers:S.layers,spatial:S.spatial};
  t.after(() => Object.assign(S,previous));
  S.workspace = state.workspace;
  S.layers = state.layers;
  S.spatial = {...state,instances:state.items,rooms:state.roomMeta};
  assert.deepEqual(visible(S),[0,0]);
  state.layers.furniture.vis = "show";
  assert.deepEqual(visible(S),[1,1]);
  state.layers.furniture.sub.furniture.vis = "hide";
  assert.deepEqual(visible(S),[0,0]);
  state.layers.furniture.sub.furniture.vis = "show";
  state.workspace.userLayers = [{id:"private",vis:"hide"}];
  state.items[0].ulayer = "private";
  assert.deepEqual(visible(S),[0,1]);
  assert.deepEqual(visible(state),[0,1]);
});
