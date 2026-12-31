import test from "node:test";
import assert from "node:assert/strict";
import { editApp, seed, sharePlan } from "./helpers/edit_app.mjs";

const app = await editApp({realSelection:true});
const { S, ui, history, tools, rooms, load, drag, plan, geometry } = app;
const { ensureWallTypes, setWallDatum } = await load("wall_types");
const { planIndex } = await load("spatial_index");
const { projectAgentContext } = await load("agent_context");
const { t } = await load("i18n");

function setup(host = {}) {
  seed(S);
  Object.assign(S, {SC:1, OX:0, OY:0, planRot:0, tool:"wall", gsnap:false, snapStrength:1,
    workSet:"all", wallDrawDefaults:{typeId:"generic", loc:"center", dimSide:0},
    interiorDims:true, wallCons:[], roomCons:[], acceptedAngles:{}});
  Object.assign(S.walls[0], host);
  ensureWallTypes(S);
  planIndex.invalidate();
  history.resetSharedDocumentHistory();
}

function crossing() {
  setup();
  S.nodes.push({x:300,z:-200}, {x:300,z:200});
  S.walls.push({id:2,a:2,b:3,thickness:10,height:270});
  planIndex.invalidate();
}

function close(actual, expected, tolerance = 1e-6) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} vs ${expected}`);
}

test("31.1. Double-click the visible axis or node line of a face wall and reopen", async () => {
  for (const z of [-5,0]) {
    setup({loc:"face", dimSide:1, datum:"interior"});
    drag(300,z);
    assert.equal(S.drawLanding.z,0);
    drag(300,z);
    plan.dispatchEvent(new Event("dblclick"));
    await ui.applyData(ui.serialize());
    assert.equal(S.drawing,false);
    assert.equal(S.walls.length,1);
    assert.equal(S.nodes.length,2);
    assert.equal(geometry.wallGeom(S.walls[0]).L,600);
  }
});

test("31.1. A distinct second station on the same face wall splits its remaining span", () => {
  setup({loc:"face", dimSide:1, datum:"interior"});
  const host = S.walls[0];
  tools.wallPoint({wall:host,s:300,x:300,z:-5});
  tools.wallPoint({wall:host,s:450,x:450,z:-5});
  assert.deepEqual(S.walls.map(w=>geometry.wallGeom(w).L),[300,150,150]);
  assert.equal(S.nodes.length,4);
});

test("31.2. Typed lengths match the split joint in both directions and at oblique angles", () => {
  for (const datum of ["main-exterior","main-interior","exterior","interior","arc"]) {
    for (const angle of [-170,-150,-90,-30,-10,10,30,90,150,170]) {
      const arc = datum === "arc";
      setup(arc ? {geometry:{type:"arc",bulge:0.5}} : {
        wallTypeId:"exterior", thickness:29, loc:"face", dimSide:datum.endsWith("exterior") ? -1 : 1
      });
      const host = S.walls[0];
      if (!arc) setWallDatum(host, datum);
      const axis = geometry.wallPointAt(host, geometry.wallGeom(host).L/2);
      tools.wallPoint({...axis,wall:host,s:axis.s});
      const start = S.drawLanding;
      const radians = angle*Math.PI/180;
      const run = geometry.pendingCuts(-1, {x:start.x+200*Math.cos(radians),z:start.z+200*Math.sin(radians)}, true) + 200;
      assert.equal(S.walls.length,1);
      const made = rooms.wallPointPolar(200,angle);
      const g = geometry.wallGeom(made);
      close(g.L,run);
      close(g.ang,radians);
      close(made.clearL,200);
      close(geometry.wallClearLength(made),200);
      if (datum === "main-exterior" && angle === -90) close(g.b.z,-200);
      if (arc && angle === 30) {
        close(g.b.x,473.205,0.001);
        close(g.b.z,-50,0.001);
      }
    }
  }
});

test("31.2. Saved clear lengths survive preview, cancellation and reopening", async () => {
  setup({loc:"face",dimSide:1,datum:"interior",clearL:578});
  await ui.applyData(ui.serialize());
  S.tool = "wall";
  const before = ui.serialize();
  drag(300,-5);
  geometry.pendingCuts(-1,{x:500,z:100});
  tools.finishDraw();
  assert.equal(ui.serialize(),before);
  await ui.applyData(ui.serialize());
  assert.equal(S.walls[0].clearL,578);
});

test("31.3. A guest shortens the host past the pending point", async testContext => {
  setup();
  const {guestEdit,turn} = await sharePlan(testContext,app);
  const move = guestEdit(S.nodes[1],"x",200);
  drag(300,0);
  move();
  await turn();
  assert.equal(S.nodes[1].x,200);
  rooms.wallPointPolar(200,90);
  assert.equal(S.drawing,false);
  assert.deepEqual([S.walls.length,S.nodes.length],[1,2]);
  assert.ok(S.notices.includes(t("draft_removed")));
});

test("31.3. A changed station keeps its world point and typed angle", () => {
  setup();
  drag(300,0);
  S.nodes[0].x = 100;
  const made = rooms.wallPointPolar(200,90);
  close(S.nodes[made.a].x,300);
  close(S.nodes[made.b].x,300);
  close(made.clearL,200);
});

test("31.4. A guest slides a door onto a pending crossing", async testContext => {
  crossing();
  S.openings.push({id:10,wall:1,s:450,type:"door",width:90,height:205});
  const {slide,turn} = await sharePlan(testContext,app);
  const move = slide(10,300);
  drag(300,0);
  assert.equal(S.drawLanding.walls.length,2);
  move();
  await turn();
  assert.equal(S.openings[0].s,300);
  drag(500,200);
  assert.deepEqual([S.walls.length,S.nodes.length,S.drawing],[2,4,false]);
  assert.deepEqual(S.openings.map(o=>[o.wall,o.s,o.width]),[[1,300,90]]);
  assert.ok(S.notices.includes(t("wall_end_in_opening")));
});

test("31.4. Reject a moved crossing arm and preserve an unobstructed crossing", () => {
  for (const x of [350,300]) {
    crossing();
    drag(300,0);
    S.nodes[2].x = S.nodes[3].x = x;
    tools.wallPoint({x:500,z:200});
    assert.equal(S.walls.length,x === 350 ? 2 : 5);
    if (x === 350) assert.ok(S.notices.includes(t("draft_removed")));
    else assert.equal(geometry.nodeDegree(S.drawStart),5);
  }
});

test("31.4. A door moved onto a single host blocks a typed run before any split", () => {
  setup();
  S.openings.push({id:10,wall:1,s:450,type:"door",width:90,height:205});
  drag(300,0);
  S.openings[0].s = 300;
  rooms.wallPointPolar(200,90);
  assert.deepEqual([S.walls.length,S.nodes.length,S.drawing],[1,2,false]);
  assert.equal(S.openings[0].s,300);
  assert.ok(S.notices.includes(t("wall_end_in_opening")));
});

test("31. Mobile Undo and agent context on a reopened plan with empty history", async () => {
  setup({loc:"face",dimSide:1,datum:"interior"});
  await ui.applyData(ui.serialize());
  S.tool = "wall";
  history.resetSharedDocumentHistory();
  assert.equal(history.canUndo(),false);
  drag(300,-5);
  assert.equal(history.canUndo(),true);
  const {interaction} = projectAgentContext();
  assert.equal(interaction.drawFrom,-1);
  assert.deepEqual(interaction.drawLanding,{x:300,z:0});
  assert.equal(history.undo(),true);
  assert.equal(history.canUndo(),false);
  assert.equal(projectAgentContext().interaction.drawLanding,null);
  assert.equal(S.walls.length,1);
});

test("31. Section 4. Inspector height replaces old half-wall caps and survives reopening", async () => {
  const {fields,restore} = app.inspectorFields();
  try {
    (await load("ui/wall_inputs")).wireWalkTogglesAndWallInputs();
    for (const legacy of [{height:130}, {height:130,halfHeight:90}, {height:270,capHeight:95},
      {height:130,fullHeight:310,capHeight:95,halfHeight:90}]) {
      setup({kind:"half", ...legacy});
      S.sel = {kind:"wall",ref:S.walls[0]};
      const input = fields.get("w_h");
      input.value = "165";
      input.dispatchEvent(new Event("change"));
      await ui.applyData(ui.serialize());
      const wall = S.walls[0];
      assert.equal(wall.height,165);
      assert.equal(geometry.wallSolidTop(wall),165);
      assert.equal(wall.fullHeight,legacy.fullHeight ?? 270);
      assert.equal(wall.capHeight,undefined);
      assert.equal(wall.halfHeight,undefined);
    }
  } finally {
    restore();
  }
});
