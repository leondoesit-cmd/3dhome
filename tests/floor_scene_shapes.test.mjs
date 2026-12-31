import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { rebuildProject } from "../js/core/project.js";
import { dxfImportMode } from "../js/dxf_import.js";
import { hasPlanFrameContent, storeyHeight } from "../js/floors.js";
import { floorSceneEmpty } from "../js/layers.js";
import { removeUserLayer } from "../js/user_layers.js";
import { applyProductNews } from "../js/catalog/product_news.js";
import { findStairsForVoid, syncStairVoids } from "../js/stair_floors.js";
import { stairVoidFields } from "../js/slab_openings.js";
import { navigationFloorTransition, walkStairs } from "../js/navigation_geometry.js";
import { projectStoreys, roomFacts } from "../js/quant/facts.js";
import { estimateProject } from "../js/quant/estimate.js";
import { estimateSettings } from "../js/quant/settings.js";
import { refFloorGeometry } from "../js/plan2d/reference_floor.js";
import { planIsometry, sceneBox, sceneLists, transformScene } from "../js/plan_transform.js";
import { optionStats } from "../js/design_options.js";
import { withFloorScene } from "../js/floor_stack.js";
import { surveyTarget } from "../js/survey.js";
import { createSurveyExchange, parseSurveyExchange } from "../js/survey_exchange.js";
import { tabs } from "./helpers/shared_plan_app.mjs";
import { floorList } from "../js/floor_scene.js";
import { isProjectFile, projectIdStart } from "../js/core/project_store.js";
import { floorSpatial } from "../js/floor_stack.js";
import { readPlan, diffStates, rows } from "../js/plan_sync/changes.js";
import { writePlan } from "../js/plan_sync/scene.js";

const shapes = {
  spatial: data => ({ spatial: data }),
  canonical: data => data,
  legacy: ({ instances, rooms, ...data }) => ({ ...data, items: instances, roomMeta: rooms }),
};
const flight = { id: 7, type: "stairs", x: 100, z: 250, w: 100, d: 400, h: 300, steps: 20, rot: 0 };
const sofa = { id: 8, type: "sofa", x: 310, z: 200, w: 100, d: 80, h: 90, rot: 0,
  ulayer: "blue", product: { id: "chair", price: 50 } };

function home(shape) {
  const nodes = [{ x: 0, z: 0 }, { x: 500, z: 0 }, { x: 500, z: 500 }, { x: 0, z: 500 }];
  const walls = nodes.map((_, a) => ({ id: a + 1, a, b: (a + 1) % 4, height: 320, thickness: 10 }));
  const rooms = { "1,2,3,4": { name: "Study", ceilH: 280, cx: 200, cz: 250 } };
  const openings = [{ id: 10, type: "door", wall: 1, s: 150, width: 90, height: 210 }];
  const markers = [{ id: 11, x: 75, z: 200 }];
  const mep = { nodes: [{ id: 12, x: 125, z: 200 }], runs: [] };
  const hole = { ...stairVoidFields(flight), id: 9 };
  const floors = [
    { id: "down", elevation: 0, scene: { ...shape({ nodes, walls, rooms, openings, markers, instances: [flight, sofa] }), mep } },
    { id: "up", elevation: 300, scene: shape({ instances: [sofa], slabOpenings: [hole], rooms }) },
  ];
  const ws = { floors: structuredClone(floors), activeFloor: "up", userLayers: [{ id: "blue" }],
    designOption: { active: "current" }, designOptions: [{ id: "copy", floors, activeFloor: "down" }] };
  S.workspace = ws;
  Object.assign(S, { nodes: [], walls: [], items: [structuredClone(sofa)], roomMeta: rooms,
    slabOpenings: [hole], openings: [], markers: [] });
  return ws.floors;
}

for (const [name, shape] of Object.entries(shapes)) {
  test(name + " furniture alone counts as content", () => {
    const scene = shape({ instances: [sofa] });
    assert.equal(floorSceneEmpty(scene), false);
    assert.equal(hasPlanFrameContent(scene), true);
  });

  test(name + " void finds its stored flight and follows it", () => {
    const [down, up] = home(shape);
    assert.equal(findStairsForVoid(S.slabOpenings[0])?.item.id, flight.id);
    assert.equal(walkStairs(S)[0].elev, -300);
    S.workspace.activeFloor = down.id;
    S.items = [{ ...flight, x: 140 }];
    S.slabOpenings = [];
    assert.equal(syncStairVoids(S.items[0]), true);
    assert.equal(sceneLists(up.scene).slabOpenings[0].x, 140);
  });

  test(name + " product and layer updates replace stored scenes in place of pooled copies", () => {
    const [down] = home(shape);
    const original = down.scene;
    const options = Object.freeze(S.workspace.designOptions);
    applyProductNews(S, new Map([["chair", { price: 100 }]]));
    assert.equal(sceneLists(down.scene).items[1].product.price, 100);
    assert.equal(removeUserLayer("blue"), true);
    assert.equal(sceneLists(down.scene).items[1].ulayer, undefined);
    assert.deepEqual(sceneLists(original).items[1], sofa);
    assert.deepEqual(Object.keys(down.scene), Object.keys(original));
    const edited = S.workspace.designOptions[0].floors[0].scene;
    assert.equal(sceneLists(edited).items[1].product.price, 100);
    assert.equal(sceneLists(edited).items[1].ulayer, undefined);
    assert.deepEqual(sceneLists(options[0].floors[0].scene).items[1], sofa);
    assert.ok(Object.isFrozen(S.workspace.designOptions));
  });

  test(name + " survey targets and exchange retain the stored room and furniture", () => {
    home(shape);
    assert.equal(surveyTarget(S, { floorId: "down", kind: "room", id: "1,2,3,4" }).name, "Study");
    assert.equal(surveyTarget(S, { floorId: "down", kind: "item", id: 8 }).x, sofa.x);
    const data = createSurveyExchange(S);
    data.units = "mm";
    const scene = parseSurveyExchange(data).floors[0].scene;
    assert.equal(sceneLists(scene).items[1].x, sofa.x / 10);
    assert.equal(sceneLists(scene).rooms["1,2,3,4"].ceilH, 28);
  });

  test(name + " walking checks destination furniture", () => {
    const [, up] = home(shape);
    S.workspace.activeFloor = "down";
    S.items = [flight];
    S.slabOpenings = [];
    const landing = { x: 100, z: 50 };
    const profile = { stepHeight: 20 };
    assert.equal(navigationFloorTransition(S, landing, profile)?.floorId, "up");
    const blocked = shape({ instances: [{ ...sofa, ...landing }], slabOpenings: [stairVoidFields(flight)] });
    up.scene = blocked;
    assert.equal(navigationFloorTransition(S, landing, profile), null);
  });
}

function measurements(shape) {
  const [down] = home(shape);
  const storeys = projectStoreys(S).map(s => ({ ...s, rooms: roomFacts(s.scene) }));
  const estimate = estimateProject({ storeys, settings: estimateSettings(S),
    priceOf: item => item.product?.price, labelOf: item => item.type });
  const drawing = refFloorGeometry(down.scene);
  const stats = optionStats("copy");
  const height = storeyHeight(down);
  const stack = withFloorScene(S, down.scene, () => [S.items.length, S.roomMeta["1,2,3,4"].name]);
  const box = sceneBox([S, down.scene]);
  const mirrored = transformScene(structuredClone(down.scene), planIsometry("flipH", box));
  return { height, stack, estimate, drawing, stats, mirror: sceneLists(mirrored), rooms: storeys[0].rooms };
}

test("storey height, quantities, estimate, reference drawing, mirror and option stats agree", () => {
  const expected = measurements(shapes.legacy);
  assert.equal(expected.height, 340);
  assert.equal(expected.rooms.length, 1);
  assert.equal(expected.estimate.totals.furniture, 100);
  assert.ok(expected.estimate.totals.openings > 0);
  assert.equal(expected.drawing.boxes.length, 1);
  assert.equal(expected.mirror.items[1].x, 190);
  assert.equal(expected.mirror.markers[0].x, 425);
  assert.equal(expected.mirror.mep.nodes[0].x, 375);
  assert.equal(expected.mirror.rooms["1,2,3,4"].cx, 300);
  assert.equal(expected.stats.items, 3);
  assert.deepEqual(measurements(shapes.spatial), expected);
  assert.deepEqual(measurements(shapes.canonical), expected);
});

test("stored floor readers agree with applyData and the original loader on mixed snapshots", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  const { apps: { host } } = await tabs(t, ["host"]);
  const full = { nodes:[{x:0,z:0},{x:500,z:0}], walls:[{id:1,a:0,b:1,thickness:10,height:270}],
    instances:[sofa], rooms:{key:{name:"Study"}}, wallTypes:[{id:"type",name:"Brick"}],
    acceptedAngles:{a:90}, mep:{nodes:[],runs:[]} };
  const empty = { nodes:[], walls:[], instances:[], rooms:{}, wallTypes:[], acceptedAngles:{} };
  const stale = { ...full, items:[{...flight,id:8000}], roomMeta:{old:{name:"Old"}} };
  const cases = [
    ...Object.values(shapes).map(shape => shape(full)),
    {...stale,...empty}, {...stale,spatial:empty}, {...stale,spatial:{}},
    {...stale,spatial:shapes.legacy(full)}, {...empty,spatial:full},
    {...stale,spatial:{...empty,items:[flight],roomMeta:stale.roomMeta}},
    {...stale,spatial:{nodes:full.nodes,walls:full.walls,instances:[],rooms:{}}},
  ];
  for (const raw of cases) {
    const scene = structuredClone(raw);
    const src = scene.spatial ?? scene;
    const legacy = {...scene, ...empty, ...src, items:src.instances ?? src.items ?? [],
      roomMeta:src.rooms ?? src.roomMeta ?? {}, mep:scene.mep};
    delete legacy.spatial;
    delete legacy.instances;
    delete legacy.rooms;
    const read = async data => {
      await host.ui.applyData(structuredClone(data));
      const { nodes,walls,items,roomMeta,wallTypes,acceptedAngles,mep } = host.S;
      return structuredClone({nodes,walls,items,roomMeta,wallTypes,acceptedAngles,mep});
    };
    const opened = await read(scene);
    assert.deepEqual(opened, await read(legacy));
    const lists = sceneLists(scene);
    const spatial = floorSpatial(scene);
    assert.deepEqual(lists.items.map(i=>i.id), opened.items.map(i=>i.id));
    assert.deepEqual(lists.walls.map(w=>w.id), opened.walls.map(w=>w.id));
    assert.deepEqual(lists.rooms, opened.roomMeta);
    assert.deepEqual(spatial.instances, lists.items);
    assert.deepEqual(spatial.wallTypes, src.wallTypes ?? []);
    assert.deepEqual(floorList(scene,"acceptedAngles"), src.acceptedAngles);
    assert.deepEqual(lists.mep, scene.mep ?? {});
    assert.equal(hasPlanFrameContent(scene), !!(opened.walls.length || opened.items.length));
    assert.equal(floorSceneEmpty(scene), !hasPlanFrameContent(scene));
    assert.equal(refFloorGeometry(scene).boxes.length, opened.items.length);
    assert.equal(projectIdStart(scene), 1000);
    if (src.nodes) assert.ok(isProjectFile(scene));
  }
});

test("an empty spatial void list hides a stale linked flat void", () => {
  const [down, up] = home(shapes.legacy);
  S.workspace.activeFloor = down.id;
  S.items = [{ ...flight, x: 140 }];
  S.slabOpenings = [];
  up.scene.spatial = { slabOpenings: [] };
  assert.equal(syncStairVoids(S.items[0]), false);
  assert.deepEqual(sceneLists(up.scene).slabOpenings, []);
  assert.equal(up.scene.slabOpenings[0].x, 100);
});

test("shared writes update the chosen spatial document and leave pooled snapshots intact", () => {
  const [down] = home(shapes.spatial);
  const original = down.scene;
  original.spatial.nodes.forEach((node,i)=>node.vid = "v" + i);
  original.items = [flight];
  original.instances = [flight];
  original.acceptedAngles = {stale:90};
  original.spatial.instances = [];
  original.spatial.rooms = {};
  const before = readPlan(S);
  assert.equal(rows(before,down.id,"item").size,0);
  assert.equal(rows(before,down.id,"settings").get("settings").acceptedAngles,undefined);
  const next = structuredClone({workspace:S.workspace,items:S.items,roomMeta:S.roomMeta,
    nodes:S.nodes,walls:S.walls,openings:S.openings,slabOpenings:S.slabOpenings});
  const target = next.workspace.floors[0].scene.spatial;
  target.instances = [sofa];
  target.acceptedAngles = {new:45};
  const changes = diffStates(S,next);
  writePlan(S,readPlan(next,before),changes);
  assert.deepEqual(sceneLists(down.scene).items,[sofa]);
  assert.deepEqual(sceneLists(down.scene).acceptedAngles,{new:45});
  assert.equal(down.scene.items,undefined);
  assert.equal(down.scene.instances,undefined);
  assert.equal(down.scene.acceptedAngles,undefined);
  assert.deepEqual(original.spatial.instances,[]);
  assert.deepEqual(original.items,[flight]);
});

test("replacement sees wrapped legacy furniture and enclosing services", () => {
  const walls = [{id:1}];
  const scenes = [
    {spatial:{walls,items:[{...sofa,locked:true}]}},
    {spatial:{walls,instances:[]},mep:{nodes:[{id:2}]}},
  ];
  for (const scene of scenes) {
    assert.equal(dxfImportMode(scene,{walls:1}).reason,"protected");
    assert.ok(dxfImportMode(scene,{walls:1,replace:false}).ok);
  }
});

test("rebuilding never mutates pooled floor scenes or options", () => {
  const item = {cab:{cols:[{id:17,secs:[{id:18}]}]}};
  const scene = {spatial:{instances:[]},items:[item]};
  const option = {floors:[{scene:{spatial:{items:[structuredClone(item)]}}}]};
  const state = {items:[],workspace:{floors:[{scene}],designOptions:[option]}};
  const before = structuredClone(state.workspace);
  rebuildProject(state);
  assert.deepEqual(scene,before.floors[0].scene);
  assert.deepEqual(option,before.designOptions[0]);
  assert.equal(state.workspace.designOptions[0].floors[0].scene.spatial.items[0].cab.cols[0].id,"p1");
});

test("survey converts and aligns notes, vectors, services and underlays on both levels", () => {
  const point = {x:1000,z:500};
  const spatial = {
    nodes:[point], annotations:[{id:1,...point,points:[point],dx:50,dz:20,offset:{x:50,z:20}}],
    markers:[{id:2,...point,nx:1,nz:0}], slabOpenings:[{id:3,...point,w:500,d:500}],
    rooms:{a:{cx:1000,cz:500}},
  };
  const mep = {nodes:[point],runs:[{pts:[point],elev:500}]};
  const blueprintTrace = {originX:1000,originZ:500,cmPerPx:10,guidePoints:[point]};
  const data = parseSurveyExchange({
    format:"ModelForge.Survey",version:1,units:"mm",activeFloor:"a",
    geometry:{...spatial,blueprintTrace},mep,
    floors:[{id:"a",elevation:0,scene:{spatial,mep,blueprintTrace}}],
    transform:{translation:{x:200,y:0,z:100},rotationY:Math.PI/2},
  });
  for (const scene of [{...data.geometry,mep:data.mep},data.floors[0].scene]) {
    const note = scene.annotations[0];
    for (const p of [note,note.points[0],scene.nodes[0],scene.markers[0],scene.slabOpenings[0],
      scene.mep.nodes[0],scene.mep.runs[0].pts[0],scene.blueprintTrace.guidePoints[0]]) {
      assert.ok(Math.abs(p.x+30)<1e-8);
      assert.equal(p.z,110);
    }
    assert.ok(Math.abs(note.dx+2)<1e-8);
    assert.equal(note.dz,5);
    assert.equal(note.offset.z,5);
    assert.equal(scene.markers[0].nz,1);
    assert.equal(scene.mep.runs[0].elev,50);
    assert.equal(scene.blueprintTrace.cmPerPx,1);
    assert.equal(scene.blueprintTrace.originZ,110);
    assert.equal(scene.roomMeta.a.cz,110);
  }
});

test("valid cabinet ids preserve every pooled branch and only stale items are copied",()=>{
  const valid = {cab:{cols:[{hid:"p1",id:"p1",secs:[{hid:"p2",id:"p2"}]}]}};
  const stale = {cab:{cols:[{id:3}]}};
  const scene = {spatial:{instances:[valid],cabinetPresets:[{id:"a",cab:valid.cab}]}};
  const floors = [{scene}];
  const designOptions = [{floors}];
  const state = {items:[],workspace:{floors,designOptions}};
  rebuildProject(state);
  assert.equal(state.workspace.floors,floors);
  assert.equal(state.workspace.designOptions,designOptions);
  scene.spatial.instances.push(stale);
  rebuildProject(state);
  const next = state.workspace.floors[0].scene.spatial;
  assert.equal(next.instances[0],valid);
  assert.notEqual(next.instances[1],stale);
  assert.equal(next.cabinetPresets,scene.spatial.cabinetPresets);
  assert.equal(stale.cab.cols[0].id,3);
});
