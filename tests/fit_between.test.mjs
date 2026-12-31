import { ownerHome, withOwnerHome } from "./helpers/owner_home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { gapAt, gapBetween } from "../js/wall_gap.js";
import { planFitBetween, applyFitBetween, suggestFit } from "../js/fit_between.js";
import { cutList, makeBlankSpec } from "../js/cabinet.js";
import { itemCorners } from "../js/placement_resolver.js";
import { resolveItemDrag } from "../js/item_wall_snap.js";
import { wallSnapSegments } from "../js/item_orient.js";
import { createHistory } from "../js/edit_history.js";
import { calibrationScale, pixelToWorld } from "../js/blueprint_trace.js";
import { WALL_T } from "../js/state.js";

const point = { x: 39, z: 40 };
const pick = { point, wallA: 1, wallB: 2 };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);
function corridor(width = 78) {
  const x = width + 5;
  return {
    nodes: [{ x: -5, z: 0 }, { x: -5, z: 200 }, { x, z: 200 }, { x, z: 0 }],
    walls: [
      { id: 1, a: 0, b: 1, thickness: 10 },
      { id: 2, a: 2, b: 3, thickness: 10 },
      { id: 3, a: 0, b: 3, thickness: 10 },
    ],
    items: [], openings: [], idc: 10,
  };
}

test("finished faces, reversed endpoints, and ignored openings", () => {
  const state = corridor();
  state.openings.push({ id: 4, wall: 1, s: 40, width: 80, height: 220, type: "passage" });
  const before = structuredClone(state);
  const result = gapAt(state, point, { x: 20, z: 0 });
  assert.equal(result.gap, 78);
  assert.deepEqual(result.wallIds, [1, 2]);
  assert.equal(gapBetween(state, point, 1, 2).gap, 78);
  assert.equal(gapAt(state, point, { wallA: 2, wallB: 1 }).gap, 78);
  assert.equal(gapBetween(state, point, 1, 3).reason, "parallel");
  assert.equal(gapBetween(state, { x: 100, z: 40 }, 1, 2).reason, "facing");
  assert.equal(gapBetween(state, { x: 40, z: 250 }, 1, 2).reason, "span");
  assert.deepEqual(state, before);
  state.nodes[2].z = 400;
  state.nodes[3].z = 210;
  assert.equal(gapBetween(state, point, 1, 2).reason, "span");
});

test("a curved wall is measured along its chords", () => {
  const state = corridor();
  state.walls[0].bulge = 0.2;
  const result = gapAt(state, { x: 40, z: 100 }, { x: 1, z: 0 });
  assert.ok(result.ok);
  assert.ok(Math.abs(Math.abs(result.gap - 78) - 20) < 0.2);
});

test("an 85 cm calibrated distance is 75 cm clear with two centred 10 cm walls", () => {
  const scale = calibrationScale({ x: 0, y: 0 }, { x: 800, y: 0 }, 400);
  const ref = { cmPerPx: scale, width: 0, height: 0 };
  const state = corridor();
  state.nodes = [0, 170].flatMap(x => [0, 400].map(y => pixelToWorld(ref, { x, y })));
  state.walls.pop();
  for (const wall of state.walls) wall.thickness = WALL_T;
  assert.equal(gapAt(state, point, { x: 1, z: 0 }).gap, 75);
  Object.assign(state.walls[0], { loc: "face", dimSide: -1, datum: "exterior" });
  Object.assign(state.walls[1], { loc: "face", dimSide: 1, datum: "interior" });
  assert.equal(gapAt(state, point, { x: 1, z: 0 }).gap, 85);
  for (const wall of state.walls) Object.assign(wall, { loc: "center", thickness: 7, datum: "center" });
  assert.equal(gapAt(state, point, { x: 1, z: 0 }).gap, 78);
});

test("a fit fills the exact width, chooses a back within reach, and leaves the plan alone", () => {
  const state = corridor(85.25), before = structuredClone(state);
  const fit = planFitBetween(state, pick);
  assert.equal(fit.ok, true);
  assert.deepEqual([fit.x, fit.z, fit.rot, fit.w, fit.d, fit.h, fit.elev], [42.625, 27.5, 0, 85.25, 45, 50, 210]);
  assert.equal(fit.back.wall, 3);
  assert.equal(planFitBetween(state, { ...pick, back: false }).z, point.z);
  assert.equal(planFitBetween(state, { ...pick, point: { x: 40, z: 140 } }).z, 140);
  assert.deepEqual(state, before);
});

test("conflicts are height-aware and exclude the item being fitted", () => {
  const state = corridor();
  state.items.push({ id: 5, x: 40, z: 25, w: 20, d: 20, h: 50, elev: 210 });
  state.openings.push({ id: 6, wall: 3, s: 44, width: 75, height: 205, type: "door", swingDir: "R_OUT" });
  assert.deepEqual(planFitBetween(state, pick).conflicts, [{ kind: "item", id: 5 }]);
  state.openings[0].height = 220;
  const plan = planFitBetween(state, { ...pick, item: state.items[0] });
  assert.deepEqual(plan.conflicts, [{ kind: "door", id: 6 }]);
  assert.equal(plan.ok, false);
  assert.equal(applyFitBetween(state, pick).reason, "conflict");
});

test("a protected cabinet cannot receive a shallower suggestion or be refitted", () => {
  for (const lock of ["user","furniture","category","pin"]) {
    const state = corridor();
    const item = { id:7, type:"cabsys", x:39, z:50, rot:0, w:70, d:45, h:50, elev:210, ulayer:"k" };
    state.items.push(item);
    item.locked = lock === "pin";
    state.workspace = {userLayers:[{id:"k",locked:lock === "user"}]};
    state.layers = {furniture:{locked:lock === "furniture",sub:{kitchen:{locked:lock === "category"}}}};
    const options = {...pick, item, point:{x:39,z:192.5}};
    const plan = planFitBetween(state,options);
    assert.equal(plan.reason,"locked",lock);
    assert.ok(!plan.usableDepth);
    assert.equal(plan.toward,undefined);
    assert.equal(applyFitBetween(state,{...options,depth:15}).reason,"locked");
  }
});

test("automatic furniture work-set locks still allow a fit", () => {
  const state = corridor();
  state.layers = {furniture:{locked:true,autoLock:true}};
  const item = { id:7, type:"cabsys", x:39, z:50, rot:0, w:70, d:45, h:50, elev:210 };
  state.items.push(item);
  assert.ok(planFitBetween(state,{...pick,item}).ok);
});

test("ceiling checks apply to suggested depths, positions and direct fits", () => {
  const state = corridor();
  state.nodes.push({x:-5,z:110});
  state.walls[0].b = 4;
  state.walls.push({id:4,a:4,b:1},{id:5,a:1,b:2});
  const item = { id:7, type:"cabsys", x:39, z:50, rot:0, w:70, d:45, h:50, elev:210 };
  state.items.push(item);
  const options = {...pick, item, point:{x:39,z:100}, height:80, elevation:210};
  const short = planFitBetween(state,options);
  assert.ok(!short.usableDepth && !short.toward);
  for (const target of [item,undefined]) {
    const fit = {...options, item:target, depth:20};
    assert.equal(planFitBetween(state,fit).reason,"surface");
    assert.equal(applyFitBetween(state,fit).reason,"surface");
  }
});

test("an existing shelf becomes an open cabinet and keeps its identity", () => {
  const state = corridor();
  const shelf = { id: 7, type: "wallShelf", w: 85, d: 45, h: 50, elev: 210, x: 39, z: 27.5, rot: 0 };
  state.items.push(shelf);
  const history = createHistory({
    get: () => JSON.stringify(state.items),
    set: data => { state.items = JSON.parse(data); },
  }).seed();
  assert.equal(applyFitBetween(state, { ...pick, item: shelf }, { history }).ok, true);
  assert.equal(state.items[0], shelf);
  assert.deepEqual([shelf.type, shelf.w, shelf.cab.cols[0].door.t], ["cabsys", 78, "none"]);
  history.undo();
  assert.equal(state.items[0].type, "wallShelf");
  assert.equal(state.items[0].w, 85);
});

test("creation and refit each have one Undo, with a real open cabinet and a cut list", () => {
  const state = corridor();
  const history = createHistory({
    get: () => JSON.stringify(state),
    set: data => {
      for (const key of Object.keys(state)) delete state[key];
      Object.assign(state, JSON.parse(data));
    },
  }).seed();
  const before = JSON.stringify(state);
  const result = applyFitBetween(state, pick, { history });
  assert.equal(result.ok, true);
  const item = state.items[0];
  assert.equal(item.type, "cabsys");
  assert.equal(item.cab.elev, 210);
  assert.equal(item.cab.cols[0].door.t, "none");
  assert.equal(item.cab.cols[0].secs[0].t, "open");
  assert.ok(item.definitionId);
  assert.deepEqual(cutList(item).map(part => part.role), ["side", "bottom", "top", "back"]);
  const created = JSON.parse(JSON.stringify(item));
  assert.equal(applyFitBetween(state, { ...pick, item, depth: 40, back: false }, { history }).ok, true);
  assert.equal(state.items[0], item);
  assert.equal(item.d, 40);
  assert.equal(item.hold, undefined);
  history.undo();
  assert.deepEqual(state.items, [created]);
  assert.equal(state.parametric.definitions[created.definitionId].parameters.depth.value, 45);
  history.undo();
  assert.equal(JSON.stringify(state), before);
  assert.equal(history.canUndo(), false);
});

test("real flat refits the upper cabinet between the finished layers of W635 and W684", withOwnerHome, () => {
  const state = ownerHome("fit_between_flat");
  const item = { id: 689, x: 61, z: 142, w: 85, d: 45, h: 50, elev: 210, rot: 0,
    cab: makeBlankSpec("kitchenUpper", 85, 50, 45) };
  state.items = [item];
  const before = structuredClone(state);
  const fit = planFitBetween(state, { item, point: item });
  assert.equal(fit.ok, true);
  assert.deepEqual(fit.wallIds, [635, 684]);
  near(fit.w, 87.382159513791);
  assert.ok(fit.gap.back > fit.gap.front);
  assert.deepEqual(planFitBetween(state, { item, point: item, wallA: 635, wallB: 684 }), fit);
  assert.deepEqual(state, before);
  const history = createHistory({ get: () => JSON.stringify(state), set: () => {} }).seed();
  assert.equal(applyFitBetween(state, { point: item, item }, { history }).ok, true);
  near(item.rot, fit.rot);
  near(item.w, fit.w);
});

test("the mean axis fits both skew directions through five degrees, independent of wall order", () => {
  for (const angle of [0, 0.05, 0.2, 1, 3, 5]) {
    for (const sign of [-1, 1]) {
      const state = corridor(85);
      state.walls.pop();
      const radians = sign * angle * Math.PI / 180;
      state.nodes[2].x += 200 * Math.tan(radians);
      const center = { x: 47, z: 100 };
      const fit = planFitBetween(state, { point: center });
      assert.equal(fit.ok, true, `skew ${sign * angle}`);
      near(fit.rot, (360 - sign * angle / 2) % 360);
      near(fit.w, fit.gap.narrow);
      near(fit.gap.front - fit.gap.back, 2 * fit.d * Math.tan(radians / 2));
      near(fit.gap.wide, Math.max(fit.gap.back, fit.gap.front));
      const corners = itemCorners(fit, fit.x, fit.z, fit.rot);
      const left = corners.map(p => p.x);
      const right = corners.map(p => (90 - p.x) * Math.cos(radians) + p.z * Math.sin(radians) - 5);
      near(Math.min(...left), 0);
      near(Math.min(...right), 0);
      state.walls.reverse();
      for (const wall of state.walls) [wall.a, wall.b] = [wall.b, wall.a];
      const reversed = planFitBetween(state, { point: center, wallA: 2, wallB: 1 });
      assert.equal(reversed.ok, true);
      for (const key of ["x", "z", "rot", "w"]) near(reversed[key], fit[key]);
    }
  }
});

test("a tilted back sets the rotation and leaves the requested filler on both sides", () => {
  const state = corridor(85);
  state.nodes[3].z = 95 * Math.tan(Math.PI / 180);
  const fit = planFitBetween(state, { ...pick, clearance: 1.25 });
  assert.equal(fit.ok, true);
  assert.equal(fit.back.wall, 3);
  near(fit.rot, 1);
  for (const edge of ["front", "back"]) {
    near(fit.w + fit.filler.left[edge] + fit.filler.right[edge], fit.gap[edge]);
  }
  for (const side of ["left", "right"]) {
    near(Math.min(fit.filler[side].front, fit.filler[side].back), 1.25);
  }
  const corners = itemCorners(fit, fit.x, fit.z, fit.rot);
  for (const p of corners.slice(0, 2)) {
    near(p.z * Math.cos(Math.PI / 180) - (p.x + 5) * Math.sin(Math.PI / 180), 5);
  }
  const parallel = planFitBetween(corridor(), { ...pick, clearance: 2 });
  assert.equal(parallel.w, 74);
  assert.deepEqual(parallel.filler, { left: { front: 2, back: 2 }, right: { front: 2, back: 2 } });
});

test("a square back on a tapered run sets the orientation and the limiting edge", () => {
  for (const sign of [-1, 1]) {
    const state = corridor(85);
    const slope = sign * Math.tan(5 * Math.PI / 180);
    state.nodes[2].x += 200 * slope;
    const fit = planFitBetween(state, { ...pick, back: 3, clearance: 1 });
    assert.equal(fit.ok, true);
    assert.equal(fit.rot, 0);
    near(fit.gap.front - fit.gap.back, 45 * slope);
    near(fit.w, fit.gap.narrow - 2);
    near(fit.filler.left.front, 1);
    near(fit.filler.left.back, 1);
  }
});

test("layer-only side walls and an adjacent doorway preserve the finished gap", () => {
  const state = corridor(85);
  const side = state.walls[0];
  delete side.thickness;
  side.layers = [{ thickness: 2 }, { thickness: 6, main: true }, { thickness: 2 }];
  state.openings.push({ id: 5, type: "door", wall: 1, s: 130, width: 70, height: 220, swingDir: "R_OUT" });
  const before = structuredClone(state);
  const fit = planFitBetween(state, pick);
  assert.equal(fit.ok, true);
  assert.equal(fit.w, 85);
  assert.deepEqual(state, before);
});

test("refusals retain the measured gap, wall IDs and attempted pose where available", () => {
  const state = corridor();
  assert.equal(planFitBetween(state, {}).reason, "point");
  for (const options of [{ height: 0 }, { depth: 121 }, { elevation: -1 }, { clearance: -1 }]) {
    assert.equal(planFitBetween(state, { ...pick, ...options }).reason, "dimensions");
  }
  const missing = planFitBetween(state, { ...pick, wallB: 42 });
  assert.equal(missing.reason, "missing");
  assert.deepEqual(missing.wallIds, [1, 42]);
  const check = (reason, options = {}) => {
    const result = planFitBetween(state, { ...pick, ...options });
    assert.equal(result.ok, false);
    assert.equal(result.reason, reason);
    assert.deepEqual(result.wallIds, [1, 2]);
    assert.ok(result.gap.narrow > 0);
    for (const key of ["x", "z", "rot", "w", "d", "h", "elev"]) assert.ok(Number.isFinite(result[key]));
    return result;
  };
  assert.equal(check("width", { clearance: 25 }).w, 28);
  check("back", { back: 42 });
  check("span", { point: { x: 39, z: 190 } });
  check("missing", { item: 42 });
  const item = { id: 7, ...point, w: 85, d: 45, h: 50, elev: 210, locked: true };
  state.items.push(item);
  check("locked", { item });
  item.locked = false;
  state.items.push({ id: 8, on: 7, h: 10, elev: 260 });
  check("support", { item });
  assert.deepEqual(check("conflict").conflicts, [{ kind: "item", id: 7 }]);
  state.items.length = 0;
  state.nodes.push({ x: 20, z: 15 }, { x: 20, z: 35 });
  state.walls.push({ id: 4, a: 4, b: 5, height: 211, thickness: 5 });
  check("wall");
  state.walls[3].height = 210;
  assert.equal(planFitBetween(state, pick).ok, true);
  state.nodes[2].x += 200 * Math.tan(5.01 * Math.PI / 180);
  check("parallel");
  assert.equal(planFitBetween(state, { point }).reason, "parallel");
});

test("refit preserves both columns, their doors, drawers and custom shelves until explicitly opened", () => {
  const state = corridor(100);
  const cab = makeBlankSpec("kitchenUpper", 90, 90, 45);
  cab.cols = [
    { w: 40, door: { t: "hinged", leaves: 1, hinge: "L" }, secs: [{ t: "shelves", h: 86.4, n: 3 }] },
    { w: 44.6, door: { t: "hinged", leaves: 1, hinge: "R" }, secs: [{ t: "drawers", h: 86.4, n: 2 }] },
  ];
  const item = { id: 7, type: "cabsys", ...point, w: 90, d: 45, h: 90, elev: 130, cab };
  state.items.push(item);
  const history = createHistory({ get: () => JSON.stringify(state), set: () => {} }).seed();
  const refit = options => applyFitBetween(state, { ...pick, item, ...options }, { history });
  assert.equal(refit().ok, true);
  assert.deepEqual([item.w, item.h, item.elev], [100, 90, 130]);
  assert.deepEqual(item.cab.cols.map(c => c.door), cab.cols.map(c => c.door));
  assert.deepEqual(item.cab.cols.map(c => [c.secs[0].t, c.secs[0].n]), [["shelves", 3], ["drawers", 2]]);
  assert.equal(refit({ open: true }).ok, true);
  assert.deepEqual(item.cab.cols.map(c => c.door.t), ["none", "none"]);
  assert.deepEqual(item.cab.cols.map(c => c.secs[0].n), [3, 2]);
});

test("a blocked drag's target gives a dry run at the item's height, depth and elevation", () => {
  const state = corridor();
  const item = { id: 7, type: "cabsys", x: -80, z: 130, w: 85, d: 36, h: 65, elev: 110, rot: 0 };
  state.items.push(item);
  const target = { x: 39, z: 130 };
  const drag = resolveItemDrag({ item, target, walls: wallSnapSegments(item, state), snap: false });
  assert.equal(drag.reason, "gap");
  const candidate = { ...item, ...target };
  const before = structuredClone(state);
  const fit = suggestFit(state, candidate);
  assert.deepEqual(fit, planFitBetween(state, { point: target, item }));
  assert.deepEqual([fit.w, fit.d, fit.h, fit.elev], [78, 36, 65, 110]);
  assert.equal(suggestFit(state, item), null);
  assert.deepEqual(state, before);
});

test("with no wall behind it, a refitted piece keeps facing the way it did", () => {
  for (const rot of [0, 180]) {
    const state = corridor();
    state.nodes = [{ x: -5, z: -400 }, { x: -5, z: 600 }, { x: 83, z: 600 }, { x: 83, z: -400 }];
    const item = { id: 9, type: "cabsys", x: 39, z: 40, rot, w: 60, d: 45, h: 50, elev: 210 };
    state.items = [item];
    const plan = planFitBetween(state, { item, point });
    assert.ok(plan.ok, plan.reason);
    assert.equal(plan.back, null);
    near(((plan.rot - rot + 540) % 360) - 180, 0);
    assert.equal(plan.elev, 210);
  }
});

test("18.14 datum and physical layers agree with the finished gap", async () => {
  const {faceGap} = await import("../js/wall_face_measure.js");
  const state = corridor(90);
  for (const change of [{datum:"exterior"},{layers:[{thickness:20,main:true}]}]) {
    Object.assign(state.walls[0],change);
    const before = structuredClone(state);
    const plan = planFitBetween(state,pick);
    near(plan.w,faceGap(state,1,2));
    assert.deepEqual(state,before);
    delete state.walls[0].datum;
  }
});

test("18.15 the whole profile supports the fit, and a short wall reports its available depth", () => {
  const state = corridor(90);
  state.walls[0].profile = [{s:0,height:270},{s:100,height:290},{s:200,height:270}];
  const opts = {...pick,point:{x:45,z:100},back:false};
  assert.ok(planFitBetween(state,opts).ok);
  state.nodes[1].z = 115;
  const short = planFitBetween(state,opts);
  assert.equal(short.reason,"span");
  assert.equal(short.shortWall,1);
  near(short.usableDepth,30);
});

test("18.18 a new cabinet with open disabled has a closed front", () => {
  const state = corridor();
  const history = createHistory({get:()=>JSON.stringify(state),set:()=>{}}).seed();
  assert.ok(applyFitBetween(state,{...pick,open:false},{history}).ok);
  assert.notEqual(state.items[0].cab.cols[0].door.t,"none");
});

test("18.15 an arc supports the full cabinet depth across chord boundaries", () => {
  for (const bulge of [0.12,-0.12]) {
    const state = corridor(90);
    state.walls[0].bulge = bulge;
    const plan = planFitBetween(state,{...pick,point:{x:45,z:100},back:false});
    assert.ok(plan.ok,plan.reason);
    const radius = 50*(1+bulge*bulge)/Math.abs(bulge) + Math.sign(bulge)*5;
    const reach = 100*bulge + Math.max(0,-Math.sign(bulge)*(radius-Math.sqrt(radius**2-(plan.d/2)**2)));
    near(plan.w,90-reach);
  }
});

test("fit freshness follows the home, floor, original item and measured walls", async () => {
  const {fitBetweenCurrent} = await import("../js/fit_between.js");
  const state = corridor();
  state.workspace = {documentKey:"a",activeFloor:"g"};
  const item = {id:9,type:"chair",...point,w:40,d:40,h:50,elev:210};
  state.items.push(item);
  for (const change of [
    () => item.w++, () => state.nodes[0].x++, () => state.walls[1].thickness++,
    () => state.workspace.activeFloor="upper", () => state.workspace.documentKey="b",
  ]) {
    const plan = planFitBetween(state,{...pick,item});
    assert.ok(fitBetweenCurrent(state,plan));
    change();
    assert.equal(fitBetweenCurrent(state,plan),false);
  }
});

test("a refused fit points at the marked wall and names the depth that would do", async () => {
  const { fitLines } = await import("../js/studio_shell/fit_card_text.js");
  const cm = n => Math.round(n) + " cm";
  const deep = fitLines({ ok: false, reason: "span", shortWall: 7, usableDepth: 30 }, cm)[0];
  assert.match(deep, /marked|המסומן/);
  assert.match(deep, /30 cm/);
  const edge = fitLines({ ok: false, reason: "span", shortWall: 7, usableDepth: 0 }, cm)[0];
  assert.match(edge, /ends here|נגמר כאן/);
  assert.doesNotMatch(edge, /0 cm/);
});

import {fitBetweenCurrent} from "../js/fit_between.js";

test("20.4 fitting expires across identical options", () => {
  const state = corridor();
  state.workspace = {documentKey:"home",activeFloor:"g",designOption:{active:"A"}};
  const fit = planFitBetween(state,pick);
  assert.ok(fitBetweenCurrent(state,fit));
  state.workspace.designOption.active = "B";
  assert.equal(fitBetweenCurrent(state,fit),false);
});

test("a smaller depth has to fit at the requested point, including furniture", () => {
  const state = corridor();
  state.walls.pop();
  state.walls[0].profile = [{s:0,height:270},{s:65,height:210},{s:200,height:100}];
  const options = {point:{x:39,z:55},height:50,elevation:210,depth:45};
  const cabinet = {id:7,x:39,z:45,w:70,d:20,h:50,elev:210,rot:0};
  state.items.push(cabinet);
  assert.equal(planFitBetween(state,{...options,depth:20}).reason,"conflict");
  assert.equal(planFitBetween(state,options).usableDepth,0);
  cabinet.z = 37;
  const depth = planFitBetween(state,options).usableDepth;
  assert.equal(depth,16);
  assert.ok(planFitBetween(state,{...options,depth}).ok);
});

test("the limit follows the finished face of the usable run", () => {
  const state = corridor();
  state.walls[0].profile = [{s:0,height:270},{s:65,height:210},{s:200,height:100}];
  const options = {point:{x:39,z:61},back:false};
  assert.deepEqual(planFitBetween(state,options).limit,{wall:1,x:0,z:65,height:true});
  delete state.walls[0].profile;
  state.nodes[1].z = 100;
  assert.deepEqual(planFitBetween(state,{...pick,point:{x:39,z:180}}).limit,{wall:1,x:0,z:100});
});

test("a curved height boundary uses the exact face radius and station", async () => {
  const {wallCurveGeom} = await import("../js/wall_curves.js");
  const state = corridor(90);
  const wall = state.walls[0];
  wall.bulge = 0.12;
  wall.profile = [{s:0,height:270},{s:100,height:210},{s:200,height:100}];
  const arc = wallCurveGeom(wall,state.nodes);
  const plan = planFitBetween(state,{...pick,point:{x:45,z:90},back:false});
  assert.equal(plan.limit.height,true);
  assert.equal(plan.reason,"span");
  const angle = arc.startAngle + 100/arc.radius;
  assert.equal(plan.limit.wall,1);
  near(plan.limit.x,arc.center.x+(arc.radius+5)*Math.cos(angle));
  near(plan.limit.z,arc.center.z+(arc.radius+5)*Math.sin(angle));
  assert.ok(planFitBetween(state,{...pick,point:{x:45,z:90},back:false,depth:plan.usableDepth}).ok);
});

test("the last usable depth is 15 cm and respects an existing item's lock", () => {
  const state = corridor();
  const item = {id:8,x:39,z:192.5,w:70,d:45,h:50,elev:210,rot:0};
  state.items.push(item);
  const opts = {...pick,point:item,back:false,item};
  const fit = planFitBetween(state,opts);
  assert.equal(fit.usableDepth,15);
  assert.ok(planFitBetween(state,{...opts,depth:15}).ok);
  item.locked = true;
  assert.equal(planFitBetween(state,opts).usableDepth,0);
  item.locked = false;
  item.z += 0.5;
  assert.equal(planFitBetween(state,opts).usableDepth,0);
});

test("20.9 a short high run points to its closest usable station", () => {
  const state = corridor();
  state.walls[0].profile = [{s:0,height:270},{s:65,height:210},{s:200,height:100}];
  const options = {...pick,point:{x:39,z:61},back:false};
  const failure = planFitBetween(state,options);
  assert.equal(failure.reason,"span");
  assert.equal(failure.shortWall,1);
  assert.ok(planFitBetween(state,{...options,point:failure.toward}).ok);
  near(failure.toward.z,42.5);
  assert.ok(planFitBetween(state,{...options,point:{x:39,z:failure.toward.z}}).ok);
  const impossible = planFitBetween(state,{...options,depth:70});
  assert.equal(impossible.reason,"span");
  assert.equal(impossible.toward,undefined);
});

test("20.9 a point beyond the common run follows the nearest depth interval", () => {
  const state = corridor();
  state.nodes[1].z = 100;
  const options = {...pick,point:{x:39,z:180},back:false};
  const result = planFitBetween(state,options);
  assert.equal(result.reason,"span");
  near(result.toward.z,77.5);
  assert.ok(planFitBetween(state,{...options,point:result.toward}).ok);
  state.nodes[3].z = 90;
  assert.equal(planFitBetween(state,options).toward,undefined);
});

test("a short run suggests only a usable position, on either side of obstacles", () => {
  const state = corridor();
  state.walls[0].profile = [{s:0,height:270},{s:65,height:210},{s:200,height:100}];
  const options = {...pick,point:{x:39,z:61},back:false};
  const cabinet = {id:7,x:39,z:25,w:70,d:20,h:50,elev:210,rot:0};
  state.items.push(cabinet);
  assert.equal(planFitBetween(state,options).toward,undefined);
  state.walls[0].profile = [{s:0,height:270},{s:150,height:210},{s:200,height:100}];
  cabinet.z = 120;
  options.point.z = 145;
  const left = planFitBetween(state,options).toward;
  near(left.z,87.5);
  assert.ok(planFitBetween(state,{...options,point:left}).ok);
  state.walls[0].profile = [{s:0,height:100},{s:50,height:210},{s:200,height:270}];
  cabinet.z = 80;
  options.point.z = 55;
  const right = planFitBetween(state,options).toward;
  near(right.z,112.5);
  assert.ok(planFitBetween(state,{...options,point:right}).ok);
});

test("a fitting arrow clears a door swing and a crossing wall", () => {
  const state = corridor();
  state.nodes[1].z = 150;
  const options = {...pick,point:{x:39,z:140},back:false};
  state.openings.push({id:9,type:"door",wall:1,s:120,width:60,height:270,swingDir:"R_IN"});
  const door = planFitBetween(state,options).toward;
  assert.ok(planFitBetween(state,{...options,point:door}).ok);
  assert.ok(door.z > 65 && door.z < 70);
  state.openings = [];
  state.nodes.push({x:-5,z:120},{x:83,z:120});
  state.walls.push({id:4,a:4,b:5,thickness:10});
  const wall = planFitBetween(state,options).toward;
  near(wall.z,92.5);
  assert.ok(planFitBetween(state,{...options,point:wall}).ok);
});
