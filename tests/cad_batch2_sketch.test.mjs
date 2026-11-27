import test from "node:test";
import assert from "node:assert/strict";
import { regenerateFeatures, releaseRegeneration } from "../js/cad_feature_tree.js";
import { brepContainsPoint } from "../js/cad_kernel.js";
import { rebuildDefinition } from "../js/core/rebuild.js";
import { createDefinition } from "../js/core/schema.js";
import { consolidateSegments } from "../js/core/hidden_line.js";
import { healSketchEndpoints } from "../js/sketch_profiles.js";
import { extendEntity } from "../js/sketch_trim.js";
import { bindIntersectionTargets, bindPierceTargets, sketchIntersectionOwners } from "../js/sketch_intersection.js";
import { resolveSketchRelationSources } from "../js/core/sketch_relation_sources.js";
import { sketchRegions } from "../js/sketch_regions.js";

function line(id, a, b) { return {id, type:"line", a, b}; }
function point(id, x, y) { return {id, x, y}; }

test("dynamic Hole Wizard centres follow the solved placement sketch", async () => {
  const sketch = {id:"place", points:[point("p",1,1)], entities:[{id:"centre",type:"point",p:"p"}],
    constraints:[{id:"anchor",type:"fixed",point:"p",x:3,y:1}]};
  const def = {sketches:[sketch], features:[
    {id:"stock", type:"box", params:{w:6,h:2,d:6}},
    {id:"tool", type:"holeTool", inputs:["stock","place"], params:{sketchId:"place", layout:"sketch",
      axis:"y", diameter:0.5, depth:1, holePositionPointIds:["p"], targetFeatureId:"stock"}},
  ]};
  const run = await regenerateFeatures(def);
  try {
    assert.ok(run.ok, JSON.stringify(run.issues));
    const tool = run.results.get("tool");
    assert.ok(brepContainsPoint(tool,{x:3,y:0.5,z:1}));
    assert.equal(brepContainsPoint(tool,{x:1,y:0.5,z:1}), false);
  } finally { releaseRegeneration(run); }
});

test("analytic rebuild resolves the edited profile ahead of its cached polygon", () => {
  const sketch = {id:"profile", points:[point("a",0,0),point("b",4,0),point("c",0,2)],
    entities:[line("ab","a","b"),line("bc","b","c"),line("ca","c","a")], constraints:[]};
  const params = {sketchId:"profile", axis:"y", from:0, to:2, profileEntityIds:["ab","bc","ca"],
    points:[{u:0,v:0},{u:1,v:0},{u:0,v:2}]};
  const run = rebuildDefinition(createDefinition({sketches:[sketch], features:[{id:"solid",type:"extrude",params}]}));
  assert.equal(Math.max(...run.results.get("solid").params.points.map(p => p.u)),4);
});

test("opposing tiny slopes consolidate across vertical and horizontal direction boundaries", () => {
  for (const transpose of [false,true]) {
    const uv = (u,v) => transpose ? {u:v,v:u} : {u,v};
    const result = consolidateSegments([{a:uv(3,0),b:uv(3.000001,10)}],
      [{a:uv(3,0),b:uv(2.999999,10)}],0.001);
    assert.equal(result.visible.length,1);
    assert.equal(result.hidden.length,0);
  }
});

test("healing remaps point entities and spline handles and removes collapsed point-pair relations", () => {
  const relations = ["coincident","horizontal","vertical","distance"].map(type => ({type,a:"b",b:"c",value:0}));
  const sketch = {points:[point("a",0,0),point("b",1,0),point("c",1.01,0),point("d",2,0)],
    entities:[line("first","a","b"),line("second","c","d"),{id:"pt",type:"point",p:"c"},
      {id:"curve",type:"spline",a:"a",b:"d",h1:"c",h2:"c",degree:3}],
    constraints:[...relations,{type:"distance",a:"b",b:"c",value:2}]};
  assert.equal(healSketchEndpoints(sketch,["first","second"]),1);
  assert.ok(!sketch.points.some(p => p.id === "c"));
  assert.equal(sketch.entities[2].p,"b");
  assert.equal(sketch.entities[3].h1,"b");
  assert.equal(sketch.entities[3].h2,"b");
  assert.deepEqual(sketch.constraints,[{type:"distance",a:"b",b:"b",value:2}]);
});

test("extending a line leaves shared and fixed endpoint records at the original corner", () => {
  for (const kind of ["shared","fixed","constraint"]) {
    const endpoint = point("b",1,0);
    const sketch = {points:[point("a",0,0),endpoint,point("c",1,1),point("d",2,0),point("e",2,1)],
      entities:[line("subject","a","b"),line("stop","d","e")], constraints:[]};
    if (kind === "shared") sketch.entities.push(line("neighbor","b","c"));
    if (kind === "fixed") endpoint.fixed = true;
    if (kind === "constraint") sketch.constraints.push({id:"anchor",type:"fixed",point:"b",x:1,y:0});
    assert.ok(extendEntity(sketch,"subject",{x:1,y:0}));
    assert.equal(sketch.entities[0].b,"d");
    assert.equal(endpoint.x,1);
    assert.equal(endpoint.y,0);
  }
});

test("suppressed intersection and pierce relations neither bind nor retain source features", () => {
  const ref = {ownerFeatureId:"gone"};
  const sketch = {id:"s",constraints:[
    {type:"intersection",suppressed:true,edgeA:ref,edgeB:ref},
    {type:"pierce",suppressed:true,sketchId:"gone"},
    {type:"onModelEdge",suppressed:true,edge:ref},
  ]};
  bindIntersectionTargets(sketch,() => assert.fail("suppressed lookup"));
  bindPierceTargets(sketch,[]);
  assert.deepEqual(sketchIntersectionOwners(sketch),[]);
  assert.deepEqual(resolveSketchRelationSources({sketches:[sketch]},["s"]),[]);
});

test("near-T endpoints across a grid boundary split both sides of a region", () => {
  const sketch = {points:[point("a",-2,-0.00001),point("b",2,-0.00001),point("c",2,4),point("d",-2,4),
    point("e",0,0.00001),point("f",0,3.99998)],entities:[
    line("ab","a","b"),line("bc","b","c"),line("cd","c","d"),line("da","d","a"),line("divider","e","f")]};
  const result = sketchRegions(sketch,{tolerance:0.0001});
  assert.equal(result.regions.length,1);
  assert.equal(result.faces.length,2);
  for (const face of result.faces) assert.ok(Math.abs(face.area-8) < 0.001);
});
